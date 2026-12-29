import { describe, expect, it } from "vitest";
import {
  RuleIndex,
  SEED_RULES,
  buildCaseSummary,
  calculateVat,
  createDemoState,
  evaluateRequirements,
  getConfirmedFact,
  resolveEffectiveRules,
  validateRuleTimeline,
  type CaseState,
  type FactRecord,
  type TemporalRule,
} from "../index";

function setFact(
  state: CaseState,
  code: string,
  value: string | number | boolean,
): void {
  const now = "2026-12-29T08:10:00.000Z";
  const next: FactRecord = {
    code,
    value,
    valueType: typeof value === "boolean" ? "boolean" : "enum",
    status: "confirmed",
    source: "사용자 확인",
    updatedAt: now,
  };
  const index = state.facts.findIndex((fact) => fact.code === code);
  if (index >= 0) state.facts[index] = next;
  else state.facts.push(next);
}

function addCardEvidence(state: CaseState): void {
  state.documents.push({
    id: "doc_card_statement",
    name: "2026_2기_카드매출_명세.csv",
    kind: "card_sales_statement",
    status: "confirmed",
    source: "upload",
    uploadedAt: "2026-12-29T08:12:00.000Z",
    size: 1024,
    sha256: "e".repeat(64),
    summary: "2건 · 공급가액 8,000,000원",
  });
  state.transactions.push(
    {
      id: "tx_card_01",
      date: "2026-10-05",
      counterparty: "카드매출",
      direction: "sale",
      kind: "card_sale",
      evidenceType: "카드매출",
      supplyAmount: 5_000_000,
      vatAmount: 500_000,
      totalAmount: 5_500_000,
      confirmed: true,
      source: "2026_2기_카드매출_명세.csv · 2행",
    },
    {
      id: "tx_card_02",
      date: "2026-12-11",
      counterparty: "카드매출",
      direction: "sale",
      kind: "card_sale",
      evidenceType: "카드매출",
      supplyAmount: 3_000_000,
      vatAmount: 300_000,
      totalAmount: 3_300_000,
      confirmed: true,
      source: "2026_2기_카드매출_명세.csv · 3행",
    },
  );
}

function satisfyEverything(state: CaseState): void {
  addCardEvidence(state);
  setFact(state, "cash_receipt_sales_state", "none");
  setFact(state, "depreciable_asset_state", "none");
  for (const [id, name, kind] of [
    ["doc_rent", "임대차계약서.pdf", "rent_evidence"],
    ["doc_payroll", "급여대장.xlsx", "payroll_evidence"],
    ["doc_insurance", "4대보험_납부확인서.pdf", "insurance_evidence"],
  ] as const) {
    state.documents.push({
      id,
      name,
      kind,
      status: "confirmed",
      source: "upload",
      uploadedAt: "2026-12-29T08:15:00.000Z",
      size: 2048,
      sha256: "f".repeat(64),
    });
  }
}

describe("readiness engine", () => {
  it("starts with one P0 blocker and points to the card statement", () => {
    const state = createDemoState();
    const summary = buildCaseSummary(state, "2026-12-29T08:00:00.000Z");

    expect(summary.readiness).toMatchObject({
      total: 10,
      satisfied: 4,
      progress: 40,
      p0Blockers: 1,
      status: "blocked",
    });
    expect(summary.primaryAction).toMatchObject({
      kind: "upload",
      requirementCode: "VAT_SALES_CARD_EVIDENCE",
      documentType: "card_sales_statement",
      severity: "P0",
    });
    expect(summary.readiness.headline).toBe("카드매출 명세가 먼저 필요해요");
  });

  it("keeps the document-pack calculation provisional until every requirement is confirmed", () => {
    const state = createDemoState();
    const vat = calculateVat(state);
    expect(vat.outputInvoiceVat).toBe(5_500_000);
    expect(vat.outputCardVat).toBe(0);
    expect(vat.inputVat).toBe(2_200_000);
    expect(vat.netVat).toBe(3_300_000);
    expect(vat.status).toBe("provisional");
    expect(vat.blockers).toContain("VAT_SALES_CARD_EVIDENCE");
  });

  it("removes the P0 blocker and points to the next confirmable fact after card evidence is added", () => {
    const state = createDemoState();
    addCardEvidence(state);
    const summary = buildCaseSummary(state);

    expect(summary.readiness.satisfied).toBe(5);
    expect(summary.readiness.p0Blockers).toBe(0);
    expect(summary.readiness.status).toBe("draft");
    expect(summary.primaryAction).toMatchObject({
      kind: "confirm_none",
      requirementCode: "VAT_SALES_CASH_RECEIPT_EVIDENCE",
      factCode: "cash_receipt_sales_state",
      factValue: "none",
    });
    expect(summary.vat.outputCardVat).toBe(800_000);
    expect(summary.vat.netVat).toBe(4_100_000);
  });

  it("reaches review_ready only after all evidence or none confirmations exist", () => {
    const state = createDemoState();
    satisfyEverything(state);
    const summary = buildCaseSummary(state, "2026-12-29T08:30:00.000Z");

    expect(summary.readiness).toMatchObject({
      total: 10,
      satisfied: 10,
      unmet: 0,
      progress: 100,
      status: "review_ready",
      p0Blockers: 0,
    });
    expect(summary.primaryAction.kind).toBe("generate");
    expect(summary.vat.status).toBe("final");
    expect(summary.vat.netVat).toBe(4_100_000);
    expect(summary.requirements.every((item) => item.status === "satisfied")).toBe(
      true,
    );
  });

  it("is deterministic for identical state and evaluation time", () => {
    const state = createDemoState();
    const first = evaluateRequirements(state, "2026-12-29T08:00:00.000Z");
    const second = evaluateRequirements(state, "2026-12-29T08:00:00.000Z");
    expect(second).toEqual(first);
  });

  it("clears a blocked unknown fact when the user confirms none", () => {
    const state = createDemoState();
    expect(getConfirmedFact(state, "cash_receipt_sales_state")).toBeUndefined();
    setFact(state, "cash_receipt_sales_state", "none");
    const requirement = evaluateRequirements(state).find(
      (item) => item.code === "VAT_SALES_CASH_RECEIPT_EVIDENCE",
    );
    expect(requirement?.status).toBe("satisfied");
    expect(requirement?.satisfiedBy).toContain("발행 없음");
  });
});

describe("temporal rule kernel", () => {
  const rule = (
    id: string,
    version: string,
    from: string,
    to: string | null,
    value: string,
  ): TemporalRule<{ value: string }> => ({
    id,
    version,
    title: `rule ${version}`,
    taxTypeIds: ["vat"],
    effectiveFrom: from,
    effectiveTo: to,
    priority: 100,
    status: "seed",
    payload: { value },
    legalBasis: [{ lawId: "vat-act", article: "제30조" }],
  });

  it("selects only the rule version effective on the requested date", () => {
    const rules = [
      rule("demo.rate", "2024.1", "2024-01-01", "2024-12-31", "old"),
      rule("demo.rate", "2025.1", "2025-01-01", "2025-12-31", "mid"),
      rule("demo.rate", "2026.1", "2026-01-01", null, "new"),
    ];
    expect(resolveEffectiveRules(rules, "vat", "2024-06-01")[0]?.payload.value).toBe(
      "old",
    );
    expect(resolveEffectiveRules(rules, "vat", "2025-12-31")[0]?.payload.value).toBe(
      "mid",
    );
    expect(resolveEffectiveRules(rules, "vat", "2026-01-01")[0]?.payload.value).toBe(
      "new",
    );
    expect(resolveEffectiveRules(rules, "income-tax", "2026-01-01")).toHaveLength(0);
  });

  it("flags an inverted effective-date range and duplicate versions", () => {
    const invalid = [
      rule("bad.rule", "1.0", "2026-05-01", "2026-04-01", "bad"),
      rule("bad.rule", "1.0", "2026-01-01", null, "duplicate"),
    ];
    const result = validateRuleTimeline(invalid);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.message).join(" ")).toContain(
      "빠릅니다",
    );
    expect(result.issues.some((issue) => issue.message.includes("중복"))).toBe(true);
  });

  it("ships seed rules with valid timelines and legal basis links", () => {
    const result = validateRuleTimeline(SEED_RULES);
    expect(result.ok).toBe(true);
    expect(SEED_RULES.every((item) => item.legalBasis.length > 0)).toBe(true);
  });

  it("indexes thousands of rules by tax type and effective date without linear scans", () => {
    const bulk: TemporalRule<{ index: number }>[] = Array.from(
      { length: 3000 },
      (_, index) => {
        const year = 2000 + Math.floor(index / 3);
        return {
          id: "bulk.rate",
          version: `${(index % 3) + 1}.0`,
          title: "bulk",
          taxTypeIds: ["vat"],
          effectiveFrom: `${year}-01-01`,
          effectiveTo: `${year}-12-31`,
          priority: 100,
          status: "seed",
          payload: { index },
          legalBasis: [{ lawId: "vat-act", article: "제30조" }],
        };
      },
    );
    const index = new RuleIndex(bulk);
    const found = index.resolve("vat", "2026-06-01");
    expect(found).toHaveLength(3);
    expect(found[0]?.version).toBe("3.0");
    expect(index.resolve("income-tax", "2026-06-01")).toHaveLength(0);
    expect(index.resolve("vat", "not-a-date")).toHaveLength(0);
    const cached = index.resolve("vat", "2026-06-01");
    expect(cached).toEqual(found);
    cached.pop();
    expect(index.resolve("vat", "2026-06-01")).toHaveLength(3);
  });
});
