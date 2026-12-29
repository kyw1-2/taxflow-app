import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Book, PersonalBook } from "@taxflow/tax-core";

export type Mode = "business" | "personal";
export interface Box {
  mode: Mode | null;
  business: Book;
  personal: PersonalBook;
  today: string;
  /** 여러 사람이 같이 쓰는 체험 서버인지 */
  shared: boolean;
  appVersion: string;
}

export async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      ...(body instanceof FormData ? { body } : body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("TaxFlow가 꺼져 있어요. 다시 켠 뒤 눌러 주세요.");
  }
  const data = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok || !data) throw new Error(data?.message ?? "처리하지 못했어요. 잠시 뒤 다시 해 주세요.");
  return data;
}

interface BoxContext {
  box: Box;
  setBox: (box: Box) => void;
  /** 바꾸고 화면을 새 값으로 갈아 끼운다. 성공하면 true */
  act: (method: "POST" | "PATCH" | "DELETE", url: string, body?: unknown, done?: string) => Promise<boolean>;
}
const Context = createContext<BoxContext | null>(null);

export function BoxProvider({ children }: { children: ReactNode }) {
  const [box, setBox] = useState<Box | null>(null);
  const [problem, setProblem] = useState("");
  const load = useCallback(() => {
    setProblem("");
    call<Box>("GET", "/api/state").then(setBox, (error: Error) => setProblem(error.message));
  }, []);
  useEffect(load, [load]);

  const act = useCallback<BoxContext["act"]>(async (method, url, body, done) => {
    try {
      setBox(await call<Box>(method, url, body));
      if (done) toast.success(done);
      return true;
    } catch (error) {
      toast.error((error as Error).message);
      return false;
    }
  }, []);
  const value = useMemo(() => (box ? { box, setBox, act } : null), [box, act]);

  if (!value) {
    return (
      <main className="boot" aria-live="polite">
        {problem ? (<><p>{problem}</p><button type="button" className="button" onClick={load}>다시 연결</button></>) : null}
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
