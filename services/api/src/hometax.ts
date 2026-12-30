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
/** 브라우저가 파일에 남긴 내려받은 주소. 없으면 빈 글자. */
async function originOf(file: string) {
  if (process.platform === "darwin") {
    const hex = await run("/usr/bin/xattr", ["-px", "com.apple.metadata:kMDItemWhereFroms", file]).then(r => r.stdout, () => "");
    return Buffer.from(hex.replace(/\s/g, ""), "hex").toString("latin1");
  }
  if (process.platform === "win32") return readFile(`${file}:Zone.Identifier`, "utf8").then(zone => /^(Host|Referrer)Url=/m.test(zone) ? zone : "", () => "");
  return "";
}
const from = (hosts: string) => new RegExp(`https?://(?:[a-z0-9-]+\\.)*(?:${hosts})(?![a-z0-9.-])`);
const HOMETAX = from("hometax\\.go\\.kr");
/** 카드사와 여신금융협회(가맹점 카드 매출). 홈택스에 등록하지 않은 카드는 여기서만 받을 수 있다. */
const CARD = from("(?:shinhancard|samsungcard|hyundaicard|kbcard|wooricard|bccard|card\\.nonghyup)\\.com|(?:lottecard|hanacard)\\.co\\.kr|cardsales\\.or\\.kr");
/** 카드도 내는 은행. 통장 내역과 섞이지 않게 이름에 카드가 있을 때만 받는다. */
const BANK = from("(?:nonghyup|kakaobank|kbanknow|tossbank)\\.com|(?:ibk|citibank)\\.co\\.kr");
/** 시크릿 창은 출처를 남기지 않는다. 그때는 이름으로 알 수 있을 때만 받는다. */
const NAMED = /홈택스|hometax|세금계산서|현금영수증|사업용\s*신용카드|연말정산\s*간소화/i;
const CARD_NAMED = /카드.*(?:이용|사용|승인|매출|매입)/;

/** hometax는 그대로 넣고, card는 거래 내역이 읽히는 표만 넣는다. */
type Source = "hometax" | "card";
function sourceOf(origin: string, file: string): Source | null {
  const name = file.normalize("NFC");
  const sheet = /\.(xlsx?|csv)$/i.test(name);
  if (origin ? HOMETAX.test(origin) : NAMED.test(name)) return "hometax";
  if (!sheet) return null;
  return (origin ? CARD.test(origin) || (BANK.test(origin) && name.includes("카드")) : CARD_NAMED.test(name)) ? "card" : null;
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
        const origin = await originOf(file).then(from => /https?:\/\//.test(from) ? from : "");
        if (!origin && Date.now() - info.ctimeMs < SETTLE_MS) continue;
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
