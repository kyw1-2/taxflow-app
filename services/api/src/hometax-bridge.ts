import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { DATA_DIR, todayKst } from "./store";

/**
 * 홈택스 전용 크롬 창을 열고, 사용자가 로그인하면 파일변환신고 화면에 전자신고 파일을 골라 넣는다.
 *
 * 창은 포트가 아니라 이 프로그램과만 이어진 관(--remote-debugging-pipe)으로 다룬다. 그래서 다른 프로그램이나
 * 웹페이지가 로그인된 창을 조작할 수 없다. 홈택스 주소에서만 움직이고, 쿠키·비밀번호·인증서를 읽지 않으며,
 * 로그인·검증·제출은 누르지 않는다.
 */
export class BridgeError extends Error {
  /** detail은 기록에만 남긴다. 장부나 로그인 내용이 아니라 크롬이 준 짧은 까닭이다. */
  constructor(message: string, readonly detail = message) { super(message); }
}

/** 세금마다 다른 화면 이름. 공개 메뉴에서 확인한 글자(빈칸 없음)만 쓴다. */
export interface Tax {
  name: string; others: string;
  /** 신고 화면의 제목 */
  title: string;
  /** 전체메뉴 → 세금신고 다음에 누를 링크 */
  link: string;
  /** 파일변환신고 단추가 든 접힌 칸. 같은 이름의 단추가 다른 칸에도 있을 때만 쓴다. */
  section?: string;
}
const VAT: Tax = { name: "부가가치세", others: "(종합소득세|법인세|원천세|양도소득세)", title: "부가가치세신고>부가가치세과세신고", link: "부가가치세과세신고(일반·간이·대리납부)" };
// 처음 보이는 [파일 변환신고]는 중간예납용이다. 확정신고와 기한후신고는 접힌 '일반 신고' 안의 것만 쓴다.
export const INCOME: Tax = { name: "종합소득세", others: "(부가가치세|법인세|원천세|양도소득세)", title: "종합소득세신고>종합소득세신고(모두채움",
  link: "종합소득세신고(모두채움∙일반∙근로∙분리과세∙종교인포함및중간예납∙토지등매매차익)", section: "일반신고" };
export interface Site { home: string; filing: string; host: string; tax?: Tax }
export const HOMETAX_INCOME: Site = {
  home: "https://hometax.go.kr", host: "hometax.go.kr", tax: INCOME,
  filing: "https://hometax.go.kr/websquare/websquare.html?w2xPath=/ui/pp/index_pp.xml&tmIdx=41&tm2lIdx=4103000000&tm3lIdx=4103150000",
};
const HOMETAX: Site = {
  home: "https://hometax.go.kr",
// 국세청 공개 메뉴에 있는 부가가치세 과세신고 화면. 이 안에 [파일 변환신고(회계프로그램)]가 있다.
  filing: "https://hometax.go.kr/websquare/websquare.html?w2xPath=/ui/rn/z/UTERNAAZ0Z11.xml&itrfCd=41&scrnKnd=1&bsafClCd=004&cvaKndCd=ZZZZZ&trnsGdncPopYN=N&tabIdx=1",
  host: "hometax.go.kr",
};
const PROFILE = path.join(DATA_DIR, "hometax-browser");
const WAIT_MS = 15 * 60_000;
export type UploadStep = "idle" | "login" | "menu" | "attached" | "closed" | "late";

function chromePath(): string | null {
  const windows = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter((root): root is string => !!root);
  const candidates = process.env.TAXFLOW_CHROME_PATH ? [process.env.TAXFLOW_CHROME_PATH]
    : process.platform === "darwin" ? ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"].map(name => `/Applications/${name}.app/Contents/MacOS/${name}`)
    : process.platform === "win32" ? windows.flatMap(root => [path.join(root, "Google/Chrome/Application/chrome.exe"), path.join(root, "Microsoft/Edge/Application/msedge.exe")])
    : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"].map(name => `/usr/bin/${name}`);
  return candidates.find(file => existsSync(file)) ?? null;
}

type Json = Record<string, any>;

/** 크롬과 관으로 주고받는다. 메시지 하나는 JSON 하나이고 0 바이트로 끝난다. */
class Chrome {
  private next = 1;
  private readonly waiting = new Map<number, { method: string; resolve: (value: Json) => void; reject: (error: Error) => void }>();
  private readonly input: Writable;
  closed = false;

  constructor(readonly child: ChildProcess) {
    this.input = child.stdio[3] as Writable;
    const output = child.stdio[4] as Readable;
    let chunks: Buffer[] = [];
    output.on("data", (chunk: Buffer) => {
      let from = 0;
      for (let at = chunk.indexOf(0); at >= 0; at = chunk.indexOf(0, from)) {
        this.receive(Buffer.concat([...chunks, chunk.subarray(from, at)]).toString("utf8"));
        chunks = [];
        from = at + 1;
      }
      if (from < chunk.length) chunks.push(chunk.subarray(from));
    });
    const end = () => {
      this.closed = true;
      for (const { reject } of this.waiting.values()) reject(new BridgeError("홈택스 창이 닫혔어요."));
      this.waiting.clear();
    };
    this.input.on("error", end);
    output.on("error", end);
    output.on("close", end);
    child.on("error", end);
    child.on("exit", end);
  }

  private receive(text: string) {
    const message = JSON.parse(text) as Json;
    const waiting = this.waiting.get(message.id);
    if (!waiting) return;
    this.waiting.delete(message.id);
    if (message.error) {
      // 브라우저의 오류 원문에는 사용자의 파일 경로나 입력값이 들어갈 수 있다.
      const { code, message: reason } = message.error;
      // 영어 낱말뿐인 문구("Cannot find context with specified id")는 까닭을 찾는 데 쓰이므로 남긴다.
      const detail = /^[A-Za-z][A-Za-z ,.'()-]{0,160}$/.test(String(reason)) ? reason
        : Number.isSafeInteger(code) ? `오류 코드 ${code}` : "브라우저 오류";
      waiting.reject(new BridgeError("홈택스 창이 응답하지 않아요.", `${waiting.method}: ${detail}`));
    } else waiting.resolve(message.result);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    if (this.closed) return Promise.reject(new BridgeError("홈택스 창이 닫혔어요."));
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new BridgeError("홈택스 창이 응답하지 않아요.", `${method}: 15초 동안 답이 없음`)); }, 15_000);
      this.waiting.set(id, {
        method,
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      this.input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }
}

let chrome: Chrome | null = null;
let run = 0;
let step: UploadStep = "idle";
export const uploadStep = () => chrome?.closed && step !== "idle" ? "closed" : step;

/** 화면이 바뀌는 순간에는 한두 번 읽지 못한다. 잇달아 다섯 번, 또는 두 번 넘게 20초 동안 못 읽으면 막힌 것으로 본다. */
export function watchMisses(now: () => number = Date.now) {
  let count = 0, since = 0;
  const stuck = () => count >= 5 || (count > 1 && now() - since >= 20_000);
  return {
    stuck,
    read() { count = 0; },
    /** 못 읽은 것을 센다. 막힌 것으로 바뀌는 순간에만 true */
    miss() {
      const before = stuck();
      if (!count) since = now();
      count++;
      return !before && stuck();
    },
  };
}
const misses = watchMisses();
/** 홈택스 화면을 잇달아 읽지 못하고 있는지. 다시 읽히면 저절로 풀린다. */
export const uploadStuck = () => misses.stuck() && ["login", "menu"].includes(uploadStep());

const onSite = (url: string, site: Site) => {
  if (!URL.canParse(url)) return false;
  const { hostname, origin, protocol, username, password, port } = new URL(url);
  if (username || password || protocol !== new URL(site.home).protocol || port !== new URL(site.home).port) return false;
  return origin === new URL(site.home).origin || (new URL(site.home).protocol === "https:" && url.startsWith("https:") && hostname.endsWith(`.${site.host}`));
};

async function open(site: Site) {
  if (chrome && !chrome.closed) return chrome;
  const file = chromePath();
  if (!file) throw new BridgeError("크롬이나 엣지를 찾지 못했어요. 파일을 받아서 홈택스에 직접 올려 주세요.");
  await mkdir(PROFILE, { recursive: true, mode: 0o700 });
  const child = spawn(file, [
    `--user-data-dir=${PROFILE}`, "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--window-size=1280,980",
    ...(process.env.TAXFLOW_CHROME_HEADLESS === "1" ? ["--headless=new"] : []), site.home,
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  chrome = new Chrome(child);
  await chrome.send("Browser.getVersion").catch(() => { throw new BridgeError("홈택스 창을 열지 못했어요. 이미 열린 홈택스 창을 닫고 다시 눌러 주세요."); });
  return chrome;
}

interface Frame { session: string; context: number }
interface Flow { today: string; root: string; moved: boolean; portal: number; beforeClick?: Set<string>; mine: number }
interface Look { page: boolean; signedIn: boolean; expired: boolean; menu: boolean; own: boolean; other: boolean; verify: number; files: number; free: boolean }

// 화면마다 형식검증 단추와 첨부 칸을 센다. 고르는 일은 pick이 한다.
// 파일 칸은 숨겨져 있을 수 있다. 검증 단추는 보여야 하며 파일 선택 전 비활성일 수 있다.
const inspect = (action: "look" | "menu" | "file", ext: string, tax: Tax) => `(() => {
  const visible = e => e.getClientRects().length && getComputedStyle(e).visibility === "visible";
  for (let w = window; w !== w.top && w.frameElement; w = w.parent) if (!visible(w.frameElement)) return null;
  const compact = s => s.replace(/\\s+/g, "");
  const text = compact(document.body?.innerText ?? "");
  const expired = /로그인(이|시간이|시간|세션이)?(만료|필요)|세션(이)?만료|다시로그인|로그아웃되었/.test(text);
  const controls = [...document.querySelectorAll("a,button,input[type=button],[role=button],[role=tab]")].filter(visible);
  const label = e => compact(e.value || e.innerText || "");
  const section = ${JSON.stringify(tax.section ?? "")};
  const named = [...document.querySelectorAll("li")].filter(e => section && visible(e) && compact(e.textContent).startsWith(section));
  const inner = named.filter(e => !named.some(o => o !== e && e.contains(o)));
  const scope = section ? inner.length === 1 ? inner[0] : null : document;
  const folded = section && scope ? controls.filter(e => scope.contains(e) && (e.title === "펼치기" || label(e) === "펼치기")) : [];
  const menus = controls.filter(e => scope?.contains(e) && /^파일변환신고(\\(회계프로그램\\)|회계프로그램)?$/.test(label(e)) && !e.matches(":disabled"));
  const buttons = controls.filter(e => /^(파일)?형식검증(하기)?$/.test(label(e)));
  const files = [...document.querySelectorAll("input[type=file]:not(:disabled)")];
  const input = files[0];
  const title = compact(document.title), others = ${JSON.stringify(tax.others)};
  const other = new RegExp(others + "(전자)?(파일)?변환신고").test(text) || new RegExp(others + "신고").test(title);
  const accepts = !input?.accept || input.accept.split(",").some(a => [${JSON.stringify(ext)}, "*/*", "*.*", "application/octet-stream"].includes(a.trim().toLowerCase()));
  const free = files.length === 1 && accepts && !input.files.length;
  if ("${action}" === "file") return free ? input : null;
  if ("${action}" === "menu") {
    if (expired) return false;
    if (menus.length === 1) { menus[0].click(); return true; }
    if (!menus.length && folded.length === 1) folded[0].click();
    return false;
  }
  return { page: title.includes(${JSON.stringify(tax.title)}), signedIn: text.includes("로그아웃"), expired,
    menu: menus.length === 1 || (!menus.length && folded.length === 1), own: (text + title).includes(${JSON.stringify(tax.name)}), other, verify: buttons.length, files: files.length, free };
})()`;

/** 화면 안에서 난 오류는 답에 섞여 온다. 로그인 전 화면으로 잘못 보지 않게 오류로 돌린다. */
class PageError extends BridgeError {}
const answered = (reply: Json): Json => {
  if (reply.exceptionDetails) throw new PageError("홈택스 화면을 읽지 못했어요.", `화면 안 오류: ${String(reply.exceptionDetails.exception?.className ?? "알 수 없음")}`);
  return reply.result as Json;
};
const evaluate = async (browser: Chrome, frame: Frame, file: string, tax: Tax, action: "look" | "menu" | "file") =>
  answered(await browser.send("Runtime.evaluate", { contextId: frame.context, expression: inspect(action, path.extname(file).toLowerCase(), tax),
    returnByValue: action !== "file", userGesture: action === "menu" }, frame.session));

// 공개 과세신고 주소가 메인으로 돌아오는 경우. 전체메뉴에서 확인한 세 링크만 한 번씩 따라간다.
const portalLinks = (tax: Tax) => ["전체메뉴", "세금신고", tax.link];
async function followPortal(browser: Chrome, frame: Frame, link: string) {
  const expression = `(() => {
    if (document.title.trim() !== "국세청 홈택스 - 메인") return false;
    const links = [...document.querySelectorAll("a")].filter(e => e.getClientRects().length &&
      getComputedStyle(e).visibility === "visible" && e.innerText.replace(/\\s+/g, "") === ${JSON.stringify(link)});
    if (links.length !== 1) return false;
    links[0].click(); return true;
  })()`;
  return answered(await browser.send("Runtime.evaluate", { contextId: frame.context, expression, returnByValue: true, userGesture: true }, frame.session)).value === true;
}

interface Seen { frame: Frame; look: Look; root: boolean; tab: number; under: Seen | null }

/**
 * 파일을 넣을 화면 하나. 신고 메뉴에서 파일변환신고를 누른 다음에만 부른다.
 * 형식검증 단추와 첨부 칸이 같은 화면에 하나씩 있으면 그 칸이고, 첨부 칸만 안쪽 화면에 따로 있으면 그 안쪽 칸이다. 둘 이상이면 고르지 않는다.
 */
function pick(seen: Seen[]): Frame | null {
  const found: Seen[] = [];
  for (const page of seen) {
    const tab = seen.filter(s => s.tab === page.tab);
    if (page.look.verify !== 1 || page.look.other || (page.root && !tab.some(s => s.look.own))) continue;
    if (page.look.files) { found.push(page); continue; }
    const inside = tab.filter(s => { for (let up = s.under; up; up = up.under) if (up === page) return s.look.files > 0; return false; });
    found.push(...inside.length ? inside : []);
  }
  return found.length === 1 && found[0]!.look.free ? found[0]!.frame : null;
}

async function advance(browser: Chrome, site: Site, file: string, flow: Flow): Promise<UploadStep> {
  const tax = site.tax ?? VAT, links = portalLinks(tax);
  const targets: Json[] = (await browser.send("Target.getTargets")).targetInfos;
  const root = targets.find(t => t.targetId === flow.root);
  if (!root) return "closed";
  if (!onSite(root.url, site)) return "login";
  // 기존 탭은 사용자가 열어 둔 다른 신고일 수 있다. 메뉴를 누른 뒤 생긴 직계 팝업만 허용한다.
  const popups = targets.filter(t => t.type === "page" && t.openerId === flow.root &&
    flow.beforeClick && !flow.beforeClick.has(t.targetId) && onSite(t.url, site));
  const sessions: string[] = [];
  const seen: Seen[] = [];
  try {
    for (const [tab, target] of [root, ...popups].entries()) {
      const { sessionId: session } = await browser.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
      sessions.push(session);
      const { frameTree } = await browser.send("Page.getFrameTree", {}, session);
      const walk = async (node: Json, under: Seen | null): Promise<void> => {
        // 주소가 없는 안쪽 화면은 감싸는 화면의 것이다.
        if (!onSite(node.frame.url, site) && !(under && node.frame.url === "about:blank")) return;
        const world = await browser.send("Page.createIsolatedWorld", { frameId: node.frame.id, worldName: "taxflow" }, session);
        const frame = { session, context: world.executionContextId };
        // 안쪽 화면 하나가 오류를 내도 나머지로 이어 간다. 바깥 화면을 못 읽으면 알린다.
        const look: Look | null = await evaluate(browser, frame, file, tax, "look").then(result => result.value, error => {
          if (under && error instanceof PageError) return null;
          throw error;
        });
        if (!look) return;
        const here: Seen = { frame, look, root: target === root, tab, under };
        seen.push(here);
        for (const child of node.childFrames ?? []) await walk(child, here);
      };
      await walk(frameTree, null);
    }
    if (flow.mine !== run) return "idle";
    if (flow.today !== todayKst()) return "late";
    if (!seen.some(s => s.root && s.look.signedIn) || seen.some(s => s.look.expired)) return "login";
    if (!flow.moved) {
      await browser.send("Page.navigate", { url: site.filing }, sessions[0]);
      flow.moved = true;
    } else if (!flow.beforeClick) {
      const menus = seen.filter(s => s.root && s.look.menu);
      // 홈택스의 공통 화면(index_pp) 안에서 열면 주소 대신 신고 메뉴 제목으로 구분한다.
      const arrived = (!tax.section && root.url.split("#")[0] === site.filing) || seen.some(s => s.root && s.look.page);
      if (arrived && menus.length === 1 && (await evaluate(browser, menus[0]!.frame, file, tax, "menu")).value)
        flow.beforeClick = new Set(targets.map(t => t.targetId));
      else if (!arrived && flow.portal < links.length &&
        new URL(root.url).searchParams.get("w2xPath") === "/ui/pp/index_pp.xml" &&
        await followPortal(browser, seen[0]!.frame, links[flow.portal]!)) flow.portal++;
    } else {
      const frame = pick(seen);
      if (!frame) return "menu";
      const { objectId } = await evaluate(browser, frame, file, tax, "file");
      if (flow.today !== todayKst()) return "late";
      if (objectId && flow.mine === run) {
        await browser.send("DOM.setFileInputFiles", { objectId, files: [file] }, frame.session);
        await browser.send("Page.bringToFront", {}, frame.session).catch(() => undefined);
        return "attached";
      }
    }
    return "menu";
  } finally {
    for (const sessionId of sessions) await browser.send("Target.detachFromTarget", { sessionId }).catch(() => undefined);
  }
}

/** 창을 열고 바로 돌아온다. 로그인을 기다렸다가 파일을 넣는 일은 뒤에서 이어진다. */
export async function uploadToHometax(file: string, site: Site = HOMETAX, every = 1500) {
  if (chrome && !chrome.closed && (step === "login" || step === "menu" || step === "attached"))
    throw new BridgeError("앞서 연 신고 창이 있어요. 새로 올리려면 그 창을 닫고 다시 눌러 주세요.");
  const mine = ++run, today = todayKst();
  step = "login";
  misses.read();
  let browser: Chrome;
  try { browser = await open(site); } catch (error) { step = "idle"; throw error; }
  const { targetInfos } = await browser.send("Target.getTargets");
  const pages = (targetInfos as Json[]).filter(t => t.type === "page" && !t.openerId && onSite(t.url, site));
  const { targetId: root } = pages.length === 1 ? pages[0]! : await browser.send("Target.createTarget", { url: site.home });
  void (async () => {
    const until = Date.now() + WAIT_MS, memory: Flow = { today, root, moved: false, mine, portal: 0 };
    while (mine === run) {
      // 화면이 바뀌는 순간에는 읽지 못할 수 있다. 다음 차례에 다시 보되, 잇달아 못 읽으면 기록하고 화면에 알린다.
      let next: UploadStep = step;
      try {
        next = today !== todayKst() ? "late" : await advance(browser, site, file, memory);
        if (mine === run) misses.read();
      } catch (error) {
        if (mine === run && !browser.closed && misses.miss())
          console.warn(`홈택스 화면을 잇달아 읽지 못했어요 (${step}). ${error instanceof BridgeError ? error.detail : error instanceof Error ? error.name : "알 수 없는 오류"}`);
      }
      if (mine !== run) return;
      step = browser.closed ? "closed" : next === "attached" ? next : Date.now() > until ? "late" : next;
      if (step === "attached" || step === "closed" || step === "late") return;
      await new Promise(resolve => setTimeout(resolve, every).unref());
    }
  })();
}

/** 다른 장부로 넘어가면 기다리던 선택만 취소한다. 이미 사용자가 확인 중인 창은 건드리지 않는다. */
export function cancelPendingEfile() {
  if (step !== "login" && step !== "menu") return;
  run++;
  step = "idle";
}

/** 기다리던 일을 멈추고 창을 닫는다. */
export async function closeHometax() {
  run += 1;
  step = "idle";
  const open = chrome;
  chrome = null;
  if (!open || open.closed) return;
  const gone = new Promise(resolve => open.child.once("exit", resolve));
  await open.send("Browser.close").catch(() => undefined);
  await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 5000).unref())]);
  if (!open.closed) open.child.kill();
}

export async function forgetHometaxWindow() {
  await closeHometax();
  await rm(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
