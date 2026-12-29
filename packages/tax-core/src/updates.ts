import type { TemporalRule } from "./types";

export interface LawProvisionSnapshot {
  id: string;
  lawId: string;
  article: string;
  paragraph?: string;
  textHash: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: "active" | "repealed" | "pending";
}

export type ProvisionChangeKind = "added" | "amended" | "repealed";

export interface ProvisionChange {
  kind: ProvisionChangeKind;
  provisionId: string;
  lawId: string;
  article: string;
  paragraph?: string;
  previousHash?: string;
  nextHash?: string;
  effectiveFrom?: string;
}

export interface RuleImpact {
  ruleId: string;
  version: string;
  title: string;
  taxTypeIds: string[];
  reasons: string[];
}

export function normalizeArticle(article: string): string {
  return article.replace(/\s+/g, "").replace(/^제/, "").replace(/조/g, "");
}

export function diffProvisionSnapshots(
  previous: readonly LawProvisionSnapshot[],
  next: readonly LawProvisionSnapshot[],
): ProvisionChange[] {
  const prevById = new Map(previous.map((item) => [item.id, item]));
  const nextById = new Map(next.map((item) => [item.id, item]));
  const changes: ProvisionChange[] = [];

  for (const item of next) {
    const before = prevById.get(item.id);
    if (!before) {
      changes.push({
        kind: item.status === "repealed" ? "repealed" : "added",
        provisionId: item.id,
        lawId: item.lawId,
        article: item.article,
        paragraph: item.paragraph,
        nextHash: item.textHash,
        effectiveFrom: item.effectiveFrom,
      });
      continue;
    }
    const changed =
      before.textHash !== item.textHash ||
      before.status !== item.status ||
      before.effectiveFrom !== item.effectiveFrom ||
      (before.effectiveTo ?? null) !== (item.effectiveTo ?? null);
    if (!changed) continue;
    changes.push({
      kind: item.status === "repealed" ? "repealed" : "amended",
      provisionId: item.id,
      lawId: item.lawId,
      article: item.article,
      paragraph: item.paragraph,
      previousHash: before.textHash,
      nextHash: item.textHash,
      effectiveFrom: item.effectiveFrom,
    });
  }

  for (const item of previous) {
    if (nextById.has(item.id)) continue;
    changes.push({
      kind: "repealed",
      provisionId: item.id,
      lawId: item.lawId,
      article: item.article,
      paragraph: item.paragraph,
      previousHash: item.textHash,
    });
  }

  const order: Record<ProvisionChangeKind, number> = {
    amended: 0,
    added: 1,
    repealed: 2,
  };
  return changes.sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      a.lawId.localeCompare(b.lawId) ||
      a.article.localeCompare(b.article),
  );
}

export function computeRuleImpact<T extends TemporalRule>(
  changes: readonly ProvisionChange[],
  rules: readonly T[],
): RuleImpact[] {
  const impacts = new Map<string, RuleImpact>();
  for (const change of changes) {
    for (const rule of rules) {
      const matched = rule.legalBasis.some(
        (basis) =>
          basis.lawId === change.lawId &&
          normalizeArticle(basis.article) === normalizeArticle(change.article),
      );
      if (!matched) continue;
      const key = `${rule.id}@${rule.version}`;
      const existing = impacts.get(key);
      const reason = `${change.lawId} ${change.article} ${change.kind === "amended" ? "개정" : change.kind === "added" ? "신규" : "폐지"} 영향`;
      if (existing) {
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      } else {
        impacts.set(key, {
          ruleId: rule.id,
          version: rule.version,
          title: rule.title,
          taxTypeIds: [...rule.taxTypeIds],
          reasons: [reason],
        });
      }
    }
  }
  return [...impacts.values()].sort(
    (a, b) =>
      a.ruleId.localeCompare(b.ruleId) || a.version.localeCompare(b.version),
  );
}

export function affectedTaxTypes(impacts: readonly RuleImpact[]): string[] {
  return [...new Set(impacts.flatMap((impact) => impact.taxTypeIds))].sort();
}
