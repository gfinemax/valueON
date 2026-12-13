import { FIRST_MEMBER_PREMIUM, FIRST_MEMBER_PRICE_PER_PYUNG, firstMemberRate } from "@/constants/defaultValues";
import type { AnalysisInputs, ContributionPlan } from "@/types";

export function currentContributionPlan(inputs: AnalysisInputs): ContributionPlan {
  return {
    rate: FIRST_MEMBER_PRICE_PER_PYUNG,
    premium18: FIRST_MEMBER_PREMIUM[18],
    premium25: FIRST_MEMBER_PREMIUM[25],
    ...inputs.contributionRates,
    gap: inputs.minimumMemberGap ?? 400_000_000,
    scope: inputs.deficitScope ?? "first",
    basis: inputs.deficitBasis ?? "area",
    enabled: inputs.allocateDeficitToMembers ?? true,
  };
}

export function applyContributionPlan(inputs: AnalysisInputs, plan: ContributionPlan, reprice: boolean): AnalysisInputs {
  const { rate, premium18, premium25, gap, scope, basis, enabled } = plan;
  const apartments = new Set(inputs.unitTypes.filter(t => t.category === "APARTMENT").map(t => t.id));
  return {
    ...inputs,
    contributionRates: { rate, premium18, premium25 },
    deficitScope: scope,
    deficitBasis: basis,
    minimumMemberGap: gap,
    allocateDeficitToMembers: enabled,
    // Changing allocation rules alone must preserve manually edited unit prices.
    unitAllocations: !reprice ? inputs.unitAllocations : inputs.unitAllocations.map(a =>
      a.tier === "1st" && apartments.has(a.unitTypeId)
        ? { ...a, targetPricePerPyung: firstMemberRate(a.unitTypeId, rate, { 18: premium18, 25: premium25 }), fixedTotalPrice: undefined }
        : a),
  };
}
