import { downloadFixture } from "./download-fixture.mjs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { localApi } from "./local-api.mjs";

// 모든 거래와 번호는 합성이다. 진짜 다운로드 폴더 대신 시험용 폴더를 본다.
let folder, server, call;
beforeAll(async () => {
  folder = await mkdtemp(path.join(process.cwd(), ".downloads-test-"));
  server = await localApi({ env: { TAXFLOW_DOWNLOADS: folder } });
  call = server.client();
  await json("mode", { mode: "business" });
  await json("profile", { bizNo: "1208147521", openDate: "2020-01-01" }, "PATCH");
}, 15000);
afterAll(async () => { await server?.stop(); await rm(folder, { recursive: true, force: true }); });
const json = async (route, body, method) => { const r = await call(route, body, method); return { status: r.status, ...await r.json() }; };
const take = body => json("hometax/receive", body, "POST");
const supported = ["darwin", "win32"].includes(process.platform);
/** 브라우저처럼 임시 이름으로 받아 이름을 바꾼 뒤 출처를 적는다. */
const download = (name, text, from, writing) => downloadFixture(path.join(folder, name), text, from, writing);
const until = async (check) => {
  for (let i = 0; i < 30; i++) {
    const got = await take();
    if (check(got)) return got;
    await new Promise(done => setTimeout(done, 200));
  }
  throw new Error("파일을 받지 못했다");
};
const cash = (no, day = "05") => `현금영수증 매입내역\n매입일시,가맹점명,공급가액,부가세,매입금액,승인번호\n2026-08-${day} 10:00:00,합성마트,20000,2000,22000,${no}\n`;
const HOME = "blob:https://hometax.go.kr/0a1b";

it.runIf(supported)("켜기 전에는 폴더를 보지 않고, 켜면 홈택스에서 받은 파일만 넣는다", async () => {
  await download("현금영수증 매입내역.csv", cash("100200301"), HOME);
  expect(await take()).toMatchObject({ results: [], state: null });
  expect((await json("state")).hometax).toEqual({ on: false, folder });

  expect((await json("hometax", { on: true }, "PUT")).hometax.on).toBe(true);
  // 방금 전에 받아 둔 파일도 들어온다.
  const first = await until(got => got.results.length);
  expect(first.results).toMatchObject([{ status: "done", name: "현금영수증 매입내역.csv" }]);
  expect(first.state.business.entries).toHaveLength(1);
  // 같은 파일을 되풀이해 넣지 않는다.
  expect(await take()).toMatchObject({ results: [], state: null });

  if (supported) {
    // 이름이 비슷해도 다른 곳에서 받은 파일은 건드리지 않고, 이름이 낯설어도 홈택스 파일은 받는다.
    await download("현금영수증 매입내역 (1).csv", cash("100200302"), "https://hometax.go.kr.example.com/a");
    await download("사업용신용카드.csv", cash("100200303"), "https://card.example.com/a");
    await download("목록.csv", cash("100200304", "06"), "https://tet.hometax.go.kr/x");
    const next = await until(got => got.results.length);
    expect(next.results.map(r => r.name)).toEqual(["목록.csv"]);
  }
  // 출처가 없는 파일은 홈택스 이름일 때만 받는다. 아직 받는 중인 파일은 보지 않는다.
  await download("가계부.csv", cash("100200305"));
  await download("홈택스 안내문.csv", "항목,내용\n합성,공지사항");
  await download("현금영수증 매출 계획.csv", "거래일,거래처,금액\n2026-08-11,합성계획,99999");
  await download("매출 전자세금계산서.csv.crdownload", cash("100200306"));
  await download("현금영수증 매입내역 (2).csv", cash("100200307", "07"));
  const named = await until(got => got.results.length);
  expect(named.results.map(r => r.name)).toEqual(["현금영수증 매입내역 (2).csv"]);
  await take();
  const { business } = await json("state");
  expect(business.docs).toHaveLength(supported ? 3 : 2);

  // 되돌려도 폴더의 원본은 그대로이고, 되돌린 파일이 저절로 다시 들어오지 않는다.
  expect((await json("undo", undefined, "POST")).business.docs).toHaveLength(supported ? 2 : 1);
  expect(await take()).toMatchObject({ results: [], state: null });
  expect((await readdir(folder)).length).toBe(supported ? 9 : 6);
}, 30000);

it.runIf(supported)("카드사에서 받은 이용내역도 넣고, 홈택스와 겹친 거래는 한 번만 센다", async () => {
  await json("hometax", { on: true, folder }, "PUT");
  const count = async () => (await json("state")).business.entries.length;
  const before = await count();
  await download("사용내역조회.csv", "사업용 신용카드 사용내역\n승인일자,카드사,카드번호,가맹점명,공급가액,세액,합계,공제여부결정\n2026-08-11,합성카드,9410-1234-5678-1234,합성문구,10000,1000,11000,공제\n", HOME);
  await until(got => got.results.length);
  await download("excel.csv", "카드 이용내역\n이용일,카드번호,가맹점,이용금액\n2026-08-11,9410-****-****-1234,합성문구,11000\n2026-08-12,9410-****-****-1234,합성식당,33000\n", "https://www.shinhancard.com/a");
  expect((await until(got => got.results.length)).results.map(r => r.name)).toEqual(["excel.csv"]);
  expect(await count()).toBe(before + 2);
  // 카드사에서 받았어도 거래 내역이 아니면 넣지 않는다. 은행 파일은 이름이 카드·거래내역일 때만 본다.
  await download("가맹점 안내.csv", "구분,내용\n안내,합성\n", "https://card.kbcard.com/a");
  await download("약관.pdf", "%PDF-1.4", "https://www.samsungcard.com/a");
  await download("환율조회.csv", "이용일,가맹점,이용금액\n2026-08-13,합성은행,44000\n", "https://www.ibk.co.kr/a");
  await download("거래내역.csv", "거래일,적요,출금액,입금액,잔액\n2026-08-13,합성상가 월세,440000,0,1000000\n2026-08-14,합성손님,0,50000,1050000\n", "https://www.ibk.co.kr/a");
  await download("카드이용내역.csv", "이용일,가맹점,이용금액\n2026-08-14,합성서점,55000\n", "https://www.ibk.co.kr/a");
  const names = [];
  await until(got => names.push(...got.results.map(r => r.name)) && ["거래내역.csv", "카드이용내역.csv"].every(name => names.includes(name)));
  names.push(...(await take()).results.map(r => r.name));
  expect(names.sort()).toEqual(["거래내역.csv", "카드이용내역.csv"]);
  expect(await count()).toBe(before + 4);
}, 20000);

it.runIf(supported)("암호가 걸린 파일은 맞는 암호를 받을 때까지 기억했다가 한 번만 넣는다", async () => {
  const drop = await startFolder("잠긴장부");
  await drop("홈택스 카드.xlsx", await readFile(path.join(import.meta.dirname, "fixtures/locked-900131.xlsx")), HOME);
  expect((await until(got => got.results.length)).results).toMatchObject([{ status: "failed", reason: "password" }]);
  expect(await take()).toMatchObject({ results: [] });
  // 다른 장부에서 보낸 암호로는 열지 않는다. 화면을 새로 열어 다시 켜면 암호를 다시 묻는다.
  await json("mode", { mode: "personal" });
  expect(await take({ password: "900131" })).toMatchObject({ results: [] });
  await json("mode", { mode: "business" });
  await json("hometax", { on: true }, "PUT");
  expect((await until(got => got.results.length)).results).toMatchObject([{ reason: "password" }]);
  expect((await take({ password: "1" })).results).toMatchObject([{ reason: "password", message: "암호가 맞지 않아요" }]);
  const opened = await take({ password: "900131" });
  expect(opened.results).toHaveLength(1);
  expect(opened.results[0].reason).toBeUndefined();
  expect(opened.results[0].docId).toBeTruthy();
  expect(await take({ password: "900131" })).toMatchObject({ results: [] });
}, 15000);

it("끄면 멈추고, 없는 폴더는 이유를 알려 준다", async () => {
  await json("hometax", { on: true, folder }, "PUT");
  await json("hometax", { on: false }, "PUT");
  await download("현금영수증 매입내역 (3).csv", cash("100200309"), HOME);
  // downloadFixture가 완료 시각을 5초 전으로 둔다.
  expect(await take()).toMatchObject({ results: [], state: null });
  const wrong = await json("hometax", { on: true, folder: path.join(folder, "없음") }, "PUT");
  expect(wrong.status).toBe(409);
  expect(wrong.message).toContain("찾지 못했어요");
  expect((await json("state")).hometax).toEqual({ on: false, folder });
  const other = path.join(folder, "받는 곳");
  await mkdir(other);
  expect((await json("hometax", { on: true, folder: other }, "PUT")).hometax).toEqual({ on: true, folder: other });
}, 15000);

it("여러 사람이 쓰는 서버에서는 열지 않는다", async () => {
  const shared = await localApi({ shared: true });
  try {
    const visit = shared.client(1);
    expect((await (await visit("state")).json()).hometax).toBeNull();
    expect((await visit("hometax", { on: true }, "PUT")).status).toBe(404);
    expect((await visit("hometax/receive", undefined, "POST")).status).toBe(404);
  } finally { await shared.stop(); }
}, 15000);

it.runIf(supported)("다른 사이트 주소의 본문은 출처가 아니다", async () => {
  const drop = await startFolder("주소");
  await drop("홈택스 주소확인.csv", cash("199888221","19"), "https://example.org/?next=https://hometax.go.kr/");
  await drop("출처확인.csv", cash("199888222","20"), HOME);
  const result = await until(got => got.results.some(r => r.name === "출처확인.csv"));
  expect(result.results.map(r => r.name)).toEqual(["출처확인.csv"]);
});

async function startFolder(name) {
  const dir = path.join(folder, name);
  await mkdir(dir);
  await json("mode", { mode: "business" });
  await json("clear", { mode: "business" });
  await json("hometax", { on: true, folder: dir }, "PUT");
  return (file, ...args) => downloadFixture(path.join(dir, file), ...args);
}

it.runIf(supported)("쓰기 중과 part 파일은 기다리고 동일 이름·크기 재저장도 한 번씩 받는다", async () => {
  const drop = await startFolder("재저장");
  await drop("한글.csv", cash("111000111","11"), "https://hometax.go.kr/다운로드", true);
  await drop("대기.csv", cash("111000112","12"), HOME);
  await drop("대기.csv.part", "미완성");
  expect.soft((await take()).results).toEqual([]);
  await drop("한글.csv", cash("111000113","13"), "https://hometax.go.kr/다운로드");
  const both = await Promise.all([take(),take()]);
  expect.soft(both.flatMap(r => r.results.map(v=>v.name))).toEqual(["한글.csv"]);
  await drop("한글.csv", cash("111000114","14"), HOME);
  expect.soft((await take()).results.map(r=>r.name)).toEqual(["한글.csv"]);
  expect((await json("state")).business.entries.map(e=>e.date)).toEqual(["2026-08-13","2026-08-14"]);
});

it.runIf(supported)("암호 재시도는 같은 장부의 잠금만 읽고 새 파일은 다음 확인에서 받는다", async () => {
  const drop = await startFolder("암호대기");
  await drop("잠금.xlsx", await readFile(path.join(import.meta.dirname,"fixtures/locked-900131.xlsx")), HOME);
  expect((await take()).results[0]?.reason).toBe("password");
  await drop("새 파일.csv", cash("222000111","15"), HOME);
  const opened = await take({ password: "900131" });
  expect.soft(opened.results.map(r=>r.name)).toEqual(["잠금.xlsx"]);
  expect((await take()).results.map(r=>r.name)).toEqual(["새 파일.csv"]);
},10000);

it.runIf(supported)("개인에서 받기를 다시 켜도 사업자 암호 대기 파일을 가져가지 않는다",async()=>{
  const drop = await startFolder("장부변경");
  await drop("잠금.xlsx",await readFile(path.join(import.meta.dirname,"fixtures/locked-900131.xlsx")),HOME);
  expect((await take()).results[0]?.reason).toBe("password");
  await json("mode",{mode:"personal"});
  await json("hometax",{on:true},"PUT");
  expect.soft((await take()).results).toEqual([]);
  await json("mode",{mode:"business"});
  expect((await take()).results[0]?.reason).toBe("password");
});

it.runIf(supported)("폴더를 바꿨다 되돌아오면 실행 취소한 파일을 다시 넣지 않는다", async () => {
  const drop = await startFolder("되돌리기");
  await drop("원본.csv", cash("133000123","18"), HOME);
  expect((await take()).results).toHaveLength(1);
  expect((await json("undo",undefined,"POST")).business.docs).toHaveLength(0);
  await startFolder("옆폴더");
  await take();
  await json("hometax",{on:true,folder:path.join(folder,"되돌리기")},"PUT");
  expect(await take()).toMatchObject({results:[], state:null});
});

it.runIf(supported)("공식 판매자 파일 중 매출표만 사업자 장부에 한 번 넣는다", async () => {
  const drop = await startFolder("판매자");
  const from = "https://sell.smartstore.naver.com/report";
  await drop("부가세.csv","세금신고기준일,과세매출금액,면세매출금액,신용카드 매출전표,현금영수증,기타\n2026-09,11000,0,11000,0,0",from);
  await drop("수령인.csv","거래일,거래처,금액\n2026-09-01,합성,12000",from);
  await drop("정산.csv","거래일,거래처,금액,정산액\n2026-09-01,합성,12000,9000",from);
  await json("mode",{mode:"personal"});
  expect((await take()).results).toEqual([]);
  await json("mode",{mode:"business"});
  const received=await take();
  expect(received.results.map(r=>r.name)).toEqual(["부가세.csv"]);
  expect(received.state.business.entries.map(e=>e.total)).toEqual([11000]);
  expect((await take()).results).toEqual([]);
});

it.runIf(supported)("홈택스 조회 기간이 겹치는 월별·건별 내역은 겹친 거래를 한 번만 센다",async()=>{
  const drop=await startFolder("기간중복");
  const header="승인년월,자료구분,매출액계,신용카드 결제,구매전용카드 결제,비과세금액\n";
  const month=n=>"2026-0"+n+",신용카드 자료,11000,11000,0,0\n";
  const detail=day=>cash("1330001"+day,day).split("\n")[2]+"\n";
  await drop("상세1.csv",cash("133000116","16")+detail("17"),HOME);
  await drop("상세2.csv",cash("133000117","17")+detail("18"),HOME);
  await drop("78.csv",header+month(7)+month(8),HOME);
  await drop("89.csv",header+month(8)+month(9),HOME);
  const {state}=await take();
  const rows=state.business.entries.filter(e=>!e.check);
  expect(rows.filter(r=>r.direction==="purchase")).toHaveLength(3);
  expect(rows.filter(r=>r.direction==="sale")).toHaveLength(3);
  expect(rows.reduce((n,r)=>n+r.total,0)).toBe(99000);
});

it.runIf(supported)("ZIP 암호 재시도 시 이미 되돌린 일반 항목은 복원하지 않는다",async()=>{
  const drop = await startFolder("압축파일");
  const {default: JSZip}=await import("jszip");
  const zip=new JSZip();
  zip.file("먼저.csv",cash("133000124","18"));
  zip.file("잠금.xlsx",await readFile(path.join(import.meta.dirname,"fixtures/locked-900131.xlsx")));
  await drop("장부.zip",await zip.generateAsync({type:"nodebuffer"}),HOME);
  const got=await take();
  expect(got.results.map(r=>r.reason)).toEqual([undefined,"password"]);
  await json("undo",undefined,"POST");
  const next=await take({password:"900131"});
  expect(next.state.business.docs.map(d=>d.name)).toEqual(["잠금.xlsx"]);
},10000);

it.runIf(supported)("파일 2천 개가 있어도 새 다운로드가 첫 확인에서 들어온다",async()=>{
  const drop=await startFolder("많은파일");
  const dir=path.join(folder,"많은파일");
  for(let n=0;n<2000;n+=20) await Promise.all(Array.from({length:20},(_,i)=>downloadFixture(path.join(dir,(n+i)+".csv"),"안내",null)));
  await drop("최신.csv",cash("211000333","19"),HOME);
  const now=performance.now();
  const first=await take();
  console.info("2001 files, first poll ms",Math.round(performance.now()-now));
  expect(first.results.map(v=>v.name)).toEqual(["최신.csv"]);
},15000);

it.runIf(supported)("재시작하고 다시 켜도 방금 되돌린 원본은 되살리지 않는다",async()=>{
  const drop=await startFolder("재실행");
  const dir=path.join(folder,"재실행");
  await drop("취소.csv",cash("133000134","19"),HOME);
  expect((await take()).results).toHaveLength(1);
  await json("undo",undefined,"POST");
  const setting=await readFile(path.join(server.dir,"hometax.json"));
  const restarted=await localApi({hometax:setting,env:{TAXFLOW_DOWNLOADS:dir}});
  try {
    // 켜기 전부터 파일이 있던 상태를 재현한다.
    const client=restarted.client();
    await client("mode",{mode:"business"});
    await client("hometax",{on:true,folder:dir},"PUT");
    expect((await (await client("hometax/receive",undefined,"POST")).json()).results).toEqual([]);
  } finally {await restarted.stop();}
},10000);
