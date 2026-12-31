import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { calculatePersonal, calculateVat } from "@taxflow/tax-core";
import { type Box, call, ConnectionError, useBox } from "./box";
import { useHometax } from "./hometax";

export interface UploadResult {
  docId: string | null;
  name: string;
  status: "done" | "check" | "failed" | "same";
  message: string;
  /** password: 같은 파일을 form의 password와 함께 다시 보내면 된다. unreadable: 다시 보내도 똑같이 못 읽는다. */
  reason?: "password" | "unreadable";
}
export interface UploadReport {
  mode: Box["mode"];
  hometax?: UploadResult[];
  results: UploadResult[];
  retry: File[];
  locked: File[];
  failures: Map<File, UploadResult[]>;
  /** 이번에 올린 자료로 세금이 얼마나 달라졌는지. 양수면 그만큼 이득 */
  gain: number;
}
interface UploadContext {
  busy: number;
  hometax: ReturnType<typeof useHometax>;
  progress: string;
  report: UploadReport | null;
  dragging: boolean;
  pick: () => void;
  send: (files: File[], password?: string) => Promise<void>;
  dismiss: () => void;
  dismissManual: () => void;
}
const Context = createContext<UploadContext | null>(null);
const ACCEPT = "image/*,.heic,.pdf,.xlsx,.xls,.csv,.zip";

async function droppedFiles(transfer: DataTransfer) {
  // 드롭이 끝나기 전에 모든 항목의 핸들을 확보한다. Chrome은 한 번에 최대 100개만 준다.
  const items = [...transfer.items].filter(item => item.kind === "file");
  const entries = items.map(item => item.webkitGetAsEntry?.() ?? item.getAsFile());
  if (!entries.length) return [...transfer.files];
  const files: File[] = [];
  async function visit(entry: FileSystemEntry | File) {
    if (entry.name.startsWith(".") || entry.name === "__MACOSX") return;
    if (entry instanceof File) files.push(entry);
    else if (entry.isFile) {
      if (/\.(jpe?g|png|webp|gif|bmp|heic|pdf|xlsx?|csv|zip)$/i.test(entry.name)) {
        files.push(await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail)));
      }
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      while (true) {
        const children = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!children.length) break;
        for (const child of children) await visit(child);
      }
    }
  }
  for (const entry of entries) if (entry) await visit(entry);
  return files;
}

/** 좋아진 만큼. 예시 자료를 보던 중이면 비교할 값이 없다. */
function gainOf(before: Box, after: Box): number {
  if (after.mode === "personal") {
    if (before.personal.demo || before.personal.year !== after.personal.year) return 0;
    // 소득이나 이미 낸 세금을 새로 안 것은 절세가 아니다. 같은 소득에서 줄어든 세금만 센다.
    const [old, now] = [calculatePersonal(before.personal), calculatePersonal(after.personal)];
    return old.ready && old.gross === now.gross && old.freelance === now.freelance ? old.finalTax - now.finalTax : 0;
  }
  if (before.business.profile.taxpayer !== "general" || after.business.profile.taxpayer !== "general") return 0;
  const { period } = after.business;
  return before.business.demo ? 0 : calculateVat(before.business, period).payable - calculateVat(after.business, period).payable;
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const { box, enqueue, reading } = useBox();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState("");
  const [reports, setReports] = useState<Partial<Record<NonNullable<Box["mode"]>, UploadReport>>>({});
  const mode = box.mode;
  const hometax = useHometax(gainOf);
  const report = mode ? reports[mode] ?? null : null;
  // 직접 올린 파일은 재시도할 때 File이 필요하다. 폴더에서 읽은 결과와는 보여 줄 때만 합친다.
  const batches = hometax?.batches;
  const combined = useMemo<UploadReport | null>(() => {
    if (!batches?.length) return report;
    const rows = batches.flatMap(batch => batch.results);
    if (!rows.length) return report;
    return { mode, retry: [], locked: [], failures: new Map(), ...report, hometax: rows,
      results: [...report?.results ?? [], ...rows], gain: batches.reduce((sum, b) => sum + b.gain, report?.gain ?? 0) };
  }, [batches, mode, report]);
  // 여러 파일은 차례로 읽는다. 나중에 올린 합계표가 앞선 파일의 보류 여부도 바꾼다.
  const current = useMemo(() => {
    if (!combined || mode !== "business") return combined;
    const docs = new Map(box.business.docs.map(doc => [doc.id, doc]));
    const results = combined.results.map(item => {
      const doc = item.docId && docs.get(item.docId);
      return doc && doc.type === "table" && (item.status === "done" || item.status === "check")
        ? { ...item, status: doc.status, message: doc.message } : item;
    });
    return { ...combined, results };
  }, [combined, mode, box.business.docs]);
  const [dragging, setDragging] = useState(false);
  const batch = useRef<File[]>([]);
  const refresh = useCallback(() => enqueue(async (_, publish) => {
    publish(await call<Box>("GET", "/api/state"));
  }).catch(() => toast.error("저장 결과를 확인하지 못했어요. 연결되면 다시 올려 주세요.")), [enqueue]);
  useEffect(() => {
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [refresh]);

  const send = useCallback(async (files: File[], password?: string) => {
    if (!mode || files.length === 0) return;
    const retrying = report && (files === report.retry || files === report.locked);
    if (retrying && batch.current.length) return;
    const work = batch.current;
    work.push(...files);
    if (work.length > files.length) return; // 읽는 중에 놓은 파일도 같은 목록 끝에 추가한다.
    setProgress(`${work.length}개 준비 중`);
    setReports(previous => ({ ...previous, [mode]: undefined }));
    let finish = () => {};
    reading.current = new Promise((resolve) => { finish = resolve; });
    // 새로 올리거나 장부를 오갈 때도 아직 해결하지 않은 파일은 원래 장부에 남긴다.
    const failures = new Map(report?.failures ?? []);
    const replaced = new Set(files.flatMap(file => failures.get(file) ?? []));
    for (const file of files) failures.delete(file);
    const results = retrying ? report.results.filter(r => !replaced.has(r)) : [...failures.values()].flat();
    let gain = retrying ? report.gain : 0;
    const record = (file: File, incoming: UploadResult[]) => {
      // 같은 ZIP을 다시 보내면 먼저 읽은 파일도 same으로 온다. 그 파일의 확인 안내와 성공 건수를 유지한다.
      const prior = retrying && report.failures.get(file);
      const rows = prior ? incoming.map((row, index) => {
        const old = prior[index];
        return row.status === "same" && row.docId && old?.docId === row.docId && (old.status === "done" || old.status === "check") ? old : row;
      }) : incoming;
      results.push(...rows);
      // 다시 보내도 못 읽는 파일은 이번 결과에서만 알린다. 올린 파일 목록에는 남아 있다.
      if (rows.some(r => (r.status === "failed" && r.reason !== "unreadable") || r.reason === "password")) failures.set(file, rows);
    };
    try {
      let connected = true;
      for (const [index, file] of work.entries()) {
        setProgress(`${work.length}개 중 ${index + 1}번째 읽는 중`);
        // 파일마다 줄을 다시 서서, 읽는 동안 고친 값도 파일 사이에 바로 저장된다.
        await enqueue(async (before, publish) => {
          if (before.mode !== mode) return;
          const form = new FormData();
          // 재시도 도중 새로 놓은 파일에는 암호를 보내지 않는다.
          if (password && index < files.length) form.append("password", password);
          form.append("files", file, file.name);
          try {
            const { results: rows, state } = await call<{ results: UploadResult[]; state: Box }>("POST", "/api/documents", form, mode);
            if (!rows.length || state.mode !== mode) throw new ConnectionError();
            publish(state);
            gain += gainOf(before, state);
            record(file, rows);
          } catch (error) {
            connected = !(error instanceof ConnectionError);
            record(file, [{ name: file.name, docId: null, status: "failed", message: connected
              ? (error as Error).message : "연결이 끊겨 저장 여부를 확인하지 못했어요. 다시 올려도 한 번만 계산해요." }]);
          }
        });
        if (connected) continue;
        for (const pending of work.slice(index + 1)) {
          record(pending, [{ name: pending.name, docId: null, status: "failed", message: "아직 보내지 못했어요." }]);
        }
        if (navigator.onLine) void refresh();
        break;
      }
      const locked: File[] = [], retry: File[] = [];
      for (const [file, rows] of failures) (rows.some(r => r.reason === "password") ? locked : retry).push(file);
      setReports(previous => ({ ...previous, [mode]: { mode, results, retry, locked, failures, gain } }));
    } finally {
      batch.current = [];
      setProgress("");
      finish();
    }
  }, [enqueue, mode, reading, refresh, report]);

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
      if (event.dataTransfer) void droppedFiles(event.dataTransfer).then(files => {
        if (!files.length) toast.error("올릴 수 있는 파일이 없어요.");
        else void send(files);
      }, () => toast.error("폴더를 읽지 못했어요. 파일을 골라 주세요."));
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

  const clearReport = () => { if (mode) setReports(previous => ({ ...previous, [mode]: undefined })); };
  const dismissManual = () => { if (!report?.failures.size) clearReport(); };
  const value: UploadContext = {
    busy: progress ? batch.current.length : 0, progress, report: current, dragging, send, hometax, pick: () => input.current?.click(),
    dismissManual, dismiss: () => { clearReport(); hometax?.dismiss(); },
  };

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
