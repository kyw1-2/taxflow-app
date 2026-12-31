import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { useBox } from "../lib/box";
import { useUpload } from "../lib/upload";
import { allReceived, Materials } from "./materials";
import { UploadButton } from "./upload";

export function HomeUploads({ empty = false, children }: { empty?: boolean; children?: ReactNode }) {
  const { hometax } = useUpload();
  if (empty && !hometax && !children) return <Materials standalone />;
  return <section className="card">
    <div className="file-actions">{!empty && <UploadButton />}<HometaxButton />{children}</div>
    <HometaxPanel list />
  </section>;
}

export function HometaxFolder({ settings = false }: { settings?: boolean }) {
  const { hometax } = useUpload();
  if (!hometax || (!settings && !hometax.problem)) return null;
  const { on, problem, folder, busy, configure } = hometax;
  return <section className={settings ? "card hometax-folder" : "block hometax-folder"}>
    {settings && <h2>홈택스·카드사·은행 파일을 받는 폴더</h2>}
    {problem && <p role="alert">{problem}</p>}
    <form className="inline-form" onSubmit={event => {
      event.preventDefault();
      const path = String(new FormData(event.currentTarget).get("folder")).trim();
      if (path) void configure(on || !!problem, path);
    }}>
      <label className="field"><span>브라우저 다운로드 폴더</span>
        <input key={folder} name="folder" defaultValue={folder} autoComplete="off" required maxLength={1000} />
      </label>
      <button className="button quiet" disabled={busy} type="submit">{problem ? "다시 받기" : "폴더 바꾸기"}</button>
    </form>
  </section>;
}

export function HometaxButton() {
  const { hometax } = useUpload();
  if (!hometax) return null;
  const { on, busy, configure } = hometax;
  const open = () => {
    window.open("https://hometax.go.kr", "_blank", "noopener,noreferrer");
    void configure(true);
    // 허용 창이 뜨는 그때 알려 준다.
    if (!on && /Mac/.test(navigator.platform)) toast("다운로드 폴더 접근을 물으면 허용해 주세요");
  };
  return <button type="button" className="button weak" disabled={busy} onClick={open}>
    {on ? "홈택스 다시 열기" : "홈택스에서 받기"}<ExternalLink size={18} aria-hidden />
  </button>;
}

/** 내려받은 파일을 기다리는 중인지와, 이 기간에 받을 자료. */
export function HometaxPanel({ list = false }: { list?: boolean }) {
  const { box } = useBox();
  const { hometax } = useUpload();
  if (!hometax) return list ? <Materials /> : null;
  const { on, busy, configure, problem } = hometax;
  const file = box.mode === "personal" ? "홈택스 PDF나 카드사·은행 엑셀을" : "홈택스·카드사·은행·배달앱에서 엑셀로";
  return <section className="block" aria-label="홈택스 자료">
    {on && !problem ? <div className="hometax-state">
      <p role="status"><strong>{file} 내려받으면 바로 들어와요.</strong> <span>파일은 이 컴퓨터 밖으로 나가지 않아요.</span></p>
      <button type="button" className="button quiet" disabled={busy} onClick={() => void configure(false)}>끄기</button>
    </div> : !problem && !(list && allReceived(box)) && <p className="note">{file} 내려받으면 바로 들어와요.</p>}
    <HometaxFolder />
    {list && <Materials />}
  </section>;
}
