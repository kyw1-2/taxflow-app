import { createDecipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";
import * as XLSX from "xlsx";
import { FILE_BYTES } from "./archive";

const ole = Buffer.from("d0cf11e0a1b11ae1","hex");
const packageName = Buffer.from("EncryptedPackage","utf16le");
export const isLockedWorkbook = (file: Buffer) =>
  file.subarray(0,ole.length).equals(ole) && file.includes(packageName);

// 암호를 건 xlsx([MS-OFFCRYPTO] 2.3.4)는 OLE 상자 안에 AES로 잠근 ZIP이 들어 있다.
const invalid = () => new Error("invalid workbook");
const hash = (name: string, ...parts: Uint8Array[]) => parts.reduce((h, part) => h.update(part), createHash(name)).digest();
const int32 = (value: number) => { const out = Buffer.alloc(4); out.writeUInt32LE(value); return out; };
const fit = (bytes: Buffer, size: number) => bytes.length >= size ? bytes.subarray(0, size) : Buffer.concat([bytes, Buffer.alloc(size - bytes.length, 0x36)]);
function aes(mode: "cbc" | "ecb", key: Buffer, iv: Buffer | null, data: Buffer) {
  const decipher = createDecipheriv(`aes-${key.length * 8}-${mode}`, key, iv).setAutoPadding(false);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}
function spin(name: string, salt: Buffer, password: string, count: number) {
  let digest = hash(name, salt, Buffer.from(password, "utf16le"));
  for (let i = 0; i < count; i += 1) digest = hash(name, int32(i), digest);
  return digest;
}

/** 엑셀 2010 이후 방식 */
function agile(info: Buffer, body: Buffer, password: string): Buffer | null {
  const xml = info.subarray(8).toString("utf8");
  const tag = (name: string) => {
    const found = xml.match(new RegExp(`<(?:\\w+:)?${name}\\s([^>]*)>`))?.[1] ?? "";
    const text = (key: string) => found.match(new RegExp(`\\b${key}="([^"]*)"`))?.[1] ?? "";
    return { text, bytes: (key: string) => Buffer.from(text(key), "base64"), hash: text("hashAlgorithm").replace("-", "").toLowerCase() };
  };
  const data = tag("keyData");
  const lock = tag("encryptedKey");
  const count = Number(lock.text("spinCount"));
  const block = 16;
  if (![data, lock].every(t => t.text("cipherAlgorithm") === "AES" && t.text("cipherChaining") === "ChainingModeCBC" && /^sha(1|256|384|512)$/.test(t.hash)) ||
      !Number.isInteger(count) || !lock.text("spinCount") || count < 0 || count > 1_000_000) throw invalid();
  // 크기 필드는 버퍼 할당이나 반복 처리에 쓰기 전에 제한한다.
  for (const t of [data,lock]) {
    if (![128,192,256].includes(Number(t.text("keyBits"))) || Number(t.text("blockSize")) !== block ||
        Number(t.text("saltSize")) !== 16 || t.bytes("saltValue").length !== 16 ||
        Number(t.text("hashSize")) !== hash(t.hash).length) throw invalid();
  }
  const dataSalt = data.bytes("saltValue");
  const salt = lock.bytes("saltValue");
  const digest = spin(lock.hash, salt, password, count);
  const open = (purpose: string, value: string) =>
    aes("cbc", fit(hash(lock.hash, digest, Buffer.from(purpose, "hex")), Number(lock.text("keyBits")) / 8), fit(salt, 16), lock.bytes(value));
  const input = open("fea7d2763b4b9e79", "encryptedVerifierHashInput").subarray(0, salt.length);
  const expected = hash(lock.hash, input);
  if (!open("d7aa0f6d3061344e", "encryptedVerifierHashValue").subarray(0, expected.length).equals(expected)) return null;
  const key = open("146e0be7abacd0d6", "encryptedKeyValue").subarray(0, Number(data.text("keyBits")) / 8);
  // MS-OFFCRYPTO 2.3.4.14. StreamSize를 포함한 전체 스트림을 확인한 후에만 표로 읽는다.
  const integrity = tag("dataIntegrity");
  const macField = (purpose: string, name: string) => aes("cbc",key,
    fit(hash(data.hash,dataSalt,Buffer.from(purpose,"hex")),block), integrity.bytes(name));
  const macKey = macField("5fb2ad010cb9e1f6","encryptedHmacKey");
  const mac = createHmac(data.hash,macKey).update(body).digest();
  const signed = macField("a0677f02b22c8433","encryptedHmacValue");
  if (![16,Math.ceil(mac.length/16)*16].includes(macKey.length) ||
      signed.length !== Math.ceil(mac.length/16)*16 || !timingSafeEqual(mac,signed.subarray(0,mac.length))) throw invalid();
  const out = Buffer.alloc(body.length - 8);
  for (let at = 8, part = 0; at < body.length; at += 4096, part += 1) {
    const segment = body.subarray(at, at + 4096);
    aes("cbc", key, fit(hash(data.hash, dataSalt, int32(part)), block), segment).copy(out,at-8);
  }
  return out;
}

/** 엑셀 2007 방식 */
function standard(info: Buffer, body: Buffer, password: string): Buffer | null {
  const size = info.readUInt32LE(8);
  const bits = info.readUInt32LE(12 + 16);
  if (![128, 192, 256].includes(bits)) throw new Error("unsupported encryption");
  const check = info.subarray(12 + size);
  const digest = hash("sha1", spin("sha1", check.subarray(4, 20), password, 50_000), int32(0));
  const side = (fill: number) => { const pad = Buffer.alloc(64, fill); digest.forEach((byte, i) => { pad[i]! ^= byte; }); return hash("sha1", pad); };
  const key = Buffer.concat([side(0x36), side(0x5c)]).subarray(0, bits / 8);
  const expected = hash("sha1", aes("ecb", key, null, check.subarray(20, 36)));
  if (!aes("ecb", key, null, check.subarray(40, 72)).subarray(0, 20).equals(expected)) return null;
  return aes("ecb", key, null, body.subarray(8, body.length - (body.length - 8) % 16));
}

/** 맞는 암호가 있으면 잠금을 푼 xlsx를, 없으면 null을 준다. 모르는 방식이면 오류를 낸다. */
export function unlockWorkbook(file: Buffer, passwords: string[]): Buffer | null {
  if (file.length > FILE_BYTES || !file.subarray(0,ole.length).equals(ole)) throw invalid();
  const box = XLSX.CFB.read(file, { type: "buffer" });
  const stream = (name: string) => Buffer.from(XLSX.CFB.find(box, `/${name}`)?.content as Uint8Array ?? []);
  const info = stream("EncryptionInfo");
  const body = stream("EncryptedPackage");
  if (info.length < 76 || body.length < 8) throw new Error("unsupported encryption");
  if (info.length > 64*1024 || body.length > file.length || body.readUInt32LE(4) !== 0) throw invalid();
  const minor = info.readUInt16LE(2);
  const open = info.readUInt16LE(0) === 4 && minor === 4 ? agile : minor === 2 ? standard : null;
  if (!open) throw new Error("unsupported encryption");
  const length = body.readUInt32LE(0);
  if (length < 22 || Math.ceil(length/16)*16 !== body.length-8) throw invalid();
  for (const password of passwords) {
    const plain = open(info, body, password);
    if (plain) return plain.subarray(0, length);
  }
  return null;
}
