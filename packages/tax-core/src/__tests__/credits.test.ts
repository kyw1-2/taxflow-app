import { describe, expect, it } from "vitest";
import {
  buildCaseSummary,
  buildOptimizationOpportunities,
  calculateCredits,
  calculateVat,
  createDemoState,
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
