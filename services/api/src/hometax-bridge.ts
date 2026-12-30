import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./store";

/**
 * 내 컴퓨터의 Chrome을 전용 프로필로 열어 홈택스 파일변환신고 화면에
 * 전자신고 파일을 첨부한다. 로그인은 사용자가 그 창에서 직접 한다.
 * 쿠키·비밀번호·인증서를 읽거나 저장하지 않는다. 최종 제출도 누르지 않는다.
 */
export class BridgeError extends Error {}

export const HOMETAX_HOME = "https://hometax.go.kr/websquare/websquare.html?w2xPath=/ui/pp/index_pp.xml&menuCd=index3";
export const HOMETAX_VAT = "https://hometax.go.kr/websquare/websquare.html?w2xPath=/ui/rn/z/UTERNAAZ0Z11.xml&itrfCd=41&scrnKnd=1&bsafClCd=004&cvaKndCd=ZZZZZ&trnsGdncPopYN=N&tabIdx=1";
const PORT = Number(process.env.TAXFLOW_HOMETAX_PORT ?? 9333);
const PROFILE = path.join(DATA_DIR, "hometax-browser");

function chromeBinaries(): string[] {
  if (process.env.TAXFLOW_CHROME_PATH) return [process.env.TAXFLOW_CHROME_PATH];
  if (process.platform === "darwin") return [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ];
  if (process.platform === "win32") return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
}

export function chromePath(): string | null {
  return chromeBinaries().find((candidate) => existsSync(candidate)) ?? null;
}

async function debuggerReady() {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(800) });
    return response.ok;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function ensureBrowser(url = HOMETAX_HOME) {
  if (await debuggerReady()) return;
  const chrome = chromePath();
  if (!chrome) throw new BridgeError("크롬이나 엣지가 필요해요. 설치한 뒤 다시 눌러 주세요.");
  await mkdir(PROFILE, { recursive: true, mode: 0o700 });
  const child = spawn(chrome, [
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${PORT}`,
    "--remote-debugging-address=127.0.0.1",
    "--remote-allow-origins=*",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
    "--window-size=1280,980",
    ...(process.env.TAXFLOW_CHROME_HEADLESS === "1" ? ["--headless=new"] : []),
    url,
  ], { detached: true, stdio: "ignore" });
  child.unref();
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    if (await debuggerReady()) return;
  }
  throw new BridgeError("크롬 창을 열지 못했어요. 크롬을 직접 닫고 다시 눌러 주세요.");
}

class Cdp {
  private next = 1;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      let message: any;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (typeof message.id !== "number") return;
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      clearTimeout(waiting.timer);
      this.pending.delete(message.id);
      if (message.error) waiting.reject(new BridgeError(message.error.message ?? "브라우저 명령을 실행하지 못했어요."));
      else waiting.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const waiting of this.pending.values()) { clearTimeout(waiting.timer); waiting.reject(new BridgeError("브라우저와 연결이 끊겼어요.")); }
      this.pending.clear();
    });
  }
  send<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new BridgeError("브라우저 응답이 없어요.")); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.socket.close(); } catch { /* already closed */ } }
}

async function pageTarget() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
  return list.find((item) => item.type === "page" && item.url.startsWith("https://hometax.go.kr")) ?? list.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
}

async function connect() {
  await ensureBrowser();
  const target = await pageTarget();
  if (!target) throw new BridgeError("홈택스를 열 Chrome 탭을 찾지 못했어요.");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new BridgeError("브라우저에 연결하지 못했어요.")), 8_000);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timer); reject(new BridgeError("브라우저에 연결하지 못했어요.")); }, { once: true });
  });
  const cdp = new Cdp(socket);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  return cdp;
}

async function frames(cdp: Cdp): Promise<string[]> {
  const tree = await cdp.send("Page.getFrameTree");
  const out: string[] = [];
  const walk = (node: any) => { out.push(node.frame.id); for (const child of node.childFrames ?? []) walk(child); };
  walk(tree.frameTree);
  return out;
}

async function contexts(cdp: Cdp) {
  const result: Array<{ frameId: string; contextId: number }> = [];
  for (const frameId of await frames(cdp)) {
    try {
      const created = await cdp.send("Page.createIsolatedWorld", { frameId, worldName: `taxflow-${Date.now()}`, grantUniveralAccess: false });
      result.push({ frameId, contextId: created.executionContextId });
    } catch { /* cross-origin or detached frame */ }
  }
  return result;
}

async function evalIn(cdp: Cdp, contextId: number, expression: string) {
  const result = await cdp.send("Runtime.evaluate", { contextId, expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) return undefined;
  return result.result?.value;
}

async function pageInfo(cdp: Cdp) {
  const ctx = await contexts(cdp);
  let url = "", title = "", text = "", hasPassword = false;
  for (const { contextId } of ctx) {
    const info = await evalIn(cdp, contextId, `(() => ({ url: location.href, title: document.title, text: (document.body?.innerText || "").slice(0, 4000) }))()`);
    if (info && (info.url || info.text)) {
      url = info.url || url; title = info.title || title; text = info.text || text;
      if (await evalIn(cdp, contextId, `!!document.querySelector('input[type=password]')`)) hasPassword = true;
    }
  }
  return { url, title, text, hasPassword };
}

async function waitReady(cdp: Cdp, predicate: (info: { url: string; title: string; text: string; hasPassword: boolean }) => boolean, timeoutMs = 20_000) {
  const until = Date.now() + timeoutMs;
  let info = await pageInfo(cdp);
  while (Date.now() < until) {
    if (predicate(info)) return info;
    await sleep(400);
    info = await pageInfo(cdp);
  }
  return info;
}

async function clickText(cdp: Cdp, labels: string[]) {
  const script = (labelsJson: string) => `(() => {
    const labels = ${labelsJson}.map(s => s.replace(/\\s+/g, " ").trim());
    const norm = s => (s || "").replace(/\\s+/g, " ").trim();
    const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const items = [...document.querySelectorAll('a,button,[role="button"],[onclick],.w2button,.w2tab,.w2anchor,li,span,div')];
    let best = null, bestText = "";
    for (const el of items) {
      if (!visible(el)) continue;
      const text = norm(el.innerText || el.textContent);
      if (!text || text.length > 120) continue;
      for (const label of labels) {
        if (text === label) { best = el; bestText = text; break; }
      }
      if (best) break;
    }
    if (!best) for (const el of items) {
      if (!visible(el)) continue;
      const text = norm(el.innerText || el.textContent);
      if (text.length > 80) continue;
      if (labels.some(label => text.includes(label))) { if (!best || text.length < bestText.length) { best = el; bestText = text; } }
    }
    if (!best) return null;
    best.scrollIntoView({ block: "center" });
    best.click();
    return bestText;
  })()`;
  for (const { contextId } of await contexts(cdp)) {
    const found = await evalIn(cdp, contextId, `(${script})(null)`);
    if (found) return String(found);
    const found2 = await evalIn(cdp, contextId, script(JSON.stringify(labels)));
    if (found2) return String(found2);
  }
  return null;
}

async function attachFile(cdp: Cdp, file: string) {
  for (const { contextId } of await contexts(cdp)) {
    const expression = `(() => {
      const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
      const inputs = [...document.querySelectorAll('input[type="file"]')].filter(visible);
      return inputs[0] || null;
    })()`;
    const result = await cdp.send("Runtime.evaluate", { contextId, expression, returnByValue: false });
    const objectId = result.result?.objectId;
    if (!objectId) continue;
    await cdp.send("DOM.setFileInputFiles", { objectId, files: [file] });
    await cdp.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: "function(){ this.dispatchEvent(new Event('input',{bubbles:true})); this.dispatchEvent(new Event('change',{bubbles:true})); }",
    });
    return true;
  }
  return false;
}

/** 파일변환신고 화면이 새 탭으로 열리는 경우까지 포함해 열린 모든 홈택스 탭에서 파일 입력을 찾는다. */
async function attachAcrossPages(file: string) {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl?: string }>;
  const pages = list.filter((item) => item.type === "page" && item.webSocketDebuggerUrl);
  pages.sort((a, b) => Number(b.url.includes("hometax.go.kr")) - Number(a.url.includes("hometax.go.kr")));
  for (const page of pages) {
    let socket: WebSocket | undefined;
    try {
      socket = new WebSocket(page.webSocketDebuggerUrl!);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), 5_000);
        socket!.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
        socket!.addEventListener("error", () => { clearTimeout(timer); reject(new Error("error")); }, { once: true });
      });
      const cdp = new Cdp(socket);
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      const found = await attachFile(cdp, file);
      cdp.close();
      if (found) return true;
    } catch { try { socket?.close(); } catch { /* already closed */ } }
  }
  return false;
}

export async function openHometax(url = HOMETAX_HOME) {
  const cdp = await connect();
  try {
    await cdp.send("Page.bringToFront");
    await cdp.send("Page.navigate", { url });
    const info = await waitReady(cdp, (i) => !!i.text && !/about:blank/i.test(i.url), 20_000);
    return { ok: true, url: info.url || url, title: info.title, needsLogin: info.hasPassword };
  } finally { cdp.close(); }
}

/** 현재 열린 페이지의 파일 입력에 파일을 첨부한다. 테스트·진단과 향후 화면 입력용. */
export async function attachFileToCurrentPage(file: string) {
  const cdp = await connect();
  try { return await attachFile(cdp, file); } finally { cdp.close(); }
}

export async function uploadEfileToHometax(file: string, kind: "vat" | "vat-simple") {
  if (!/\.(101|102)$/.test(file)) throw new BridgeError("올릴 수 있는 전자신고 파일이 아니에요.");
  const cdp = await connect();
  try {
    await cdp.send("Page.bringToFront");
    // 일반·간이 모두 부가가치세 과세신고 화면에서 파일변환신고를 연다.
    await cdp.send("Page.navigate", { url: HOMETAX_VAT });
    let info = await waitReady(cdp, (i) => /hometax\.go\.kr/i.test(i.url) && !!i.text && !/about:blank/i.test(i.url), 25_000);
    await sleep(1800);
    info = await pageInfo(cdp);
    if (info.hasPassword) {
      return { ok: false, attached: false, needsLogin: true, url: info.url, title: info.title, message: "열린 Chrome 창에서 홈택스에 로그인한 뒤 다시 눌러 주세요." };
    }
    const clicked = await clickText(cdp, ["파일변환신고(회계프로그램)", "파일변환신고", "파일 변환신고(회계프로그램)", "파일 변환신고"]);
    if (clicked) await sleep(1800);
    let attached = await attachAcrossPages(file);
    if (!attached) {
      // 메뉴가 접혀 있을 수 있으므로 한 번 더 시도한다.
      await sleep(1200);
      const again = await clickText(cdp, ["파일변환신고(회계프로그램)", "파일변환신고", "파일 변환신고(회계프로그램)", "파일 변환신고"]);
      if (again) await sleep(1800);
      attached = await attachAcrossPages(file);
    }
    const final = await pageInfo(cdp);
    return {
      ok: attached,
      attached,
      needsLogin: false,
      clicked,
      url: final.url,
      title: final.title,
      message: attached
        ? "전자신고 파일을 홈택스 파일변환신고 화면에 올렸어요. 열린 Chrome 창에서 파일검증·내용검증을 확인하고 직접 제출해 주세요."
        : "파일변환신고 화면을 찾지 못했어요. 열린 Chrome 창에서 [파일변환신고]를 연 뒤 다시 눌러 주세요.",
    };
  } finally { cdp.close(); }
}

export async function hometaxBridgeStatus() {
  const ready = await debuggerReady();
  return { available: true, browserFound: Boolean(chromePath()), connected: ready, profile: PROFILE };
}
