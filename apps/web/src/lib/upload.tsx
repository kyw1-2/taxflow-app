import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { calculatePersonal, calculateVat } from "@taxflow/tax-core";
import { type Box, call, useBox } from "./box";

export interface UploadResult {
  docId: string | null;
  name: string;
  status: "done" | "check" | "failed" | "same";
  message: string;
}
export interface UploadReport {
  results: UploadResult[];
  /** 이번에 올린 자료로 세금이 얼마나 달라졌는지. 양수면 그만큼 이득 */
  gain: number;
}
interface UploadContext {
  busy: number;
  report: UploadReport | null;
  dragging: boolean;
  pick: () => void;
  send: (files: File[]) => Promise<void>;
  dismiss: () => void;
}
const Context = createContext<UploadContext | null>(null);
const ACCEPT = "image/*,.heic,.pdf,.xlsx,.xls,.csv";

/** 좋아진 만큼. 예시 자료를 보던 중이면 비교할 값이 없다. */
function gainOf(before: Box, after: Box): number {
  if (after.mode === "personal") {
    return before.personal.demo ? 0 : calculatePersonal(after.personal).refund - calculatePersonal(before.personal).refund;
  }
  const { period } = after.business;
  return before.business.demo ? 0 : calculateVat(before.business, period).payable - calculateVat(after.business, period).payable;
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const { box, setBox } = useBox();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [report, setReport] = useState<UploadReport | null>(null);
  const [dragging, setDragging] = useState(false);
  const latest = useRef(box);
  latest.current = box;

  const send = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    if (files.length > 50) {
      toast.error("한 번에 50개까지 올릴 수 있어요.");
      return;
    }
    const before = latest.current;
    setBusy((count) => count + files.length);
    setReport(null);
    const form = new FormData();
    for (const file of files) form.append("files", file, file.name);
    try {
      const { results, state } = await call<{ results: UploadResult[]; state: Box }>("POST", "/api/documents", form);
      setBox(state);
      setReport({ results, gain: gainOf(before, state) });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy((count) => count - files.length);
    }
  }, [setBox]);

  // 화면 어디에 놓아도 올라간다.
  const ready = box.mode !== null;
  useEffect(() => {
    if (!ready) return;
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent) => { if (hasFiles(event)) { depth += 1; setDragging(true); } };
    const leave = (event: DragEvent) => { if (hasFiles(event)) { depth -= 1; if (depth <= 0) setDragging(false); } };
    const over = (event: DragEvent) => { if (hasFiles(event)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      void send([...(event.dataTransfer?.files ?? [])]);
    };
    const paste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length) void send(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, [ready, send]);

  const value = useMemo<UploadContext>(() => ({
    busy, report, dragging, send, pick: () => input.current?.click(), dismiss: () => setReport(null),
  }), [busy, report, dragging, send]);

  return (
    <Context.Provider value={value}>
      {children}
      <input
        ref={input} type="file" multiple accept={ACCEPT} hidden data-testid="file-input"
        onChange={(event) => {
          void send([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      {dragging && <div className="drop-veil"><p>여기에 놓으세요</p></div>}
    </Context.Provider>
  );
}

export function useUpload(): UploadContext {
  const value = useContext(Context);
  if (!value) throw new Error("UploadProvider가 필요해요.");
  return value;
}
