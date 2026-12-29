import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  Download,
  FileUp,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  DOCUMENT_KIND_LABELS,
  UPLOADABLE_KINDS,
  type DocumentKind,
} from "@taxflow/tax-core";
import { sampleCardStatementUrl } from "../api";
import { formatFileSize } from "../lib/format";
import { useTaxFlow } from "../state";
import { InlineSpinner } from "./ui";

interface UploadModalProps {
  open: boolean;
  defaultKind?: DocumentKind;
  onClose: () => void;
}

function extensionOf(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

export function UploadModal({ open, defaultKind, onClose }: UploadModalProps) {
  const { data, uploadDoc, addSampleCard } = useTaxFlow();
  const reduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DocumentKind>("card_sales_statement");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<"upload" | "sample" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const suggestedKind = useMemo<DocumentKind>(() => {
    const firstEvidence = data.summary.requirements.find(
      (item) =>
        (item.status === "missing" || item.status === "blocked") &&
        item.evidenceKind,
    )?.evidenceKind;
    return defaultKind ?? firstEvidence ?? "card_sales_statement";
  }, [data.summary.requirements, defaultKind]);

  useEffect(() => {
    if (!open) return;
    setKind(suggestedKind);
    setFile(null);
    setError(null);
    setBusy(null);
    setDragging(false);
  }, [open, suggestedKind]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const accepts = (candidate: File): boolean => {
    const extension = extensionOf(candidate.name);
    if (kind === "card_sales_statement") {
      return ["csv", "xlsx"].includes(extension);
    }
    return [
      "pdf",
      "png",
      "jpg",
      "jpeg",
      "xlsx",
      "csv",
      "docx",
      "hwp",
      "hwpx",
    ].includes(extension);
  };

  const chooseFile = (candidate: File | null) => {
    if (!candidate) return;
    if (!accepts(candidate)) {
      setFile(null);
      setError(
        kind === "card_sales_statement"
          ? "카드매출 명세는 CSV 또는 XLSX 파일만 올릴 수 있어요."
          : "PDF, 이미지, CSV, XLSX, 문서 파일을 올려주세요.",
      );
      return;
    }
    setError(null);
    setFile(candidate);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files?.[0] ?? null);
  };

  const submit = async () => {
    if (!file || busy) {
      if (!file) setError("먼저 증빙 파일을 선택해 주세요.");
      return;
    }
    setBusy("upload");
    setError(null);
    try {
      await uploadDoc(kind, file);
      toast.success(
        kind === "card_sales_statement"
          ? "카드매출 명세를 반영했어요"
          : `${DOCUMENT_KIND_LABELS[kind]}를 증빙함에 추가했어요`,
      );
      onClose();
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "업로드하지 못했습니다.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  const useSample = async () => {
    if (busy) return;
    setBusy("sample");
    setError(null);
    try {
      await addSampleCard();
      toast.success("샘플 카드매출 명세를 반영했어요", {
        description: "공급가액 8,000,000원 · 세액 800,000원",
      });
      onClose();
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "샘플을 반영하지 못했습니다.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  const isCard = kind === "card_sales_statement";

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.18 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.section
            className="upload-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-dialog-title"
            initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.985 }}
            transition={{ type: "spring", bounce: 0, duration: 0.36 }}
          >
            <header className="dialog-head">
              <div className="dialog-head-icon">
                <FileUp size={20} aria-hidden="true" />
              </div>
              <div>
                <p className="eyebrow">EVIDENCE INBOX</p>
                <h2 id="upload-dialog-title">증빙 올리기</h2>
                <p>파일을 올리면 준비 현황과 다음 할 일이 바로 업데이트됩니다.</p>
              </div>
              <button
                type="button"
                className="icon-button dialog-close"
                onClick={onClose}
                aria-label="닫기"
              >
                <X size={18} />
              </button>
            </header>

            <div className="dialog-body">
              <label className="field-group">
                <span className="field-label">어떤 서류인가요?</span>
                <select
                  className="select-input"
                  value={kind}
                  onChange={(event) => {
                    setKind(event.target.value as DocumentKind);
                    setFile(null);
                    setError(null);
                  }}
                  autoFocus
                >
                  {UPLOADABLE_KINDS.map((option) => (
                    <option key={option} value={option}>
                      {DOCUMENT_KIND_LABELS[option]}
                    </option>
                  ))}
                </select>
              </label>

              <div
                className={`dropzone ${dragging ? "is-dragging" : ""} ${file ? "has-file" : ""}`}
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={(event) => {
                  if (event.currentTarget === event.target) setDragging(false);
                }}
                onDrop={onDrop}
                onClick={() => inputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    inputRef.current?.click();
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label="증빙 파일 선택"
              >
                <input
                  ref={inputRef}
                  type="file"
                  className="sr-only"
                  accept={isCard ? ".csv,.xlsx" : ".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.docx,.hwp,.hwpx"}
                  onChange={(event) => {
                    chooseFile(event.target.files?.[0] ?? null);
                    event.target.value = "";
                  }}
                />
                {file ? (
                  <>
                    <span className="dropzone-icon success">
                      <CheckCircle2 size={24} aria-hidden="true" />
                    </span>
                    <strong>{file.name}</strong>
                    <span>
                      {formatFileSize(file.size)} · 다른 파일을 선택하려면 클릭하세요
                    </span>
                  </>
                ) : (
                  <>
                    <span className="dropzone-icon">
                      <UploadCloud size={25} aria-hidden="true" />
                    </span>
                    <strong>파일을 여기로 끌어다 놓거나 클릭하세요</strong>
                    <span>
                      {isCard
                        ? "CSV 또는 XLSX · ‘거래일자, 가맹점명, 공급가액, 세액’ 열이 필요해요"
                        : "PDF, 이미지, CSV, XLSX, HWP/HWPX · 최대 25MB"}
                    </span>
                  </>
                )}
              </div>

              {isCard ? (
                <div className="sample-hint">
                  <span className="sample-hint-icon">
                    <Sparkles size={16} aria-hidden="true" />
                  </span>
                  <div>
                    <strong>카드매출 명세가 없다면?</strong>
                    <p>
                      공식 양식과 같은 열 구성을 가진 샘플로 전체 흐름을 먼저
                      확인해 볼 수 있어요.
                    </p>
                  </div>
                  <div className="sample-hint-actions">
                    <a
                      className="btn btn-quiet btn-small"
                      href={sampleCardStatementUrl}
                      download
                    >
                      <Download size={14} aria-hidden="true" />
                      샘플 CSV
                    </a>
                    <button
                      type="button"
                      className="btn btn-small btn-dark"
                      onClick={() => void useSample()}
                      disabled={busy !== null}
                    >
                      {busy === "sample" ? (
                        <InlineSpinner label="반영 중" />
                      ) : (
                        "샘플로 채워보기"
                      )}
                    </button>
                  </div>
                </div>
              ) : null}

              {error ? (
                <p className="inline-error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>

            <footer className="dialog-foot">
              <p className="dialog-foot-note">
                {isCard
                  ? "업로드 후 카드매출 세액이 잠정 계산에 반영됩니다."
                  : "업로드한 파일은 이 기기의 로컬 저장소에만 보관됩니다."}
              </p>
              <div className="dialog-foot-actions">
                <button type="button" className="btn btn-quiet" onClick={onClose}>
                  취소
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void submit()}
                  disabled={busy !== null || !file}
                >
                  {busy === "upload" ? (
                    <InlineSpinner label="확인 중" />
                  ) : (
                    <>
                      <UploadCloud size={16} aria-hidden="true" />
                      증빙 반영하기
                    </>
                  )}
                </button>
              </div>
            </footer>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
