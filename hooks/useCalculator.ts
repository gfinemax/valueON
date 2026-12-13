import { moveExpense, type ExpenseMove } from "@/lib/expense-move";
import { useState, useMemo, useEffect, useRef } from "react";
import { AnnualOperatingCost, AnalysisInputs, CostCategory, CostItem, FundingCategory, FundingPlanItem, HouseholdScenarioAction, MemberTier, UnitAllocation, UnitType } from "@/types";
import { applyHouseholdPresetToInputs, snapshotHouseholds, updateHouseholdScenario } from "@/lib/household-allocation";
import { applyContributionPlan, currentContributionPlan, planMemberRate } from "@/lib/contribution-plan";
import type { CommercialSale, ContributionPlan } from "@/types";
import { defaultValues, SECOND_MEMBER_PRICE_PER_PYUNG } from "@/constants/defaultValues";
import { calculateAnalysisResult } from "@/lib/analysis";
import { recommendCalculationBasis } from "@/utils/calculation-basis";
import { getSupabaseConfig, getSupabaseHeaders, householdAdminRequest, HouseholdAdminSetupError, REMOTE_PROJECT_ID } from "@/lib/valueon-supabase";


const STORAGE_KEY = "valueon-calculator-data-v11";
const LEGACY_STORAGE_KEYS = ["valueon-calculator-data-v9", "valueon-calculator-data-v10"];
const PERSISTED_DATA_VERSION = 16;
type HouseholdAdminSession = { token: string; expiresAt: number };

type PersistedCalculatorData = {
    version?: number;
    inputs?: Partial<AnalysisInputs>;
};

function parsePersistedInputs(raw: string | null): PersistedCalculatorData | null {
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw);
        const savedInputs = parsed?.inputs && typeof parsed.inputs === 'object'
            ? parsed.inputs
            : parsed;

        return {
            version: parsed?.version,
            inputs: savedInputs,
        };
    } catch (e) {
        console.error("Failed to parse saved calculator data", e);
        return null;
    }
}

function normalizePersistedData(saved: PersistedCalculatorData) {
    const inputs = normalizeInputs(saved.inputs ?? {}, { preserveSavedDefaultItemBasis: (saved.version ?? 0) >= 11 });
    const version = saved.version ?? 0;
    if (version >= 16) return inputs;
    if (version === 15) {
        // Only rebase prices generated from the previous default. Keep saved alternatives and manual rates.
        const oldBase = 55_000_000;
        if ((inputs.contributionRates?.secondRate ?? oldBase) !== oldBase) return inputs;
        const previous = { ...currentContributionPlan(inputs), secondRate: oldBase };
        const next = { ...previous, secondRate: SECOND_MEMBER_PRICE_PER_PYUNG };
        return {
            ...inputs,
            contributionRates: inputs.contributionRates && { ...inputs.contributionRates, secondRate: next.secondRate },
            unitAllocations: inputs.unitAllocations.map(a => {
                if (a.tier !== "2nd" || !inputs.unitTypes.some(t => t.id === a.unitTypeId && t.category === "APARTMENT")) return a;
                const oldPrice = planMemberRate(previous, a.unitTypeId, "2nd");
                if (a.targetPricePerPyung !== oldPrice) return a;
                return { ...a, targetPricePerPyung: planMemberRate(next, a.unitTypeId, "2nd") };
            }),
        };
    }
    const plan = currentContributionPlan(inputs);
    const alternatives = { ...inputs.contributionAlternatives };
    for (const slot of ["one", "two"] as const) {
        if (alternatives[slot]) alternatives[slot] = { ...plan, ...alternatives[slot] };
    }

    // Upgrade the previous preset once, preserving prices entered for individual types.
    const presets = new Map(defaultValues.unitAllocations.map(a => [a.id, a]));
    return {
        ...inputs,
        contributionAlternatives: alternatives,
        unitAllocations: inputs.unitAllocations.map(a => {
            const preset = presets.get(a.id);
            if (!preset || preset.tier !== a.tier || preset.unitTypeId !== a.unitTypeId) return a;
            const previousFirst = a.tier === "1st" && (
                (version < 12 && a.targetPricePerPyung === 45_000_000) ||
                (version < 13 && a.targetPricePerPyung === 30_000_000) ||
                (version === 13 && a.unitTypeId === "unit-49a" && a.targetPricePerPyung === 33_000_000) ||
                (version === 13 && a.unitTypeId.startsWith("unit-59") && a.targetPricePerPyung === 31_500_000)
            );
            if (a.tier === "2nd") {
                const previous18 = version === 13 ? 994_000_000 / 18 : 1_010_200_000 / 18;
                const wasMinimumPrice = version >= 13 && a.unitTypeId === "unit-49a" &&
                    Math.abs((a.targetPricePerPyung ?? 0) - previous18) < 1;
                if (a.targetPricePerPyung === 55_000_000 || wasMinimumPrice) {
                    return { ...a, targetPricePerPyung: planMemberRate(plan, a.unitTypeId, "2nd") };
                }
            }
            return previousFirst ? { ...a, targetPricePerPyung: preset.targetPricePerPyung } : a;
        }),
    };
}

async function loadRemoteData(): Promise<PersistedCalculatorData | null | "not-found"> {
    const config = getSupabaseConfig();
    const headers = getSupabaseHeaders();
    if (!config || !headers) return null;

    const idFilter = encodeURIComponent(`eq.${REMOTE_PROJECT_ID}`);
    const response = await fetch(
        `${config.url}/rest/v1/${config.table}?id=${idFilter}&select=id,data,version,updated_at&limit=1`,
        {
            headers,
            cache: "no-store",
        }
    );

    if (!response.ok) {
        console.error("Failed to load Supabase project data", await response.text());
        return null;
    }

    const rows = await response.json() as Array<{
        data: Partial<AnalysisInputs>;
        version?: number;
    }>;
    const row = rows[0];

    return row ? { inputs: row.data, version: row.version } : "not-found";
}

async function saveRemoteData(inputs: AnalysisInputs, signal: AbortSignal) {
    const config = getSupabaseConfig();
    const headers = getSupabaseHeaders(true);
    if (!config || !headers) return;

    const response = await fetch(
        `${config.url}/rest/v1/${config.table}?on_conflict=id`,
        {
            method: "POST",
            headers: {
                ...headers,
                Prefer: "resolution=merge-duplicates,return=minimal",
            },
            body: JSON.stringify({
                id: REMOTE_PROJECT_ID,
                data: inputs,
                version: PERSISTED_DATA_VERSION,
            }),
            signal,
        }
    );

    if (!response.ok) {
        console.error("Failed to save Supabase project data", await response.text());
    }
}

function normalizeInputs(
    inputs: Partial<AnalysisInputs>,
    options: { preserveSavedDefaultItemBasis?: boolean } = {}
): AnalysisInputs {
    const savedCategories = Array.isArray(inputs.advancedCategories) ? inputs.advancedCategories : [];
    const savedCategoryById = new Map(savedCategories.map((category) => [category.id, category]));
    const defaultCategoryIds = new Set(defaultValues.advancedCategories.map((category) => category.id));
    const deletedDefaultCategoryIds = new Set(inputs.deletedDefaultCategoryIds ?? []);
    const deletedDefaultItemIds = inputs.deletedDefaultItemIds ?? {};

    const mergedCategories = defaultValues.advancedCategories.filter((defaultCategory) => {
        return !deletedDefaultCategoryIds.has(defaultCategory.id);
    }).map((defaultCategory) => {
        const savedCategory = savedCategoryById.get(defaultCategory.id);
        if (!savedCategory) return defaultCategory;

        const savedItemById = new Map(savedCategory.items?.map((item) => [item.id, item]) ?? []);
        const deletedItemIds = new Set(deletedDefaultItemIds[defaultCategory.id] ?? []);
        const mergedItems = defaultCategory.items.filter((defaultItem) => {
            return !deletedItemIds.has(defaultItem.id);
        }).map((defaultItem) => {
            const savedItem = savedItemById.get(defaultItem.id);
            if (!savedItem) return defaultItem;

            return {
                ...defaultItem,
                ...savedItem,
                calculationBasis: options.preserveSavedDefaultItemBasis
                    ? (savedItem.calculationBasis ?? defaultItem.calculationBasis ?? 'fixed')
                    : (defaultItem.calculationBasis ?? 'fixed'),
            };
        });
        const customItems = (savedCategory.items ?? []).filter(
            (item) => !defaultCategory.items.some((defaultItem) => defaultItem.id === item.id)
        );

        return {
            ...defaultCategory,
            ...savedCategory,
            items: [...mergedItems, ...customItems],
        };
    });
    const customCategories = savedCategories.filter((category) => !defaultCategoryIds.has(category.id));

    const savedUnitTypes = Array.isArray(inputs.unitTypes) ? inputs.unitTypes : [];
    const defaultUnitTypeIds = new Set(defaultValues.unitTypes.map((unitType) => unitType.id));
    const mergedDefaultUnitTypes = defaultValues.unitTypes.filter((type) => savedUnitTypes.length === 0 || savedUnitTypes.some((saved) => saved.id === type.id)).map((defaultType) => {
        const savedType = savedUnitTypes.find((type) => type.id === defaultType.id);
        const mergedType = savedType ? { ...defaultType, ...savedType } : defaultType;
        // Replace the previous temporary 49A supply area in saved projects.
        return !inputs.householdScenarios && (mergedType.id === "unit-49a" || mergedType.id === "rental-49a") && mergedType.supplyArea === 21
            ? { ...mergedType, supplyArea: 18 }
            : mergedType;
    });
    const customUnitTypes = savedUnitTypes.filter((type) => !defaultUnitTypeIds.has(type.id));
    const mergedUnitTypes = [...mergedDefaultUnitTypes, ...customUnitTypes];
    const unitAreaById = new Map(mergedUnitTypes.map((unitType) => [unitType.id, unitType.supplyArea]));
    const mergedAllocations = defaultValues.unitAllocations.filter((allocation) => !inputs.unitAllocations?.length || inputs.unitAllocations.some((saved) => saved.id === allocation.id)).map((defaultAllocation) => {
        const savedAllocation = inputs.unitAllocations?.find((allocation) => allocation.id === defaultAllocation.id);
        const mergedAllocation = savedAllocation ? { ...defaultAllocation, ...savedAllocation } : defaultAllocation;
        const area = unitAreaById.get(mergedAllocation.unitTypeId) || 0;
        const savedPricePerPyung = savedAllocation?.targetPricePerPyung
            ?? (area > 0 && savedAllocation?.fixedTotalPrice ? Math.round(savedAllocation.fixedTotalPrice / area) : undefined);
        const defaultPricePerPyung = defaultAllocation.targetPricePerPyung
            ?? (area > 0 && defaultAllocation.fixedTotalPrice ? Math.round(defaultAllocation.fixedTotalPrice / area) : undefined);

        return {
            ...mergedAllocation,
            targetPricePerPyung: savedPricePerPyung ?? defaultPricePerPyung,
            fixedTotalPrice: undefined,
        };
    });
    const customAllocations = (inputs.unitAllocations ?? []).filter(
        (alloc) => !defaultValues.unitAllocations.some((da) => da.id === alloc.id)
    );

    const normalizedInputs: AnalysisInputs = {
        ...defaultValues,
        ...inputs,
        advancedCategories: [...mergedCategories, ...customCategories],
        unitTypes: mergedUnitTypes,
        unitAllocations: [...mergedAllocations, ...customAllocations],
        fundingPlan: Array.isArray(inputs.fundingPlan) ? inputs.fundingPlan : defaultValues.fundingPlan,
        incomeCategoryMetadata: (inputs.incomeCategoryMetadata || defaultValues.incomeCategoryMetadata || []).map(defaultMeta => {
            const savedMeta = (inputs.incomeCategoryMetadata || []).find(m => m.id === defaultMeta.id);
            return savedMeta ? { ...defaultMeta, ...savedMeta } : defaultMeta;
        }),
    };

    // Upgrade the previous 59/73/84-type configuration once. Subsequent user edits
    // to the new 49A/59A/59B/59C/84A/84B configuration remain saved as entered.
    const legacyResidentialIds = new Set(["u1", "u2", "u3", "u4", "u5", "u6"]);
    const hasLegacyResidentialTypes = savedUnitTypes.some((type) => legacyResidentialIds.has(type.id)
        && (type.category === "APARTMENT" || type.category === "RENTAL"));
    const hasNewResidentialTypes = savedUnitTypes.some((type) => type.id.startsWith("unit-")
        && defaultUnitTypeIds.has(type.id));
    return hasLegacyResidentialTypes && !hasNewResidentialTypes
        ? applyHouseholdPresetToInputs(normalizedInputs)
        : normalizedInputs;
}

const defaultCategoryIds = new Set(defaultValues.advancedCategories.map((category) => category.id));
const defaultUnitTypeIds = new Set(defaultValues.unitTypes.map((unitType) => unitType.id));
const defaultItemIdsByCategory = new Map(
    defaultValues.advancedCategories.map((category) => [
        category.id,
        new Set(category.items.map((item) => item.id)),
    ])
);

function isDefaultCategory(categoryId: string) {
    return defaultCategoryIds.has(categoryId);
}

function isDefaultItem(categoryId: string, itemId: string) {
    return defaultItemIdsByCategory.get(categoryId)?.has(itemId) ?? false;
}

function addUniqueId(ids: string[] | undefined, id: string) {
    return ids?.includes(id) ? ids : [...(ids ?? []), id];
}

function isItemLocked(categories: CostCategory[], categoryId: string, itemId: string) {
    return categories
        .find((category) => category.id === categoryId)
        ?.items.find((item) => item.id === itemId)
        ?.isLocked === true;
}

export function useCalculator() {
    const [inputs, setInputs] = useState<AnalysisInputs>(defaultValues);
    const [isLoaded, setIsLoaded] = useState(false);
    const [householdAdmin, setHouseholdAdmin] = useState<HouseholdAdminSession | null>(null);
    const [householdAdminError, setHouseholdAdminError] = useState("");
    const [isHouseholdSaving, setIsHouseholdSaving] = useState(false);
    const householdSavePending = useRef(false);
    const remoteHouseholdSnapshot = useRef<Partial<AnalysisInputs> | null>(null);

    useEffect(() => {
        if (!householdAdmin) return;
        const timeout = window.setTimeout(() => setHouseholdAdmin(null), Math.max(0, householdAdmin.expiresAt - Date.now()));
        return () => window.clearTimeout(timeout);
    }, [householdAdmin]);

    const [planAccessUntil, setPlanAccessUntil] = useState(0);
    useEffect(() => {
        if (!planAccessUntil) return;
        const timer = window.setTimeout(() => setPlanAccessUntil(0), Math.max(0, planAccessUntil - Date.now()));
        return () => window.clearTimeout(timer);
    }, [planAccessUntil]);

    const authenticateAdmin = async (pin: string, purpose: "households" | "contributions" | "expenseDeletion", signal?: AbortSignal): Promise<string | null> => {
        if (!/^[0-9]{4}$/.test(pin)) return "숫자 4자리를 입력해 주세요.";
        try {
            const result = await householdAdminRequest<{ status: string; token?: string; expires_at?: string }>("login", { p_pin: pin }, signal);
            const expiresAt = Date.parse(result.expires_at ?? "");
            if (result.status === "ok" && result.token && expiresAt > Date.now()) {
                if (purpose === "expenseDeletion") return null;
                if (purpose === "contributions") {
                    setPlanAccessUntil(expiresAt);
                    // The login RPC issues one active token per project.
                    setHouseholdAdmin(null);
                } else {
                    setPlanAccessUntil(0);
                    setHouseholdAdmin({ token: result.token, expiresAt });
                    setHouseholdAdminError("");
                }
                return null;
            }
            if (result.status === "locked") return "인증 시도 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.";
            if (result.status === "unconfigured") return "이 프로젝트에 관리자 PIN이 설정되어 있지 않습니다.";
            return "PIN이 일치하지 않습니다.";
        } catch (error) {
            return error instanceof HouseholdAdminSetupError ? error.message
                : "관리자 인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.";
        }
    };

    useEffect(() => {
        let cancelled = false;

        const loadSavedData = async () => {
            const localSaved = parsePersistedInputs(localStorage.getItem(STORAGE_KEY));

            try {
                const remoteSaved = await loadRemoteData();
                if (remoteSaved && remoteSaved !== "not-found") {
                    if (!cancelled) {
                        remoteHouseholdSnapshot.current = remoteSaved.inputs ?? null;
                        setInputs(normalizePersistedData(remoteSaved));
                        setIsLoaded(true);
                    }
                    return;
                }
            } catch (e) {
                console.error("Failed to load Supabase project data", e);
            }

            if (localSaved?.inputs) {
                if (!cancelled) {
                    setInputs(normalizePersistedData(localSaved));
                }
            } else {
                LEGACY_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
            }

            if (!cancelled) {
                setIsLoaded(true);
            }
        };

        const timer = window.setTimeout(() => {
            void loadSavedData();
        }, 0);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, []);

    // Save to localStorage whenever inputs change
    useEffect(() => {
        if (!isLoaded) return;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            version: PERSISTED_DATA_VERSION,
            inputs,
        }));
    }, [inputs, isLoaded]);

    useEffect(() => {
        if (!isLoaded) return;

        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            saveRemoteData(inputs, controller.signal).catch((e) => {
                if (e?.name !== "AbortError") {
                    console.error("Failed to save Supabase project data", e);
                }
            });
        }, 600);

        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [inputs, isLoaded]);

    const resetData = () => {
        if (confirm("세대 배분 정보를 유지하고 나머지 데이터를 초기값으로 되돌리시겠습니까?")) {
            setInputs((previous) => {
                const households = snapshotHouseholds(previous);
                const defaults = snapshotHouseholds(defaultValues);
                return {
                    ...defaultValues,
                    projectTarget: { ...defaultValues.projectTarget, totalHouseholds: previous.projectTarget.totalHouseholds },
                    householdScenarios: previous.householdScenarios,
                    unitTypes: [...households.unitTypes, ...defaultValues.unitTypes.filter((type) => !defaults.unitTypes.includes(type))],
                    unitAllocations: [...households.unitAllocations, ...defaultValues.unitAllocations.filter((allocation) => !defaults.unitAllocations.includes(allocation))],
                };
            });
            LEGACY_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
        }
    };

    // Helper to update basic nested inputs
    const updateInput = (
        section: keyof AnalysisInputs,
        field: string,
        value: number | boolean | CostCategory[] | UnitAllocation[]
    ) => {
        if (section === "projectTarget" && field === "totalHouseholds") return;
        setInputs((prev) => {
            const next = {
                ...prev,
                [section]: {
                    ...(prev[section] as object),
                    [field]: value,
                },
            };

            // Sync Simple Mode (variableCosts) to Advanced Mode (advancedCategories)
            if (section === 'variableCosts') {
                const newCategories = [...next.advancedCategories];

                if (field === 'landPricePerPyung') {
                    // Update 토지매입비 in land category
                    const landCat = newCategories.find(c => c.id === 'land');
                    if (landCat) {
                        landCat.items = landCat.items.map(item =>
                            item.id === 'l1' && !item.isLocked ? { ...item, amount: value as number, calculationBasis: 'per_site_private' } : item
                        );
                    }
                } else if (field === 'constCostPerPyung') {
                    // Update 직접공사비 in construction category
                    const constCat = newCategories.find(c => c.id === 'construction');
                    if (constCat) {
                        constCat.items = constCat.items.map(item =>
                            item.id === 'c1' && !item.isLocked ? { ...item, amount: value as number, calculationBasis: 'per_floor_pyung' } : item
                        );
                    }
                }
                next.advancedCategories = newCategories;
            }

            return next;
        });
    };

    const toggleAdvancedMode = (isAdvanced: boolean) => {
        setInputs((prev) => ({
            ...prev,
            isAdvancedMode: isAdvanced,
        }));
    };

    const updateCategoryItem = (categoryId: string, itemId: string, newValue: number | AnnualOperatingCost) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        if (typeof newValue !== "number") {
                            if (item.subItems?.length) return item;
                            return { ...item, amount: newValue.annualWon * newValue.years,
                                operatingCost: newValue, calculationBasis: "fixed" as const };
                        }
                        return item.amount === newValue ? item : { ...item, amount: newValue, operatingCost: undefined };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const updateCategoryItemBasis = (categoryId: string, itemId: string, basis: CostItem['calculationBasis']) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return { ...item, calculationBasis: basis, operatingCost: basis === "fixed" ? item.operatingCost : undefined };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const updateCategoryItemArea = (categoryId: string, itemId: string, area: number) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return { ...item, manualArea: area };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const addCategoryItem = (categoryId: string, name: string, amount: number) => {
        setInputs((prev) => {
            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                const newItem: CostItem = {
                    id: Math.random().toString(36).substr(2, 9),
                    name,
                    amount,
                    calculationBasis: recommendCalculationBasis(name, categoryId),
                };
                return { ...cat, items: [...cat.items, newItem] };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const removeCategoryItem = (categoryId: string, itemId: string) => {
        setInputs((prev) => {
            if (prev.advancedCategories.find(c => c.id === categoryId)?.items.some(i => i.parentId === itemId)) return prev;
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return { ...cat, items: cat.items.filter((item) => item.id !== itemId) };
            });

            if (!isDefaultItem(categoryId, itemId)) {
                return { ...prev, advancedCategories: newCategories };
            }

            return {
                ...prev,
                advancedCategories: newCategories,
                deletedDefaultItemIds: {
                    ...(prev.deletedDefaultItemIds ?? {}),
                    [categoryId]: addUniqueId(prev.deletedDefaultItemIds?.[categoryId], itemId),
                },
            };
        });
    };

    const addCostCategory = (title: string) => {
        setInputs((prev) => ({
            ...prev,
            advancedCategories: [
                ...prev.advancedCategories,
                {
                    id: Math.random().toString(36).substr(2, 9),
                    title,
                    items: []
                }
            ]
        }));
    };

    const removeCostCategory = (id: string) => {
        setInputs((prev) => {
            if (prev.advancedCategories.some((cat) => cat.id === id && cat.items.some((item) => item.isLocked))) {
                return prev;
            }

            return {
                ...prev,
                advancedCategories: prev.advancedCategories.filter(cat => cat.id !== id),
                deletedDefaultCategoryIds: isDefaultCategory(id)
                    ? addUniqueId(prev.deletedDefaultCategoryIds, id)
                    : prev.deletedDefaultCategoryIds,
            };
        });
    };

    // Sub-Item Handlers
    const addSubItem = (categoryId: string, itemId: string, name: string, amount: number) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;

                        const newSubItems = [
                            ...(item.subItems || []),
                            { id: Math.random().toString(36).substr(2, 9), name, amount }
                        ];
                        const newTotal = newSubItems.reduce((sum, sub) => sum + sub.amount, 0);

                        return { ...item, subItems: newSubItems, amount: newTotal, operatingCost: undefined, calculationBasis: 'fixed' as const }; // Force fixed when using sub-items
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const updateSubItem = (categoryId: string, itemId: string, subItemId: string, field: 'name' | 'amount', value: string | number) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;

                        const newSubItems = (item.subItems || []).map(sub => {
                            if (sub.id !== subItemId) return sub;
                            return { ...sub, [field]: value };
                        });

                        const newTotal = newSubItems.reduce((sum, sub) => sum + sub.amount, 0);

                        return { ...item, subItems: newSubItems, amount: newTotal, calculationBasis: 'fixed' as const };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const removeSubItem = (categoryId: string, itemId: string, subItemId: string) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;

                        const newSubItems = (item.subItems || []).filter(sub => sub.id !== subItemId);
                        const newTotal = newSubItems.reduce((sum, sub) => sum + sub.amount, 0);

                        return { ...item, subItems: newSubItems, amount: newTotal, calculationBasis: newSubItems.length > 0 ? 'fixed' as const : item.calculationBasis };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    // Update category memo
    const updateCategoryMemo = (categoryId: string, memo: string) => {
        setInputs((prev) => {
            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return { ...cat, note: memo };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    // Update sub-item memo
    const updateSubItemMemo = (categoryId: string, itemId: string, subItemId: string, memo: string) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        const newSubItems = (item.subItems || []).map(sub => {
                            if (sub.id !== subItemId) return sub;
                            return { ...sub, note: memo };
                        });
                        return { ...item, subItems: newSubItems };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const lockCurrentPlan = () => setPlanAccessUntil(0);
    const hasCurrentPlanAccess = () => planAccessUntil > Date.now();

    const saveContributionPlan = (plan: ContributionPlan, slot?: "one" | "two", reprice = false) => {
        if (!slot && !hasCurrentPlanAccess()) return false;
        setInputs(prev => slot
            ? { ...prev, contributionAlternatives: { ...prev.contributionAlternatives, [slot]: plan } }
            : applyContributionPlan(prev, plan, reprice));
        if (!slot) lockCurrentPlan();
        return true;
    };

    const changeHouseholdScenario = async (action: HouseholdScenarioAction): Promise<boolean> => {
        if (householdSavePending.current) return false;
        if (!householdAdmin || householdAdmin.expiresAt <= Date.now()) {
            setHouseholdAdmin(null);
            setHouseholdAdminError("관리자 인증 후 다시 시도해 주세요.");
            return false;
        }
        const next = updateHouseholdScenario(inputs, action);
        if (next === inputs) return false;
        householdSavePending.current = true;
        setIsHouseholdSaving(true);
        setHouseholdAdminError("");
        try {
            const status = await householdAdminRequest<string>("save", {
                p_token: householdAdmin.token,
                p_previous: remoteHouseholdSnapshot.current ?? inputs,
                p_data: next,
                p_version: PERSISTED_DATA_VERSION,
                p_activate: action.type === "apply",
            });
            if (status === "ok") {
                remoteHouseholdSnapshot.current = action.type === "apply" ? next : {
                    ...(remoteHouseholdSnapshot.current ?? inputs),
                    householdScenarios: next.householdScenarios,
                };
                setInputs((previous) => updateHouseholdScenario(previous, action));
                return true;
            }
            if (status === "expired") setHouseholdAdmin(null);
            setHouseholdAdminError(status === "conflict"
                ? "다른 곳에서 세대 배분안이 변경되었습니다. 최신 데이터를 불러온 뒤 다시 시도해 주세요."
                : status === "expired" ? "관리자 인증이 만료되었습니다. PIN을 다시 입력해 주세요."
                    : "세대 배분안을 저장할 수 없습니다.");
            return false;
        } catch (error) {
            setHouseholdAdminError(error instanceof HouseholdAdminSetupError ? error.message
                : "서버에 세대 배분안을 저장할 수 없습니다. 연결을 확인한 뒤 다시 시도해 주세요.");
            return false;
        } finally {
            householdSavePending.current = false;
            setIsHouseholdSaving(false);
        }
    };

    // Update unit type total units and redistribute allocations proportionally
    const updateUnitTypeTotalUnits = (unitTypeId: string, newTotal: number) => {
        setInputs((prev) => {
            const unitType = prev.unitTypes.find(u => u.id === unitTypeId);
            if (!unitType || unitType.category === "APARTMENT" || unitType.category === "RENTAL") return prev;

            const oldTotal = unitType.totalUnits || 0;
            if (oldTotal === 0 || newTotal === oldTotal) {
                // Just update the totalUnits without redistribution
                return {
                    ...prev,
                    unitTypes: prev.unitTypes.map(ut =>
                        ut.id === unitTypeId ? { ...ut, totalUnits: newTotal } : ut
                    ),
                };
            }

            const ratio = newTotal / oldTotal;

            // Redistribute allocations for this unit type proportionally
            const updatedAllocations = prev.unitAllocations.map(alloc => {
                if (alloc.unitTypeId !== unitTypeId) return alloc;
                const newCount = Math.round(alloc.count * ratio);
                return { ...alloc, count: Math.max(0, newCount) };
            });

            // Adjust rounding errors to match exact total
            const allocsForType = updatedAllocations.filter(a => a.unitTypeId === unitTypeId);
            const currentSum = allocsForType.reduce((sum, a) => sum + a.count, 0);
            const diff = newTotal - currentSum;

            if (diff !== 0 && allocsForType.length > 0) {
                // Add/subtract difference to the largest allocation
                const largestAlloc = allocsForType.reduce((a, b) => a.count > b.count ? a : b);
                const idx = updatedAllocations.findIndex(a => a.id === largestAlloc.id);
                if (idx >= 0) {
                    updatedAllocations[idx] = {
                        ...updatedAllocations[idx],
                        count: Math.max(0, updatedAllocations[idx].count + diff)
                    };
                }
            }

            return {
                ...prev,
                unitTypes: prev.unitTypes.map(ut =>
                    ut.id === unitTypeId ? { ...ut, totalUnits: newTotal } : ut
                ),
                unitAllocations: updatedAllocations,
            };
        });
    };

    // Unit Mix Updater - with linked count adjustment for apartments
    const updateUnitAllocation = (allocId: string, field: keyof UnitAllocation, value: number | string) => {
        const canEditMembers = hasCurrentPlanAccess();
        setInputs((prev) => {
            const targetAlloc = prev.unitAllocations.find(a => a.id === allocId);
            if (!targetAlloc || (targetAlloc.tier !== "General" && !canEditMembers)) return prev;

            const unitType = prev.unitTypes.find(u => u.id === targetAlloc.unitTypeId);
            if (field === "count" && (unitType?.category === "APARTMENT" || unitType?.category === "RENTAL")) return prev;

            // For non-count fields or rental units, just update directly
            if (field !== 'count' || !unitType || unitType.category === 'RENTAL' || !unitType.totalUnits) {
                return {
                    ...prev,
                    unitAllocations: prev.unitAllocations.map((alloc) =>
                        alloc.id === allocId ? { ...alloc, [field]: value } : alloc
                    ),
                };
            }

            // Keep the selected apartment type allocated exactly across tiers.
            const parsedCount = typeof value === 'number' ? value : parseInt(value as string, 10);
            const newCount = Math.max(0, Math.min(unitType.totalUnits, Number.isFinite(parsedCount) ? parsedCount : 0));
            const tierPriority: Record<UnitAllocation['tier'], number> = {
                '2nd': 0,
                General: 1,
                '1st': 2,
            };
            const balancingAllocs = prev.unitAllocations
                .filter(a => a.unitTypeId === targetAlloc.unitTypeId && a.id !== targetAlloc.id)
                .sort((a, b) => tierPriority[a.tier] - tierPriority[b.tier]);

            const adjustedCounts: Record<string, number> = { [allocId]: newCount };
            const currentTotal = newCount + balancingAllocs.reduce((sum, alloc) => sum + alloc.count, 0);
            let remaining = unitType.totalUnits - currentTotal;

            for (const other of balancingAllocs) {
                if (remaining === 0) break;

                const currentCount = adjustedCounts[other.id] ?? other.count;
                if (remaining > 0) {
                    adjustedCounts[other.id] = currentCount + remaining;
                    remaining = 0;
                } else {
                    const decrease = Math.min(currentCount, -remaining);
                    adjustedCounts[other.id] = currentCount - decrease;
                    remaining += decrease;
                }
            }

            return {
                ...prev,
                unitAllocations: prev.unitAllocations.map((alloc) => {
                    if (adjustedCounts[alloc.id] !== undefined) {
                        return { ...alloc, count: adjustedCounts[alloc.id] };
                    }
                    return alloc;
                }),
            };
        });
    };

    const addFundingPlanItem = (category: FundingCategory = "bridge") => {
        setInputs((prev) => ({
            ...prev,
            fundingPlan: [
                ...prev.fundingPlan,
                {
                    id: Math.random().toString(36).substr(2, 9),
                    category,
                    name: "신규 조달",
                    amount: 0,
                    interestRate: category === "pf" ? prev.variableCosts.interestRatePF : prev.variableCosts.interestRateBridge,
                    termMonths: 12,
                    feeRate: 0,
                    repaymentSource: "",
                },
            ],
        }));
    };

    const updateFundingPlanItem = <K extends keyof FundingPlanItem>(
        itemId: string,
        field: K,
        value: FundingPlanItem[K]
    ) => {
        setInputs((prev) => ({
            ...prev,
            fundingPlan: prev.fundingPlan.map((item) =>
                item.id === itemId ? { ...item, [field]: value } : item
            ),
        }));
    };

    const removeFundingPlanItem = (itemId: string) => {
        setInputs((prev) => ({
            ...prev,
            fundingPlan: prev.fundingPlan.filter((item) => item.id !== itemId),
        }));
    };

    const result = useMemo(() => calculateAnalysisResult(inputs), [inputs]);

    const updateCategoryItemCondition = (categoryId: string, itemId: string, allocationId: string, amount: number) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return {
                            ...item,
                            mixConditions: {
                                ...(item.mixConditions || {}),
                                [allocationId]: amount
                            }
                        };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    }

    const updateCategoryItemVat = (categoryId: string, itemId: string, includeVat: boolean, subId?: string) => {
        setInputs(prev => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;
            const advancedCategories = prev.advancedCategories.map(cat => {
                if (cat.id !== categoryId) return cat;
                const items = cat.items.map(item => {
                    if (item.id !== itemId) return item;
                    const subItems = item.subItems?.map(sub => subId && sub.id !== subId
                        ? sub : { ...sub, includeVat });
                    if (!subId) return { ...item, includeVat, subItems };
                    const allIncluded = subItems?.every(sub => sub.includeVat ?? item.includeVat);
                    const allExcluded = subItems?.every(sub => !(sub.includeVat ?? item.includeVat));
                    return { ...item, subItems, includeVat: allIncluded ? true : allExcluded ? false : item.includeVat };
                });
                return { ...cat, items };
            });
            return { ...prev, advancedCategories };
        });
    };

    const updateCategoryItemRate = (categoryId: string, itemId: string, rate: number) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return { ...item, applicationRate: rate };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const updateCategoryItemMemo = (categoryId: string, itemId: string, memo: string) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return { ...item, note: memo };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    // Rename cost item
    const updateCategoryItemName = (categoryId: string, itemId: string, newName: string) => {
        setInputs((prev) => {
            if (isItemLocked(prev.advancedCategories, categoryId, itemId)) return prev;

            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return { ...item, name: newName };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    // Rename category
    const updateCategoryTitle = (categoryId: string, newTitle: string) => {
        setInputs((prev) => {
            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return { ...cat, title: newTitle };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const updateIncomeCategoryTitle = (id: string, title: string) => {
        setInputs((prev) => ({
            ...prev,
            incomeCategoryMetadata: (prev.incomeCategoryMetadata || []).map(m =>
                m.id === id ? { ...m, title } : m
            )
        }));
    };

    const updateIncomeCategoryNote = (id: string, note: string) => {
        setInputs((prev) => ({
            ...prev,
            incomeCategoryMetadata: (prev.incomeCategoryMetadata || []).map(m =>
                m.id === id ? { ...m, note } : m
            )
        }));
    };

    const updateUnitTypeName = (unitTypeId: string, name: string) => {
        setInputs((prev) => ({
            ...prev,
            unitTypes: prev.unitTypes.map((unitType) =>
                unitType.id === unitTypeId ? { ...unitType, name } : unitType
            ),
        }));
    };

    const addUnitAllocation = (unitTypeId: string, tier: MemberTier) => {
        if (tier !== "General" && !hasCurrentPlanAccess()) return;
        setInputs((prev) => {
            const id = `a-${Date.now()}`;
            const newAllocation: UnitAllocation = {
                id,
                unitTypeId,
                tier,
                count: 0,
                targetPricePerPyung: tier === "General" ? 0 : planMemberRate(currentContributionPlan(prev), unitTypeId, tier),
            };
            return {
                ...prev,
                unitAllocations: [...prev.unitAllocations, newAllocation],
            };
        });
    };

    const addMiscIncomeItem = ({
        name,
        amount,
        count = 1,
        note,
    }: {
        name: string;
        amount: number;
        count?: number;
        note?: string;
    }) => {
        setInputs((prev) => {
            const uniqueId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const miscItemCount = prev.unitTypes.filter((unitType) => unitType.category === "MISC" && unitType.id !== "u-misc").length;
            const itemName = name.trim() || `기타수입 ${miscItemCount + 1}`;
            const unitTypeId = `u-misc-${uniqueId}`;
            const allocationId = `a-misc-${uniqueId}`;
            const newUnitType: UnitType = {
                id: unitTypeId,
                name: itemName,
                supplyArea: 1,
                exclusiveAreaM2: 0,
                category: "MISC",
                totalUnits: count,
            };
            const newAllocation: UnitAllocation = {
                id: allocationId,
                unitTypeId,
                tier: "General",
                count,
                targetPricePerPyung: amount,
                note,
            };

            return {
                ...prev,
                unitTypes: [...prev.unitTypes, newUnitType],
                unitAllocations: [...prev.unitAllocations, newAllocation],
            };
        });
    };

    const deleteUnitAllocation = (id: string) => {
        const canEditMembers = hasCurrentPlanAccess();
        setInputs((prev) => {
            const targetAllocation = prev.unitAllocations.find((allocation) => allocation.id === id);
            if (targetAllocation?.tier !== "General" && !canEditMembers) return prev;
            const type = prev.unitTypes.find((unitType) => unitType.id === targetAllocation?.unitTypeId);
            const household = type?.category === "APARTMENT" || type?.category === "RENTAL";
            if (household && targetAllocation?.count !== 0) return prev;
            const unitAllocations = prev.unitAllocations.filter((allocation) => allocation.id !== id);
            const shouldRemoveUnitType = !household && targetAllocation
                && !defaultUnitTypeIds.has(targetAllocation.unitTypeId)
                && !unitAllocations.some((allocation) => allocation.unitTypeId === targetAllocation.unitTypeId);

            return {
                ...prev,
                unitAllocations,
                unitTypes: shouldRemoveUnitType
                    ? prev.unitTypes.filter((unitType) => unitType.id !== targetAllocation.unitTypeId)
                    : prev.unitTypes,
            };
        });
    };

    // Reorder items
    const moveCategoryItem = (move: ExpenseMove) => setInputs(prev => moveExpense(prev, move));

    const reorderCategoryItem = (categoryId: string, activeId: string, overId: string) => {
        setInputs((prev) => {
            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;

                const oldIndex = cat.items.findIndex((item) => item.id === activeId);
                const newIndex = cat.items.findIndex((item) => item.id === overId);

                if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return cat;
                if (cat.items[oldIndex].parentId !== cat.items[newIndex].parentId) return cat;

                const newItems = [...cat.items];
                const [movedItem] = newItems.splice(oldIndex, 1);
                newItems.splice(newIndex, 0, movedItem);

                return { ...cat, items: newItems };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    const toggleCategoryItemLock = (categoryId: string, itemId: string, locked: boolean) => {
        setInputs((prev) => {
            const newCategories = prev.advancedCategories.map((cat) => {
                if (cat.id !== categoryId) return cat;
                return {
                    ...cat,
                    items: cat.items.map((item) => {
                        if (item.id !== itemId) return item;
                        return { ...item, isLocked: locked };
                    }),
                };
            });
            return { ...prev, advancedCategories: newCategories };
        });
    };

    // Reorder categories
    const reorderCostCategory = (activeId: string, overId: string) => {
        setInputs((prev) => {
            const oldIndex = prev.advancedCategories.findIndex((cat) => cat.id === activeId);
            const newIndex = prev.advancedCategories.findIndex((cat) => cat.id === overId);

            if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return prev;

            const newCategories = [...prev.advancedCategories];
            const [movedCategory] = newCategories.splice(oldIndex, 1);
            newCategories.splice(newIndex, 0, movedCategory);

            return { ...prev, advancedCategories: newCategories };
        });
    };

    return {
        inputs,
        updateInput,
        toggleAdvancedMode,
        updateCategoryItem,
        updateCategoryItemBasis,
        updateCategoryItemCondition,
        updateCategoryItemRate,
        updateCategoryItemVat,
        updateCategoryItemMemo,
        toggleCategoryItemLock,
        addCategoryItem,
        removeCategoryItem,
        addCostCategory,
        removeCostCategory,
        addSubItem,
        updateSubItem,
        removeSubItem,
        updateCategoryMemo,
        updateSubItemMemo,
        updateCategoryItemName,
        updateCategoryTitle,
        moveCategoryItem,
        reorderCategoryItem,
        updateIncomeCategoryTitle,
        updateIncomeCategoryNote,
        updateUnitTypeName,
        addUnitAllocation,
        addMiscIncomeItem,
        saveCommercialSale: (commercialSale: CommercialSale) => setInputs(prev => ({ ...prev, commercialSale })),
        deleteUnitAllocation,
        updateUnitAllocation,
        updateUnitTypeTotalUnits,
        changeHouseholdScenario,
        verifyExpenseDeletion: (pin: string, signal: AbortSignal) => authenticateAdmin(pin, "expenseDeletion", signal),
        unlockHouseholdAdmin: (pin: string) => authenticateAdmin(pin, "households"),
        unlockCurrentPlan: (pin: string) => authenticateAdmin(pin, "contributions"),
        currentPlanUnlocked: planAccessUntil > 0,
        isHouseholdAdmin: !!householdAdmin,
        householdAdminError,
        isHouseholdSaving,
        isLoaded,
        lockCurrentPlan,
        saveContributionPlan,
        addFundingPlanItem,
        updateFundingPlanItem,
        removeFundingPlanItem,
        resetData,
        result,
        reorderCostCategory,
        updateCategoryItemArea,
    };

}
