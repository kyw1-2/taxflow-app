import type { ReactNode } from "react";
import clsx from "clsx";
import {
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType2,
} from "lucide-react";

export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <span
      className="brand-mark"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 36 36" fill="none">
        <path
          d="M9 23.5c4.6-.4 8-2.6 10.4-6.8 2.2-3.8 5.2-5.7 8.6-6.2"
          stroke="currentColor"
          strokeWidth="2.7"
          strokeLinecap="round"
        />
        <path
          d="M9.5 28.2c6.1-.3 10.6-2.8 14-7.4 1.7-2.3 3.7-3.7 6-4.4"
          stroke="currentColor"
          strokeWidth="2.7"
          strokeLinecap="round"
          opacity=".55"
        />
        <circle cx="12" cy="13" r="3" fill="currentColor" />
      </svg>
    </span>
  );
}

type Tone = "good" | "warn" | "danger" | "info" | "neutral" | "dark";

export function StatusChip({
  tone = "neutral",
  children,
  dot = false,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span className={clsx("status-chip", `status-${tone}`, className)}>
      {dot ? <span className="status-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export function ProgressRing({
  value,
  size = 156,
  stroke = 11,
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  children?: ReactNode;
}) {
  const bounded = Math.max(0, Math.min(100, value));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (bounded / 100) * circumference;
  return (
    <div
      className="progress-ring"
      role="img"
      aria-label={`신고 준비 ${bounded}%`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          className="progress-ring-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
        />
        <circle
          className="progress-ring-value"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="progress-ring-center">{children}</div>
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function SectionTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-title">
      <div>
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      {action ? <div className="section-action">{action}</div> : null}
    </div>
  );
}

function extensionOf(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "file";
}

export function FileGlyph({
  fileName,
  size = "md",
}: {
  fileName: string;
  size?: "sm" | "md" | "lg";
}) {
  const extension = extensionOf(fileName);
  if (["xlsx", "xls", "csv"].includes(extension)) {
    return (
      <span className={clsx("file-glyph", `file-${size}`, "file-sheet")}>
        {extension === "csv" ? (
          <FileSpreadsheet aria-hidden="true" />
        ) : (
          <FileSpreadsheet aria-hidden="true" />
        )}
        <span>{extension}</span>
      </span>
    );
  }
  if (["png", "jpg", "jpeg", "webp"].includes(extension)) {
    return (
      <span className={clsx("file-glyph", `file-${size}`, "file-image")}>
        <FileImage aria-hidden="true" />
        <span>{extension}</span>
      </span>
    );
  }
  if (["hwp", "hwpx", "doc", "docx"].includes(extension)) {
    return (
      <span className={clsx("file-glyph", `file-${size}`, "file-doc")}>
        <FileType2 aria-hidden="true" />
        <span>{extension}</span>
      </span>
    );
  }
  return (
    <span className={clsx("file-glyph", `file-${size}`, "file-pdf")}>
      <FileText aria-hidden="true" />
      <span>{extension}</span>
    </span>
  );
}

export function InlineSpinner({ label = "처리 중" }: { label?: string }) {
  return (
    <span className="inline-progress" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </span>
  );
}
