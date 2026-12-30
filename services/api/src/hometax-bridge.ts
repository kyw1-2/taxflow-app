import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { DATA_DIR } from "./store";

/**
 * 홈택스 전용 크롬 창을 열고, 사용자가 로그인하면 파일변환신고 화면에 전자신고 파일을 골라 넣는다.
 *
 * 창은 포트가 아니라 이 프로그램과만 이어진 관(--remote-debugging-pipe)으로 다룬다. 그래서 다른 프로그램이나
 * 웹페이지가 로그인된 창을 조작할 수 없다. 홈택스 주소에서만 움직이고, 쿠키·비밀번호·인증서를 읽지 않으며,
 * 로그인·검증·제출은 누르지 않는다.
 */
export class BridgeError extends Error {}

export interface Site { home: string; filing: string; host: string }
const HOMETAX: Site = {
  home: "https://hometax.go.kr",
// 국세청 공개 메뉴에 있는 부가가치세 과세신고 화면. 이 안에 [파일 변환신고(회계프로그램)]가 있다.
  filing: "https://hometax.go.kr/websquare/websquare.html?w2xPath=/ui/rn/z/UTERNAAZ0Z11.xml&itrfCd=41&scrnKnd=1&bsafClCd=004&cvaKndCd=ZZZZZ&trnsGdncPopYN=N&tabIdx=1",
  host: "hometax.go.kr",
};
const PROFILE = path.join(DATA_DIR, "hometax-browser");
const WAIT_MS = 15 * 60_000;
const LABELS = ["파일변환신고(회계프로그램)", "파일변환신고", "파일 변환신고(회계프로그램)", "파일 변환신고"];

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
  private readonly waiting = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void }>();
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
    if (message.error) waiting.reject(new BridgeError("홈택스 창이 응답하지 않아요."));
    else waiting.resolve(message.result);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    if (this.closed) return Promise.reject(new BridgeError("홈택스 창이 닫혔어요."));
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new BridgeError("홈택스 창이 응답하지 않아요.")); }, 15_000);
      this.waiting.set(id, {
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
export const uploadStep = () => step;

const onSite = (url: string, site: Site) => {
  if (!URL.canParse(url)) return false;
  const { hostname, origin } = new URL(url);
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

/** 열린 홈택스 탭과 그 안의 화면들. 다른 주소의 화면은 건드리지 않는다. */
async function pages(browser: Chrome, site: Site) {
  const { targetInfos } = await browser.send("Target.getTargets");
  const found: { session: string; frames: Frame[] }[] = [];
  for (const target of targetInfos as Json[]) {
    if (target.type !== "page" || !onSite(target.url, site)) continue;
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    const { frameTree } = await browser.send("Page.getFrameTree", {}, sessionId);
    const frames: Frame[] = [];
    // 주소가 없는 안쪽 화면은 감싸는 화면의 것이다.
    const walk = async (node: Json, inside: boolean): Promise<void> => {
      const own = onSite(node.frame.url, site) || (inside && node.frame.url === "about:blank");
      if (own) {
        const world = await browser.send("Page.createIsolatedWorld", { frameId: node.frame.id, worldName: "taxflow" }, sessionId).catch(() => null);
        if (world) frames.push({ session: sessionId, context: world.executionContextId });
      }
      for (const child of node.childFrames ?? []) await walk(child, own);
    };
    await walk(frameTree, false);
    found.push({ session: sessionId, frames });
  }
  return found;
}

const evaluate = async (browser: Chrome, frame: Frame, expression: string, returnByValue = true) =>
  (await browser.send("Runtime.evaluate", { contextId: frame.context, expression, returnByValue, userGesture: true }, frame.session)).result as Json;

const LOOK = `(() => { const text = document.body?.innerText ?? ""; return { signedIn: text.includes("로그아웃"), filing: /형식\\s*검증/.test(text) }; })()`;
const CLICK = `(() => { const labels = ${JSON.stringify(LABELS)};
  for (const element of document.querySelectorAll("a, button, input[type=button], [role=button], [role=tab]")) {
    const text = (element.value || element.innerText || "").replace(/\\s+/g, " ").trim(), box = element.getBoundingClientRect();
    if (labels.includes(text) && box.width && box.height) { element.click(); return true; }
  }
  return false; })()`;

/** 한 번 살펴보고, 할 수 있는 다음 일을 하나 한다. */
async function advance(browser: Chrome, site: Site, file: string, memory: { moved: boolean; clicks: number }): Promise<UploadStep> {
  const open = await pages(browser, site);
  try {
    let signedIn = false;
    for (const page of open) {
      const looks = await Promise.all(page.frames.map(async frame => (await evaluate(browser, frame, LOOK)).value as { signedIn: boolean; filing: boolean } | undefined));
      signedIn ||= looks.some(look => look?.signedIn);
      // 다른 첨부 칸에 넣지 않도록 형식검증 단추가 있는 화면에서만 고른다.
      if (!looks.some(look => look?.filing)) continue;
      for (const frame of page.frames) {
        const { objectId } = await evaluate(browser, frame, `document.querySelector("input[type=file]:not(:disabled)")`, false);
        if (!objectId) continue;
        await browser.send("DOM.setFileInputFiles", { objectId, files: [file] }, page.session);
        await browser.send("Page.bringToFront", {}, page.session);
        return "attached";
      }
    }
    if (!signedIn) return "login";
    const [page] = open;
    if (!memory.moved) {
      memory.moved = true;
      await browser.send("Page.navigate", { url: site.filing }, page!.session);
    } else if (memory.clicks < 3) {
      for (const { frames } of open) for (const frame of frames) if ((await evaluate(browser, frame, CLICK)).value) { memory.clicks += 1; return "menu"; }
    }
    return "menu";
  } finally {
    for (const page of open) await browser.send("Target.detachFromTarget", { sessionId: page.session }).catch(() => undefined);
  }
}

/** 창을 열고 바로 돌아온다. 로그인을 기다렸다가 파일을 넣는 일은 뒤에서 이어진다. */
export async function uploadToHometax(file: string, site: Site = HOMETAX, every = 1500) {
  const mine = ++run;
  step = "login";
  let browser: Chrome;
  try { browser = await open(site); } catch (error) { step = "idle"; throw error; }
  const { targetInfos } = await browser.send("Target.getTargets");
  if (!(targetInfos as Json[]).some(target => target.type === "page" && onSite(target.url, site))) await browser.send("Target.createTarget", { url: site.home });
  void (async () => {
    const until = Date.now() + WAIT_MS, memory = { moved: false, clicks: 0 };
    while (mine === run) {
      // 화면이 바뀌는 순간에는 읽지 못할 수 있다. 다음 차례에 다시 본다.
      const next = await advance(browser, site, file, memory).catch(() => step);
      if (mine !== run) return;
      step = browser.closed ? "closed" : next === "attached" ? next : Date.now() > until ? "late" : next;
      if (step === "attached" || step === "closed" || step === "late") return;
      await new Promise(resolve => setTimeout(resolve, every).unref());
    }
  })();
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
