import { householdPreset } from "@/constants/defaultValues";
import { currentContributionPlan, DEFAULT_EXTRA_34, MAX_FINAL_34 } from "@/lib/contribution-plan";
import { AnalysisInputs, AnalysisResult, CostItem } from "@/types";
import { getCategoryHexColor } from "@/lib/colors";
import { calculateCommercialSale, commercialId, commercialName } from "@/lib/commercial-sale";

type CostCalculationContext = {
  projectTarget: AnalysisInputs["projectTarget"];
  unitAllocations?: AnalysisInputs["unitAllocations"];
};

export function calculateCostItemBreakdown(item: CostItem, inputs: CostCalculationContext) {
  let itemAmount = item.amount;

  if (item.calculationBasis === "per_unit") {
    itemAmount = item.amount * inputs.projectTarget.totalHouseholds;
  } else if (item.calculationBasis === "per_floor_pyung") {
    itemAmount = item.amount * inputs.projectTarget.totalFloorArea;
  } else if (item.calculationBasis === "per_site_pyung") {
    itemAmount = item.amount * inputs.projectTarget.totalLandArea;
  } else if (item.calculationBasis === "per_site_private") {
    itemAmount = item.amount * (inputs.projectTarget.privateLandArea || 0);
  } else if (item.calculationBasis === "per_site_public") {
    itemAmount = item.amount * (inputs.projectTarget.publicLandArea || 0);
  } else if (item.calculationBasis === "mix_linked" && item.mixConditions) {
    itemAmount = (inputs.unitAllocations ?? []).reduce((subAcc, alloc) => {
      const specificAmount = item.mixConditions?.[alloc.id] || 0;
      return subAcc + alloc.count * specificAmount;
    }, 0);
  } else if (item.calculationBasis === "manual_pyeong") {
    itemAmount = item.amount * (item.manualArea || 0);
  }

  const rate = (item.applicationRate ?? 100) / 100;
  const supply = itemAmount * rate;
  const children = item.calculationBasis && item.calculationBasis !== "fixed" ? undefined : item.subItems;
  const vat = children?.length
    ? children.reduce((sum, sub) => sum + expenseVat(sub.amount * rate, sub.includeVat ?? item.includeVat), 0)
    : expenseVat(supply, item.includeVat);
  return { supply, vat, total: supply + vat };
}

export function expenseVat(supply: number, included = false) {
  return included ? Math.round(supply / 10) : 0;
}

export function calculateCostItemAmount(item: CostItem, inputs: CostCalculationContext) {
  return calculateCostItemBreakdown(item, inputs).total;
}

export function calculateAnalysisResult(inputs: AnalysisInputs): AnalysisResult {
  const breakdownItems = inputs.advancedCategories.map((category) => {
    const categoryTotal = category.items.reduce(
      (acc, item) => acc + calculateCostItemAmount(item, inputs),
      0
    );

    return {
      name: category.title,
      value: categoryTotal,
    };
  });

  const totalProjectCost = breakdownItems.reduce((sum, item) => sum + item.value, 0);
  const costBreakdown = breakdownItems
    .filter((item) => item.value > 0 || item.name === "보존등기비")
    .sort((a, b) => b.value - a.value)
    .map((item, index) => ({
      ...item,
      fill: getCategoryHexColor(item.name, index),
    }));

  const costPerPyung =
    inputs.projectTarget.totalFloorArea > 0
      ? totalProjectCost / inputs.projectTarget.totalFloorArea
      : 0;

  const calculatedUnitPricing: NonNullable<AnalysisResult["unitPricing"]> = [];

  const getUnitArea = (typeId: string) =>
    inputs.unitTypes.find((unitType) => unitType.id === typeId)?.supplyArea || 0;

  const getUnitName = (typeId: string) =>
    inputs.unitTypes.find((unitType) => unitType.id === typeId)?.name || "?";

  const commercial = calculateCommercialSale(inputs.commercialSale);
  let generalRevenue = commercial.applied;

  inputs.unitAllocations
    .filter((allocation) => allocation.tier === "General")
    .forEach((allocation) => {
      const area = getUnitArea(allocation.unitTypeId);
      const pricePerPyung =
        allocation.targetPricePerPyung
        ?? (area > 0 && allocation.fixedTotalPrice ? allocation.fixedTotalPrice / area : 0);
      const finalPrice = area * pricePerPyung;
      const revenue = allocation.count * finalPrice;

      generalRevenue += revenue;

      calculatedUnitPricing.push({
        allocationId: allocation.id,
        unitName: getUnitName(allocation.unitTypeId),
        tier: "General",
        supplyArea: area,
        totalPrice: finalPrice,
        pricePerPyung,
        revenueContribution: revenue,
      });
    });

  const requiredMemberContribution = totalProjectCost - generalRevenue;
  const memberAllocations = inputs.unitAllocations.filter(
    (allocation) => allocation.tier === "1st" || allocation.tier === "2nd"
  );

  let totalMemberArea = 0;
  let totalPremiums = 0;

  memberAllocations.forEach((allocation) => {
    const area = getUnitArea(allocation.unitTypeId);
    totalMemberArea += allocation.count * area;

    if (allocation.tier === "2nd") {
      totalPremiums += allocation.count * (allocation.premium || 0);
    }
  });

  let basePricePerPyung = 0;
  if (totalMemberArea > 0) {
    basePricePerPyung = (requiredMemberContribution - totalPremiums) / totalMemberArea;
  }

  memberAllocations.forEach((allocation) => {
    const area = getUnitArea(allocation.unitTypeId);
    let pricePerPyung =
      allocation.targetPricePerPyung
      ?? (area > 0 && allocation.fixedTotalPrice ? allocation.fixedTotalPrice / area : basePricePerPyung);
    let finalPrice = area * pricePerPyung;

    if (allocation.tier === "2nd" && allocation.targetPricePerPyung === undefined && !allocation.fixedTotalPrice) {
      finalPrice += allocation.premium || 0;
      pricePerPyung = area > 0 ? finalPrice / area : pricePerPyung;
    }

    calculatedUnitPricing.push({
      allocationId: allocation.id,
      unitName: getUnitName(allocation.unitTypeId),
      tier: allocation.tier,
      supplyArea: area,
      totalPrice: finalPrice,
      pricePerPyung: area > 0 ? finalPrice / area : 0,
      revenueContribution: finalPrice * allocation.count,
    });
  });

  const type59Alloc = calculatedUnitPricing.find(
    (pricing) => pricing.unitName.includes("59") && pricing.tier === "1st"
  );
  const type84Alloc = calculatedUnitPricing.find(
    (pricing) => pricing.unitName.includes("84") && pricing.tier === "1st"
  );

  let totalRevenue = commercial.applied;

  inputs.unitAllocations.forEach((allocation) => {
    const unitType = inputs.unitTypes.find((unit) => unit.id === allocation.unitTypeId);
    if (!unitType) {
      return;
    }

    if (allocation.targetPricePerPyung) {
      // For MISC items, targetPricePerPyung is the absolute amount, supplyArea is 1
      totalRevenue += allocation.targetPricePerPyung * unitType.supplyArea * allocation.count;
      return;
    }

    if (allocation.fixedTotalPrice) {
      totalRevenue += allocation.fixedTotalPrice * allocation.count;
      return;
    }

    const pricing = calculatedUnitPricing.find(
      (unitPricing) => unitPricing.allocationId === allocation.id
    );
    if (pricing) {
      totalRevenue += pricing.totalPrice * allocation.count;
    }
  });

  // Calculate the deficit from original prices only; derived contributions are
  // never written back into inputs or counted again on a subsequent calculation.
  const baseRevenue = totalRevenue;
  const deficit = Math.max(0, totalProjectCost - baseRevenue);
  const enabled = inputs.allocateDeficitToMembers ?? true;
  const scope = inputs.deficitScope ?? "first";
  const byId = new Map(calculatedUnitPricing.map(p => [p.allocationId, p]));
  const members = memberAllocations.flatMap(a => {
    const type = inputs.unitTypes.find(t => t.id === a.unitTypeId);
    const price = byId.get(a.id);
    if (!price || !type || type.category !== "APARTMENT" || type.supplyArea <= 0 || a.count <= 0) return [];
    return [{ type, price, count: a.count, area: type.supplyArea * a.count, extra: 0, gapNeeded: 0, cap: Infinity }];
  });
  const firstMembers = members.filter(m => m.price.tier === "1st");
  const seconds = members.filter(m => m.price.tier === "2nd");
  const eligible = scope === "first" ? firstMembers : scope === "second" ? seconds : members;
  const memberArea = eligible.reduce((sum, m) => sum + m.area, 0);
  const memberCount = eligible.reduce((sum, m) => sum + m.count, 0);
  const weightedFinal = scope === "weightedFinal";
  const enforceGap = inputs.enforceWeightedGap === true;
  const gap = inputs.minimumMemberGap ?? 400_000_000;
  const is34 = (type: typeof inputs.unitTypes[number]) =>
    type.supplyArea === 34 || type.exclusiveAreaM2 === 84 || type.name.includes("84");
  const pairs = firstMembers.map(first => {
    if (scope === "fixedSecond" && is34(first.type)) {
      first.cap = Math.max(0, MAX_FINAL_34 - first.price.totalPrice);
    }
    const matching = seconds.filter(m => m.type.id === first.type.id);
    for (const second of matching) {
      const room = second.price.totalPrice - first.price.totalPrice - gap;
      first.cap = Math.min(first.cap, Math.max(0, room));
      second.gapNeeded = Math.max(second.gapNeeded, -room);
    }
    return { first, seconds: matching };
  });

  const budget = enabled ? deficit : 0;
  let remaining = budget;
  function distribute(targets: typeof members, basis: AnalysisInputs["deficitBasis"], firstOnly: boolean) {
    if (remaining <= 0) return;
    // When second-tier members participate, close existing price gaps first.
    if (!firstOnly) {
      for (const m of seconds) m.gapNeeded = Math.max(0, m.gapNeeded - m.extra);
      const required = seconds.reduce((sum, m) => sum + m.gapNeeded * m.count, 0);
      const scale = required > remaining ? remaining / required : 1;
      for (const m of seconds) m.extra += m.gapNeeded * scale;
      remaining = Math.max(0, remaining - required);
    }
    const weighted = targets.map(member => ({
      member,
      cap: firstOnly ? member.cap : Infinity,
      weight: basis === "equal" ? 1 : basis === "price" ? member.price.totalPrice : member.type.supplyArea,
    })).filter(row => row.weight > 0);
    let weightLeft = weighted.reduce((sum, row) => sum + row.weight * row.member.count, 0);
    if (firstOnly) weighted.sort((a, b) => a.cap / a.weight - b.cap / b.weight);
    for (const { member, weight, cap } of weighted) {
      if (remaining <= 0 || weightLeft <= 0) break;
      const share = Math.min(cap, remaining * weight / weightLeft);
      member.extra += share;
      remaining = Math.max(0, remaining - share * member.count);
      weightLeft -= weight * member.count;
    }
  }
  const plan = currentContributionPlan(inputs);
  function weightedArea(member: typeof members[number]) {
    const area = member.type.supplyArea;
    const nominal = householdPreset.find(row => "unit-" + row.key === member.type.id)?.area ?? area;
    const premium = nominal === 18 ? plan.premium18 : nominal === 25 ? plan.premium25 : 0;
    return area * (1 + premium / 100);
  }
  if (weightedFinal) {
    const reference = firstMembers.find(m => is34(m.type));
    const base34 = reference?.price.totalPrice ?? plan.rate * 34;
    const target34 = Math.min(MAX_FINAL_34, base34 + Math.max(0, plan.weightedExtra34 ?? DEFAULT_EXTRA_34));
    const firstTargets = firstMembers.map(member => ({
      member,
      factor: is34(member.type) ? 1 : weightedArea(member) / (reference?.type.supplyArea ?? 34),
    }));

    // Find the highest common reference price the deficit can fund, including
    // any minimum second-tier payments required by the optional gap.
    function priceAt(final34: number) {
      let firstTotal = 0;
      for (const { member, factor } of firstTargets) {
        member.extra = Math.max(0, Math.round(final34 * factor) - member.price.totalPrice);
        firstTotal += member.extra * member.count;
      }
      for (const second of seconds) second.gapNeeded = 0;
      if (enforceGap) {
        for (const { first, seconds: matches } of pairs) {
          for (const second of matches) {
            second.gapNeeded = Math.max(second.gapNeeded,
              first.price.totalPrice + first.extra + gap - second.price.totalPrice);
          }
        }
      }
      return { firstTotal, required: firstTotal + seconds.reduce((sum, m) => sum + m.gapNeeded * m.count, 0) };
    }
    let low = 0;
    let high = Math.floor(target34);
    if (priceAt(high).required > budget) {
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (priceAt(mid).required <= budget) low = mid;
        else high = mid - 1;
      }
    }
    remaining = Math.max(0, budget - priceAt(high).firstTotal);
  } else if (scope === "fixedSecond") {
    // Reserve only the saved second-tier budget. Never charge more than the deficit.
    const reserved = Math.min(budget, Math.max(0, inputs.fixedSecondTotal ?? 0));
    remaining = reserved;
    distribute(seconds, inputs.residualDeficitBasis, false);
    remaining += budget - reserved;
    distribute(firstMembers, inputs.deficitBasis, true);
  } else if (scope === "all" || scope === "second") distribute(eligible, inputs.deficitBasis, false);
  else distribute(firstMembers, inputs.deficitBasis, true);
  const afterFirst = remaining;
  if (weightedFinal && plan.sharePremiums && remaining > 0 && seconds.length) {
    // Distribute the full second-tier balance by premium-adjusted area.
    // Only bind a minimum gap if the proportional share cannot meet it.
    const targets = seconds.map(member => ({ member, weight: weightedArea(member) }));
    let units = targets.reduce((sum, r) => sum + r.weight * r.member.count, 0);
    const minimum = seconds.reduce((sum, m) => sum + m.gapNeeded * m.count, 0);
    if (minimum > remaining) {
      distribute(seconds, "area", false);
    } else {
      targets.sort((a, b) => b.member.gapNeeded / b.weight - a.member.gapNeeded / a.weight);
      let rate = remaining / units;
      for (const { member, weight } of targets) {
        if (member.gapNeeded > rate * weight) {
          member.extra = member.gapNeeded;
          remaining -= member.extra * member.count;
          units -= weight * member.count;
          rate = units > 0 ? Math.max(0, remaining) / units : 0;
        } else {
          member.extra = rate * weight;
        }
      }
      remaining = 0;
    }
  } else if (weightedFinal) distribute(seconds, "area", false);
  else if (scope === "firstThenSecond" || scope === "firstThenAll") {
    distribute(scope === "firstThenSecond" ? seconds : members, inputs.residualDeficitBasis, false);
  }
  const residualAllocated = afterFirst - remaining;
  // Manual changes are applied after automatic allocation.
  const manual = enabled && !weightedFinal && scope !== "second" ? inputs.manualFirst : undefined;
  // Scale the freshly calculated, premium-adjusted amounts, never a previous edit.
  let reference34 = 0;
  let reduction34 = 0;
  if (manual && inputs.linkFirstTo34) {
    for (const m of firstMembers) {
      const requested = manual[m.price.allocationId];
      if (!is34(m.type) || !Number.isSafeInteger(requested) || requested < 0) continue;
      reference34 += m.extra * m.count;
      reduction34 += Math.max(0, m.extra - requested) * m.count;
    }
  }
  const linkedReduction = reference34 > 0 ? reduction34 / reference34 : 0;
  const linked = new Set<string>();
  const previousSecond = seconds.reduce((sum, m) => sum + m.extra * m.count, 0);
  if (manual && Object.keys(manual).length) {
    const increases = [];
    let released = 0;
    for (const m of firstMembers) {
      if (linkedReduction > 0 && (m.type.supplyArea === 18 || m.type.supplyArea === 25)) {
        const adjusted = Math.min(m.extra, Math.round(m.extra * (1 - linkedReduction)));
        released += (m.extra - adjusted) * m.count;
        m.extra = adjusted;
        linked.add(m.price.allocationId);
        continue;
      }
      const requested = manual[m.price.allocationId];
      if (!Number.isSafeInteger(requested) || requested < 0) continue;
      const ceiling = is34(m.type) ? Math.max(0, MAX_FINAL_34 - m.price.totalPrice) : Infinity;
      const target = Math.min(requested, ceiling, Math.max(m.extra, m.cap));
      if (target > m.extra) increases.push({ m, delta: target - m.extra });
      else {
        released += (m.extra - target) * m.count;
        m.extra = target;
      }
    }
    // Only the part above the minimum price gap can be returned by the second tier.
    const spare = seconds.map(second => {
      let required = 0;
      for (const pair of pairs) {
        if (pair.seconds.includes(second)) {
          required = Math.max(required, pair.first.price.totalPrice + pair.first.extra + gap - second.price.totalPrice);
        }
      }
      return { second, value: Math.max(0, second.extra - required) };
    });
    const available = spare.reduce((sum, r) => sum + r.value * r.second.count, 0);
    const wanted = increases.reduce((sum, r) => sum + r.delta * r.m.count, 0);
    const used = Math.min(wanted, remaining + released + available);
    for (const { m, delta } of increases) m.extra += delta * (used / wanted);
    if (released > used) {
      const outstanding = remaining;
      remaining = released - used;
      distribute(seconds, inputs.residualDeficitBasis ?? inputs.deficitBasis, false);
      remaining += outstanding;
    } else {
      const refund = Math.max(0, used - released - remaining);
      remaining = Math.max(0, remaining + released - used);
      if (available > 0) for (const { second, value } of spare) second.extra -= value * Math.min(1, refund / available);
    }
  }
  const secondAdjustment = seconds.reduce((sum, m) => sum + m.extra * m.count, 0) - previousSecond;
  const allocatedTotal = budget - (remaining < 0.001 ? 0 : remaining);
  const additionalPerPyung = memberArea ? allocatedTotal / memberArea : 0;
  const extras = new Map(members.map(m => [m.price.allocationId, m.extra]));
  calculatedUnitPricing.forEach((pricing) => {
    const allocation = inputs.unitAllocations.find((item) => item.id === pricing.allocationId);
    pricing.baseTotalPrice = pricing.totalPrice;
    pricing.basePricePerPyung = pricing.pricePerPyung;
    pricing.additionalContribution = extras.get(pricing.allocationId) ?? 0;
    pricing.additionalPricePerPyung = pricing.supplyArea > 0 ? pricing.additionalContribution / pricing.supplyArea : 0;
    pricing.totalPrice += pricing.additionalContribution;
    pricing.pricePerPyung += pricing.additionalPricePerPyung;
    pricing.revenueContribution = pricing.totalPrice * (allocation?.count ?? 0);
  });
  function memberRow(member: typeof members[number], difference: number | null) {
    return {
      allocationIds: [member.price.allocationId],
      linkedTo34: linked.has(member.price.allocationId),
      requestedExtra: !linked.has(member.price.allocationId) && member.price.tier === "1st" ? manual?.[member.price.allocationId] : undefined,
      count: member.count,
      name: member.type.name,
      is84: is34(member.type),
      area: member.type.supplyArea,
      base: member.price.baseTotalPrice!,
      extra: member.extra,
      final: member.price.totalPrice,
      difference,
    };
  }
  const comparisons = pairs.map(({ first, seconds }) => memberRow(first,
    seconds.length ? Math.min(...seconds.map(m => m.price.totalPrice)) - first.price.totalPrice : null));
  const secondComparisons = members.filter(m => m.price.tier === "2nd").map(second => {
    const firsts = pairs.filter(pair => pair.first.type.id === second.type.id);
    return memberRow(second, firsts.length
      ? second.price.totalPrice - Math.max(...firsts.map(pair => pair.first.price.totalPrice)) : null);
  });
  totalRevenue = baseRevenue + allocatedTotal;
  if (commercial.applied > 0) {
    calculatedUnitPricing.push({
      allocationId: commercialId,
      unitName: commercialName,
      tier: "General",
      supplyArea: Number(commercial.area.toFixed(2)),
      totalPrice: commercial.applied,
      pricePerPyung: commercial.applied / commercial.area,
      revenueContribution: commercial.applied,
    });
  }

  return {
    deficitAllocation: { enabled, scope, residualAllocated, secondAdjustment, linkedReduction, comparisons, secondComparisons, baseRevenue, deficit, memberArea, memberCount, additionalPerPyung, allocatedTotal, remainingDeficit: deficit - allocatedTotal },
    totalProjectCost,
    costPerPyung,
    estimatedPrices: {
      type59: type59Alloc ? type59Alloc.totalPrice : costPerPyung * 25,
      type84: type84Alloc ? type84Alloc.totalPrice : costPerPyung * 34,
    },
    costBreakdown,
    unitPricing: calculatedUnitPricing,
    totalRevenue,
  };
}
