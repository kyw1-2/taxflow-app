import { type ReactNode, useState } from "react";
import { useLocation } from "react-router-dom";
import { businessMaterials, personalMaterials, type Material } from "@taxflow/tax-core";
import { useBox, useUndo } from "../lib/box";
import { useUpload } from "../lib/upload";

export function Materials() {
  const { box, act } = useBox();
  const { hash } = useLocation();
  const { busy, pick } = useUpload();
  const undo = useUndo();
  const [saving, setSaving] = useState(false);
  const list = box.mode === "personal" ? personalMaterials(box.personal, box.today) : businessMaterials(box.business, box.today);
  const todo = [...list.filter(m => m.state === "missing"), ...list.filter(m => m.state === "maybe")];
  const skip = async (m: Material) => {
    setSaving(true);
    if (await act("POST", `/api/materials/${encodeURIComponent(m.id)}/skip`)) undo(`${m.title} 항목을 뺐어요`);
    setSaving(false);
  };
  if (!todo.length) return null;
  return <section className="card materials" aria-label="신고 자료">
    <h2>더 필요한 자료 {todo.length}개</h2>
    {todo.map(m => <details key={m.id} className="more" id={`material-${m.id}`} open={hash === `#material-${m.id}`}>
      <summary>{m.title}{m.state === "maybe" && <span className="tag warn">해당하면</span>}</summary>
      <div className="block">
        <p className="note">{m.why}</p><p>{m.how}</p>
        <div className="form-actions">
          <button type="button" className="button" disabled={!!busy} onClick={pick}>자료 올리기</button>
          {m.skippable && <button type="button" className="button quiet" disabled={saving || !!busy} onClick={() => void skip(m)}>해당 없음</button>}
        </div>
      </div>
    </details>)}
  </section>;
}

/** 이미 끝난 자료와 계산 근거는 할 일보다 아래에 접어 둔다. */
export function Backing({ reasons, children }: { reasons: string[]; children?: ReactNode }) {
  const { box } = useBox();
  const list = box.mode === "personal" ? personalMaterials(box.personal, box.today) : businessMaterials(box.business, box.today);
  const done = list.filter(m => m.state === "done");
  if (!done.length && !reasons.length) return null;
  return <div className="card backing">
    {reasons.length > 0 && <details className="more"><summary>확인할 계산 근거 {reasons.length}건</summary>
      <ul className="notes">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>{children}</details>}
    {done.length > 0 && <details className="more"><summary>준비한 자료 {done.length}개</summary>
      <ul className="notes">{done.map(m => <li key={m.id}>✓ {m.title}</li>)}</ul></details>}
  </div>;
}
