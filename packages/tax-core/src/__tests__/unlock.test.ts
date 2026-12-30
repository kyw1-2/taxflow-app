import { createCipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

vi.stubEnv("TAXFLOW_NO_AUTOSTART", "1");
const { closeOcr, PasswordError, readDocument } = await import("../../../../services/api/src/read");
const { unlockWorkbook } = await import("../../../../services/api/src/unlock");
afterAll(async () => { await closeOcr(); vi.unstubAllEnvs(); });

const rows = [["카드이용내역"], ["이용일", "가맹점", "이용금액"], ["2025-09-03", "한빛문구", "33000"]];
const plain = () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "내역");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const sha = (...parts: Uint8Array[]) => parts.reduce((h, p) => h.update(p), createHash("sha512")).digest();
const int32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const seal = (key: Buffer, iv: Buffer, data: Buffer) => {
  const cipher = createCipheriv("aes-256-cbc", key, iv.subarray(0, 16)).setAutoPadding(false);
  return Buffer.concat([cipher.update(Buffer.concat([data, Buffer.alloc((16 - data.length % 16) % 16)])), cipher.final()]);
};
/** 엑셀 2010 이후가 저장하는 모양. LibreOffice 24.2에서도 같은 암호로 열리는 것을 확인했다. */
function lock(data: Buffer, password: string) {
  const [salt, dataSalt, key, verifier] = [randomBytes(16), randomBytes(16), randomBytes(32), randomBytes(16)];
  let digest = sha(salt, Buffer.from(password, "utf16le"));
  for (let i = 0; i < 100_000; i += 1) digest = sha(int32(i), digest);
  const under = (purpose: string, value: Buffer) => seal(sha(digest, Buffer.from(purpose, "hex")).subarray(0, 32), salt, value).toString("base64");
  const body = [Buffer.concat([int32(data.length), int32(0)])];
  for (let at = 0, n = 0; at < data.length; at += 4096, n += 1) body.push(seal(key, sha(dataSalt, int32(n)), data.subarray(at, at + 4096)));
  const packed = Buffer.concat(body);
  const mac = randomBytes(64);
  const signed = (purpose: string, value: Buffer) => seal(key, sha(dataSalt, Buffer.from(purpose, "hex")), value).toString("base64");
  const shape = 'saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512"';
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><keyData ${shape} saltValue="${dataSalt.toString("base64")}"/><dataIntegrity encryptedHmacKey="${signed("5fb2ad010cb9e1f6", mac)}" encryptedHmacValue="${signed("a0677f02b22c8433", createHmac("sha512", mac).update(packed).digest())}"/><keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="100000" ${shape} saltValue="${salt.toString("base64")}" encryptedVerifierHashInput="${under("fea7d2763b4b9e79", verifier)}" encryptedVerifierHashValue="${under("d7aa0f6d3061344e", sha(verifier))}" encryptedKeyValue="${under("146e0be7abacd0d6", key)}"/></keyEncryptor></keyEncryptors></encryption>`;
  const box = XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(box, "/EncryptionInfo", Buffer.concat([Buffer.from([4, 0, 4, 0, 0x40, 0, 0, 0]), Buffer.from(xml)]));
  XLSX.CFB.utils.cfb_add(box, "/EncryptedPackage", packed);
  return Buffer.from(XLSX.CFB.write(box, { type: "buffer" }) as Buffer);
}

it("암호를 건 xlsx는 맞는 암호로만 열고, 처음 내용과 한 바이트도 다르지 않다", async () => {
  const source = plain();
  const locked = lock(source, "900131");
  expect(unlockWorkbook(locked, ["19900131"])).toBeNull();
  expect(unlockWorkbook(locked, ["19900131", "900131"])!.equals(source)).toBe(true);
  await expect(readDocument(locked, "급여.xlsx", { passwords: ["1"] })).rejects.toBeInstanceOf(PasswordError);
  expect(await readDocument(locked, "급여.xlsx", { passwords: ["900131"] })).toMatchObject({ kind: "table", sheets: [rows.map(row => [...row, "", ""].slice(0, 3))] });
});

it("LibreOffice가 엑셀 2007 방식으로 잠근 파일도 연다", async () => {
  const locked = readFileSync(path.join(import.meta.dirname, "fixtures/locked-900131.xlsx"));
  await expect(readDocument(locked, "카드.xlsx", {})).rejects.toBeInstanceOf(PasswordError);
  const read = await readDocument(locked, "카드.xlsx", { passwords: ["900131"] });
  expect(JSON.stringify(read)).toContain("한빛문구");
});

it("암호 엑셀의 길이·무결성·매개변수가 손상되면 표를 반환하지 않는다", () => {
  const source = lock(plain(),"sample");
  for (const test of ["length","content","parameters"]) {
    const box = XLSX.CFB.read(source,{type:"buffer"});
    const stream = XLSX.CFB.find(box,test === "parameters" ? "/EncryptionInfo" : "/EncryptedPackage")!;
    const data = Buffer.from(stream.content);
    if (test==="length") data.writeUInt32LE(1,4);
    if (test==="content") data[88] ^= 1;
    if (test==="parameters") data.write("15",data.indexOf('blockSize="16"')+11);
    stream.content = data;
    const changed = Buffer.from(XLSX.CFB.write(box,{type:"buffer"}) as Buffer);
    expect.soft(()=>unlockWorkbook(changed,["sample"]),test).toThrow(/invalid workbook/);
  }
});

it("암호를 푼 뒤에도 ZIP 목록·검사값·압축 한도와 다음 파일 격리 유지", async () => {
  for (const test of ["counts","crc","size"]) {
    const source = plain();
    const end = source.lastIndexOf(Buffer.from("504b0506","hex"));
    const central = source.readUInt32LE(end+16);
    if (test==="counts") source.writeUInt16LE(1,end+8);
    if (test==="crc") source[central+16] ^= 1;
    if (test==="size") source.writeUInt32LE(68*1024*1024,central+24);
    await expect.soft(readDocument(lock(source,"sample"),"합성.xlsx",{passwords:["sample"]}),test).rejects.toThrow(/압축/);
  }
  const locked = lock(plain(),"sample");
  await expect(readDocument(locked,"합성.xlsx",{passwords:["sample"],timeoutMs:1})).rejects.toThrow(/시간/);
  expect((await readDocument(plain(),"합성.xlsx")).kind).toBe("table");
},15000);
