import { MEMBER_PREMIUM, FIRST_MEMBER_PRICE_PER_PYUNG, SECOND_MEMBER_PRICE_PER_PYUNG, weightedMemberRate } from "@/constants/defaultValues";
import type { AnalysisInputs, ContributionPlan } from "@/types";

export const DEFAULT_EXTRA_34 = 250_000_000;
export const MAX_FINAL_34 = 1_300_000_000;

export const scopeLabels: Record<ContributionPlan["scope"], string> = {
  weightedFinal: "최종 분담금 가중치 연동 (추천)",
  first: "1차 조합원만",
  second: "2차 조합원만",
  all: "전체 조합원",
  fixedSecond: "2차 유지 → 1차 조정",
  firstThenSecond: "1차 우선 → 2차 조합원",
  firstThenAll: "1차 우선 → 전체 조합원",
};

export function currentContributionPlan(inputs: AnalysisInputs): ContributionPlan {
  return {
    rate: FIRST_MEMBER_PRICE_PER_PYUNG,
    secondRate: SECOND_MEMBER_PRICE_PER_PYUNG,
    sharePremiums: true,
    premium18: MEMBER_PREMIUM[18],
    premium25: MEMBER_PREMIUM[25],
    ...inputs.contributionRates,
    gap: inputs.minimumMemberGap ?? 400_000_000,
    weightedExtra34: inputs.weightedExtra34,
    enforceWeightedGap: inputs.enforceWeightedGap,
    linkFirstTo34: inputs.linkFirstTo34,
    manualFirst: inputs.manualFirst,
    fixedSecondTotal: inputs.fixedSecondTotal,
    scope: inputs.deficitScope ?? "first",
    residualBasis: inputs.residualDeficitBasis ?? "area",
    basis: inputs.deficitBasis ?? "area",
    enabled: inputs.allocateDeficitToMembers ?? true,
  };
}

export function planMemberRate(plan: ContributionPlan, id: string, tier: "1st" | "2nd") {
  if (tier === "2nd" && !plan.sharePremiums) return plan.secondRate;
  return weightedMemberRate(id, tier === "1st" ? plan.rate : plan.secondRate, {
    18: plan.premium18, 25: plan.premium25,
  });
}

export function changedRates(inputs: AnalysisInputs, plan: ContributionPlan) {
  const current = currentContributionPlan(inputs);
  const weightsChanged = plan.premium18 !== current.premium18 || plan.premium25 !== current.premium25;
  return {
    first: plan.rate !== current.rate || weightsChanged,
    second: plan.secondRate !== current.secondRate || plan.sharePremiums !== current.sharePremiums ||
      (plan.sharePremiums && weightsChanged),
  };
}

export function applyContributionPlan(inputs: AnalysisInputs, plan: ContributionPlan, reprice: boolean): AnalysisInputs {
  const { rate, secondRate, sharePremiums, premium18, premium25, gap, scope, basis, enabled } = plan;
  const changes = changedRates(inputs, plan);
  const apartments = new Set(inputs.unitTypes.filter(t => t.category === "APARTMENT").map(t => t.id));
  return {
    ...inputs,
    contributionRates: { rate, secondRate, sharePremiums, premium18, premium25 },
    weightedExtra34: plan.weightedExtra34,
    enforceWeightedGap: plan.enforceWeightedGap,
    linkFirstTo34: plan.linkFirstTo34,
    manualFirst: plan.manualFirst,
    fixedSecondTotal: plan.fixedSecondTotal,
    deficitScope: scope,
    deficitBasis: basis,
    residualDeficitBasis: plan.residualBasis ?? "area",
    minimumMemberGap: gap,
    allocateDeficitToMembers: enabled,
    // Changing allocation rules alone must preserve manually edited unit prices.
    unitAllocations: !reprice ? inputs.unitAllocations : inputs.unitAllocations.map(a => {
      if (a.tier === "General" || !apartments.has(a.unitTypeId)) return a;
      if (!(a.tier === "1st" ? changes.first : changes.second)) return a;
      return { ...a, targetPricePerPyung: planMemberRate(plan, a.unitTypeId, a.tier), fixedTotalPrice: undefined };
    }),
  };
}
