import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import "sonner/dist/styles.css";
import { AppShell } from "./components/AppShell";
import { DashboardPage } from "./pages/DashboardPage";
import { TaxFlowProvider } from "./state";

const RequirementsPage = lazy(() =>
  import("./pages/RequirementsPage").then((module) => ({
    default: module.RequirementsPage,
  })),
);
const OptimizationPage = lazy(() =>
  import("./pages/OptimizationPage").then((module) => ({
    default: module.OptimizationPage,
  })),
);
const EvidencePage = lazy(() =>
  import("./pages/EvidencePage").then((module) => ({
    default: module.EvidencePage,
  })),
);
const TransactionsPage = lazy(() =>
  import("./pages/TransactionsPage").then((module) => ({
    default: module.TransactionsPage,
  })),
);
const DocumentsPage = lazy(() =>
  import("./pages/DocumentsPage").then((module) => ({
    default: module.DocumentsPage,
  })),
);
const UpdatesPage = lazy(() =>
  import("./pages/UpdatesPage").then((module) => ({
    default: module.UpdatesPage,
  })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);

function RouteFallback() {
  return (
    <div className="route-loading" role="status" aria-label="화면을 준비하는 중">
      <span className="spinner" aria-hidden="true" />
      화면을 준비하는 중
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <TaxFlowProvider>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<DashboardPage />} />
                <Route path="requirements" element={<RequirementsPage />} />
                <Route path="optimization" element={<OptimizationPage />} />
                <Route path="evidence" element={<EvidencePage />} />
                <Route path="transactions" element={<TransactionsPage />} />
                <Route path="documents" element={<DocumentsPage />} />
                <Route path="updates" element={<UpdatesPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
          <Toaster
            position="bottom-right"
            richColors
            closeButton
            toastOptions={{
              style: {
                fontFamily:
                  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
                borderRadius: "16px",
                border: "1px solid rgba(18, 33, 31, 0.10)",
              },
            }}
          />
        </TaxFlowProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
