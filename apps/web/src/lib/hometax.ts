import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError, type Box, call, ConnectionError, type Mode, useBox, useUndo } from "./box";
import type { UploadResult } from "./upload";

interface Batch { results: UploadResult[]; gain: number }
interface Delivery { results: UploadResult[]; state: Box | null }

function append(prior: Batch[], batch: Batch, retry: boolean) {
  if (!retry) return [...prior, batch];
  // ZIP을 다시 읽으면 이미 풀었던 항목도 same으로 돌아온다. 암호 안내만 교체한다.
  const known = new Set(prior.flatMap(b => b.results.map(r => r.docId)));
  const kept = prior.map(b => ({ ...b, results: b.results.filter(r => !r.reason) }));
  const fresh = batch.results.filter(r => r.status !== "same" || !r.docId || !known.has(r.docId));
  return [...kept, { ...batch, results: fresh }].filter(b => b.results.length);
}

function expirePasswords(batches: Batch[]) {
  return batches.map(b => ({ ...b, results: b.results.map(r => r.reason === "password"
    ? { ...r, reason: undefined, message: "받기를 껐어요. 암호가 필요한 파일은 직접 올려 주세요." } : r) }));
}

// 화면 폭과 무관하게, 이 브라우저에서 받은 파일이 서버와 같은 컴퓨터에 있을 때만 쓴다.
function localBrowser() {
  return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
    !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) &&
    !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function useHometax(gainOf: (before: Box, after: Box) => number) {
  const { box, enqueue } = useBox();
  const undo = useUndo("bottom-center");
  const mode = box.mode;
  const settings = mode && localBrowser() ? box.hometax : null;
  const on = settings?.on;
  const [batches, setBatches] = useState<Record<Mode, Batch[]>>({ personal: [], business: [] });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<Promise<void> | null>(null);
  const unseen = useRef(0);
  const title = useRef(document.title);
  // 서버의 암호 대기 목록은 폴더 전체에 하나다. 두 장부의 파일을 섞어 다시 읽지 않는다.
  const locked = useRef(new Set<Mode>());

  const receive = useCallback(async (before: Box, password?: string) => {
    const book = before.mode!;
    const { results, state } = await call<Delivery>("POST", "/api/hometax/receive", password ? { password } : undefined);
    if (!state || !results.length) return;
    await enqueue(async (current, publish) => {
      // 폴더를 보는 사이 저장했다면 늦게 온 장부로 덮지 않는다.
      const changed = current !== before;
      const saved = results.filter(row => row.docId && row.status !== "same");
      if (saved.length && !changed) publish(state);
      if (saved.length && changed) {
        // 앞선 저장 응답에 이미 포함된 경우 그 저장의 되돌리기를 지우지 않는다.
        const shown = new Set(current[book].docs.map(doc => doc.id));
        if (saved.some(row => row.docId && !shown.has(row.docId))) {
          const next = await call<Box>("GET", "/api/state");
          const ids = new Set(next[book].docs.map(doc => doc.id));
          if (!saved.some(row => row.docId && ids.has(row.docId))) return;
          publish(next);
        }
      }
      if (password) locked.current.delete(book);
      if (current.hometax?.on && results.some(row => row.reason === "password")) locked.current.add(book);
      const batch = { results, gain: changed || !saved.length ? 0 : gainOf(before, state) };
      const retry = password !== undefined;
      setBatches(all => {
        const merged = append(all[book], batch, retry);
        return { ...all, [book]: current.hometax?.on ? merged : expirePasswords(merged) };
      });
      if (saved.length && !changed) {
        undo(`홈택스 파일 ${saved.length}개를 넣었어요`, () => setBatches(all => ({ ...all,
          [book]: all[book].filter(b => !b.results.includes(saved[0]!)),
        })));
      }
      if (!password && current.hometax?.on && document.hidden) {
        unseen.current += results.length;
        document.title = `${unseen.current}개 받음 · ${title.current}`;
      }
    });
  }, [enqueue, gainOf, undo]);

  const check = useCallback(async (password?: string) => {
    try {
      let delivery: Promise<void> | undefined;
      // 시작과 반영만 줄을 선다. 대부분 빈 응답인 폴더 확인은 저장을 붙잡지 않는다.
      await enqueue(async before => {
        if (before.mode !== mode || !before.hometax?.on) return;
        delivery = receive(before, password);
      });
      await delivery;
    } catch (error) {
      if (!password && (error instanceof ConnectionError || (error instanceof ApiError && error.status >= 500))) return;
      if (error instanceof ApiError && error.status === 409) setProblem(error.message);
      else toast.error((error as Error).message, { id: "hometax" });
    }
  }, [enqueue, mode, receive]);

  const resetTitle = useCallback(() => {
    if (unseen.current) document.title = title.current;
    unseen.current = 0;
  }, []);
  useEffect(() => resetTitle, [on, resetTitle]);
  useEffect(() => {
    if (!on) return;
    const poll = () => {
      if (!pending.current && !problem && !busy) pending.current = check().finally(() => { pending.current = null; });
    };
    const back = () => {
      if (document.hidden) return;
      resetTitle();
      poll();
    };
    poll();
    const timer = window.setInterval(poll, 2000);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [check, on, problem, busy, resetTitle]);

  if (!mode || !settings) return null;
  return {
    ...settings, problem, busy, batches: batches[mode],
    dismiss: () => setBatches(all => ({ ...all, [mode]: [] })),
    configure: async (enable: boolean, folder?: string) => {
      setBusy(true);
      try {
        await enqueue(async (_, publish) => {
          publish(await call<Box>("PUT", "/api/hometax", { on: enable, folder }), true);
          if (!enable && locked.current.size) {
            locked.current.clear();
            setBatches(all => ({ business: expirePasswords(all.business), personal: expirePasswords(all.personal) }));
          }
          setProblem("");
        });
        if (folder) toast.success("다운로드 폴더를 바꿨어요");
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) setProblem(error.message);
        else toast.error((error as Error).message);
      } finally { setBusy(false); }
    },
    unlock: async (password: string) => {
      setBusy(true);
      try {
        await pending.current;
        if (locked.current.size !== 1 || !locked.current.has(mode)) {
          toast.error("장부가 섞이지 않도록 이 파일은 직접 올려 주세요.");
          return;
        }
        await check(password);
      } finally { setBusy(false); }
    },
  };
}
