import {
  buildOptimizationOpportunities,
  calculateCredits,
  calculateTaxTreatments,
  calculateVat,
  normalizePlanning,
  type CaseState,
  type CreditCalculation,
  type TaxOpportunity,
} from "@taxflow/tax-core";
import {
  getNtsQaByDocNo,
  getNtsQaMetadata,
  searchNtsQa,
  type NtsQaSearchResult,
  type NtsQaTreatmentRef,
} from "./nts-qa";

export interface EnrichedOpportunity extends TaxOpportunity {
  relatedQa: NtsQaSearchResult[];
  relatedQaTotal: number;
}

export type EnrichedTreatmentLine = ReturnType<
  typeof calculateTaxTreatments
>["lines"][number] & {
  qa: NtsQaTreatmentRef | null;
};

export type EnrichedTreatmentSummary = Omit<
  ReturnType<typeof calculateTaxTreatments>,
  "lines"
> & {
  lines: EnrichedTreatmentLine[];
};

export interface OptimizationPayload {
  planning: ReturnType<typeof normalizePlanning>;
  credits: CreditCalculation;
  opportunities: EnrichedOpportunity[];
  treatments: EnrichedTreatmentSummary;
  qa: Awaited<ReturnType<typeof getNtsQaMetadata>>;
  generatedAt: string;
}

export async function buildOptimizationPayload(
  state: CaseState,
): Promise<OptimizationPayload> {
  const planning = normalizePlanning(state.planning);
  const credits = calculateCredits(planning);
  const vat = calculateVat(state);
  const treatments = calculateTaxTreatments(
    planning.treatments,
    planning.taxYear,
    vat.netVat,
  );
  const treatmentLines = await Promise.all(
    treatments.lines.map(async (line) => ({
      ...line,
      qa: await getNtsQaByDocNo(line.qaDocNo),
    })),
  );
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
    treatments: { ...treatments, lines: treatmentLines },
    qa: await getNtsQaMetadata(),
    generatedAt: new Date().toISOString(),
  };
}
