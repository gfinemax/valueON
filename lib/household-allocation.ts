import type { AnalysisInputs, HouseholdScenario, HouseholdScenarioAction, HouseholdScenarios, MemberTier, UnitAllocation, UnitType } from "@/types";
import { defaultValues } from "@/constants/defaultValues";

const isResidential = (type: UnitType) => type.category === "APARTMENT" || type.category === "RENTAL";

export function snapshotHouseholds(inputs: AnalysisInputs) {
    const unitTypes = inputs.unitTypes.filter(isResidential);
    const ids = new Set(unitTypes.map((type) => type.id));
    return { unitTypes, unitAllocations: inputs.unitAllocations.filter((allocation) => ids.has(allocation.unitTypeId)) };
}

export function getHouseholdScenarios(inputs: AnalysisInputs): HouseholdScenarios {
    if (inputs.householdScenarios) return inputs.householdScenarios;
    const snapshot = snapshotHouseholds(inputs);
    return {
        activeId: "baseline",
        plans: {
            baseline: { ...snapshot, name: "기준안", locked: true },
            alternative1: { ...snapshot, name: "대안 1", locked: false },
            alternative2: { ...snapshot, name: "대안 2", locked: false },
        },
    };
}

export function getMemberSwapOptions(plan: HouseholdScenario) {
    return plan.unitTypes.filter((type) => type.category === "APARTMENT").map((type) => {
        const allocations = plan.unitAllocations.filter(({ unitTypeId }) => unitTypeId === type.id);
        return {
            type,
            first: allocations.reduce((sum, row) => sum + (row.tier === "1st" ? row.count : 0), 0),
            second: allocations.reduce((sum, row) => sum + (row.tier === "2nd" ? row.count : 0), 0),
        };
    });
}

export function swapMemberHouseholds(plan: HouseholdScenario, fromId: string, toId: string, count: number): HouseholdScenario {
    if (plan.locked || fromId === toId || !Number.isSafeInteger(count) || count <= 0) return plan;
    const options = getMemberSwapOptions(plan);
    const from = options.find(({ type }) => type.id === fromId);
    const to = options.find(({ type }) => type.id === toId);
    if (!from || !to || count > Math.min(from.first, to.second)) return plan;

    // Take the same number of homes out of each originating tier before adding them to the receiving tiers.
    const reduce = (allocations: UnitAllocation[], unitTypeId: string, tier: MemberTier) => {
        let remaining = count;
        return allocations.map((row) => {
            if (row.unitTypeId !== unitTypeId || row.tier !== tier || remaining === 0 || row.count <= 0) return row;
            const deduction = Math.min(row.count, remaining);
            remaining -= deduction;
            return { ...row, count: row.count - deduction };
        });
    };
    const increase = (allocations: UnitAllocation[], unitTypeId: string, tier: MemberTier) => {
        const index = allocations.findIndex((row) => row.unitTypeId === unitTypeId && row.tier === tier);
        return index === -1
            ? [...allocations, createHouseholdAllocation(allocations, unitTypeId, tier, count)]
            : allocations.map((row, i) => i === index ? { ...row, count: row.count + count } : row);
    };
    let allocations = reduce(plan.unitAllocations, fromId, "1st");
    allocations = reduce(allocations, toId, "2nd");
    allocations = increase(allocations, toId, "1st");
    allocations = increase(allocations, fromId, "2nd");
    return { ...plan, unitAllocations: allocations };
}

export function updateHouseholdScenario(inputs: AnalysisInputs, action: HouseholdScenarioAction): AnalysisInputs {
    const scenarios = getHouseholdScenarios(inputs);
    const plan = scenarios.plans[action.id];
    if (action.type === "apply") {
        return {
            ...applyHouseholdScenario(inputs, plan),
            householdScenarios: { ...scenarios, activeId: action.id },
        };
    }
    if (action.type === "save" && (plan.locked || !action.plan.name.trim())) return inputs;
    const updated = action.type === "lock"
        ? { ...plan, locked: action.locked }
        : { ...action.plan, locked: false, name: action.plan.name.trim() };
    return { ...inputs, householdScenarios: { ...scenarios, plans: { ...scenarios.plans, [action.id]: updated } } };
}

export function applyHouseholdScenario(inputs: AnalysisInputs, plan: HouseholdScenario): AnalysisInputs {
    const residentialIds = new Set(inputs.unitTypes.filter(isResidential).map((type) => type.id));
    const nextIds = new Set(plan.unitTypes.map((type) => type.id));
    const keepOutsidePlan = (id: string) => !residentialIds.has(id) && !nextIds.has(id);
    const currentTypes = new Map(inputs.unitTypes.map((type) => [type.id, type]));
    const currentAllocations = new Map(inputs.unitAllocations.map((allocation) => [allocation.id, allocation]));
    const counts = new Map<string, number>();
    for (const allocation of plan.unitAllocations) {
        counts.set(allocation.unitTypeId, (counts.get(allocation.unitTypeId) ?? 0) + allocation.count);
    }
    const unitTypes = plan.unitTypes.map((type) => ({
        ...type,
        ...currentTypes.get(type.id),
        supplyArea: type.supplyArea,
        totalUnits: counts.get(type.id) ?? 0,
    }));
    const allocations = plan.unitAllocations.map((allocation) => {
        const current = currentAllocations.get(allocation.id);
        if (plan.usePresetPrices) {
            return { ...allocation, note: current?.note ?? allocation.note };
        }
        return { ...allocation, ...current, count: allocation.count };
    });
    return {
        ...inputs,
        projectTarget: {
            ...inputs.projectTarget,
            totalHouseholds: unitTypes.reduce((total, type) => total + type.totalUnits, 0),
        },
        unitTypes: [...unitTypes, ...inputs.unitTypes.filter((type) => keepOutsidePlan(type.id))],
        unitAllocations: [...allocations, ...inputs.unitAllocations.filter((allocation) => keepOutsidePlan(allocation.unitTypeId))],
    };
}

export function applyHouseholdPresetToInputs(inputs: AnalysisInputs): AnalysisInputs {
    const residentialIds = new Set(inputs.unitTypes
        .filter((type) => type.category === "APARTMENT" || type.category === "RENTAL")
        .map((type) => type.id));
    return {
        ...inputs,
        projectTarget: { ...inputs.projectTarget, totalHouseholds: 262 },
        unitTypes: [
            ...defaultValues.unitTypes.filter((type) => type.category === "APARTMENT" || type.category === "RENTAL").map((type) => ({ ...type })),
            ...inputs.unitTypes.filter((type) => !residentialIds.has(type.id)),
        ],
        unitAllocations: [
            ...defaultValues.unitAllocations.map((allocation) => ({ ...allocation })),
            ...inputs.unitAllocations.filter((allocation) => !residentialIds.has(allocation.unitTypeId)),
        ],
    };
}

function createHouseholdAllocation(allocations: UnitAllocation[], unitTypeId: string, tier: MemberTier, count: number): UnitAllocation {
    const baseId = `alloc-${unitTypeId}-${tier}`;
    let id = baseId;
    for (let suffix = 2; allocations.some((row) => row.id === id); suffix++) id = `${baseId}-${suffix}`;
    return {
        id, unitTypeId, tier, count,
        targetPricePerPyung: tier === "1st" ? 45000000 : tier === "2nd" ? 55000000 : 13000000,
    };
}

// Explicit counts update totals without redistributing another tier.
export function updateHouseholdCountInInputs(inputs: AnalysisInputs, unitTypeId: string, tier: MemberTier, value: number): AnalysisInputs {
    if (!inputs.unitTypes.some((type) => type.id === unitTypeId)) return inputs;
    const count = Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
    const firstAllocation = inputs.unitAllocations.find((allocation) => allocation.unitTypeId === unitTypeId && allocation.tier === tier);
    let allocations = inputs.unitAllocations.map((allocation) =>
        allocation.unitTypeId === unitTypeId && allocation.tier === tier
            ? { ...allocation, count: allocation.id === firstAllocation?.id ? count : 0 }
            : allocation);
    if (!allocations.some((allocation) => allocation.unitTypeId === unitTypeId && allocation.tier === tier)) {
        allocations = [...allocations, createHouseholdAllocation(allocations, unitTypeId, tier, count)];
    }
    const unitTypes = inputs.unitTypes.map((type) => type.id === unitTypeId ? {
        ...type,
        totalUnits: allocations.filter((allocation) => allocation.unitTypeId === type.id).reduce((sum, allocation) => sum + allocation.count, 0),
    } : type);
    const totalHouseholds = unitTypes
        .filter((type) => type.category === "APARTMENT" || type.category === "RENTAL")
        .reduce((sum, type) => sum + (type.totalUnits || 0), 0);
    return { ...inputs, unitTypes, unitAllocations: allocations, projectTarget: { ...inputs.projectTarget, totalHouseholds } };
}

export function updateHouseholdSupplyArea(inputs: AnalysisInputs, unitTypeId: string, area: number): AnalysisInputs {
    if (!Number.isFinite(area) || area <= 0) return inputs;
    const rentalId = unitTypeId.startsWith("unit-") ? unitTypeId.replace("unit-", "rental-") : undefined;
    return {
        ...inputs,
        unitTypes: inputs.unitTypes.map((type) => type.id === unitTypeId || type.id === rentalId ? { ...type, supplyArea: area } : type),
    };
}
