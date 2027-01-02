import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";

let dir: string;
let app: FastifyInstance;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".upload-test-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART", "1");
  vi.stubEnv("TAXFLOW_SHARED", "0");
  vi.stubEnv("LOG_LEVEL", "silent");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
const mode = (mode: string) => app.inject({ method: "POST", url: "/api/mode", payload: { mode } });
const upload = (...data: (Buffer|string)[]) => app.inject({
  method: "POST", url: "/api/documents", headers: { "content-type": "multipart/form-data; boundary=testboundary" },
  payload: Buffer.concat([...data.flatMap((value,i) => [
    Buffer.from('--testboundary\r\nContent-Disposition: form-data; name="file"; filename="2025-'+i+'.csv"\r\nContent-Type: text/csv\r\n\r\n'),
    Buffer.from(value), Buffer.from("\r\n")]), Buffer.from("--testboundary--\r\n")]),
});
const sales = "여신금융협회\n거래일자,매출금액,승인번호\n";
const header = "카드이용내역\n이용일,가맹점,이용금액,승인번호\n";
it("개인 취소는 원승인 없이도 빼고 사업자와 분리", async () => {
  await mode("personal");
  const first = (await upload(header+"2025-05-01,문구점,-11000,123456\n2025-05-02,마트,5000,666666")).json();
  expect(first.state.personal.items).toHaveLength(2);
  expect(first.state.personal.items.map((i: any) => [i.amount, !!i.check])).toEqual(expect.arrayContaining([[-11000, false], [5000, false]]));
  const second = (await upload(header+"2025-04-30,문구점,11000,123456")).json();
  expect(second.state.personal.items.every((i: any) => !i.check)).toBe(true);
  expect(second.state.business.entries).toEqual([]);
  const removed = (await app.inject({ method: "DELETE", url: "/api/documents/"+second.results[0].docId })).json();
  expect(removed.personal.items.some((i: any) => i.check)).toBe(false);
});

it("같은 파일에서 삭제한 줄만 복구", async () => {
  await mode("business");
  const file = header+"2025-05-01,문구점,11000,123456\n2025-05-02,마트,5000,666666";
  const state = (await upload(file)).json().state;
  const [first,second] = state.business.entries;
  await app.inject({ method: "PATCH", url: "/api/entries/"+second.id, payload: { merchant: "고친 이름", supply: 6300 } });
  await app.inject({ method: "DELETE", url: "/api/entries/"+first.id });
  const again = (await upload(file)).json();
  expect(again.state.business.entries).toHaveLength(2);
  expect(again.state.business.entries.find((e: any) => e.id === second.id)).toMatchObject({ merchant: "고친 이름", total: 6300 });
  expect(again.state.business.docs).toHaveLength(1);
  expect((await upload(file)).json().results[0].status).toBe("same");
});

it.each(["business","personal"] as const)("읽었지만 쓸 수 없는 파일은 이유를 말하고 다시 보내라고 하지 않는다 (%s)", async kind => {
  await mode(kind);
  const [memo, empty] = (await upload("제목,내용\n회의,점심", Buffer.alloc(0))).json().results;
  expect(memo).toMatchObject({ status: "failed", reason: "unreadable" });
  expect(memo.message).toContain("거래일과 금액을 찾지 못했어요");
  expect(memo.message.includes("부가세")).toBe(kind === "business");
  expect(empty).toMatchObject({ status: "failed", reason: "unreadable", message: "빈 파일이에요. 다시 내려받아 올려 주세요." });
});

it("25MB 초과 파일 앞뒤 모두 처리", async () => {
  await mode("business");
  const response = await upload(header+"2025-06-01,앞,11000,001234",Buffer.alloc(25*1024*1024+1),header+"2025-06-02,뒤,22000,005678");
  expect(response.statusCode).toBe(200);
  const { state, results } = response.json();
  expect(results.map((r: any) => r.status)).toEqual(["done","failed","done"]);
  expect(results[1].message).toContain("25MB");
  expect(state.business.entries.map((e: any) => e.merchant)).toEqual(expect.arrayContaining(["앞","뒤"]));
});

it("같은 날 같은 금액 두 건 중 한 건 복구", async () => {
  await mode("business");
  const file = header+"2025-07-08,같은가게,3200,\n2025-07-08,같은가게,3200,";
  const result = (await upload(file)).json();
  const entries = result.state.business.entries.filter((e: any) => e.merchant === "같은가게");
  expect(entries).toHaveLength(2);
  await app.inject({ method: "DELETE", url: "/api/entries/"+entries[0].id });
  const again = (await upload(file)).json();
  expect(again.state.business.entries.filter((e: any) => e.merchant === "같은가게")).toHaveLength(2);
});

it("개인 혼합 통화에서 정상 원화 지출 유지", async () => {
  await mode("personal");
  const file = "이용내역\n이용일,가맹점명,통화,이용금액\n2025-08-01,마트,KRW,12300\n2025-08-02,쇼핑몰,USD,20.00";
  const { results, state } = (await upload(file)).json();
  expect(results[0].status).toBe("check");
  expect(results[0].message).toContain("원화");
  expect(state.personal.items.filter((i: any) => i.docIds.includes(results[0].docId)).map((i: any) => i.amount)).toEqual([12300]);
});

it("매출 취소는 뒤늦은 원승인과 삭제에 맞춰 파일 상태도 갱신", async () => {
  await mode("business");
  const first = (await upload(sales+"2025-09-01,-12300,123789")).json();
  const id = first.results[0].docId;
  const doc = (state: any) => state.business.docs.find((d: any) => d.id === id);
  expect(doc(first.state).status).toBe("check");
  const next = (await upload(sales+"2025-08-02,12300,123789")).json();
  expect(doc(next.state).status).toBe("done");
  const removed = (await app.inject({method:"DELETE",url:"/api/documents/"+next.results[0].docId})).json();
  expect(doc(removed).status).toBe("check");
  expect(doc(removed).message).toContain("원승인");
});

it("API 개인·사업자 왕복 후 각각의 답변과 세액 유지", async () => {
  const { calculatePersonal, calculateVat, calculateIncome } = await import("../index");
  const patch = async (url: string, payload: object) => {
    const response = await app.inject({method: "PATCH", url, payload});
    expect(response.statusCode).toBe(200);
    return response.json();
  };
  await mode("business");
  await patch("/api/period",{ year: 2025, half: 2 });
  const { business } = await patch("/api/answers",{ incomePrepaid: 72000, vatPrepaid: 43000, selfFiling: false });
  await mode("personal");
  const { personal } = await patch("/api/personal",{ year: 2026, answers: { gross: 48000000, withheld: 2400000, selfFiling: true } });
  const b = (await mode("business")).json().business;
  expect(b.answers).toEqual(business.answers);
  expect(calculateIncome(b).payable).toBe(calculateIncome(business).payable);
  expect(calculateVat(b).payable).toBe(calculateVat(business).payable);
  const p = (await mode("personal")).json().personal;
  expect(p.answers).toEqual(personal.answers);
  expect(calculatePersonal(p).refund).toBe(calculatePersonal(personal).refund);
});

// ReportLab으로 생성한 합성 문서. 테스트용 암호는 010203.
const lockedPdf = Buffer.from("JVBERi0xLjMKJZOMi54gUmVwb3J0TGFiIEdlbmVyYXRlZCBQREYgZG9jdW1lbnQgKG9wZW5zb3VyY2UpCjEgMCBvYmoKPDwKL0YxIDIgMCBSCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9CYXNlRm9udCAvSGVsdmV0aWNhIC9FbmNvZGluZyAvV2luQW5zaUVuY29kaW5nIC9OYW1lIC9GMSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDggMCBSIC9NZWRpYUJveCBbIDAgMCA1OTUuMjc1NiA4NDEuODg5OCBdIC9QYXJlbnQgNyAwIFIgL1Jlc291cmNlcyA8PAovRm9udCAxIDAgUiAvUHJvY1NldCBbIC9QREYgL1RleHQgL0ltYWdlQiAvSW1hZ2VDIC9JbWFnZUkgXQo+PiAvUm90YXRlIDAgL1RyYW5zIDw8Cgo+PiAKICAvVHlwZSAvUGFnZQo+PgplbmRvYmoKNCAwIG9iago8PAovUGFnZU1vZGUgL1VzZU5vbmUgL1BhZ2VzIDcgMCBSIC9UeXBlIC9DYXRhbG9nCj4+CmVuZG9iago1IDAgb2JqCjw8Ci9BdXRob3IgKFwyMjBcMzUxfklcMzc3XDMxMit+eikgL0NyZWF0aW9uRGF0ZSAoXDI2NVwyNzUjXDAyN1wyNjZcMjI3dDo5ITRcMjQ3P1wyMzFcMzc0Q3BUXDMzNFwzMDJzXDMxNUYpIC9DcmVhdG9yIChcMjIwXDM1MX5JXDM3N1wzMTIrfnopIC9LZXl3b3JkcyAoKSAvTW9kRGF0ZSAoXDI2NVwyNzUjXDAyN1wyNjZcMjI3dDo5ITRcMjQ3P1wyMzFcMzc0Q3BUXDMzNFwzMDJzXDMxNUYpIC9Qcm9kdWNlciAoXDI0M1wzNDJhSFwzNjRcMzIzXDAxMGprMFRcMzIzSVwyMTFcMjAwXDAzMjlcMDI2XDIxNVwyMjc6XDMzNUxcMzQwXDMxMFwyMjdcMDAzXDI1MlwwMTYzXDMwN3JcMjEyXDI2N1wyMjBcMDIxKSAKICAvU3ViamVjdCAoXDIwNFwzNTFiV1wzNDNcMzA0LW1gdWApIC9UaXRsZSAoXDIwNFwzNTFlTlwzNjJcMzEzIW8pIC9UcmFwcGVkIC9GYWxzZQo+PgplbmRvYmoKNiAwIG9iago8PAovRmlsdGVyIC9TdGFuZGFyZCAvTyA8MEY4RTc3QzZFMDAxQjI5OTQ2QTBGMUY5MzlFNTMzQzVDQjRBNUUyRDAzMDMyMEMyMEU3OUI2NjY5Njg3N0NENz4gL1AgLTQgL1IgMiAvVSA8NjVFNDFBQkVEQzhBNzNGMTc1RkY2OTU1NTExMTFDQjZEMjJBNUM3MEU3RUMwNTE3QkY3N0M1RTBBQzk0ODNEMz4gL1YgMQo+PgplbmRvYmoKNyAwIG9iago8PAovQ291bnQgMSAvS2lkcyBbIDMgMCBSIF0gL1R5cGUgL1BhZ2VzCj4+CmVuZG9iago4IDAgb2JqCjw8Ci9GaWx0ZXIgWyAvQVNDSUk4NURlY29kZSAvRmxhdGVEZWNvZGUgXSAvTGVuZ3RoIDEyNgo+PgpzdHJlYW0K+HfxXLpywb4Mi/Yp3gHHplaWW8QmoeG3LeUE5TT/QzzljgPenyPgd6fbOy00yTSnD4mDIA64CZE3dcluFQxwn4/YVk57l6OaibyRGHb1F1bl403n6ic2pK905BKEa/f9S/+2hgbGXci1JXi/bE0dtbxroBQAv4KV9AcJ8cdWZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgOQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwNjEgMDAwMDAgbiAKMDAwMDAwMDA5MiAwMDAwMCBuIAowMDAwMDAwMTk5IDAwMDAwIG4gCjAwMDAwMDA0MDIgMDAwMDAgbiAKMDAwMDAwMDQ3MCAwMDAwMCBuIAowMDAwMDAwOTE1IDAwMDAwIG4gCjAwMDAwMDExMTAgMDAwMDAgbiAKMDAwMDAwMTE2OSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9FbmNyeXB0IDYgMCBSCi9JRCAKWzwxYzE3ODE5OGZiZGZhNTFiMjU5OTVkODlkNDEwMjA0Mz48MWMxNzgxOThmYmRmYTUxYjI1OTk1ZDg5ZDQxMDIwNDM+XQolIFJlcG9ydExhYiBnZW5lcmF0ZWQgUERGIGRvY3VtZW50IC0tIGRpZ2VzdCAob3BlbnNvdXJjZSkKCi9JbmZvIDUgMCBSCi9Sb290IDQgMCBSCi9TaXplIDkKPj4Kc3RhcnR4cmVmCjEzODUKJSVFT0YK","base64");
function formFile(name: string, data: Buffer, password = "", url = "/api/documents") {
  const field = password ? '--testboundary\r\nContent-Disposition: form-data; name="password"\r\n\r\n'+password+'\r\n' : "";
  return app.inject({ method:"POST", url, headers:{"content-type":"multipart/form-data; boundary=testboundary"},
    payload: Buffer.concat([Buffer.from(field+'--testboundary\r\nContent-Disposition: form-data; name="file"; filename="'+name+'"\r\nContent-Type: application/octet-stream\r\n\r\n'),data,Buffer.from("\r\n--testboundary--\r\n")]) });
}

it("잠긴 PDF 재시도·장부별 생일·암호 없는 미리보기", async () => {
  await mode("business");
  await app.inject({method:"PATCH",url:"/api/profile",payload:{birth:"2001-02-03"}});
  await mode("personal");
  const send = async (pw = "") => (await formFile("test.pdf",lockedPdf,pw)).json().results[0];
  expect(await send()).toMatchObject({reason:"password",docId:null});
  expect(await send("wrong-test")).toMatchObject({reason:"password",message:"암호가 맞지 않아요"});
  const unlocked = await send("010203");
  expect(unlocked.docId).toBeTruthy();
  const {readFile} = await import("node:fs/promises");
  const state = await readFile(path.join(dir,"workspace.json"),"utf8");
  expect(state.includes("wrong-test") || state.includes('"password"')).toBe(false);
  const view = await app.inject("/api/documents/"+unlocked.docId+"/file");
  expect(view.statusCode).toBe(200);
  const {PDFDocument} = await import("pdf-lib");
  expect((await PDFDocument.load(view.rawPayload)).isEncrypted).toBe(false);
  await mode("business");
  expect((await send()).docId).toBeTruthy();
}, 25000);

it("ZIP의 CP949 이름·숨은 항목·경로 탈출·과대 압축을 파일별로 처리", async () => {
  const {default: JSZip} = await import("jszip");
  const zip = new JSZip();
  const options = { createFolders:false };
  zip.file("folder/test.csv",header+"2025-09-09,테스트,33000,123400",options);
  zip.file("folder/.hidden","skip",options);
  zip.file("__MACOSX/x.csv","skip",options);
  zip.file("../escape.csv","deny",options);
  zip.file("big.csv",Buffer.alloc(2*1024*1024),options);
  zip.file("next.csv",header+"2025-09-10,테스트,55000,123402",options);
  const data = await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE",encodeFileName:
    ((name: string) => Buffer.from(name.replace("test.csv","\xc4\xab\xb5\xe5.csv"),"latin1")) as unknown as (name: string) => string});
  await mode("business");
  const {results,state} = (await formFile("bundle.zip",data)).json();
  expect(results.map((r: any) => r.name)).toEqual(["카드.csv","escape.csv","big.csv","next.csv"]);
  expect(results.map((r: any) => r.status)).toEqual(["done","failed","failed","done"]);
  expect(state.business.entries.filter((r: any) => r.merchant === "테스트")).toHaveLength(2);
});

it("가족 답변 일괄 저장과 연도별 자료 건너뛰기·되돌리기", async () => {
  await mode("personal");
  const set = (year: number) => app.inject({method:"PATCH",url:"/api/personal",payload:{
    year, answers:{job:"both",spouse:false,parents:0,married:false}
  }});
  expect((await set(2025)).json().personal.answers).toMatchObject({parents:0,spouse:false,married:false});
  const skip = () => app.inject({method:"POST",url:"/api/materials/freelance/skip"});
  expect((await skip()).json().personal.materialSkips).toEqual({"2025":["freelance"]});
  expect((await app.inject({method:"POST",url:"/api/undo"})).json().personal.materialSkips).toBeUndefined();
  await skip();
  await set(2024);
  expect((await skip()).json().personal.materialSkips).toEqual({"2025":["freelance"],"2024":["freelance"]});
});

it("여러 시트의 월 합계와 일별 상세를 올려도 한 번만 계산하고 다른 시트의 현금영수증도 반영", async () => {
  const XLSX = await import("xlsx");
  await mode("business");
  await app.inject({ method: "POST", url: "/api/clear", payload: { mode: "business" } });
  await app.inject({ method: "PATCH", url: "/api/period", payload: { year: 2026, half: 2 } });
  const book = XLSX.utils.book_new();
  const sheet = (title: string, rows: unknown[][]) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), title);
  sheet("안내", [["※ 매출 자료를 확인하세요."]]);
  sheet("현금영수증 매출내역누계", [["거래년월", "거래건수", "총금액", "공급가액", "세액", "봉사료"], ["2026-09", 1, 11000, 10000, 1000, 0]]);
  const header = ["세금신고일", "과세매출금액", "면세매출금액", "신용카드 매출전표", "현금영수증", "기타"];
  sheet("월별", [header, ["2026-09", 33000, 0, 33000, 0, 0], ["합계", 33000, 0, 33000, 0, 0]]);
  sheet("일별", [header, ["2026-09-02", 33000, 0, 33000, 0, 0]]);
  const data = XLSX.write(book, { type: "buffer" });
  const reply = (await formFile("통합자료.xlsx", data)).json();
  expect(reply.results[0].status).toBe("done");
  expect(reply.state.business.docs[0].message).toContain("한 번만 셈했어요");
  expect(reply.state.business.entries).toHaveLength(3);
  const { calculateIncome } = await import("../index");
  expect(calculateIncome(reply.state.business).revenue).toBe(40000);
  expect((await formFile("통합자료.xlsx", data)).json().results[0].status).toBe("same");
});

it("이름 바이트를 해독할 수 없는 ZIP은 저장 공간이 아니라 ZIP 오류로 알린다", async () => {
  const {default: JSZip} = await import("jszip");
  const zip = new JSZip();
  zip.file("abcd.csv", header+"2025-09-09,테스트,33000,123400");
  const data = await zip.generateAsync({type:"nodebuffer", compression:"DEFLATE"});
  const from = Buffer.from("abcd.csv"), broken = Buffer.from([0x61, 0xff, 0x62, 0x63, 0x2e, 0x63, 0x73, 0x76]);
  for (let at = data.indexOf(from); at >= 0; at = data.indexOf(from, at + 1)) broken.copy(data, at);
  await mode("business");
  const {results} = (await formFile("broken-name.zip", data)).json();
  expect(results).toEqual([{ docId: null, name: "broken-name.zip", status: "failed", message: "ZIP이 손상됐거나 지원하지 않는 형식이에요." }]);
});

it("정산표가 있는 시트는 제외하고 같은 파일의 정상 매출만 반영", async () => {
  const XLSX = await import("xlsx");
  await mode("business");
  await app.inject({ method: "POST", url: "/api/clear", payload: { mode: "business" } });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["거래일자", "상호", "금액"], ["2026-09-02", "합성", 9900]]), "정산");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["세금신고일", "과세매출금액", "면세매출금액", "신용카드 매출전표", "현금영수증", "기타"], ["2026-09-02", 11000, 0, 11000, 0, 0]]), "매출");
  const reply = (await formFile("통합.xlsx", XLSX.write(book, { type: "buffer" }))).json();
  expect(reply.state.business.entries).toHaveLength(1);
  expect(reply.results[0].message).toContain("부가세");
});

it("통장에서 대표자 이름으로 빠진 이체는 비용 안내에서도 뺀다", async () => {
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  await app.inject({method:"PATCH",url:"/api/profile",payload:{owner:"합성대표"}});
  const result = await upload("거래일시,적요,기재내용,찾으신금액,맡기신금액,잔액,거래점\n"+
    "2025.07.01,월세,합성대표,11000,0,0,가\n2025.07.02,월세,합성임대인,33000,0,0,가");
  const {docs,entries} = result.json().state.business;
  expect(entries.map((e:{total:number})=>e.total)).toEqual([33000]);
  expect(docs[0].message).toContain("비용 1건");
  expect(docs[0].fields).toContainEqual({label:"비용으로 본 이체",value:"1건 33,000원"});
});

async function syntheticWorkbook(sheets=1) {
  const XLSX=await import("xlsx");
  const book=XLSX.utils.book_new();
  book.Workbook={WBProps:{date1904:true}};
  for(let i=1;i<=sheets;i++) {
    const sheet=XLSX.utils.aoa_to_sheet([["이용일","가맹점명","이용금액","승인번호"],
      [{t:"n",v:44775.75,z:"mm/dd"},"서점"+i,11000*i,String(900000+i)]]);
    XLSX.utils.book_append_sheet(book,sheet,"카드이용내역"+i);
  }
  return XLSX.write(book,{type:"buffer",compression:true}) as Buffer;
}

it("잘린 엑셀·빈 파일·잠긴 PDF·중첩 ZIP 뒤에도 자모 이름의 1904 엑셀 30시트를 모두 읽는다",async()=>{
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const book=await syntheticWorkbook(30);
  const {default:JSZip}=await import("jszip");
  const inner=await new JSZip().file("hidden.csv",header+"2026-02-01,내부,500,910010").generateAsync({type:"nodebuffer"});
  const archive=await new JSZip().file("inside.zip",inner).file("카드이용내역.xlsx".normalize("NFD"),book).generateAsync({type:"nodebuffer"});
  for(const [name,bytes,why] of [
    ["bad.xlsx",book.subarray(0,-64),/손상|깨졌/],["zero.xlsx",Buffer.alloc(0),/빈 파일/],
    ["locked.csv",lockedPdf,/암호/],
  ] as const) {
    const result=(await formFile(name,bytes)).json().results[0];
    expect(result.status).toBe("failed");
    expect(result.message).toMatch(why);
    if(name==="locked.csv") expect(result.reason).toBe("password");
  }
  const {results,state}=(await formFile("files.zip",archive)).json();
  expect(results[0]).toMatchObject({status:"failed",message:expect.stringContaining("안쪽 ZIP")});
  expect(results[1]).toMatchObject({name:"카드이용내역.xlsx",status:"done"});
  expect(state.business.entries).toHaveLength(30);
  expect(state.business.entries.every((e:{date:string})=>e.date==="2026-08-03")).toBe(true);
  expect(state.business.entries.reduce((n:number,e:{total:number})=>n+e.total,0)).toBe(5115000);
  expect((await app.inject("/api/state")).statusCode).toBe(200);
},20000);

it("CSV로 잘못 이름 붙인 엑셀을 내용으로 읽고 다른 ZIP은 엑셀로 오인하지 않는다",async()=>{
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const filename="카드이용내역.csv".normalize("NFD");
  const {results,state}=(await formFile(filename,await syntheticWorkbook())).json();
  expect(results[0]).toMatchObject({name:"카드이용내역.csv",status:"done"});
  expect(state.business.docs[0].ext).toBe("xlsx");
  expect(state.business.entries).toMatchObject([{date:"2026-08-03",total:11000}]);
  const {default:JSZip}=await import("jszip");
  const zip=await new JSZip().file("memo.txt","sample").generateAsync({type:"nodebuffer"});
  const other=(await formFile("other.xlsx",zip)).json();
  expect(other.results[0]).toMatchObject({status:"failed",message:expect.stringMatching(/엑셀|ZIP/)});
  expect(other.state.business.entries).toHaveLength(1);
});

it("엑셀 표시 자릿수와 숨긴 음수 부호가 원래 금액을 바꾸지 않는다", async () => {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const sh = XLSX.utils.aoa_to_sheet([["이용일","가맹점","이용금액","승인번호"],
    ["2026-08-01","합성문구",{t:"n",v:11000,z:"#,##0,"},{t:"n",v:91,z:"000000"}],
    ["2026-08-02","합성문구",{t:"n",v:-11000,z:"0;0"},{t:"n",v:91,z:"000000"}]]);
  XLSX.utils.book_append_sheet(wb,sh,"카드이용내역");
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const {state} = (await formFile("shape.xlsx",XLSX.write(wb,{type:"buffer"}))).json();
  expect(state.business.entries.map((e:{total:number,approvalNo:string})=>[e.total,e.approvalNo])).toEqual([[11000,"000091"],[-11000,"000091"]]);
});

it("빠진 시트가 있으면 정상 31시트 뒤에서도 어느 시트인지 알린다", async () => {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const head = ["이용일","가맹점","이용금액","승인번호"];
  for(let i=1;i<=32;i++) XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([head,
    ["2026-08-01","합성문구",i===32?"1O,000":11000,900000+i]]),"카드이용내역"+i);
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([["사용 안내"],["원본을 확인하세요"]]),"안내");
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const {state,results} = (await formFile("sheets.xlsx",XLSX.write(wb,{type:"buffer"}))).json();
  expect(state.business.entries).toHaveLength(31);
  expect(results[0].message).toContain("카드이용내역32");
  expect(results[0].message).not.toContain("안내");
  expect(results[0].status).toBe("check");
});

it("2만 줄의 마지막 거래까지 읽고 ZIP의 다른 파일과 한 번에 되돌린다",async()=>{
  const {default:JSZip}=await import("jszip");
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const big = header + Array.from({length:20000},(_,i)=>`2025-08-02,합성문구,${i+1},${500000+i}`).join("\n");
  const zip = new JSZip().file("big.csv",big).file("bad.csv","안내,내용\n없음,없음")
    .file("end.csv",header+"2025-08-03,합성철물,1100,990001");
  const {results,state} = (await formFile("limits.zip",await zip.generateAsync({type:"nodebuffer"}))).json();
  expect(results.map((r:{status:string})=>r.status)).toEqual(["done","failed","done"]);
  expect(state.business.entries).toHaveLength(20001);
  expect(state.business.entries.reduce((n:number,e:{total:number})=>n+e.total,0)).toBe(200011100);
  const undo = (await app.inject({method:"POST",url:"/api/undo"})).json();
  expect(undo.business.entries).toHaveLength(0);
  expect(undo.business.docs).toHaveLength(0);
},30000);

it("ZIP 파일 수 50개는 모두 열고 51개는 처음부터 거절한다",async()=>{
  const {default:JSZip}=await import("jszip");
  const {members}=await import("../../../../services/api/src/archive");
  const zip = new JSZip();
  for (let i=0;i<50;i++) zip.file(i+".csv",String(i));
  const list = members(await zip.generateAsync({type:"nodebuffer"}));
  expect(list).toHaveLength(50);
  for(const [i,file] of list.entries()) expect(String(await file.read())).toBe(String(i));
  zip.file("last.csv","50");
  const tooMany = await zip.generateAsync({type:"nodebuffer"});
  expect(()=>members(tooMany)).toThrow(/50개/);
});

it("축소된 시트 범위 뒤의 거래도 읽거나 누락을 알린다",async()=>{
  const X=await import("xlsx");
  const wb=X.utils.book_new();
  X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([["이용일","가맹점","이용금액"],["2025-08-03","가",1100],["2025-08-04","나",2200]]),"카드이용내역");
  const zip=X.CFB.read(X.write(wb,{type:"buffer"}),{type:"buffer"});
  const page=X.CFB.find(zip,"/xl/worksheets/sheet1.xml")!;
  page.content=Buffer.from(Buffer.from(page.content).toString().replace('ref="A1:C3"','ref="A1:C2"'));
  page.size=page.content.length;
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const {results,state}=(await formFile("short.xlsx",X.CFB.write(zip,{type:"buffer",fileType:"zip"}) as Buffer)).json();
  if(results[0].status==="done") expect(state.business.entries.map((e:{total:number})=>e.total)).toEqual([1100,2200]);
  else expect(results[0].message).toMatch(/범위|원본/);
});

it("병합한 판매와 환불 머리글에서 결제수단별 금액이 바뀌지 않는다", async () => {
  const X = await import("xlsx");
  const wb = X.utils.book_new();
  const sh = X.utils.aoa_to_sheet([["매출인식시점","판매","","","환불","",""],
    ["","카드","기타","현금","현금","카드","기타"],["2026-11-30",11000,3300,2200,1100,"2,200-",0]]);
  sh["!merges"]=["A1:A2","B1:D1","E1:G1"].map(s=>X.utils.decode_range(s));
  X.utils.book_append_sheet(wb,sh,"매출");
  X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([["이용일","가맹점","이용금액"],["2026-11-30","합성문구",1100]]),"카드이용내역");
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const {results,state} = (await formFile("통합.xlsx",X.write(wb,{type:"buffer"}))).json();
  expect(results[0].status).toBe("done");
  const rows = state.business.entries.filter((r:{direction:string})=>r.direction==="sale");
  expect(rows.map((r:{evidence:string,total:number})=>[r.evidence,r.total])).toEqual([["card",8800],["cash_receipt",1100],["etc",3300]]);
});

it("수식이 남긴 소수점 찌꺼기는 화면에 보이는 금액으로 읽는다", async () => {
  const X = await import("xlsx");
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([["이용일","가맹점","이용금액","공급가액","부가세"],
    ["2026-08-01","합성문구",11000,{t:"n",v:9999.999999999998,z:"#,##0"},{t:"n",v:1000.0000000000018,z:"#,##0"}]]),"카드이용내역");
  await mode("business");
  await app.inject({method:"POST",url:"/api/clear",payload:{mode:"business"}});
  const {state} = (await formFile("formula.xlsx",X.write(wb,{type:"buffer"}))).json();
  expect(state.business.entries.map((e:{supply:number,vat:number,check?:string})=>[e.supply,e.vat,e.check])).toEqual([[10000,1000,undefined]]);
});

it("원본 받기에서 따옴표와 길이 경계의 이모지가 파일 이름 머리글을 깨지 않는다", async () => {
  await mode("business");
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file(`가게'"(1).csv`, header + "2025-09-10,합성상점,11000,910001");
  zip.file("a".repeat(159) + "📄.csv", header + "2025-09-10,합성상점,22000,910002");
  const { results } = (await formFile("names.zip", await zip.generateAsync({ type: "nodebuffer" }))).json();
  expect(results).toHaveLength(2);
  for (const { docId, name, status } of results) {
    expect.soft(status).toBe("done");
    const res = await app.inject("/api/documents/" + docId + "/file");
    expect.soft(res.statusCode).toBe(200);
    const filename = String(res.headers["content-disposition"]).split("UTF-8''")[1] ?? "";
    expect.soft(filename).toMatch(/^[^'"()\r\n]+$/);
    expect.soft(decodeURIComponent(filename)).toBe(name);
  }
}, 15000);
