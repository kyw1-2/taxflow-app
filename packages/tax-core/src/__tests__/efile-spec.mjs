// 국세청 자료실 1254의 .doc 원본을 인수로 받는 오프라인 대조. 원문은 저장소에 넣지 않는다.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import XLSX from "xlsx";

const spec = JSON.parse(readFileSync(new URL("../../../../vendor/krvat/krvat/specs/2026-11.json", import.meta.url)));
const bytes = readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(bytes).digest("hex"), spec.source.sha256);

// 이 판의 Word 97 조각표(1Table, CLX)에서 최종 본문만 순서대로 복원한다.
const doc = XLSX.CFB.read(bytes, { type: "buffer" });
const stream = name => XLSX.CFB.find(doc, name).content;
const word = stream("WordDocument"), table = stream("1Table");
const clx = word.readUInt32LE(418);
assert.equal(table[clx], 2);
const count = (table.readUInt32LE(clx + 1) - 4) / 12;
const cp = i => table.readUInt32LE(clx + 5 + i * 4);
let text = "";
for (let i = 0; i < count; i++) {
  const offset = table.readUInt32LE(clx + 5 + (count + 1) * 4 + i * 8 + 2);
  assert.ok(offset < word.length);
  text += word.subarray(offset, offset + 2 * (cp(i + 1) - cp(i))).toString("utf16le");
}
const clean = s => (s ?? "").replace(/[\s\x00-\x1f]/g, "");
const cells = text.slice(0, word.readUInt32LE(76)).split("\x07").map(clean);
const tables = [];
for (const [i, type] of cells.entries()) {
  if (!["CHAR", "CAHR", "NUMBER"].includes(type)) continue;
  const [size, scale = 0] = cells[i + 1].split(/[.,]/).map(Number);
  const end = Number(cells[i + 2]);
  if (end === size) tables.push([]);
  tables.at(-1).push({ i, type, size, scale, end });
}
assert.equal(tables.length, 118);
assert.equal(tables.flat().length, 1759);
// 매입 계산서 A·B는 매출 A·B와 공용으로 바뀌어 삭제됐다고 원문에 명시되어 있다.
assert.deepEqual(tables.splice(107, 2).map(t => t.length), [16, 12]);
assert.equal(tables.length, Object.keys(spec.records).length);
let checked = 0;
for (const [index, [id, record]] of Object.entries(spec.records).entries()) {
  const rows = tables[index];
  if (id === "M120900.18") {
    // 원문의 일련번호(CAHR 6) 누락과 누적 23→52 오류. 이 레코드를 사용 가능으로 표시하면 안 된다.
    assert.equal(rows[2].type, "CAHR");
    assert.equal(rows[2].size, 6);
    assert.ok(record.anomalies.length);
    continue;
  }
  assert.deepEqual(record.anomalies, []);
  assert.equal(rows.length, record.fields.length, id);
  let start = 0;
  for (const [n, field] of record.fields.entries()) {
    const { i, type, size, scale, end } = rows[n];
    const key = id + " " + field.name;
    // 신고서 항목 번호 열이 있거나 같은 이름에 합계 구분 접두사가 붙는 경우를 포함한다.
    assert.ok(cells.slice(i - 2, i).some(s => s && (clean(field.name) === s || clean(field.name).endsWith("_" + s))), key);
    assert.deepEqual([field.start, field.length, field.type, field.scale ?? 0, start + size], [start, size, type, scale, end], key);
    assert.equal(clean(field.null), cells[i + 3], key);
    assert.equal(clean(field.check), cells[i + 4], key);
    assert.equal(!!field.required, /notnull/i.test(cells[i + 3]), key);
    const multi = (id.startsWith("TI.") && /공급가액$|세액$/.test(field.name)) ||
      (id.startsWith("EXP.") && /^(외화|원화)금액/.test(field.name));
    assert.equal(field.sign, multi ? "multikey" : "minus", key);
    start = end;
    checked++;
  }
  assert.equal(start, record.length, id);
}
assert.equal(checked, 1716);
console.log("국세청 2026-11 원문 대조 통과 · 115개 레코드 1716칸 · 지원 제외 M120900.18");
