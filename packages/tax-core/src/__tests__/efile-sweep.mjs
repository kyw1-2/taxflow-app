// node --import tsx packages/tax-core/src/__tests__/efile-sweep.mjs
// 합성 자료 전용. 똑같은 장부 2,000개로 생성 결과와 첫 차단 사유를 센다.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { createBook } from "../index.ts";
import { efileBlock, efileInput } from "../../../../services/api/src/efile.ts";
import { exemptFiling } from "../../../../services/api/src/efile-exempt.ts";

let seed = 2112026;
function random(limit) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor(seed / 2 ** 32 * limit);
}
const pick = values => values[random(values.length)];
const today = "2027-01-15";
const counts = { general: {}, simplified: {}, exempt: {} };
const vat = [];
const count = (type, reason) => counts[type][reason] = (counts[type][reason] ?? 0) + 1;
for (let i = 0; i < 2000; i++) {
  const type = Object.keys(counts)[i % 3], exempt = type === "exempt";
  const book = createBook("2026-12-30");
  book.period = { year: 2026, half: 2 };
  const [industryCode, bizType] = exempt ? ["523511", "도서"] :
    pick([["525101","소매업"],["552101","음식점"],["551002","숙박업"],["222102","제조업"]]);
  Object.assign(book.profile, { taxpayer:type, name:"합성상점", owner:"예시", industryCode, bizType, bizItem:bizType,
    address:"예시시", phone:"0000000000", bizNo:exempt ? "0009000001" : "0".repeat(10), openDate:pick(["2026-02-03","2024-01-01"]) });
  Object.assign(book.answers, {consumerFacing:!!random(2), selfFiling:!!random(2), vatPrepaid:random(2) ? random(100000) : 0});
  const input = { hometaxId:"fixture", ownerIdNo:"0101013"+"0".repeat(6), scope:"single", sales:"02", purchases:"02", taxPurchases:"02" };
  function add(direction, evidence, total) {
    const tax = exempt ? 0 : Math.round(total/11);
    book.entries.push({id:"e"+book.entries.length, docIds:[], date:"2026-09-0"+(1+random(9)), merchant:"합성상점",
      direction, evidence, supply:total-tax, vat:tax, total, account:direction==="sale"?"sales":"goods", use:"business",
      reason:"", merchantNo:"0009000001", registered:true, electronic:!!random(2)});
  }
  const scenario = random(24);
  if (scenario !== 0) {
    add("sale","card",10000+random(59000000));
    add("sale",pick(["etc","cash_receipt"]),10000+random(10000000));
    if (random(2)) add("sale",exempt?"invoice":"tax_invoice",11*(10+random(500000)));
    const purchases = random(6);
    for (let j=0;j<purchases;j++) add("purchase",pick(["cash_receipt","card",exempt?"invoice":"tax_invoice"]),11*(10+random(300000)));
  }
  if (scenario===1) book.profile.owner="";
  if (scenario===2) book.entries[0].check="합성 확인";
  if (scenario===3) {
    add("purchase",exempt?"invoice":"tax_invoice",11000);
    delete book.entries.at(-1).electronic;
  }
  if (scenario===4 && !exempt) {
    add("purchase","card",11000);
    book.entries.at(-1).registered=false;
  }
  if (scenario===5 && type==="simplified") {
    add("sale","tax_invoice",11000);
    book.entries.at(-1).date="2026-05-01";
  }
  if (scenario===6 && exempt) input.closedOn=book.profile.closeDate="2026-10-31";
  if (scenario===7 && exempt) book.profile.industryCode="701101";
  if (scenario===8 && exempt) delete input.scope;
  if (exempt) {
    const {file,view}=exemptFiling(book,input,today);
    if (file) {
      assert.equal(file.bytes.length,1204);
      assert.equal(Number(file.bytes.toString("ascii",602,617)),book.entries.filter(e=>e.direction==="sale").reduce((n,e)=>n+e.total,0));
    }
    count(type,file?"ok":view.block ?? view.missing.map(m=>m.key).join(","));
  } else {
    const block=efileBlock(book,today);
    if (block) count(type,block);
    else {
      const {input:payload,expect}=efileInput(book,{...input,premises:{owned:true,tables:3,chairs:7,employees:1}},today);
      vat.push({ ...payload, _expect:expect });
    }
  }
}

// 실제 어댑터를 한 인터프리터에서 호출한다. 매번 새 파일을 읽고 없앤다.
const dir=mkdtempSync(path.join(process.cwd(),".efile-fixture-"));
try {
  const output=JSON.parse(execFileSync("python3",["-I","-B","-c",`
import sys, json, io, pathlib, contextlib
sys.path.insert(0,sys.argv[1])
import run
rows=json.load(sys.stdin)
results=[]
for row in rows:
    row["_out_dir"]=sys.argv[2]
    sys.stdin=io.TextIOWrapper(io.BytesIO(json.dumps(row).encode()))
    with contextlib.redirect_stdout(io.StringIO()) as out:
        run.main()
    reply=json.loads(out.getvalue())
    if reply["ok"]:
        file=pathlib.Path(sys.argv[2])/reply["filename"]
        parsed=run.krvat.parse(file.read_bytes())
        assert not run.krvat.errors(parsed["issues"])
        assert run.krvat.encode(parsed["records"])==file.read_bytes()
        file.unlink()
        results.append("ok")
    elif reply.get("different"):
        results.append("different:"+reply["different"][0]["name"])
    else:
        results.append("issue:"+reply["issues"][0]["code"])
print(json.dumps(results))
`,path.resolve(import.meta.dirname,"../../../../vendor/krvat"),dir],
    {input:JSON.stringify(vat),encoding:"utf8",timeout:60000}));
  assert.equal(output.length,vat.length);
  output.forEach((reason,index)=>count(vat[index].taxpayer_type,reason));
} finally { rmSync(dir,{recursive:true,force:true}); }
console.log(counts);
assert.deepEqual(Object.values(counts).map(c=>c.ok),[552,534,551]);
