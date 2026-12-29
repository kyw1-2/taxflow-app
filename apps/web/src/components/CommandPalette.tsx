import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import {
  BookOpenCheck,
  Calculator,
  ClipboardCheck,
  FileUp,
  Files,
  FolderKanban,
  LayoutList,
  ReceiptText,
  Search,
  Settings2,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  group: "이동" | "작업";
  to?: string;
  action?: "upload" | "assistant";
  keywords?: string;
}

const ITEMS: CommandItem[] = [
  { id: "home", label: "신고 준비 홈", hint: "지금 필요한 것", icon: ClipboardCheck, group: "이동", to: "/", keywords: "홈 대시보드 준비" },
  { id: "tasks", label: "할 일", hint: "누락 항목과 다음 행동", icon: LayoutList, group: "이동", to: "/requirements", keywords: "요구사항 누락 체크리스트" },
  { id: "optimization", label: "절세 탐색", hint: "공제·증빙·제도 비교", icon: Calculator, group: "이동", to: "/optimization", keywords: "절세 세액공제 연금 자녀 기부금 국세청 질의" },
  { id: "evidence", label: "증빙함", hint: "파일과 처리 상태", icon: FolderKanban, group: "이동", to: "/evidence", keywords: "증빙 파일 문서" },
  { id: "transactions", label: "거래 내역", hint: "매출·매입·카드", icon: ReceiptText, group: "이동", to: "/transactions", keywords: "매출 매입 카드 장부" },
  { id: "documents", label: "문서팩", hint: "엑셀 자동 생성", icon: Files, group: "이동", to: "/documents", keywords: "엑셀 문서 다운로드" },
  { id: "updates", label: "법령·업데이트", hint: "세법 베이스와 월간 릴리스", icon: BookOpenCheck, group: "이동", to: "/updates", keywords: "세법 국세청 질의 법령" },
  { id: "settings", label: "설정", hint: "로컬 우선 원칙과 데모", icon: Settings2, group: "이동", to: "/settings", keywords: "리셋 초기화 설정" },
  { id: "upload", label: "증빙 올리기", hint: "CSV·XLSX·PDF", icon: FileUp, group: "작업", action: "upload", keywords: "업로드 파일 카드매출" },
  { id: "assistant", label: "준비 도우미에게 묻기", hint: "무엇이 왜 필요한지", icon: Sparkles, group: "작업", action: "assistant", keywords: "AI 챗 질문 도움" },
];

export function CommandPalette({
  open,
  onClose,
  onUpload,
  onAssistant,
}: {
  open: boolean;
  onClose: () => void;
  onUpload: () => void;
  onAssistant: () => void;
}) {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return ITEMS;
    return ITEMS.filter((item) =>
      `${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`
        .toLowerCase()
        .includes(needle),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActive((current) =>
      filtered.length === 0 ? 0 : Math.min(current, filtered.length - 1),
    );
  }, [filtered.length]);

  const run = (item: CommandItem | undefined) => {
    if (!item) return;
    if (item.to) navigate(item.to);
    if (item.action === "upload") onUpload();
    if (item.action === "assistant") onAssistant();
    onClose();
  };

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="command-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.14 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            className="command-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="빠른 이동"
            initial={reduceMotion ? false : { opacity: 0, y: -10, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.99 }}
            transition={{ type: "spring", bounce: 0, duration: 0.28 }}
          >
            <div className="command-search">
              <Search size={19} aria-hidden="true" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="어디로 갈까요? 또는 무엇을 할까요?"
                aria-label="빠른 이동 검색"
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive((current) =>
                      filtered.length === 0
                        ? 0
                        : (current + 1) % filtered.length,
                    );
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive((current) =>
                      filtered.length === 0
                        ? 0
                        : (current - 1 + filtered.length) % filtered.length,
                    );
                  }
                  if (event.key === "Enter") {
                    event.preventDefault();
                    run(filtered[active]);
                  }
                  if (event.key === "Escape") onClose();
                }}
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-list" role="listbox" aria-label="명령 목록">
              {(["이동", "작업"] as const).map((group) => {
                const rows = filtered.filter((item) => item.group === group);
                if (rows.length === 0) return null;
                return (
                  <div key={group} className="command-group">
                    <p>{group}</p>
                    {rows.map((item) => {
                      const Icon = item.icon;
                      const index = filtered.indexOf(item);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={index === active}
                          className={clsx(
                            "command-item",
                            index === active && "active",
                          )}
                          onMouseMove={() => setActive(index)}
                          onClick={() => run(item)}
                        >
                          <span className="command-icon">
                            <Icon size={17} aria-hidden="true" />
                          </span>
                          <span className="command-copy">
                            <strong>{item.label}</strong>
                            {item.hint ? <span>{item.hint}</span> : null}
                          </span>
                          <span className="command-enter" aria-hidden="true">
                            ↵
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              {filtered.length === 0 ? (
                <div className="command-empty">
                  <p>찾는 메뉴가 없어요.</p>
                  <span>‘증빙’, ‘카드’, ‘법령’처럼 짧게 검색해 보세요.</span>
                </div>
              ) : null}
            </div>
            <footer className="command-foot">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> 이동
              </span>
              <span>
                <kbd>↵</kbd> 열기
              </span>
              <span className="command-foot-right">TaxFlow 빠른 이동</span>
            </footer>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
