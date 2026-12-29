import type { TemporalRule } from "./types";

export interface RuleTimelineIssue {
  severity: "error" | "warning";
  ruleId: string;
  version?: string;
  message: string;
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function isRuleEffectiveOn(
  rule: Pick<TemporalRule, "effectiveFrom" | "effectiveTo">,
  date: string,
): boolean {
  if (!isIsoDate(date)) return false;
  const afterStart = rule.effectiveFrom <= date;
  const beforeEnd = !rule.effectiveTo || date <= rule.effectiveTo;
  return afterStart && beforeEnd;
}

function compareVersionDesc(a: string, b: string): number {
  const pa = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const pb = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(pa.length, pb.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (pb[index] ?? 0) - (pa[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function resolveEffectiveRules<T extends TemporalRule>(
  rules: readonly T[],
  taxTypeId: string,
  date: string,
): T[] {
  return rules
    .filter(
      (rule) =>
        rule.taxTypeIds.includes(taxTypeId) &&
        rule.status !== "deprecated" &&
        isRuleEffectiveOn(rule, date),
    )
    .sort(
      (left, right) =>
        right.priority - left.priority ||
        compareVersionDesc(left.version, right.version),
    );
}

/**
 * 법령·세목이 늘어나도 첫 화면 평가가 선형으로 느려지지 않도록 하는
 * 시간축 인덱스. 세목별로 시행일 오름차순 정렬 후 이진 탐색하고,
 * (세목, 기준일) 결과를 메모이제이션한다.
 */
export class RuleIndex<T extends TemporalRule = TemporalRule> {
  private readonly byTaxType = new Map<string, T[]>();
  private readonly cache = new Map<string, T[]>();

  constructor(rules: readonly T[]) {
    for (const rule of rules) {
      if (rule.status === "deprecated") continue;
      for (const taxTypeId of rule.taxTypeIds) {
        const list = this.byTaxType.get(taxTypeId) ?? [];
        list.push(rule);
        this.byTaxType.set(taxTypeId, list);
      }
    }
    for (const list of this.byTaxType.values()) {
      list.sort(
        (a, b) =>
          a.effectiveFrom.localeCompare(b.effectiveFrom) ||
          rightFirst(a, b),
      );
    }
  }

  resolve(taxTypeId: string, date: string): T[] {
    if (!isIsoDate(date)) return [];
    const cacheKey = `${taxTypeId}|${date}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return [...cached];
    const list = this.byTaxType.get(taxTypeId);
    if (!list || list.length === 0) return [];

    let low = 0;
    let high = list.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (list[mid]!.effectiveFrom <= date) low = mid + 1;
      else high = mid;
    }
    const result = list
      .slice(0, low)
      .filter((rule) => isRuleEffectiveOn(rule, date))
      .sort(rightFirst);
    this.cache.set(cacheKey, result);
    return [...result];
  }

  clearCache(): void {
    this.cache.clear();
  }
}

function rightFirst(a: TemporalRule, b: TemporalRule): number {
  return b.priority - a.priority || compareVersionDesc(a.version, b.version);
}

export function validateRuleTimeline(
  rules: readonly TemporalRule[],
): { ok: boolean; issues: RuleTimelineIssue[] } {
  const issues: RuleTimelineIssue[] = [];
  const seen = new Set<string>();

  for (const rule of rules) {
    const key = `${rule.id}@${rule.version}`;
    if (seen.has(key)) {
      issues.push({
        severity: "error",
        ruleId: rule.id,
        version: rule.version,
        message: "동일한 규칙 ID와 버전이 중복되어 있습니다.",
      });
    }
    seen.add(key);

    if (!isIsoDate(rule.effectiveFrom)) {
      issues.push({
        severity: "error",
        ruleId: rule.id,
        version: rule.version,
        message: "effectiveFrom이 YYYY-MM-DD 형식이 아닙니다.",
      });
    }
    if (rule.effectiveTo && !isIsoDate(rule.effectiveTo)) {
      issues.push({
        severity: "error",
        ruleId: rule.id,
        version: rule.version,
        message: "effectiveTo가 YYYY-MM-DD 형식이 아닙니다.",
      });
    }
    if (
      isIsoDate(rule.effectiveFrom) &&
      rule.effectiveTo &&
      isIsoDate(rule.effectiveTo) &&
      rule.effectiveTo < rule.effectiveFrom
    ) {
      issues.push({
        severity: "error",
        ruleId: rule.id,
        version: rule.version,
        message: "effectiveTo가 effectiveFrom보다 빠릅니다.",
      });
    }
    if (rule.legalBasis.length === 0) {
      issues.push({
        severity: "warning",
        ruleId: rule.id,
        version: rule.version,
        message: "법령 근거가 연결되지 않았습니다.",
      });
    }
  }

  const byId = new Map<string, TemporalRule[]>();
  for (const rule of rules) {
    byId.set(rule.id, [...(byId.get(rule.id) ?? []), rule]);
  }
  for (const [id, versions] of byId) {
    for (let i = 0; i < versions.length; i += 1) {
      for (let j = i + 1; j < versions.length; j += 1) {
        const a = versions[i]!;
        const b = versions[j]!;
        if (a.version === b.version || a.priority !== b.priority) continue;
        const aEnd = a.effectiveTo ?? "9999-12-31";
        const bEnd = b.effectiveTo ?? "9999-12-31";
        const overlaps = a.effectiveFrom <= bEnd && b.effectiveFrom <= aEnd;
        if (overlaps) {
          issues.push({
            severity: "warning",
            ruleId: id,
            version: `${a.version}, ${b.version}`,
            message: "동일 우선순위의 버전 시행기간이 겹칩니다. 우선순위를 조정하세요.",
          });
        }
      }
    }
  }

  return {
    ok: issues.every((issue) => issue.severity !== "error"),
    issues,
  };
}
