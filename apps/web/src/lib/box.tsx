import { type ReactNode, type RefObject, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { viewedPeriod, type Book, type PersonalBook } from "@taxflow/tax-core";
import { clearCells } from "./copyProgress";

export type Mode = "business" | "personal";
export interface Box {
  mode: Mode | null;
  business: Book;
  personal: PersonalBook;
  today: string;
  hometax: { on: boolean; folder: string } | null;
  /** 여러 사람이 같이 쓰는 체험 서버인지 */
  shared: boolean;
  appVersion: string;
}

export class ConnectionError extends Error {}
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly unreadable = false) { super(message); }
}

// 변경 번호는 해당 응답을 보여 주는 동안에만 사용한다. 다른 탭의 직전 작업은 취소하지 않는다.
const undoOf = new WeakMap<object, string>();
// 한 번 고른 대로 함께 바뀐 같은 거래처의 건수
const alsoOf = new WeakMap<object, number>();

export async function call<T>(method: string, url: string, body?: unknown, mode?: Mode | null, undo?: string, period?: string): Promise<T> {
  let response: Response;
  try {
    const headers = new Headers();
    if (undo) headers.set("X-TaxFlow-Undo", undo);
    if (mode) headers.set("X-TaxFlow-Mode", mode);
    if (period) headers.set("X-TaxFlow-Period",period);
    const json = body !== undefined && !(body instanceof FormData);
    if (json) headers.set("Content-Type", "application/json");
    response = await fetch(url, { method, headers, body: body instanceof FormData ? body : JSON.stringify(body) });
  } catch {
    throw new ConnectionError("연결이 끊겼어요. 연결 상태를 확인한 뒤 다시 시도해 주세요.");
  }
  const data = (await response.json().catch(() => null)) as (T & { message?: string; unreadable?: boolean }) | null;
  if (!data) throw new ConnectionError("저장 결과를 받지 못했어요. 연결 상태를 확인해 주세요.");
  if (!response.ok) throw new ApiError(data.message ?? "처리하지 못했어요. 잠시 뒤 다시 해 주세요.", response.status, data.unreadable);
  const also = Number(response.headers.get("X-TaxFlow-Also"));
  if (also) alsoOf.set(data, also);
  const action = response.headers.get("X-TaxFlow-Undo");
  if (action && typeof data === "object") {
    const state = "state" in data ? data.state : data;
    if (state && typeof state === "object") undoOf.set(state, action);
  }
  return data;
}

/** 내려받는 주소. 다른 탭에서 장부를 바꿨다면 그 장부를 내려 주지 않는다. */
export const fileUrl = (box: Pick<Box, "mode" | "business" | "personal">, path: string) => `${path}${path.includes("?") ? "&" : "?"}book=${box.mode}&period=${viewedPeriod(box) ?? ""}`;

type Publish = (next: Box, keepUndo?: boolean) => void;
interface BoxContext {
  box: Box;
  undoToast: RefObject<string | number | null>;
  enqueue: (work: (current: Box, publish: Publish) => Promise<void>) => Promise<void>;
  /** 파일을 다 읽으면 끝난다. 장부를 통째로 바꾸는 일은 이것을 기다린다. */
  reading: RefObject<Promise<void>>;
  /** 바꾸고 화면을 새 값으로 갈아 끼운다. 성공하면 true. undo를 주면 그 말과 함께 되돌리기 버튼을 띄운다. */
  act: (method: "POST" | "PATCH" | "DELETE", url: string, body?: unknown, done?: string | { undo: string }) => Promise<boolean>;
}
const Context = createContext<BoxContext | null>(null);

export function BoxProvider({ children }: { children: ReactNode }) {
  const [box, setBox] = useState<Box | null>(null);
  const [problem, setProblem] = useState<Error | null>(null);
  const latest = useRef<Box | null>(null);
  const queue = useRef(Promise.resolve());
  const reading = useRef(Promise.resolve());
  const undoToast = useRef<string | number | null>(null);
  const publish = useCallback<Publish>((next, keepUndo) => {
    if (!keepUndo) {
      if (undoToast.current !== null) toast.dismiss(undoToast.current);
      undoToast.current = null;
      if (latest.current) clearCells();
    }
    if (keepUndo && latest.current) {
      const previous = undoOf.get(latest.current);
      if (previous) undoOf.set(next, previous);
    }
    latest.current = next;
    setBox(next);
  }, []);
  // 응답은 변경분이 아니라 장부 전체다. 업로드까지 요청 순서대로 보내야 서버와 화면이 일치한다.
  const enqueue = useCallback<BoxContext["enqueue"]>(work => {
    const run = queue.current.then(() => work(latest.current!, publish));
    queue.current = run.catch(() => undefined);
    return run;
  }, [publish]);
  const attempt = useRef(0);
  const load = useCallback((fresh = false) => {
    const ticket = ++attempt.current;
    setProblem(null);
    (fresh ? call<Box>("POST", "/api/set-aside") : call<Box>("GET", "/api/state")).then(next => { if (ticket === attempt.current) publish(next); },
      (error: Error) => { if (ticket === attempt.current) setProblem(error); });
  }, [publish]);
  useEffect(() => load(), [load]);

  const self = useRef<BoxContext["act"] | null>(null);
  const act = useCallback<BoxContext["act"]>(async (method, url, body, done) => {
    try {
      const shown = latest.current!;
      let also = 0, canUndo = false;
      if (["/api/mode", "/api/clear", "/api/demo", "/api/restore", "/api/undo"].includes(url)) await reading.current;
      await enqueue(async (current, update) => {
        // 이전 토스트를 누른 뒤 새 파일이 먼저 저장되면 서버의 되돌리기 대상도 바뀐다.
        if (url === "/api/undo" && shown !== current) throw new Error("그 뒤에 바뀐 내용이 있어 되돌리지 못했어요.");
        const period = current.business.period;
        if (current.mode !== shown.mode && url !== "/api/mode") throw new Error("장부가 바뀌어 저장하지 않았어요.");
        const changed = period.year !== shown.business.period.year || period.half !== shown.business.period.half;
        if ((url === "/api/answers" && changed) || (["/api/personal", "/api/items"].includes(url) && current.personal.year !== shown.personal.year && !(body && typeof body === "object" && "year" in body))) {
          throw new Error("신고 기간이 바뀌어 저장하지 않았어요. 연도와 금액을 확인해 주세요.");
        }
        if (url === "/api/clear" && shown.mode && shown[shown.mode].demo && !current[shown.mode].demo) {
          throw new Error("예시 대신 올린 자료가 있어 지우지 않았어요.");
        }
        const payload = url === "/api/period" ? { ...period, ...body as Partial<typeof period> } : body;
        const undo = url === "/api/undo" ? undoOf.get(shown) : undefined;
        if (url === "/api/undo" && !undo) throw new Error("되돌릴 변경을 확인하지 못했어요. 장부를 다시 확인해 주세요.");
        // 장부를 통째로 바꾸거나 기간을 고르는 일은 다른 탭이 고른 기간과 상관없다.
        const anyPeriod = ["/api/mode", "/api/period", "/api/clear", "/api/demo", "/api/restore", "/api/undo"].includes(url) || (url === "/api/personal" && !!body && typeof body === "object" && "year" in body);
        const next = await call<Box>(method, url, payload, url === "/api/mode" ? null : current.mode, undo, anyPeriod ? undefined : viewedPeriod(current));
        also = alsoOf.get(next) ?? 0;
        canUndo = undoOf.has(next);
        update(next);
      });
      const same = also ? `같은 거래처 ${also}건도 똑같이 바꿨어요` : "";
      if (typeof done === "object" && canUndo) showUndo(undoToast, self.current!, same ? `${done.undo} · ${same}` : done.undo);
      else if (typeof done === "string" && done) toast.success(done);
      else if (same) toast.success(same);
      return true;
    } catch (error) {
      toast.error((error as Error).message);
      return false;
    }
  }, [enqueue]);
  self.current = act;
  const value = useMemo(() => (box ? { box, enqueue, act, reading, undoToast } : null), [box, act, enqueue]);

  if (!value) {
    return (
      <main className="boot" aria-live="polite">
        {problem && <p>{problem.message}</p>}
        {problem instanceof ApiError && problem.unreadable ? <>
          <p>읽지 못한 파일은 지우지 않고 따로 남겨요. 백업 ZIP이 있으면 설정의 ‘장부 옮기기’에서 넣을 수 있어요.</p>
          <button type="button" className="button" onClick={() => load(true)}>새 장부로 계속하기</button>
          <button type="button" className="button quiet" onClick={() => load()}>다시 읽기</button>
        </> : problem && <button type="button" className="button" onClick={() => load()}>다시 연결</button>}
      </main>
    );
  }
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useBox(): BoxContext {
  const value = useContext(Context);
  if (!value) throw new Error("BoxProvider가 필요해요.");
  return value;
}

export function useUndo(position: "top-center" | "bottom-center" = "top-center") {
  const { act, undoToast } = useBox();
  return useCallback((message: string, onUndone?: () => void) => showUndo(undoToast, act, message, position, onUndone), [act, position, undoToast]);
}

function showUndo(shown: BoxContext["undoToast"], act: BoxContext["act"], message: string, position: "top-center" | "bottom-center" = "top-center", onUndone?: () => void) {
  // 닫히는 중인 알림과 같은 ID를 쓰면 새 되돌리기 버튼까지 사라진다.
  const id = toast.success(message, {
    duration: 20_000, position,
    action: { label: "되돌리기", onClick: async () => {
      if (shown.current !== id) return;
      if (await act("POST", "/api/undo", undefined, "되돌렸어요")) onUndone?.();
    } },
  });
  shown.current = id;
}
