import { useDeferredValue, useMemo, useState } from "react";
import clsx from "clsx";
import {
  ArrowUpRight,
  Calculator,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Link } from "react-router-dom";
import { formatWon } from "../lib/format";
import { useTaxFlow } from "../state";
import { PageHeading, SectionTitle, StatusChip } from "../components/ui";

type Filter = "all" | "sale" | "purchase" | "card";

function ScenarioSimulator({
  baseNetVat,
  provisional,
}: {
  baseNetVat: number;
  provisional: boolean;
}) {
  const [extraSales, setExtraSales] = useState(0);
  const [extraPurchase, setExtraPurchase] = useState(0);
  const extraOutputVat = Math.round(extraSales * 0.1);
  const extraInputVat = Math.round(extraPurchase * 0.1);
  const projected = baseNetVat + extraOutputVat - extraInputVat;
  const delta = projected - baseNetVat;
  const active = extraSales > 0 || extraPurchase > 0;

  return (
    <section className="simulator-card">
      <div className="simulator-copy">
        <span className="simulator-icon">
          <Calculator size={20} aria-hidden="true" />
        </span>
        <div>
          <p className="eyebrow">WHAT-IF SIMULATOR</p>
          <h2>추가 매출·매입이 세액에 미치는 영향</h2>
          <p>
            실제 데이터를 바꾸지 않고 가상의 추가 공급가액을 움직여 예상
            납부세액 변화를 먼저 확인합니다. 표준세율 10% 가정입니다.
          </p>
        </div>
      </div>
      <div className="simulator-body">
        <div className="simulator-controls">
          <label className="sim-control">
            <span>
              <strong>추가 매출 공급가액</strong>
              <em>{formatWon(extraSales)}</em>
            </span>
            <input
              type="range"
              min={0}
              max={20_000_000}
              step={500_000}
              value={extraSales}
              onChange={(event) => setExtraSales(Number(event.target.value))}
              aria-label="추가 매출 공급가액"
            />
            <small>예상 매출세액 +{formatWon(extraOutputVat)}</small>
          </label>
          <label className="sim-control">
            <span>
              <strong>추가 매입 공급가액</strong>
              <em>{formatWon(extraPurchase)}</em>
            </span>
            <input
              type="range"
              min={0}
              max={10_000_000}
              step={500_000}
              value={extraPurchase}
              onChange={(event) =>
                setExtraPurchase(Number(event.target.value))
              }
              aria-label="추가 매입 공급가액"
            />
            <small>예상 매입세액 +{formatWon(extraInputVat)}</small>
          </label>
          <button
            type="button"
            className="sim-reset"
            onClick={() => {
              setExtraSales(0);
              setExtraPurchase(0);
            }}
            disabled={!active}
          >
            <RotateCcw size={13} aria-hidden="true" />
            초기화
          </button>
        </div>
        <div className={clsx("sim-result", active && "is-active")}>
          <span className="sim-result-label">시나리오 예상 납부세액</span>
          <strong>{formatWon(projected)}</strong>
          <div className="sim-result-meta">
            <span>
              기준 {formatWon(baseNetVat)} {provisional ? "· 잠정" : "· 확정 가능"}
            </span>
            <span className={clsx("sim-delta", delta < 0 && "is-down")}>
              {delta === 0 ? "변화 없음" : `${delta > 0 ? "+" : "−"}${formatWon(Math.abs(delta))}`}
            </span>
          </div>
          {!active ? (
            <p className="sim-result-hint">
              슬라이더를 움직이면 세액 변화가 바로 계산됩니다.
            </p>
          ) : (
            <p className="sim-result-hint is-strong">
              이 숫자는 가상 시나리오이며 실제 거래·문서팩에는 반영되지 않습니다.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "전체" },
  { id: "sale", label: "매출" },
  { id: "purchase", label: "매입" },
  { id: "card", label: "카드매출" },
];

export function TransactionsPage() {
  const { data } = useTaxFlow();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const { vat, readiness } = data.summary;

  const rows = useMemo(() => {
    const needle = deferredSearch.trim().toLowerCase();
    return [...data.state.transactions]
      .sort((a, b) => b.date.localeCompare(a.date))
      .filter((row) => {
        if (filter === "sale" && row.direction !== "sale") return false;
        if (filter === "purchase" && row.direction !== "purchase") return false;
        if (filter === "card" && row.kind !== "card_sale") return false;
        if (!needle) return true;
        return `${row.counterparty} ${row.evidenceType} ${row.source}`
          .toLowerCase()
          .includes(needle);
      });
  }, [data.state.transactions, deferredSearch, filter]);

  const totalSupplySales = data.state.transactions
    .filter((row) => row.direction === "sale" && row.confirmed)
    .reduce((sum, row) => sum + row.supplyAmount, 0);
  const totalSupplyPurchase = data.state.transactions
    .filter((row) => row.direction === "purchase" && row.confirmed)
    .reduce((sum, row) => sum + row.supplyAmount, 0);

  return (
    <div className="page transactions-page">
      <PageHeading
        eyebrow="TRANSACTIONS"
        title="거래 내역"
        description="매출·매입·카드매출을 한 흐름으로 봅니다. 모든 금액은 확정된 거래만 반영합니다."
        actions={
          <Link to="/evidence" className="btn btn-secondary">
            증빙함 열기
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        }
      />

      <div className="ledger-summary-grid">
        <div className="ledger-metric">
          <span className="eyebrow">SALES SUPPLY</span>
          <strong>{formatWon(totalSupplySales)}</strong>
          <small>매출 공급가액 합계</small>
        </div>
        <div className="ledger-metric">
          <span className="eyebrow">OUTPUT VAT</span>
          <strong>{formatWon(vat.outputVat)}</strong>
          <small>
            세금계산서 {formatWon(vat.outputInvoiceVat)} + 카드{" "}
            {formatWon(vat.outputCardVat)}
          </small>
        </div>
        <div className="ledger-metric">
          <span className="eyebrow">INPUT VAT</span>
          <strong>{formatWon(vat.inputVat)}</strong>
          <small>매입 공급가액 {formatWon(totalSupplyPurchase)}</small>
        </div>
        <div className="ledger-metric ledger-metric-accent">
          <span className="eyebrow">EST. NET VAT</span>
          <strong>{formatWon(vat.netVat)}</strong>
          <small>
            <StatusChip tone={vat.status === "final" ? "good" : "warn"}>
              {vat.status === "final" ? "확정 가능" : "잠정"}
            </StatusChip>
            {readiness.unmet > 0 ? ` 열린 항목 ${readiness.unmet}개` : " 모든 항목 확인"}
          </small>
        </div>
      </div>

      <section className="ledger-card">
        <div className="ledger-toolbar">
          <div className="filter-bar" role="tablist" aria-label="거래 필터">
            {FILTERS.map((item) => {
              const count =
                item.id === "all"
                  ? data.state.transactions.length
                  : item.id === "card"
                    ? data.state.transactions.filter(
                        (row) => row.kind === "card_sale",
                      ).length
                    : data.state.transactions.filter(
                        (row) => row.direction === item.id,
                      ).length;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === item.id}
                  className={clsx("filter-tab", filter === item.id && "active")}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label}
                  <span>{count}</span>
                </button>
              );
            })}
          </div>
          <label className="search-field">
            <Search size={16} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="거래처·증빙 검색"
              aria-label="거래 검색"
            />
          </label>
        </div>

        <div className="table-scroll">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>일자</th>
                <th>거래처</th>
                <th>증빙</th>
                <th className="num">공급가액</th>
                <th className="num">세액</th>
                <th className="num">합계</th>
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="mono">{row.date.replaceAll("-", ".")}</td>
                  <td>
                    <strong>{row.counterparty}</strong>
                    <span className="table-sub" title={row.source}>
                      {row.source.split(" · ")[0]}
                    </span>
                  </td>
                  <td>
                    <span
                      className={clsx(
                        "evidence-pill",
                        row.kind === "card_sale" && "evidence-pill-card",
                        row.kind === "cash_receipt_sale" && "evidence-pill-cash",
                      )}
                    >
                      {row.evidenceType}
                    </span>
                  </td>
                  <td className="num">{row.supplyAmount.toLocaleString("ko-KR")}</td>
                  <td className="num">{row.vatAmount.toLocaleString("ko-KR")}</td>
                  <td className="num strong">{row.totalAmount.toLocaleString("ko-KR")}</td>
                  <td>
                    <StatusChip tone={row.confirmed ? "good" : "warn"} dot>
                      {row.confirmed ? "반영됨" : "검토 필요"}
                    </StatusChip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? (
            <div className="table-empty">
              <SlidersHorizontal size={22} aria-hidden="true" />
              <strong>조건에 맞는 거래가 없어요</strong>
              <p>검색어나 필터를 바꿔보세요.</p>
            </div>
          ) : null}
        </div>
        <footer className="ledger-foot">
          <span>
            <strong>{rows.length}건</strong> 표시 중 · 전체 {data.state.transactions.length}건
          </span>
          <span>금액 단위: 원 · 잠정 계산은 세무 검토 전입니다</span>
        </footer>
      </section>

      <section className="trace-card">
        <SectionTitle
          eyebrow="CALCULATION TRACE"
          title="이 숫자는 이렇게 나왔어요"
          description="문서팩의 09_계산근거 시트와 같은 흐름으로 계산합니다."
        />
        <div className="trace-grid">
          {vat.trace.map((line) => (
            <div key={line.target} className="trace-row">
              <span className="trace-dot" aria-hidden="true" />
              <div>
                <span>{line.label}</span>
                <p>{line.formula}</p>
              </div>
              <strong>{formatWon(line.value)}</strong>
            </div>
          ))}
        </div>
      </section>

      <ScenarioSimulator
        baseNetVat={vat.netVat}
        provisional={vat.status !== "final"}
      />
    </div>
  );
}
