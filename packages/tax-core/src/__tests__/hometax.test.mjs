import { createServer } from "node:http";
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { localApi } from "./local-api.mjs";

// 틸코의 공개 규격대로 답하는 가짜 서버. 모든 이름과 번호는 합성이다.
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
const KEY = "synthetic-key-0001";
const SECRET = ["BusinessNumber", "UserName", "BirthDate", "UserCellphoneNumber"];
const token = { CxId: "cx", ReqTxId: "req", Token: "tok", TxId: "tx" };
const card = (n, extra) => ({ aprvDt: "20260803", crcmClNm: "합성카드", busnCrdCardNoEncCntn: "9410123412341234", mrntTxprDscmNoEncCntn: "1208147521",
  mrntTxprNm: "합성문구 " + n, splCft: 10000 * n, vaTxamt: 1000 * n, tip: "0", totaTrsAmt: 11000 * n, tfbNm: "문구", ddcYnNm: "공제", ...extra });
const cash = extra => ({ trsDt: "20260805", mrntTxprDscmNoEncCntn: "1208147521", mrntTxprNm: "합성마트", splCft: "20000", vaTxamt: 2000, tip: 0, totaTrsAmt: 22000,
  aprvNo: "100200301", trsClNm: "승인거래", prhTxamtDdcYn: "Y", ...extra });
let approved, broken, seen, tilko, server, call;

beforeAll(async () => {
  tilko = createServer(async (request, response) => {
    const send = body => response.setHeader("Content-Type", "application/json").end(JSON.stringify(body));
    const url = new URL(request.url, "http://x");
    if (url.pathname === "/api/Auth/GetPublicKey") {
      return send({ PublicKey: url.searchParams.get("APIkey") === KEY ? publicKey.export({ format: "der", type: "spki" }).toString("base64") : null });
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const aes = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(request.headers["enc-key"], "base64"));
    const body = JSON.parse(raw);
    for (const name of SECRET) if (name in body) {
      const open = createDecipheriv("aes-128-cbc", aes, Buffer.alloc(16));
      body[name] = open.update(body[name], "base64", "utf8") + open.final("utf8");
    }
    const id = url.pathname.split("/").at(-1);
    seen.push({ id, raw, ...body });
    if (id === "SimpleAuthRequest") return send({ ErrorCode: 0, ResultData: token });
    if (!approved) return send({ ErrorCode: 1, Message: "인증을 완료해 주세요", Result: null });
    if (id === broken) return send({ ErrorCode: 2, TargetMessage: "점검 중입니다" });
    if (body.StartDate !== "20260701") return send({ ErrorCode: 9, TargetMessage: "조회된 내역이 없습니다." });
    send({ ErrorCode: 0, Result: {
      UTECRCB023: [card(1), card(2, { ddcYnNm: "불공제" }), card(1, { splCft: -10000, vaTxamt: -1000, totaTrsAmt: -11000, aprvDt: "20260804" })],
      UTECRCB005: [cash()],
      UTECRCB013: [{ trsDt: "20260806", splCft: 50000, vaTxamt: 5000, tip: 0, totaTrsAmt: 55000, aprvNo: "100200302", trsClNm: "승인거래", cshptUsgClNm: "소득공제" },
        { trsDt: "20260807", splCft: 50000, vaTxamt: 5000, tip: 0, totaTrsAmt: 55000, aprvNo: "100200303", trsClNm: "취소거래", cshptUsgClNm: "소득공제" }],
    }[id] });
  }).listen(0, "127.0.0.1");
  await new Promise(done => tilko.once("listening", done));
  server = await localApi({ env: { TAXFLOW_TILKO_URL: `http://127.0.0.1:${tilko.address().port}` } });
  call = server.client();
  seen = [];
}, 15000);
afterAll(async () => { await server?.stop(); tilko?.close(); });
const json = async (route, body, method) => { const r = await call(route, body, method); return { status: r.status, ...await r.json() }; };
const person = { provider: "kakao", name: "홍길동", birth: "1990-01-31", phone: "010-0000-0000" };

it("키 확인부터 승인, 이어받기, 장부 반영과 되돌리기까지", async () => {
  await json("mode", { mode: "business" });
  expect((await json("hometax/key", { key: "wrong-key-0000" }, "PUT")).message).toContain("키가 맞지 않아요");
  const ready = await json("hometax/key", { key: KEY }, "PUT");
  expect(ready.hometax).toEqual({ ready: true });
  expect(JSON.stringify(ready)).not.toContain(KEY);
  const file = path.join(server.dir, "hometax.json");
  expect((await stat(file)).mode & 0o777).toBe(0o600);

  expect((await json("hometax/request", person)).message).toContain("사업자등록번호");
  await json("profile", { bizNo: "1208147521", openDate: "2020-01-01" }, "PATCH");
  await json("period", { year: 2026, half: 2 }, "PATCH");
  const asked = await json("hometax/request", person);
  expect(asked.business.profile).toMatchObject({ owner: "홍길동", birth: "1990-01-31", mobile: "010-0000-0000" });
  expect(seen[0]).toMatchObject({ UserName: "홍길동", BirthDate: "19900131", UserCellphoneNumber: "01000000000", PrivateAuthType: "0" });
  expect(seen[0].raw).not.toMatch(/홍길동|19900131|01000000000/);

  const early = await json("hometax/fetch", undefined, "POST");
  expect(early).toMatchObject({ status: 502 });
  expect(early.message).toContain("승인했는지");

  approved = true;
  broken = "UTECRCB013";
  const first = await json("hometax/fetch", undefined, "POST");
  expect(first.results.filter(r => r.status === "failed").every(r => r.message === "점검 중입니다")).toBe(true);
  expect(first.state.business.entries).toHaveLength(4);
  broken = null;
  const asks = seen.length;
  const { results, state } = await json("hometax/fetch", undefined, "POST");
  // 이미 받은 내역은 다시 묻지 않는다. 물을 때마다 요금이 든다.
  expect(seen.slice(asks).every(s => s.id === "UTECRCB013")).toBe(true);
  expect(results.map(r => r.status)).toEqual(["same", "same", "done"]);
  const { entries, docs } = state.business;
  expect(docs).toHaveLength(3);
  expect(entries.filter(e => e.direction === "purchase").map(e => e.total).sort((a, b) => a - b)).toEqual([-11000, 11000, 22000, 22000]);
  expect(entries.filter(e => e.direction === "sale").map(e => e.total).sort((a, b) => a - b)).toEqual([-55000, 55000]);
  expect(entries.filter(e => e.check)).toEqual([]);
  const cards = entries.filter(e => e.evidence === "card");
  expect(cards.every(e => e.registered && e.cardNo === "9410-****-****-1234" && e.merchantNo === "120-81-47521")).toBe(true);
  expect(cards.filter(e => e.vatBlocked)).toHaveLength(1);
  expect(new Set(seen.slice(1).map(s => s.BusinessNumber))).toEqual(new Set(["1208147521"]));

  // 홈택스에서 받은 엑셀을 따로 올려도 한 번만 센다.
  const form = new FormData();
  form.append("file", new Blob(["현금영수증 매입내역\n매입일시,가맹점명,공급가액,부가세,매입금액,승인번호\n2026-08-05 10:00:00,합성마트,20000,2000,22000,100200301"]), "현금영수증 매입내역.csv");
  expect((await json("documents", form)).state.business.entries).toHaveLength(entries.length);

  const undone = await json("undo", undefined, "POST");
  expect(undone.business.docs).toHaveLength(3);
  const backup = Buffer.from(await (await call("backup.zip")).arrayBuffer());
  expect(backup.includes(KEY)).toBe(false);
  expect((await json("hometax/key", undefined, "DELETE")).hometax).toEqual({ ready: false });
  await expect(readFile(file)).rejects.toThrow();
}, 30000);

it("여러 사람이 쓰는 서버에서는 열지 않는다", async () => {
  const shared = await localApi({ shared: true });
  try {
    const visit = shared.client(1);
    expect((await (await visit("state")).json()).hometax).toBeNull();
    for (const [route, body, method] of [["hometax/key", { key: KEY }, "PUT"], ["hometax/request", person], ["hometax/fetch", undefined, "POST"]]) {
      expect((await visit(route, body, method)).status).toBe(404);
    }
  } finally { await shared.stop(); }
}, 15000);
