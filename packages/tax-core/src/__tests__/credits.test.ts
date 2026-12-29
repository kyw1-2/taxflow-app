import { describe, expect, it } from "vitest";
import {
  buildCaseSummary,
  buildOptimizationOpportunities,
  calculateCredits,
  calculateTaxTreatments,
  calculateVat,
  createDemoState,
  TAX_YEAR_RULES,
  normalizePlanning,
} from "../index";

describe("tax credit calculator", () => {
  it("caps pension savings at 6M and combined pension accounts at 9M", () => {
    const result = calculateCredits({
      pensionSavings: 8_000_000,
      retirementPension: 4_000_000,
      incomeBand: "over45",
      children: 0,
    });
    const pension = result.lines.find((line) => line.code === "pension")!;
    expect(pension.eligibleBase).toBe(9_000_000);
    expect(pension.ratePercent).toBe(12);
    expect(pension.credit).toBe(1_080_000);

    const lowIncome = calculateCredits({
      pensionSavings: 6_000_000,
      retirementPension: 3_000_000,
      incomeBand: "under45",
      children: 0,
    });
    expect(lowIncome.lines.find((line) => line.code === "pension")!.credit).toBe(
      1_350_000,
    );
  });

  it("calculates child tax credit by number of eligible children", () => {
    const credits = [0, 1, 2, 3, 4].map(
      (children) =>
        calculateCredits({
          pensionSavings: 0,
          retirementPension: 0,
          incomeBand: "over45",
          children,
        }).lines.find((line) => line.code === "child")!.credit,
    );
    expect(credits).toEqual([0, 250_000, 550_000, 950_000, 1_350_000]);
  });

  it("builds prioritized optimization opportunities with legal basis", () => {
    const state = createDemoState();
    const planning = {
      pensionSavings: 6_000_000,
      retirementPension: 3_000_000,
      incomeBand: "over45" as const,
      children: 2,
    };
    const credits = calculateCredits(planning);
    const opportunities = buildOptimizationOpportunities(
      state,
      credits,
      calculateVat(state),
    );
    expect(opportunities.length).toBeGreaterThanOrEqual(5);
    expect(opportunities[0]?.id).toBe("pension-credit");
    expect(opportunities[0]?.status).toBe("actionable");
    expect(opportunities[0]?.estimatedSaving).toBe(1_080_000);
    expect(
      opportunities.every((opportunity) => opportunity.legalBasis.length > 0),
    ).toBe(true);
    const donation = opportunities.find(
      (opportunity) => opportunity.id === "donation-credit",
    );
    expect(donation?.caution).toContain("사업소득만 있는 경우");
  });

  it("keeps total tax credits separate from VAT", () => {
    const state = createDemoState();
    const summary = buildCaseSummary(state);
    const credits = calculateCredits({
      pensionSavings: 6_000_000,
      retirementPension: 3_000_000,
      incomeBand: "over45",
      children: 0,
    });
    expect(summary.vat.netVat).toBe(3_300_000);
    expect(credits.totalCredit).toBe(1_080_000);
  });
});

describe("2026 vs 2027 temporal rules", () => {
  it("uses different child age and birth/adoption credit rules by tax year", () => {
    expect(TAX_YEAR_RULES[2026].childCredit.eligibleAge).toBe(8);
    expect(TAX_YEAR_RULES[2026].childCredit.birthAdoptionCredit).toBe(true);
    expect(TAX_YEAR_RULES[2027].childCredit.eligibleAge).toBe(13);
    expect(TAX_YEAR_RULES[2027].childCredit.birthAdoptionCredit).toBe(false);

    const base = {
      pensionSavings: 0,
      retirementPension: 0,
      incomeBand: "over45" as const,
      children: 2,
      birthOrder: "second" as const,
    };
    const y2026 = calculateCredits({ ...base, taxYear: 2026 });
    const y2027 = calculateCredits({ ...base, taxYear: 2027 });
    expect(y2026.lines.find((line) => line.code === "child")!.credit).toBe(
      1_050_000,
    );
    expect(y2027.lines.find((line) => line.code === "child")!.credit).toBe(
      550_000,
    );
    expect(y2026.ruleSummary.childEligibleAge).toBe(8);
    expect(y2027.ruleSummary.childEligibleAge).toBe(13);
  });

  it("applies youth retirement pension 15% only in 2027 and only when assumed", () => {
    const base = {
      pensionSavings: 6_000_000,
      retirementPension: 3_000_000,
      incomeBand: "over45" as const,
      children: 0,
      youth: true,
    };
    const y2026 = calculateCredits({ ...base, taxYear: 2026 });
    const y2027 = calculateCredits({ ...base, taxYear: 2027 });
    expect(y2026.lines.find((line) => line.code === "pension")!.credit).toBe(
      1_080_000,
    );
    expect(y2027.lines.find((line) => line.code === "pension")!.credit).toBe(
      1_170_000,
    );
    expect(y2027.lines.find((line) => line.code === "pension")!.rateLabel).toContain(
      "15%",
    );
    expect(y2027.ruleSummary.youthDefinitionConfirmed).toBe(false);
    const lowIncome = calculateCredits({
      ...base,
      taxYear: 2027,
      incomeBand: "under45",
    });
    expect(lowIncome.lines.find((line) => line.code === "pension")!.credit).toBe(
      1_350_000,
    );
  });
});

describe("Q&A-driven treatment adapters", () => {
  it("adds deemed-supply output VAT without disallowing previously deducted input VAT", () => {
    const result = calculateTaxTreatments(
      {
        businessGift: {
          enabled: true,
          deemedSupply: true,
          inputVatDeducted: true,
          marketValue: 2_000_000,
        },
      },
      2026,
      3_300_000,
    );
    expect(result.extraOutputVat).toBe(200_000);
    expect(result.extraInputVat).toBe(0);
    expect(result.adjustedNetVat).toBe(3_500_000);
    const line = result.lines.find((item) => item.id === "business-gift")!;
    expect(line.status).toBe("applied");
    expect(line.qaDocNo).toBe("서면-2024-부가-4931");
    expect(line.effectLabel).toContain("매입세액 불공제 0원");
  });

  it("refuses to apply a Q&A effect when its facts are not met", () => {
    const result = calculateTaxTreatments(
      {
        businessGift: {
          enabled: true,
          deemedSupply: false,
          inputVatDeducted: true,
          marketValue: 2_000_000,
        },
      },
      2026,
      3_300_000,
    );
    expect(result.extraOutputVat).toBe(0);
    expect(result.adjustedNetVat).toBe(3_300_000);
    expect(result.lines.find((item) => item.id === "business-gift")!.status).toBe(
      "needs_review",
    );
  });

  it("deducts buyer-issued invoice input VAT only after issuance and within the Q&A window", () => {
    const valid = calculateTaxTreatments(
      {
        buyerInvoice: {
          enabled: true,
          invoiceObtained: true,
          withinWindow: true,
          supplyAmount: 2_000_000,
        },
      },
      2026,
      3_300_000,
    );
    expect(valid.extraInputVat).toBe(200_000);
    expect(valid.adjustedNetVat).toBe(3_100_000);
    expect(valid.lines.find((item) => item.id === "buyer-invoice")!.status).toBe(
      "applied",
    );

    const late = calculateTaxTreatments(
      {
        buyerInvoice: {
          enabled: true,
          invoiceObtained: true,
          withinWindow: false,
          supplyAmount: 2_000_000,
        },
      },
      2026,
      3_300_000,
    );
    expect(late.extraInputVat).toBe(0);
    expect(late.lines.find((item) => item.id === "buyer-invoice")!.status).toBe(
      "needs_review",
    );
  });

  it("re-carries vehicle depreciation when the negative facts of the Q&A are met", () => {
    const result = calculateTaxTreatments(
      {
        vehicleCarryforward: {
          enabled: true,
          carryforwardAmount: 5_000_000,
          stillBusinessUse: false,
          specialInsurance: false,
        },
      },
      2026,
      3_300_000,
    );
    const line = result.lines.find((item) => item.id === "vehicle-carryforward")!;
    expect(line.status).toBe("applied");
    expect(line.incomeExpenseAdjustment).toBe(0);
    expect(line.carryforwardReconfirmed).toBe(5_000_000);
    expect(line.qaDocNo).toBe("서면-2026-소득-2906");
    expect(result.adjustedNetVat).toBe(3_300_000);
  });

  it("does not automatically recognize carryforward in positive-fact cases", () => {
    const result = calculateTaxTreatments(
      {
        vehicleCarryforward: {
          enabled: true,
          carryforwardAmount: 5_000_000,
          stillBusinessUse: true,
          specialInsurance: true,
        },
      },
      2026,
      3_300_000,
    );
    const line = result.lines.find((item) => item.id === "vehicle-carryforward")!;
    expect(line.status).toBe("needs_review");
    expect(line.incomeExpenseAdjustment).toBeNull();
  });

  it("normalizes legacy planning inputs to 2026 and disabled treatments", () => {
    const normalized = normalizePlanning({ children: 1 });
    expect(normalized.taxYear).toBe(2026);
    expect(normalized.treatments.businessGift.enabled).toBe(false);
    expect(normalized.treatments.vehicleCarryforward.carryforwardAmount).toBe(0);
  });
});
