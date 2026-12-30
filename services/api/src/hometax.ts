import { type KeyObject, constants, createCipheriv, createPublicKey, publicEncrypt, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Book, isBizNo, periodRange } from "@taxflow/tax-core";
import { DATA_DIR } from "./store";

/**
 * 홈택스 내역 가져오기. 국세청의 공개 API가 없어 중계 서비스 틸코(tilko.net)를 쓴다.
 * 내 컴퓨터에서 켠 앱에서만 되고, 사용자가 발급받은 키가 있어야 한다.
 * 규격: https://tilko.net/Help/Api/POST-api-apiVersion-HometaxSimpleAuth-SimpleAuthRequest 와 UTECRCB005·013·023 (2026-12-30 확인)
 */
export class HometaxError extends Error {}

/** 간편인증 앱. 숫자는 틸코의 PrivateAuthType이다. */
export const PROVIDERS = { kakao: "0", payco: "1", kb: "2", samsung: "3", pass: "4", shinhan: "5", naver: "6" } as const;
export type Provider = keyof typeof PROVIDERS;
export interface Person { provider: Provider; name: string; birth: string; phone: string }

const HOST = process.env.TAXFLOW_TILKO_URL ?? "https://api.tilko.net";
const KEY_FILE = path.join(DATA_DIR, "hometax.json");
/** 인증 앱에서 승인한 뒤 이 시간이 지나면 다시 요청한다. */
const SESSION_MS = 10 * 60_000;

// 키는 이 파일에만 둔다. 화면, 장부, 백업, 기록에는 넣지 않는다.
let apiKey = "";
export const hometaxReady = () => apiKey !== "";
export async function loadKey() {
  const saved = await readFile(KEY_FILE, "utf8").then(raw => JSON.parse(raw) as { key?: unknown }).catch(() => null);
  apiKey = typeof saved?.key === "string" ? saved.key : "";
}
export async function saveKey(key: string) {
  await publicKeyOf(key);
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const draft = `${KEY_FILE}.${randomBytes(4).toString("hex")}`;
  await writeFile(draft, JSON.stringify({ key }), { mode: 0o600 });
  await rename(draft, KEY_FILE);
  apiKey = key;
}
export async function forgetKey() {
  await rm(KEY_FILE, { force: true });
  apiKey = "";
  session = null;
}

type Json = Record<string, unknown>;
async function call(url: string, init?: RequestInit): Promise<Json> {
  let response: Response;
  try {
    response = await fetch(HOST + url, { ...init, redirect: "error", signal: AbortSignal.timeout(60_000) });
  } catch {
    // 주소에 키가 들어 있으므로 원래 오류를 그대로 남기지 않는다.
    throw new HometaxError("홈택스 연결 서비스에 닿지 못했어요. 인터넷을 확인하고 다시 해 주세요.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object") throw new HometaxError("홈택스 연결 서비스가 답하지 않아요. 잠시 뒤 다시 해 주세요.");
  return body as Json;
}

let known: { key: string; lock: KeyObject } | null = null;
async function publicKeyOf(key: string) {
  if (known?.key === key) return known.lock;
  const { PublicKey } = await call(`/api/Auth/GetPublicKey?APIkey=${encodeURIComponent(key)}`);
  try {
    const lock = createPublicKey({ key: Buffer.from(String(PublicKey ?? ""), "base64"), format: "der", type: "spki" });
    known = { key, lock };
    return lock;
  } catch {
    throw new HometaxError("틸코 API 키가 맞지 않아요. 복사한 키를 확인해 주세요.");
  }
}

const said = (body: Json) => [body.TargetMessage, body.Message].map(v => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) : "").find(Boolean) ?? "";
const failed = (body: Json) => Number(body.ErrorCode ?? 0) !== 0 || body.Status === "Error";

/** 개인정보는 요청마다 새로 만든 AES 키로 잠그고, 그 키는 틸코의 공개키로 잠근다. */
async function post(url: string, secret: Record<string, string>, plain: Record<string, string>) {
  if (!apiKey) throw new HometaxError("먼저 틸코 API 키를 넣어 주세요.");
  const lock = await publicKeyOf(apiKey);
  const aes = randomBytes(16);
  const seal = (value: string) => {
    const cipher = createCipheriv("aes-128-cbc", aes, Buffer.alloc(16));
    return Buffer.concat([cipher.update(value, "utf8"), cipher.final()]).toString("base64");
  };
  const body = { ...plain, ...Object.fromEntries(Object.entries(secret).map(([name, value]) => [name, seal(value)])) };
  return call(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "API-KEY": apiKey,
      "ENC-KEY": publicEncrypt({ key: lock, padding: constants.RSA_PKCS1_PADDING }, aes).toString("base64") },
    body: JSON.stringify(body),
  });
}

interface Session { person: Person; token: Record<string, string>; bizNo: string; until: number; done: Map<string, HometaxFile> }
let session: Session | null = null;
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const identity = ({ name, birth, phone }: Person) => ({ UserName: name, BirthDate: digits(birth), UserCellphoneNumber: digits(phone) });

/** 휴대폰으로 간편인증 승인 요청을 보낸다. */
export async function requestApproval(person: Person, bizNo: string) {
  if (!isBizNo(bizNo)) throw new HometaxError("사업자등록번호를 먼저 채워 주세요. 등록증을 올리면 자동으로 채워져요.");
  session = null;
  const body = await post("/api/v2.0/HometaxSimpleAuth/SimpleAuthRequest", identity(person), { PrivateAuthType: PROVIDERS[person.provider] });
  const data = (body.ResultData ?? body.Result) as Json | null;
  const token = Object.fromEntries(["CxId", "ReqTxId", "Token", "TxId"].map(name => [name, typeof data?.[name] === "string" ? data[name] : ""]));
  if (failed(body) || (!token.CxId && !token.TxId)) {
    throw new HometaxError(`인증 요청을 보내지 못했어요. ${said(body) || "이름·생년월일·휴대폰 번호를 확인해 주세요."}`);
  }
  session = { person, token, bizNo: digits(bizNo), until: Date.now() + SESSION_MS, done: new Map() };
}

type Row = (string | number)[];
interface Kind { id: string; title: string; url: string; head: string[]; row(source: Json): Row }
const value = (cell: unknown): string | number => typeof cell === "number" ? cell : typeof cell === "string" ? cell.trim() : "";
/** 거래일. 시각까지 붙여 온 값은 날짜만 쓴다. */
const day = (...cells: unknown[]) => cells.map(c => digits(c).slice(0, 8)).find(d => /^20\d{6}$/.test(d)) ?? "";
/** 카드번호는 앞뒤 네 자리만 남긴다. 암호화된 채로 온 값은 쓰지 않는다. */
function cardNo(cell: unknown) {
  const text = String(cell ?? "").replace(/[\s-]/g, "");
  if (!/^[\d*]{8,19}$/.test(text)) return "";
  return `${text.slice(0, 4)}-****-****-${text.slice(-4)}`;
}
const storeNo = (cell: unknown) => isBizNo(digits(cell)) ? digits(cell) : "";

// 열 이름은 홈택스에서 받는 엑셀과 같다. 그래서 직접 올린 파일과 같은 규칙으로 읽고 겹친 거래를 한 번만 센다.
const KINDS: Kind[] = [
  { id: "card", title: "사업용 신용카드 사용내역", url: "/api/v1.0/hometaxsimpleauth/UTECRCB023",
    head: ["승인일자", "카드사", "카드번호", "가맹점사업자번호", "가맹점명", "공급가액", "세액", "봉사료", "합계", "업종", "공제여부결정"],
    row: r => [day(r.aprvDt, r.trsDt), value(r.crcmClNm), cardNo(r.busnCrdCardNoEncCntn), storeNo(r.mrntTxprDscmNoEncCntn), value(r.mrntTxprNm),
      value(r.splCft), value(r.vaTxamt), value(r.tip), value(r.totaTrsAmt), value(r.tfbNm), value(r.ddcYnNm) || value(r.vatDdcClNm)] },
  { id: "cash-in", title: "현금영수증 매입내역", url: "/api/v1.0/hometaxsimpleauth/UTECRCB005",
    head: ["매입일자", "가맹점사업자번호", "가맹점명", "공급가액", "부가세", "봉사료", "매입금액", "승인번호", "거래구분", "업종", "공제여부"],
    row: r => [day(r.trsDt, r.trsDtTime), storeNo(r.mrntTxprDscmNoEncCntn), value(r.mrntTxprNm), value(r.splCft), value(r.vaTxamt), value(r.tip),
      value(r.totaTrsAmt), value(r.aprvNo), value(r.trsClNm), value(r.tfbNm), value(r.prhTxamtDdcClNm) || (r.prhTxamtDdcYn === "N" ? "불공제" : "")] },
  { id: "cash-out", title: "현금영수증 매출내역", url: "/api/v1.0/hometaxsimpleauth/UTECRCB013",
    head: ["매출일자", "공급가액", "부가세", "봉사료", "총금액", "승인번호", "거래구분", "발급용도", "비고"],
    row: r => [day(r.trsDt, r.trsDtm), value(r.splCft), value(r.vaTxamt), value(r.tip), value(r.totaTrsAmt), value(r.aprvNo),
      value(r.trsClNm), value(r.cshptUsgClNm), value(r.cshptTrsTypeNm)] },
];

/** 신고할 기간을 분기로 나눈다. 틸코의 기본 조회 기간이 90일이라 한 번에 한 분기만 묻는다. */
export function quarters(book: Book, today: string) {
  const { year, half } = book.period;
  const { start, end } = book.profile.taxpayer === "general" ? periodRange({ year, half }) : { start: `${year}-01-01`, end: `${year}-12-31` };
  return [["01-01", "03-31"], ["04-01", "06-30"], ["07-01", "09-30"], ["10-01", "12-31"]].flatMap(([from, to], i) => {
    const first = [`${year}-${from}`, book.profile.openDate].sort().at(-1)!;
    const last = [`${year}-${to}`, today].sort()[0]!;
    return `${year}-${from}` < start || `${year}-${to}` > end || first > last ? [] : [{ name: `${year}년 ${i + 1}분기`, first, last }];
  });
}

const cell = (item: string | number) => `"${String(item).replace(/[\r\n]+/g, " ").replaceAll('"', '""')}"`;
export interface HometaxFile { name: string; count: number; buffer?: Buffer; message?: string }

function toFile(kind: Kind, quarter: string, rows: Json[]): HometaxFile {
  const name = `홈택스 ${kind.title} ${quarter}.csv`;
  if (!rows.length) return { name, count: 0 };
  const lines = rows.map(kind.row);
  const total = kind.head.findIndex(title => /^(합계|매입금액|총금액)$/.test(title));
  // 규격이 바뀌면 비슷한 값을 짐작하지 않는다.
  if (lines.some(line => line[0] === "" || line[total] === "")) return { name, count: 0, message: "홈택스 자료의 모양이 바뀌어 넣지 않았어요. 엑셀로 받아 올려 주세요." };
  // 순서만 달라진 같은 자료를 새 파일로 보지 않는다.
  const text = [kind.head, ...lines].map(line => line.map(cell).join(","));
  return { name, count: rows.length, buffer: Buffer.from(`\uFEFF${[text[0], ...text.slice(1).sort()].join("\r\n")}\r\n`) };
}

let busy = false;
/** 승인된 인증으로 내역을 받아 온다. 중간에 끊기면 받은 것은 두고 다음에 이어서 받는다. */
export async function fetchFiles(book: Book, today: string): Promise<HometaxFile[]> {
  if (busy) throw new HometaxError("지금 가져오는 중이에요.");
  if (!session || session.until < Date.now()) {
    session = null;
    throw new HometaxError("인증 시간이 지났어요. 인증을 다시 요청해 주세요.");
  }
  const { person, token, bizNo, done } = session;
  if (bizNo !== digits(book.profile.bizNo)) throw new HometaxError("사업자등록번호가 바뀌었어요. 인증을 다시 요청해 주세요.");
  busy = true;
  try {
    const files: HometaxFile[] = [];
    for (const quarter of quarters(book, today)) {
      for (const kind of KINDS) {
        const id = `${kind.id}/${quarter.name}`;
        const received = done.get(id);
        if (received) { files.push(received); continue; }
        const name = `홈택스 ${kind.title} ${quarter.name}.csv`;
        let body: Json;
        try {
          body = await post(kind.url, { BusinessNumber: bizNo, ...identity(person) },
            { ...token, PrivateAuthType: PROVIDERS[person.provider], StartDate: digits(quarter.first), EndDate: digits(quarter.last) });
        } catch (error) {
          if (!done.size) throw error;
          files.push({ name, count: 0, message: (error as Error).message });
          continue;
        }
        const message = said(body);
        const empty = /(내역|자료|데이터|결과)[^.]*(없|존재하지)/.test(message);
        if ((failed(body) && !empty) || (!Array.isArray(body.Result) && !empty)) {
          // 첫 조회부터 막히면 아직 휴대폰에서 승인하지 않은 경우가 가장 많다.
          if (!done.size) throw new HometaxError(`아직 가져오지 못했어요. 휴대폰에서 승인했는지 확인해 주세요.${message ? ` (${message})` : ""}`);
          files.push({ name, count: 0, message: message || "이 내역은 받지 못했어요." });
          continue;
        }
        const file = toFile(kind, quarter.name, Array.isArray(body.Result) ? body.Result as Json[] : []);
        done.set(id, file);
        files.push(file);
      }
    }
    return files;
  } finally { busy = false; }
}
