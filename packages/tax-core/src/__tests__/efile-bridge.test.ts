import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const executable = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium"].find(file => file && existsSync(file));
const dir = mkdtempSync(join(tmpdir(), "efile-screen-"));
const file = join(dir, "test.101");
const events: string[] = [];
const input = (id: string) => `<input type=file hidden onchange="fetch('/event/${id}')">`;
const verify = '<button onclick="fetch(\'/event/verify\')">형식검증하기</button>';
const form = (id: string) => `<h1>부가가치세 파일변환신고</h1>${input(id)}${verify}<button onclick="fetch('/event/submit')">제출</button>`;
let popup = false, nested = false;
const server = createServer((req, res) => {
  const path = req.url!;
  if (path.startsWith("/event/")) events.push(path.slice(7));
  const pages: Record<string, string> = {
    "/": `로그인 형식검증 안내 ${input("help")}<script>setTimeout(()=>location.replace("/signed"),350)</script>`,
    "/signed": `로그아웃<script>window.open("/tab")</script>`,
    "/direct": `로그아웃<script>location.replace("/websquare/websquare.html?w2xPath=/ui/pp/index_pp.xml")</script>`,
    "/websquare/websquare.html?w2xPath=/ui/pp/index_pp.xml": `<title>국세청 홈택스 - 메인</title>로그아웃
      <a onclick="this.nextElementSibling.hidden=false">전체메뉴</a>
      <a hidden onclick="this.nextElementSibling.hidden=false">세금신고</a>
      <a hidden href="/vat">부가가치세 과세신고(일반·간이·대리납부)</a>`,
    "/tab": `로그아웃 ${form("tab")}`,
    "/vat": `로그아웃 ${input("outside")}<a href="/slow" target="${popup ? "_blank" : "box"}"
      onclick="fetch('/event/menu')">${popup ? "<strong>파일변환신고</strong><p>회계프로그램</p>" : "파일 변환신고(회계프로그램)"}</a>
      ${popup ? '<title>국세청 홈택스 - 세금신고 &gt; 부가가치세 신고 &gt; 부가가치세 과세신고(일반·간이·대리납부)</title><script>history.replaceState(null,"","/portal")</script>' : ""}
      <iframe name="box"></iframe>`,
    "/slow": `<h1>종합소득세 파일변환신고</h1>${input("other")}${verify}
       <script>setTimeout(()=>location.replace("/expired"),300)</script>`,
    "/expired": `로그인이 만료되었습니다. ${form("expired")}<script>setTimeout(()=>location.replace("/many"),300)</script>`,
    "/many": `${input("otherFile")}${form("ambiguous")}<script>setTimeout(()=>location.replace("/pdf"),300)</script>`,
    "/pdf": `${form("pdf").replace("type=file", 'type=file accept=".pdf"')}<script>setTimeout(()=>location.replace("/ready"),300)</script>`,
    // 공개 메뉴에서 본 종합소득세 신고 화면. 처음 보이는 단추는 중간예납용이고, 확정신고용은 접힌 '일반 신고' 안에 있다.
    "/income": `<title>국세청 홈택스 - 메인</title>로그아웃 <a onclick="this.nextElementSibling.hidden=false">전체메뉴</a>
      <a hidden onclick="this.nextElementSibling.hidden=false">세금신고</a>
      <a hidden href="/income-page">종합소득세 신고(모두채움∙일반∙근로∙분리과세∙종교인 포함 및 중간예납∙토지 등 매매차익)</a>
      <script>history.replaceState(null,"","/websquare/websquare.html?w2xPath=/ui/pp/index_pp.xml")</script>`,
    "/income-page": `<title>국세청 홈택스 - 세금신고 &gt; 종합소득세 신고 &gt; 종합소득세신고(모두채움∙일반∙근로)</title>로그아웃
      <div>중간예납 추계액 신고 <a href="#" onclick="fetch('/event/trap')">파일 변환신고(회계프로그램)</a></div>
      <ul>${["일반", "분리과세"].map(kind => `<li><strong>${kind} 신고</strong><a title="펼치기" onclick="fetch('/event/open-${kind === "일반" ? "general" : "other"}');this.title=this.innerText='접기';this.nextElementSibling.hidden=false">펼치기</a>
        <p hidden><a href="/convert" target="_blank" onclick="fetch('/event/${kind === "일반" ? "menu" : "trap"}')">파일 변환신고(회계프로그램)</a></p></li>`).join("")}</ul>`,
    "/convert": `로그아웃 <h1>종합소득세 파일변환신고</h1>${input("income")}${verify}<button onclick="fetch('/event/submit')">제출</button>`,
    // 실제 화면의 제목을 모른다. 첨부 부품이 안쪽 화면에 따로 있고 제목에 세금 이름이 없는 경우도 넣는다.
    "/ready": nested ? `전자파일변환 ${verify}<iframe src="/part"></iframe>` : form("vat"),
    "/part": input("vat"),
  };
  res.setHeader("content-type", "text/html;charset=utf-8");
  res.end("<!doctype html><body>" + (pages[path] ?? ""));
});
let bridge: typeof import("../../../../services/api/src/hometax-bridge");
let site: import("../../../../services/api/src/hometax-bridge").Site;
beforeAll(async () => {
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_CHROME_HEADLESS", "1");
  vi.stubEnv("TAXFLOW_CHROME_PATH", executable);
  writeFileSync(file, "synthetic");
  bridge = await import("../../../../services/api/src/hometax-bridge");
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const home = "http://127.0.0.1:" + address.port;
  site = { home, filing: home + "/vat", host: "127.0.0.1" };
});
afterEach(async () => { await bridge?.closeHometax(); });
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
it.skipIf(!executable).each(["iframe", "popup", "안쪽 첨부"])("홈택스 %s · 로그인과 전환을 기다리고 부가세 파일만 한 번 선택한다", async kind => {
  popup = kind !== "iframe";
  nested = kind === "안쪽 첨부";
  events.length = 0;
  await bridge.uploadToHometax(file, popup ? { ...site, filing: site.home + "/direct" } : site, 75);
  for (let i = 0; i < 100 && bridge.uploadStep() !== "attached"; i++) await sleep(80);
  await sleep(120);
  expect(events).toEqual(["menu", "vat"]);
  expect(bridge.uploadStep()).toBe("attached");
  await expect(bridge.uploadToHometax(file, site, 75)).rejects.toThrow("앞서 연 신고 창");
  await sleep(400);
  expect(events).toEqual(["menu", "vat"]);
  await bridge.closeHometax();
  expect(bridge.uploadStep()).toBe("idle");
}, 18_000);

it.skipIf(!executable)("종합소득세는 중간예납 단추를 누르지 않고 '일반 신고'를 펼쳐 파일을 한 번 넣는다", async () => {
  events.length = 0;
  await bridge.uploadToHometax(file, { ...site, filing: site.home + "/income", tax: bridge.INCOME }, 75);
  for (let i = 0; i < 100 && bridge.uploadStep() !== "attached"; i++) await sleep(80);
  await sleep(120);
  expect(events).toEqual(["open-general", "menu", "income"]);
  expect(bridge.uploadStep()).toBe("attached");
}, 18_000);

it.skipIf(!executable)("첨부를 기다리던 중 장부가 바뀌면 이전 파일을 넣지 않는다",async()=>{
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  const app=await (await import("../../../../services/api/src/server")).buildServer();
  try {
    events.length=0;
    await app.inject({method:"POST",url:"/api/mode",payload:{mode:"business"}});
    await bridge.uploadToHometax(file,site,75);
    expect((await app.inject({method:"PATCH",url:"/api/answers",payload:{vatPrepaid:314}})).statusCode).toBe(200);
    expect(bridge.uploadStep()).toBe("idle");
    await sleep(400);
    expect(events).not.toContain("vat");
  } finally { await app.close(); }
},12000);

it.skipIf(!executable)("로그인을 기다리다 한국 날짜가 바뀌면 전날 신고 파일을 넣지 않는다",async()=>{
  const now=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2027-01-25T14:59:59Z"));
  try {
    events.length=0;
    await bridge.uploadToHometax(file,site,75);
    now.mockReturnValue(Date.parse("2027-01-25T15:00:00Z"));
    for(let i=0;i<80 && !["attached","late"].includes(bridge.uploadStep());i++) await sleep(80);
    expect(bridge.uploadStep()).toBe("late");
    expect(events).not.toContain("vat");
  } finally { now.mockRestore(); }
},15000);
