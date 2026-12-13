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

export const householdGroups = ["first", "second", "rental", "general"] as const;
export type HouseholdGroup = (typeof householdGroups)[number];
export type HouseholdCounts = Record<"supply" | HouseholdGroup, number>;
export interface HouseholdRow extends HouseholdCounts {
    id: string;
    name: string;
    rentalOnly: boolean;
}

export function householdRentalId(apartmentId: string) {
    return apartmentId.startsWith("unit-") ? apartmentId.replace(/^unit-/, "rental-") : `rental:${apartmentId}`;
}

export function getHouseholdRows(plan: HouseholdScenario): HouseholdRow[] {
    const rentals = new Map(plan.unitTypes.filter((type) => type.category === "RENTAL").map((type) => [type.id, type]));
    const count = (id: string, tier?: MemberTier) => plan.unitAllocations.reduce((sum, row) =>
        sum + (row.unitTypeId === id && (!tier || row.tier === tier) ? row.count : 0), 0);
    const rows = plan.unitTypes.filter((type) => type.category === "APARTMENT").map((type) => {
        const rentalId = householdRentalId(type.id);
        const rental = rentals.get(rentalId);
        rentals.delete(rentalId);
        return {
            id: type.id, name: type.name, rentalOnly: false,
            supply: (type.totalUnits ?? count(type.id)) + (rental ? rental.totalUnits ?? count(rentalId) : 0),
            first: count(type.id, "1st"), second: count(type.id, "2nd"), general: count(type.id, "General"),
            rental: rental ? count(rentalId) : 0,
        };
    });
    return [...rows, ...Array.from(rentals.values(), (type) => ({
        id: type.id, name: type.name, rentalOnly: true,
        supply: type.totalUnits ?? count(type.id), first: 0, second: 0, rental: count(type.id), general: 0,
    }))];
}

export function sumHouseholdRows(rows: HouseholdCounts[]): HouseholdCounts {
    return rows.reduce((sum, row) => ({
        supply: sum.supply + row.supply, first: sum.first + row.first, second: sum.second + row.second,
        rental: sum.rental + row.rental, general: sum.general + row.general,
    }), { supply: 0, first: 0, second: 0, rental: 0, general: 0 });
}

export function householdRowBalance(row: HouseholdCounts) {
    return row.supply - householdGroups.reduce((sum, group) => sum + row[group], 0);
}

export function buildHouseholdPlan(plan: HouseholdScenario, target: number, edits: Record<string, HouseholdCounts>): HouseholdScenario | null {
    if (plan.locked || !Number.isSafeInteger(target) || target <= 0) return null;
    const original = getHouseholdRows(plan);
    const rows = original.map((row) => ({ ...row, ...edits[row.id] }));
    const fixed = sumHouseholdRows(original);
    const totals = sumHouseholdRows(rows);
    if (totals.supply !== target || totals.first !== fixed.first || totals.second !== fixed.second || totals.rental !== fixed.rental) return null;
    if (rows.some((row) => householdRowBalance(row) !== 0
        || [row.supply, ...householdGroups.map((group) => row[group])].some((count) => !Number.isSafeInteger(count) || count < 0)
        || (row.rentalOnly && (row.first || row.second || row.general)))) return null;

    const unitTypes = new Map(plan.unitTypes.map((type) => [type.id, type]));
    let unitAllocations = plan.unitAllocations;
    for (const row of rows) {
        const type = unitTypes.get(row.id)!;
        if (row.rentalOnly) {
            unitTypes.set(type.id, { ...type, totalUnits: row.rental });
            unitAllocations = rebalanceCounts(unitAllocations, type.id, undefined, row.rental);
            continue;
        }
        unitTypes.set(type.id, { ...type, totalUnits: row.supply - row.rental });
        unitAllocations = rebalanceCounts(unitAllocations, type.id, "1st", row.first);
        unitAllocations = rebalanceCounts(unitAllocations, type.id, "2nd", row.second);
        unitAllocations = rebalanceCounts(unitAllocations, type.id, "General", row.general, true);
        const rentalId = householdRentalId(type.id);
        const rental = unitTypes.get(rentalId);
        if (rental && rental.category !== "RENTAL") return null;
        if (!rental && row.rental === 0) continue;
        unitTypes.set(rentalId, { ...(rental ?? { ...type, id: rentalId, category: "RENTAL", name: `공공임대 ${type.name}` }), totalUnits: row.rental });
        unitAllocations = rebalanceCounts(unitAllocations, rentalId, undefined, row.rental);
    }
    return { ...plan, unitTypes: [...unitTypes.values()], unitAllocations };
}

function rebalanceCounts(allocations: UnitAllocation[], id: string, tier: MemberTier | undefined, count: number, generalSale = false) {
    const matches = (row: UnitAllocation) => row.unitTypeId === id && (!tier || row.tier === tier);
    let delta = count - allocations.reduce((sum, row) => sum + (matches(row) ? row.count : 0), 0);
    if (delta === 0) return allocations;
    if (delta > 0 && !allocations.some(matches)) {
        const added = createHouseholdAllocation(allocations, id, tier ?? "General", count);
        return [...allocations, generalSale ? { ...added, targetPricePerPyung: 0 } : added];
    }
    return allocations.map((row) => {
        if (!matches(row) || delta === 0) return row;
        const change = Math.max(-row.count, delta);
        delta -= change;
        return { ...row, count: row.count + change };
    });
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
        if (plan.usePresetPrices && defaultValues.unitAllocations.some((preset) => preset.id === allocation.id)) {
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
    const rentalId = householdRentalId(unitTypeId);
    return {
        ...inputs,
        unitTypes: inputs.unitTypes.map((type) => type.id === unitTypeId || type.id === rentalId ? { ...type, supplyArea: area } : type),
    };
}
