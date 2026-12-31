import { suggestedTenants, type Tenant } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { comma, toNumber } from "../lib/format";
import { Field } from "./base";

/** "지하 1층", "2층", "1~3층"처럼 적어도 신고서 모양(B1, 2, 1-3)으로 맞춘다. */
export const floorOf = (text: string) => text.toUpperCase().replace(/지하\s*/g, "B").replace(/[~～–]/g, "-").replace(/[^BML\d,-]/g, "").slice(0, 10);
/** 평으로 적으면 제곱미터로 바꾼다. */
export function areaOf(text: string) {
  const number = Number(/[\d,]+(\.\d+)?/.exec(text)?.[0].replaceAll(",", "") ?? "");
  if (!number) return "";
  return String(Math.round(number * (text.includes("평") ? 400 / 121 : 1) * 100) / 100);
}

/** 상가 임대인의 세입자. 이름·번호·월세는 올린 세금계산서에서 미리 채운다. */
export function Tenants() {
  const { box, act } = useBox();
  const book = box.business, stored = book.tenants ?? [];
  const rows = [...stored, ...suggestedTenants(book, book.period)];
  const save = (list: Tenant[], undo?: string) => act("PATCH", "/api/tenants", list, undo ? { undo } : undefined);
  const edit = (row: Tenant, patch: Partial<Tenant>) =>
    save(stored.some(t => t.id === row.id) ? stored.map(t => t.id === row.id ? { ...t, ...patch } : t) : [...stored, { ...row, ...patch }]);
  const dates = ({ from, to }: Tenant, patch: { from?: string; to?: string }) => {
    const next = { from, to, ...patch };
    return { from: next.from || undefined, to: next.to || undefined };
  };
  return (
    <section className="card" id="tenants">
      <h2>세입자</h2>
      <p className="note">보증금의 이자를 부가세에 넣고 신고 파일의 임대 명세서를 만들어요. 세금계산서를 올리면 이름과 월세를 채워 드려요.</p>
      {rows.map((row, index) => (
        <fieldset className="tenant" key={row.id}>
          <legend>{row.name || `세입자 ${index + 1}`}</legend>
          <div className="grid tight">
            <Field label="상호나 이름" value={row.name} onSave={name => edit(row, { name: name.trim().slice(0, 30) })} />
            <Field label="사업자등록번호" placeholder="숫자 10자리" value={row.no} onSave={no => edit(row, { no: no.replace(/\D/g, "") })} />
            <Field label="층" placeholder="예: 1, 지하 1" value={row.floor} onSave={floor => edit(row, { floor: floorOf(floor) })} />
            <Field label="호 (있으면)" value={row.unit} onSave={unit => edit(row, { unit: unit.trim().slice(0, 10) })} />
            <Field label="면적 (㎡)" placeholder="예: 85.5 또는 25평" value={row.area} onSave={area => edit(row, { area: areaOf(area) })} />
            <Field label="보증금" money placeholder="없으면 0" value={row.deposit === null ? "" : comma(row.deposit)} onSave={value => edit(row, { deposit: toNumber(value) })} />
            <Field label={book.profile.taxpayer === "general" ? "월세 (부가세 빼고)" : "월세 (부가세 포함)"} money placeholder="한 달 금액" value={row.rent === null ? "" : comma(row.rent)} onSave={value => edit(row, { rent: toNumber(value) })} />
          </div>
          <details className="more" open={!!(row.from || row.to)}>
            <summary>이 기간에 들어오거나 나갔어요</summary>
            <div className="grid tight">
              <Field label="들어온 날" type="date" value={row.from ?? ""} onSave={from => edit(row, dates(row, { from }))} />
              <Field label="나간 날" type="date" value={row.to ?? ""} onSave={to => edit(row, dates(row, { to }))} />
            </div>
          </details>
          {stored.some(t => t.id === row.id) && <button type="button" className="button quiet" onClick={() => void save(stored.filter(t => t.id !== row.id), "세입자를 지웠어요.")}>{row.name || "이 세입자"} 지우기</button>}
        </fieldset>
      ))}
      <button type="button" className="button quiet" onClick={() => void save([...stored, { id: crypto.randomUUID(), name: "", no: "", floor: "", unit: "", area: "", deposit: null, rent: null }])}>세입자 추가</button>
    </section>
  );
}
