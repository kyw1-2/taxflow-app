import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { FILE_BYTES } from "./archive";
import { DATA_DIR, type Mode } from "./store";

/**
 * 홈택스·카드사에서 받기. 사용자가 로그인한 화면에서 엑셀이나 PDF로 내려받으면, 다운로드 폴더에 생긴 그 파일을 읽는다.
 * 그 사이트에 접속하거나 로그인 정보를 다루지 않는다. 파일은 읽기만 하고 옮기거나 지우지 않는다.
 */
export class HometaxError extends Error {}

const SETTING = path.join(DATA_DIR, "hometax.json");
const KINDS = /\.(xlsx?|csv|pdf|zip)$/i;
/** 버튼을 누르기 직전에 받아 둔 파일도 함께 넣는다. */
const LOOKBACK_MS = 10 * 60_000;
const SETTLE_MS = 1_200;
/** 브라우저는 파일을 다 받은 뒤에 출처를 적는다. 출처가 없다고 보기 전에 잠깐 기다린다. */
const ORIGIN_MS = 3_000;

let folder = process.env.TAXFLOW_DOWNLOADS ?? path.join(homedir(), "Downloads");
let on = false;
let since = 0;
// 폴더 교체와 암호 재시도도 한 줄로 세운다. 장부 저장 대기열과 독립적이다.
let tail = Promise.resolve();
export function downloadTask<T>(task: () => Promise<T>) {
  const result = tail.then(task);
  tail = result.then(() => undefined, () => undefined);
  return result;
}
const handled = new Set<string>();
// 최근 처리한 버전만 기억한다. 설정에는 다운로드 이름·주소·장부 내용·암호를 쓰지 않는다.
const recent = new Map<string, number>();
const fingerprint = (id: string) => createHash("sha256").update(id).digest("hex");
async function saveSetting(enabled: boolean, dir: string) {
  const now = Date.now();
  for (const [key, until] of recent) if (until <= now) recent.delete(key);
  const content = JSON.stringify({ on: enabled, folder: dir, recent: Object.fromEntries(recent) });
  await writeFile(SETTING + ".tmp", content, { mode: 0o600, flush: true });
  await rename(SETTING + ".tmp", SETTING);
}
/** 암호를 물어보는 중인 파일과, 그 파일을 넣을 장부 */
const locked = new Map<string, { mode: Mode; members: number[] }>();

export const hometaxView = () => ({ on, folder });

/** 앱을 다시 켜도 이어 받는다. 꺼져 있던 동안의 파일은 짐작해서 넣지 않는다. */
export async function loadHometax() {
  const saved = await readFile(SETTING, "utf8").then(raw => JSON.parse(raw) as { on?: unknown; folder?: unknown; recent?: Record<string, unknown> }).catch(() => null);
  if (typeof saved?.folder === "string") folder = saved.folder;
  on = saved?.on === true;
  since = Date.now();
  handled.clear();
  locked.clear();
  recent.clear();
  for (const [key, until] of Object.entries(saved?.recent ?? {})) {
    if (/^[a-f0-9]{64}$/.test(key) && typeof until === "number" && until > since) recent.set(key, until);
  }
}

async function list(dir: string) {
  try {
    return await readdir(dir);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "EPERM" || code === "EACCES") {
      throw new HometaxError(process.platform === "darwin"
        ? "다운로드 폴더를 볼 수 없어요. 시스템 설정 → 개인정보 보호 및 보안 → 파일 및 폴더에서 터미널의 다운로드 폴더를 켜 주세요."
        : "다운로드 폴더를 볼 권한이 없어요.");
    }
    throw new HometaxError("다운로드 폴더를 찾지 못했어요. 브라우저가 파일을 받는 폴더를 적어 주세요.");
  }
}

export async function setHometax(next: { on: boolean; folder?: string }) {
  const dir = next.folder ? path.resolve(next.folder.replace(/^~(?=[/\\]|$)/, homedir())) : folder;
  if (next.on) await list(dir);
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  await saveSetting(next.on, dir);
  const start = Date.now() - LOOKBACK_MS;
  since = on && dir === folder ? Math.min(since, start) : start;
  // 화면을 새로 열었을 수 있으니 켤 때마다 암호를 다시 묻는다.
  if (next.on) for (const id of locked.keys()) handled.delete(id);
  // 다른 장부의 대기 파일은 원래 장부에서만 다시 묻는다.
  ({ on } = next);
  folder = dir;
}

const run = promisify(execFile);
const limits = { timeout: 1500, maxBuffer: 128 * 1024 };
/** Zone.Identifier는 브라우저에 따라 UTF-8 또는 UTF-16LE로 기록된다. */
export function zoneUrls(bytes: Buffer): string[] {
  const lines = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf16le" : "utf8").split(/\r?\n/);
  let inside = false, host = "", ref = "";
  for (const line of lines) {
    if (line.trim().startsWith("[")) inside = /^\[ZoneTransfer\]$/i.test(line.trim());
    if (!inside) continue;
    const pair = /^(HostUrl|ReferrerUrl)=(.*)$/i.exec(line.trim());
    if (!pair) continue;
    if (pair[1]!.toLowerCase() === "hosturl") host = pair[2]!;
    else ref = pair[2]!;
  }
  return [host, ref];
}

async function originOf(file: string): Promise<string[]> {
  try {
    if (process.platform === "darwin") {
      const { stdout } = await run("/usr/bin/xattr", ["-px", "com.apple.metadata:kMDItemWhereFroms", file], limits);
      // Safari 등의 plist 문자열은 UTF-16일 수도 있다. 이진 바이트 안에서 주소를 찾지 않는다.
      const json = await new Promise<string>((resolve, reject) => {
        const child = execFile("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], limits,
          (error, out) => error ? reject(error) : resolve(out));
        child.stdin?.on("error", reject);
        child.stdin?.end(Buffer.from(stdout.replace(/\s/g, ""), "hex"));
      });
      const urls = JSON.parse(json);
      if (Array.isArray(urls) && urls.every(u => typeof u === "string")) return urls;
    }
    if (process.platform === "win32") {
      const zone = file + ":Zone.Identifier";
      if ((await lstat(zone)).size <= 64 * 1024) return zoneUrls(await readFile(zone));
    }
  } catch { /* 출처가 아직 없거나 읽을 수 없는 파일 */ }
  return [];
}

// 공식 판매자 화면만 허용한다. 지원 문서 및 일반 쇼핑 도메인은 제외한다.
const sellers = new Set(["self.baemin.com", "store.coupangeats.com", "sell.smartstore.naver.com", "app.tosspayments.com"]);
const card = /(^|\.)(?:(?:shinhancard|samsungcard|hyundaicard|kbcard|wooricard|bccard|card\.nonghyup)\.com|(?:lottecard|hanacard)\.co\.kr|cardsales\.or\.kr)$/;
const bank = /(^|\.)(?:(?:nonghyup|kakaobank|kbanknow|tossbank|kbstar|shinhan|wooribank|kebhana|kjbank|suhyup-bank|kfcc)\.com|(?:ibk|citibank|standardchartered|busanbank|knbank|imbank|jbbank|kfcc)\.co\.kr|epostbank\.go\.kr)$/;
type Source = "hometax" | "card" | "seller";

const web = (url?: string) => !!url && /^(?:blob:)?https?:\/\//i.test(url);
/** 시크릿 창처럼 주소가 전혀 남지 않은 파일은 이름으로 알 수 있을 때만 받는다. */
const NAMED = /홈택스|hometax|세금계산서|현금영수증|사업용\s*신용카드|연말정산\s*간소화/i;
const CARD_NAMED = /카드.*(?:이용|사용|승인|매출|매입)/;

export function sourceOf([url, ref]: string[], file: string): Source | null {
  const name = file.normalize("NFC");
  const sheet = /\.(xlsx?|csv)$/i.test(name);
  const blank = !url || url === "about:internet";
  if (blank && !web(ref)) return NAMED.test(name) ? "hometax" : sheet && CARD_NAMED.test(name) ? "card" : null;
  const of = (address?: string): Source | null => {
    if (!web(address)) return null;
    try {
      const parsed = new URL(address!.replace(/^blob:/i, ""));
      if (parsed.username || parsed.password) return null;
      const host = parsed.hostname;
      if (host === "hometax.go.kr" || host.endsWith(".hometax.go.kr")) return "hometax";
      if (!sheet) return null;
      if (sellers.has(host)) return "seller";
      if (card.test(host) || (bank.test(host) && /카드|거래\s*내역|입출금|통장/.test(name))) return "card";
    } catch { /* 주소 형식이 아닌 메타데이터 */ }
    return null;
  };
  // Firefox 등은 다운로드 주소 대신 참조 주소만 남긴다.
  const first = of(blank ? ref : url);
  if (first || blank) return first;
  // 앱과 카드사는 파일을 별도 저장소 주소로 내려주기도 한다. 이 둘은 거래 표인지 내용까지 확인하므로 누른 화면의 주소를 믿는다.
  const page = web(url) ? of(ref) : null;
  return page === "hometax" ? null : page;
}

export interface Received { id: string; name: string; buffer: Buffer; source: Source; byName?: boolean; retryMembers?: number[] }

function version(file: string, info: Stats) {
  return JSON.stringify([file, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.birthtimeMs]);
}

// 파일 이름이 그대로여도 다운로드 도중 교체되거나 길이가 달라지면 다음에 다시 본다.
async function readStable(file: string, id: string, size: number) {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (version(file, await handle.stat()) !== id) return;
    const buffer = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(buffer, offset, size - offset, offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }
    if (version(file, await handle.stat()) === id && version(file, await lstat(file)) === id) return buffer;
  } finally { await handle.close(); }
}

/** 한 번에 한 파일만 메모리에 둔다. 두 탭의 확인과 설정 변경은 downloadTask로 직렬화한다. */
export async function* receive(mode: Mode, retryLocked: boolean): AsyncGenerator<Received> {
  if (!on || (retryLocked && !locked.size)) return;
  const all = new Set(await list(folder));
  const names = [...all].filter(name => KINDS.test(name) && !name.startsWith(".") && !name.startsWith("~$") &&
    ![".part", ".download", ".crdownload"].some(ext => all.has(name + ext)));
  const candidates: { file: string; name: string; id: string; size: number; at: number; changed: number }[] = [];

  const active = new Set<string>();
  for (let i = 0; i < names.length; i += 32) {
    await Promise.all(names.slice(i, i + 32).map(async name => {
      const file = path.join(folder, name);
      const info = await lstat(file).catch(() => null);
      if (!info?.isFile() || !info.size || info.size > FILE_BYTES) return;
      const id = version(file, info);
      active.add(id);
      const waiting = locked.get(id);
      if (waiting && waiting.mode !== mode) return;
      const at = Math.max(info.birthtimeMs, info.mtimeMs);
      if (retryLocked ? !waiting : handled.has(id) || (!waiting && at < since)) return;
      if (Date.now() - info.mtimeMs < SETTLE_MS || (!waiting && recent.size && recent.has(fingerprint(id)))) return;
      candidates.push({ file, name, id, size: info.size, at, changed: info.ctimeMs });
    }));
  }
  for (const id of handled) if (!active.has(id)) handled.delete(id);
  // 전부의 출처를 읽느라 방금 내려받은 파일을 놓치지 않는다. 선택한 묶음은 시간 순으로 넣는다.
  const batch = candidates.sort((a,b) => a.at - b.at || a.name.localeCompare(b.name)).slice(-64);
  let processed = 0;
  for (const { file, name, id, size, changed } of batch) {
    const origin = await originOf(file);
    if (!origin.some(web) && Date.now() - changed < ORIGIN_MS) continue;
    const source = sourceOf(origin, name);
    if (!source) {
      // 출처가 늦게 기록되면 ctime이 바뀌어 다음 확인 대상이 된다.
      handled.add(id);
      continue;
    }
    if (source === "seller" && mode !== "business") continue;
    const buffer = await readStable(file, id, size).catch(() => undefined);
    if (!buffer) continue;
    const retryMembers = locked.get(id)?.members;
    locked.delete(id);
    yield { id, name, buffer, source, retryMembers, byName: !origin.some(web) };
    handled.add(id);
    if (!locked.has(id)) recent.set(fingerprint(id), Date.now() + LOOKBACK_MS);
    if (++processed >= 10) break;
  }
  if (processed) await saveSetting(on, folder);
}

/** 암호 문자열이나 파일 내용은 저장하지 않는다. */
export function keepLocked({ id, retryMembers }: Received, mode: Mode, rows: { reason?: string }[]) {
  const members = rows.flatMap((row, i) => row.reason === "password" ? [retryMembers?.[i] ?? i] : []);
  if (members.length) locked.set(id, { mode, members });
}
