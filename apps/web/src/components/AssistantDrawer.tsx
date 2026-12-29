import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUp, Bot, ShieldCheck, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { useTaxFlow } from "../state";
import { InlineSpinner } from "./ui";

interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  citations?: string[];
  note?: string;
}

const SUGGESTIONS = [
  "지금 뭐가 필요해?",
  "카드매출은 어디서 받아?",
  "문서팩에는 뭐가 들어가?",
  "세법 업데이트는 어떻게 돼?",
];

function newId(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function AssistantDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { data, ask } = useTaxFlow();
  const reduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);

  useEffect(() => {
    if (!open) return;
    if (messages.length === 0) {
      const next = data.summary.primaryAction;
      setMessages([
        {
          id: newId(),
          role: "assistant",
          text:
            data.summary.readiness.unmet > 0
              ? `안녕하세요. 지금은 ${data.summary.readiness.satisfied}/${data.summary.readiness.total} 항목이 준비됐어요. 가장 먼저 ‘${next.title}’을 하면 됩니다. 어디서 받는지, 왜 필요한지 물어보세요.`
              : "모든 준비 항목이 확인됐어요. 문서팩을 만들고 검토를 시작할 수 있습니다.",
        },
      ]);
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 260);
    return () => window.clearTimeout(timer);
    // open 시점에만 초기 메시지를 만든다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setMessages((current) => [
      ...current,
      { id: newId(), role: "user", text: message },
    ]);
    setBusy(true);
    try {
      const reply = await ask(message);
      setMessages((current) => [
        ...current,
        {
          id: newId(),
          role: "assistant",
          text: reply.answer,
          citations: reply.citations,
          note: reply.note,
        },
      ]);
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : "답변을 가져오지 못했습니다.";
      toast.error(detail);
      setMessages((current) => [
        ...current,
        {
          id: newId(),
          role: "assistant",
          text: "지금은 답변을 가져오지 못했어요. 잠시 후 다시 시도해 주세요.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(input);
  };

  const requirementTitle = (code: string) =>
    data.summary.requirements.find((item) => item.code === code)?.title ?? code;

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="drawer-layer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2 }}
        >
          <button
            type="button"
            className="drawer-scrim"
            onClick={onClose}
            aria-label="준비 도우미 닫기"
          />
          <motion.aside
            className="assistant-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="assistant-title"
            initial={reduceMotion ? false : { x: "100%" }}
            animate={{ x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { x: "100%" }}
            transition={{ type: "spring", bounce: 0, duration: 0.42 }}
          >
            <header className="assistant-head">
              <div className="assistant-title-wrap">
                <span className="assistant-avatar">
                  <Sparkles size={18} aria-hidden="true" />
                </span>
                <div>
                  <p className="eyebrow">TAXFLOW COPILOT</p>
                  <h2 id="assistant-title">준비 도우미</h2>
                </div>
              </div>
              <div className="assistant-head-actions">
                <span className="ai-mode-pill">
                  <span className={`ai-dot ${data.aiMode === "connected" ? "connected" : ""}`} />
                  {data.aiMode === "connected" ? "AI 연결됨" : "로컬 모드"}
                </span>
                <button
                  type="button"
                  className="icon-button"
                  onClick={onClose}
                  aria-label="닫기"
                >
                  <X size={18} />
                </button>
              </div>
            </header>

            <div className="assistant-trust">
              <ShieldCheck size={15} aria-hidden="true" />
              <span>
                확인된 준비 현황만 설명합니다. 세액 확정·신고 제출은 하지 않아요.
              </span>
            </div>

            <div className="assistant-messages" aria-live="polite">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`chat-message chat-${message.role}`}
                >
                  {message.role === "assistant" ? (
                    <span className="chat-avatar">
                      <Bot size={15} aria-hidden="true" />
                    </span>
                  ) : null}
                  <div className="chat-content">
                    <div className="chat-bubble">
                      <p>{message.text}</p>
                      {message.citations?.length ? (
                        <div className="chat-citations">
                          {message.citations.map((code) => (
                            <span key={code}>{requirementTitle(code)}</span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    {message.note ? (
                      <p className="chat-note">{message.note}</p>
                    ) : null}
                  </div>
                </div>
              ))}
              {busy ? (
                <div className="chat-message chat-assistant">
                  <span className="chat-avatar">
                    <Bot size={15} aria-hidden="true" />
                  </span>
                  <div className="chat-bubble chat-bubble-typing">
                    <InlineSpinner label="준비 현황을 확인하는 중" />
                  </div>
                </div>
              ) : null}
              <div ref={endRef} />
            </div>

            {messages.length <= 1 ? (
              <div className="assistant-suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="suggestion-chip"
                    onClick={() => void send(suggestion)}
                    disabled={busy}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            ) : null}

            <form className="assistant-form" onSubmit={onSubmit}>
              <label htmlFor="assistant-input" className="sr-only">
                준비 도우미에게 질문하기
              </label>
              <textarea
                id="assistant-input"
                ref={inputRef}
                rows={2}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="예: 카드매출 명세는 어디서 받아?"
                maxLength={500}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send(input);
                  }
                }}
              />
              <button
                type="submit"
                className="assistant-send"
                disabled={busy || !input.trim()}
                aria-label="질문 보내기"
              >
                <ArrowUp size={18} aria-hidden="true" />
              </button>
            </form>
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
