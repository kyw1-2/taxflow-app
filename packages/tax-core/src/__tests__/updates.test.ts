import { describe, expect, it } from "vitest";
import {
  SEED_RULES,
  affectedTaxTypes,
  computeRuleImpact,
  diffProvisionSnapshots,
  normalizeArticle,
  type LawProvisionSnapshot,
} from "../index";

const before: LawProvisionSnapshot[] = [
  {
    id: "vat-act|30|-",
    lawId: "vat-act",
    article: "제30조",
    textHash: "old-hash",
    effectiveFrom: "2025-01-01",
    status: "active",
  },
  {
    id: "vat-act|31|-",
    lawId: "vat-act",
    article: "제31조",
    textHash: "removed-hash",
    effectiveFrom: "2025-01-01",
    status: "active",
  },
];

const after: LawProvisionSnapshot[] = [
  {
    id: "vat-act|30|-",
    lawId: "vat-act",
    article: "제30조",
    textHash: "new-hash",
    effectiveFrom: "2027-01-01",
    status: "active",
  },
  {
    id: "vat-act|32|-",
    lawId: "vat-act",
    article: "제32조",
    textHash: "added-hash",
    effectiveFrom: "2027-01-01",
    status: "pending",
  },
];

describe("monthly update pipeline primitives", () => {
  it("normalizes article forms for law-to-rule matching", () => {
    expect(normalizeArticle("제30조")).toBe("30");
    expect(normalizeArticle("30")).toBe("30");
    expect(normalizeArticle("제30조의2")).toBe("30의2");
  });

  it("detects amended, added, and repealed provisions", () => {
    const changes = diffProvisionSnapshots(before, after);
    expect(changes.map((change) => change.kind)).toEqual([
      "amended",
      "added",
      "repealed",
    ]);
    expect(changes[0]).toMatchObject({
      lawId: "vat-act",
      article: "제30조",
      previousHash: "old-hash",
      nextHash: "new-hash",
    });
  });

  it("maps changed provisions back to impacted rules and tax types", () => {
    const changes = diffProvisionSnapshots(before, after);
    const impacts = computeRuleImpact(changes, SEED_RULES);
    expect(impacts.length).toBeGreaterThan(0);
    expect(impacts.some((impact) => impact.ruleId === "vat.standard-rate")).toBe(
      true,
    );
    expect(affectedTaxTypes(impacts)).toContain("vat");
  });
});
