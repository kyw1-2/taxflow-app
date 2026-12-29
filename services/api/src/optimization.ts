import {
  buildOptimizationOpportunities,
  calculateCredits,
  calculateVat,
  normalizePlanning,
  type CaseState,
  type CreditCalculation,
  type TaxOpportunity,
} from "@taxflow/tax-core";
import { getNtsQaMetadata, searchNtsQa, type NtsQaSearchResult } from "./nts-qa";

export interface EnrichedOpportunity extends TaxOpportunity {
  relatedQa: NtsQaSearchResult[];
  relatedQaTotal: number;
}

export interface OptimizationPayload {
  planning: ReturnType<typeof normalizePlanning>;
  credits: CreditCalculation;
  opportunities: EnrichedOpportunity[];
  qa: Awaited<ReturnType<typeof getNtsQaMetadata>>;
  generatedAt: string;
}

export async function buildOptimizationPayload(
  state: CaseState,
): Promise<OptimizationPayload> {
  const planning = normalizePlanning(state.planning);
  const credits = calculateCredits(planning);
  const vat = calculateVat(state);
  const opportunities = buildOptimizationOpportunities(state, credits, vat);
  const enriched = await Promise.all(
    opportunities.map(async (opportunity) => {
      const queried = await searchNtsQa(opportunity.qaKeywords.join(" "), {
        limit: 2,
      });
      return {
        ...opportunity,
        relatedQa: queried.results,
        relatedQaTotal: queried.total,
      };
    }),
  );
  return {
    planning,
    credits,
    opportunities: enriched,
    qa: await getNtsQaMetadata(),
    generatedAt: new Date().toISOString(),
  };
}
