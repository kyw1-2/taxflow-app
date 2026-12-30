import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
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
/** 브라우저는 파일을 다 받은 뒤에 출처를 적는다. 출처가 없다고 보기 전에 잠깐 기다린다. */
const SETTLE_MS = 3_000;

let folder = process.env.TAXFLOW_DOWNLOADS ?? path.join(homedir(), "Downloads");
let on = false;
let since = 0;
let busy = false;
const handled = new Set<string>();
/** 암호를 물어보는 중인 파일과, 그 파일을 넣을 장부 */
const locked = new Map<string, Mode>();

export const hometaxView = () => ({ on, folder });

/** 앱을 다시 켜도 이어 받는다. 꺼져 있던 동안의 파일은 짐작해서 넣지 않는다. */
export async function loadHometax() {
  const saved = await readFile(SETTING, "utf8").then(raw => JSON.parse(raw) as { on?: unknown; folder?: unknown }).catch(() => null);
  if (typeof saved?.folder === "string") folder = saved.folder;
  on = saved?.on === true;
  since = Date.now();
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
  await writeFile(`${SETTING}.tmp`, JSON.stringify({ on: next.on, folder: dir }), { mode: 0o600 });
  await rename(`${SETTING}.tmp`, SETTING);
  const start = Date.now() - LOOKBACK_MS;
  since = on && dir === folder ? Math.min(since, start) : start;
  // 화면을 새로 열었을 수 있으니 켤 때마다 암호를 다시 묻는다.
  if (next.on) for (const id of locked.keys()) handled.delete(id);
  locked.clear();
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
const bank = /(^|\.)(?:(?:nonghyup|kakaobank|kbanknow|tossbank)\.com|(?:ibk|citibank)\.co\.kr)$/;
type Source = "hometax" | "card" | "seller";

export function sourceOf([url, ref]: string[], file: string): Source | null {
  // Firefox 등에서 다운로드 주소가 없을 때만 참조 주소를 쓴다.
  const first = !url || url === "about:internet" ? ref : url;
  if (!first || !/^(?:blob:)?https?:\/\//i.test(first)) return null;
  try {
    const parsed = new URL(first.replace(/^blob:/i, ""));
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname;
    if (host === "hometax.go.kr" || host.endsWith(".hometax.go.kr")) return "hometax";
    if (!/\.(xlsx?|csv)$/i.test(file)) return null;
    if (sellers.has(host)) return "seller";
    if (card.test(host) || (bank.test(host) && file.normalize("NFC").includes("카드"))) return "card";
  } catch { /* 주소 형식이 아닌 메타데이터 */ }
  return null;
}

export interface Received { id: string; name: string; buffer: Buffer; at: number; source: Source }
/** 새로 내려받은 파일을 한 번씩만 돌려준다. */
export async function receive(mode: Mode, retryLocked: boolean): Promise<Received[]> {
  if (!on || busy) return [];
  busy = true;
  try {
    const names = (await list(folder)).filter(name => KINDS.test(name) && !name.startsWith("."));
    const found: Received[] = [];
    for (const name of names) {
      const file = path.join(folder, name);
      const info = await lstat(file).catch(() => null);
      if (!info?.isFile() || !info.size || info.size > FILE_BYTES) continue;
      const at = info.birthtimeMs || info.ctimeMs;
      const id = `${name}/${at}/${info.size}`;
      const again = retryLocked && locked.get(id) === mode;
      if (!again && (at < since || handled.has(id))) continue;
      let source: Source | null = again ? "hometax" : null; // 암호를 물은 파일은 이미 고른 것이다.
      if (!again) {
        // 주소가 아닌 표식(about:internet, data:)은 출처를 모르는 것과 같다.
        const origin = await originOf(file);
        if (!origin.length && Date.now() - info.ctimeMs < SETTLE_MS) continue;
        source = sourceOf(origin, name);
      }
      if (!source) { handled.add(id); continue; }
      const buffer = await readFile(file).catch(() => null);
      if (!buffer || buffer.length !== info.size) continue; // 아직 쓰는 중이다.
      handled.add(id);
      locked.delete(id);
      found.push({ id, name, buffer, at, source });
    }
    return found.sort((a, b) => a.at - b.at);
  } finally { busy = false; }
}

/** 암호가 필요한 파일은 암호를 받아 다시 읽는다. */
export const keepLocked = ({ id }: Received, mode: Mode) => { locked.set(id, mode); };
