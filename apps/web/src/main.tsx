import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import "@fontsource-variable/pretendard/index.css";
import "./app.css";
import { App } from "./App";
import { BoxProvider } from "./lib/box";
import { UploadProvider } from "./lib/upload";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <BoxProvider>
        <UploadProvider>
          <App />
        </UploadProvider>
      </BoxProvider>
    </BrowserRouter>
    <Toaster position="top-center" offset={72} mobileOffset={{ top: 64, bottom: 80 }} toastOptions={{ className: "toast" }} />
  </StrictMode>,
);
