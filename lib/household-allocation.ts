import type { AnalysisInputs, HouseholdScenario, HouseholdScenarioAction, HouseholdScenarios, HouseholdTargets, MemberTier, UnitAllocation, UnitType } from "@/types";
import { defaultValues, weightedMemberRate, SECOND_MEMBER_PRICE_PER_PYUNG } from "@/constants/defaultValues";
import { currentContributionPlan, planMemberRate } from "@/lib/contribution-plan";

const isResidential = (type: UnitType) => type.category === "APARTMENT" || type.category === "RENTAL";

export function snapshotHouseholds(inputs: AnalysisInputs) {
    const unitTypes = inputs.unitTypes.filter(isResidential);
    const ids = new Set(unitTypes.map((type) => type.id));
    return { unitTypes, unitAllocations: inputs.unitAllocations.filter((allocation) => ids.has(allocation.unitTypeId)) };
}

export function getHouseholdScenarios(inputs: AnalysisInputs): HouseholdScenarios {
    const saved = inputs.householdScenarios;
    if (saved) {
        const { baseline } = saved.plans;
        if (baseline.locked) return saved;
        return { ...saved, plans: { ...saved.plans, baseline: { ...baseline, locked: true } } };
    }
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

export const fixedHouseholdGroups = ["first", "second", "rental"] as const;
export const householdTargetFields = ["supply", ...fixedHouseholdGroups] as const;
export const householdGroups = [...fixedHouseholdGroups, "general"] as const;
export type HouseholdGroup = (typeof householdGroups)[number];
export type HouseholdCounts = HouseholdTargets & { general: number };
export type HouseholdRowEdits = Record<string, Partial<Record<keyof HouseholdCounts, string>>>;
export interface HouseholdRow extends HouseholdCounts {
    id: string;
    name: string;
    rentalOnly: boolean;
}

export function householdRentalId(apartmentId: string) {
    return apartmentId.startsWith("unit-") ? apartmentId.replace(/^unit-/, "rental-") : `rental:${apartmentId}`;
}

export function preserveHouseholdSupplyAreas(plan: HouseholdScenario, previous: HouseholdScenario): HouseholdScenario {
    const areas = new Map(previous.unitTypes.map((type) => [type.id, type.supplyArea]));
    for (const type of previous.unitTypes) {
        const rentalId = householdRentalId(type.id);
        if (type.category === "APARTMENT" && !areas.has(rentalId)) areas.set(rentalId, type.supplyArea);
    }
    return {
        ...plan,
        unitTypes: plan.unitTypes.map((type) => {
            const supplyArea = areas.get(type.id);
            return supplyArea === undefined || supplyArea === type.supplyArea ? type : { ...type, supplyArea };
        }),
    };
}

export function applyHouseholdRowEdits(rows: HouseholdRow[], edits: HouseholdRowEdits) {
    return rows.map((row) => ({
        ...row,
        ...Object.fromEntries(Object.entries(edits[row.id] ?? {}).map(([field, value]) => [
            field, value === "" ? Number.NaN : Number(value),
        ])),
    }));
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

export function generalHouseholdTarget(targets: HouseholdTargets) {
    return targets.supply - targets.first - targets.second - targets.rental;
}

export function validHouseholdTargets(targets: HouseholdTargets) {
    return householdTargetFields.every((field) => validHouseholdCount(targets[field]))
        && targets.supply > 0 && generalHouseholdTarget(targets) >= 0;
}

export function getHouseholdTargets(scenarios: HouseholdScenarios): HouseholdTargets {
    if (scenarios.targets && validHouseholdTargets(scenarios.targets)) return scenarios.targets;
    const { supply, first, second, rental } = sumHouseholdRows(getHouseholdRows(scenarios.plans.baseline));
    return { supply: Math.max(supply, first + second + rental, 1), first, second, rental };
}

export function householdRowsMatchTargets(rows: HouseholdRow[], targets: HouseholdTargets) {
    if (!validHouseholdTargets(targets)) return false;
    const totals = sumHouseholdRows(rows);
    return householdTargetFields.every((field) => totals[field] === targets[field])
        && totals.general === generalHouseholdTarget(targets)
        && rows.every((row) => householdRowBalance(row) === 0
            && ["supply" as const, ...householdGroups].every((field) => validHouseholdCount(row[field]))
            && (!row.rentalOnly || (!row.first && !row.second && !row.general)));
}

export function changeHouseholdSupply(row: HouseholdRow, delta: number, adjustGeneral: boolean): HouseholdRow | null {
    const supply = row.supply + delta;
    const general = adjustGeneral ? row.general + delta : row.general;
    if (!Number.isSafeInteger(delta) || !delta || !validHouseholdCount(supply)
        || (adjustGeneral && (row.rentalOnly || !validHouseholdCount(general)))) return null;
    return { ...row, supply, general };
}

export function moveHouseholdAllocation(from: HouseholdRow, to: HouseholdRow, group: HouseholdGroup, count: number, alreadyEntered = 0) {
    if (from.id === to.id || ((from.rentalOnly || to.rentalOnly) && group !== "rental")
        || !validHouseholdCount(from[group]) || !validHouseholdCount(to[group])
        || !Number.isSafeInteger(count) || count < 1 || count > from[group]
        || !validHouseholdCount(alreadyEntered) || alreadyEntered > to[group]
        || (alreadyEntered > 0 && count > alreadyEntered)) return null;
    const destination = alreadyEntered ? to[group] : to[group] + count;
    if (!validHouseholdCount(destination)) return null;
    return {
        from: { ...from, [group]: from[group] - count },
        to: { ...to, [group]: destination },
    };
}

export function suggestGeneralAllocation(original: HouseholdRow, row: HouseholdRow, fixed: HouseholdCounts, totals: HouseholdCounts) {
    const available = row.supply - original.supply - Math.max(0, row.general - original.general);
    if (original.id !== row.id || row.rentalOnly || householdRowBalance(row) !== 0
        || !householdGroups.every((group) => validHouseholdCount(row[group]))
        || !validHouseholdCount(available) || available === 0) return null;
    let remaining = available;
    const next = { ...row };
    for (const group of fixedHouseholdGroups) {
        const excess = Math.min(totals[group] - fixed[group], row[group] - original[group], remaining);
        if (!Number.isSafeInteger(excess) || excess <= 0) continue;
        next[group] -= excess;
        next.general += excess;
        remaining -= excess;
    }
    return remaining < available ? next : null;
}

function validHouseholdCount(value: number) {
    return Number.isSafeInteger(value) && value >= 0;
}

export function buildHouseholdPlan(plan: HouseholdScenario, targets: HouseholdTargets, edits: Record<string, HouseholdCounts>): HouseholdScenario | null {
    if (plan.locked) return null;
    const original = getHouseholdRows(plan);
    const rows = original.map((row) => ({ ...row, ...edits[row.id] }));
    if (!householdRowsMatchTargets(rows, targets)) return null;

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
    const targets = getHouseholdTargets(scenarios);
    if (action.type === "targets") {
        if (!validHouseholdTargets(action.targets) || householdTargetFields.every((field) => targets[field] === action.targets[field])) return inputs;
        const { supply, first, second, rental } = action.targets;
        return { ...inputs, householdScenarios: { ...scenarios, targets: { supply, first, second, rental } } };
    }
    const plan = scenarios.plans[action.id];
    if (action.type === "apply") {
        if (!householdRowsMatchTargets(getHouseholdRows(plan), targets)
            || (action.id !== "baseline" && !householdRowsMatchTargets(getHouseholdRows(scenarios.plans.baseline), targets))) return inputs;
        return {
            ...applyHouseholdScenario(inputs, plan),
            householdScenarios: { ...scenarios, activeId: action.id },
        };
    }
    const isBaseline = action.id === "baseline";
    if (action.type === "lock" && isBaseline) return inputs;
    if (action.type === "save" && ((isBaseline ? !action.baselineUnlocked : plan.locked) || !action.plan.name.trim()
        || !householdRowsMatchTargets(getHouseholdRows(action.plan), targets))) return inputs;
    const updated = action.type === "lock"
        ? { ...plan, locked: action.locked }
        : { ...action.plan, locked: isBaseline, name: action.plan.name.trim() };
    return { ...inputs, householdScenarios: { ...scenarios, targets, plans: { ...scenarios.plans, [action.id]: updated } } };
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
    const pricing = currentContributionPlan(inputs);
    const allocations = plan.unitAllocations.map((allocation) => {
        const current = currentAllocations.get(allocation.id);
        const preset = plan.usePresetPrices ? defaultValues.unitAllocations.find(row => row.id === allocation.id) : undefined;
        if (preset || (!current && allocation.tier !== "General")) {
            const targetPricePerPyung = allocation.tier === "General" ? preset?.targetPricePerPyung
                : planMemberRate(pricing, allocation.unitTypeId, allocation.tier);
            return { ...allocation, targetPricePerPyung, note: current?.note ?? allocation.note };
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
        targetPricePerPyung: tier === "1st" ? weightedMemberRate(unitTypeId) : tier === "2nd" ? weightedMemberRate(unitTypeId, SECOND_MEMBER_PRICE_PER_PYUNG) : 13000000,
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
        const added = createHouseholdAllocation(allocations, unitTypeId, tier, count);
        if (tier !== "General") added.targetPricePerPyung = planMemberRate(currentContributionPlan(inputs), unitTypeId, tier);
        allocations = [...allocations, added];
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
