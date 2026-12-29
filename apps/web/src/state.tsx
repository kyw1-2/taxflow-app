import {
  createContext,
  useContext,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentKind } from "@taxflow/tax-core";
import {
  addSampleCard,
  askAssistant,
  confirmNoneFact,
  getBootstrap,
  renderDocumentPack,
  resetDemo,
  uploadDocument,
  type AssistantReply,
  type BootstrapData,
} from "./api";

interface TaxFlowContextValue {
  data: BootstrapData;
  uploadDoc: (kind: DocumentKind, file: File) => Promise<BootstrapData>;
  addSampleCard: () => Promise<BootstrapData>;
  confirmNone: (code: string, value: string | boolean) => Promise<BootstrapData>;
  renderPack: () => Promise<BootstrapData & { exportId: string }>;
  resetDemo: () => Promise<BootstrapData>;
  ask: (message: string) => Promise<AssistantReply>;
  refresh: () => Promise<unknown>;
}

interface UiContextValue {
  openUpload: (kind?: DocumentKind) => void;
  openAssistant: () => void;
  openCommand: () => void;
}

const TaxFlowContext = createContext<TaxFlowContextValue | null>(null);
const UiContext = createContext<UiContextValue | null>(null);

function BootError({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <div className="boot-screen">
      <div className="boot-card">
        <div className="boot-mark">T</div>
        <p className="eyebrow">LOCAL CORE</p>
        <h1>앱을 불러오지 못했어요</h1>
        <p>{message}</p>
        <button className="btn btn-primary" type="button" onClick={retry}>
          다시 시도
        </button>
        <p className="boot-hint">
          터미널에서 <code>npm run dev</code>가 실행 중인지 확인해 주세요.
        </p>
      </div>
    </div>
  );
}

function BootLoading() {
  return (
    <div className="boot-screen" aria-label="앱을 준비하는 중">
      <div className="boot-card boot-card-loading">
        <div className="boot-mark boot-mark-pulse">T</div>
        <p className="eyebrow">TAXFLOW</p>
        <h1>신고 준비를 정리하고 있어요</h1>
        <div className="boot-progress">
          <span />
        </div>
      </div>
    </div>
  );
}

export function TaxFlowProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["bootstrap"],
    queryFn: getBootstrap,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  if (query.isPending) return <BootLoading />;
  if (query.isError || !query.data) {
    return (
      <BootError
        message={
          query.error instanceof Error
            ? query.error.message
            : "로컬 코어에 연결할 수 없습니다."
        }
        retry={() => void query.refetch()}
      />
    );
  }

  const apply = (next: BootstrapData) => {
    queryClient.setQueryData(["bootstrap"], next);
  };
  const caseId = query.data.state.caseId;

  const value: TaxFlowContextValue = {
    data: query.data,
    refresh: () => query.refetch(),
    uploadDoc: async (kind, file) => {
      const next = await uploadDocument(caseId, kind, file);
      apply(next);
      return next;
    },
    addSampleCard: async () => {
      const next = await addSampleCard(caseId);
      apply(next);
      return next;
    },
    confirmNone: async (code, factValue) => {
      const next = await confirmNoneFact(caseId, code, factValue);
      apply(next);
      return next;
    },
    renderPack: async () => {
      const next = await renderDocumentPack(caseId);
      apply(next);
      return next;
    },
    resetDemo: async () => {
      const next = await resetDemo();
      apply(next);
      return next;
    },
    ask: askAssistant,
  };

  return (
    <TaxFlowContext.Provider value={value}>{children}</TaxFlowContext.Provider>
  );
}

export function useTaxFlow(): TaxFlowContextValue {
  const context = useContext(TaxFlowContext);
  if (!context) {
    throw new Error("useTaxFlow must be used inside TaxFlowProvider");
  }
  return context;
}

export function UiProvider({
  value,
  children,
}: {
  value: UiContextValue;
  children: ReactNode;
}) {
  return <UiContext.Provider value={value}>{children}</UiContext.Provider>;
}

export function useUi(): UiContextValue {
  const context = useContext(UiContext);
  if (!context) throw new Error("useUi must be used inside UiProvider");
  return context;
}
