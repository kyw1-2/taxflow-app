export const wonFormatter = new Intl.NumberFormat("ko-KR");

export function formatWon(value: number): string {
  return `${wonFormatter.format(Math.round(value))}원`;
}

export function formatCompactWon(value: number): string {
  if (Math.abs(value) >= 100_000_000) {
    return `${wonFormatter.format(Math.round(value / 100_000_000))}억원`;
  }
  if (Math.abs(value) >= 10_000) {
    const man = Math.round(value / 10_000);
    return `${wonFormatter.format(man)}만원`;
  }
  return formatWon(value);
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "short",
  day: "numeric",
});

const dateTimeFormatter = new Intl.DateTimeFormat("ko-KR", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatDate(value: string): string {
  return dateFormatter.format(new Date(value));
}

export function formatDateTime(value: string): string {
  return dateTimeFormatter.format(new Date(value));
}

export function dueLabel(days: number): string {
  if (days === 0) return "기한 오늘";
  if (days > 0) return `D-${days}`;
  return `기한 ${Math.abs(days)}일 지남`;
}

export function statusLabel(
  status: "satisfied" | "missing" | "blocked" | "not_applicable",
): string {
  if (status === "satisfied") return "확인됨";
  if (status === "blocked") return "검토 필요";
  if (status === "not_applicable") return "해당 없음";
  return "누락";
}

export function severityLabel(severity: "P0" | "P1" | "P2"): string {
  if (severity === "P0") return "필수";
  if (severity === "P1") return "권장";
  return "보완";
}

export function evidenceTypeLabel(
  kind: "tax_invoice" | "card_sale" | "cash_receipt_sale",
): string {
  if (kind === "card_sale") return "카드매출";
  if (kind === "cash_receipt_sale") return "현금영수증";
  return "세금계산서";
}
