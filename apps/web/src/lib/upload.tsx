import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { calculatePersonal, calculateVat } from "@taxflow/tax-core";
import { type Box, call, ConnectionError, useBox } from "./box";

export interface UploadResult {
  docId: string | null;
  name: string;
  status: "done" | "check" | "failed" | "same";
  message: string;
}
export interface UploadReport {
  mode: Box["mode"];
  results: UploadResult[];
  retry: File[];
  /** 이번에 올린 자료로 세금이 얼마나 달라졌는지. 양수면 그만큼 이득 */
  gain: number;
}
interface UploadContext {
  busy: number;
  progress: string;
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
    return before.personal.demo || before.personal.year !== after.personal.year ? 0 : calculatePersonal(after.personal).refund - calculatePersonal(before.personal).refund;
  }
  const { period } = after.business;
  return before.business.demo ? 0 : calculateVat(before.business, period).payable - calculateVat(after.business, period).payable;
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const { box, enqueue } = useBox();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState("");
  const [reports, setReports] = useState<Partial<Record<NonNullable<Box["mode"]>, UploadReport>>>({});
  const mode = box.mode;
  const report = mode ? reports[mode] ?? null : null;
  const [dragging, setDragging] = useState(false);
  const batch = useRef<File[]>([]);
  const refresh = useCallback(() => enqueue(async (_, publish) => {
    publish(await call<Box>("GET", "/api/state"));
  }).catch(() => toast.error("저장 결과를 확인하지 못했어요. 연결되면 다시 올려 주세요.")), [enqueue]);
  useEffect(() => {
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [refresh]);

  const send = useCallback(async (files: File[]) => {
    if (!mode || files.length === 0) return;
    if (batch.current.length + files.length > 50) {
      toast.error("한 번에 50개까지 올릴 수 있어요.");
      return;
    }
    const work = batch.current;
    work.push(...files);
    if (work.length > files.length) return; // 읽는 중에 놓은 파일도 같은 목록 끝에 추가한다.
    setProgress(`${work.length}개 준비 중`);
    setReports(previous => ({ ...previous, [mode]: undefined }));
    try {
      await enqueue(async (before, publish) => {
        if (mode !== before.mode) throw new Error("장부가 바뀌었어요. 올릴 장부를 고른 뒤 다시 올려 주세요.");
        let latest = before;
        const results: UploadResult[] = [];
        const retry: File[] = [];
        for (const [index, file] of work.entries()) {
          setProgress(`${work.length}개 중 ${index + 1}번째 읽는 중`);
          const form = new FormData();
          form.append("files", file, file.name);
          try {
            const response = await call<{ results: UploadResult[]; state: Box }>("POST", "/api/documents", form);
            const result = response.results[0];
            if (!result || response.state.mode !== mode) throw new ConnectionError();
            latest = response.state;
            publish(latest);
            results.push(result);
            if (result.status === "failed") retry.push(file);
          } catch (error) {
            if (error instanceof ConnectionError) {
              for (const pending of work.slice(index)) {
                retry.push(pending);
                results.push({ name: pending.name, docId: null, status: "failed", message: pending === file
                  ? "연결이 끊겨 저장 여부를 확인하지 못했어요. 다시 올려도 한 번만 계산해요." : "아직 보내지 못했어요." });
              }
              if (navigator.onLine) void refresh();
              break;
            }
            retry.push(file);
            results.push({ name: file.name, docId: null, status: "failed", message: (error as Error).message });
          }
        }
        const gain = gainOf(before, latest);
        setReports(previous => ({ ...previous, [mode]: { mode, results, retry, gain } }));
      });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      batch.current = [];
      setProgress("");
    }
  }, [enqueue, mode, refresh]);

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
    busy: progress ? batch.current.length : 0, progress, report, dragging, send, pick: () => input.current?.click(),
    dismiss: () => { if (mode) setReports(previous => ({ ...previous, [mode]: undefined })); },
  }), [progress, mode, report, dragging, send]);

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
