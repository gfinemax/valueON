"use client";

import { useState } from "react";
import { useCalculator } from "@/hooks/useCalculator";
import { useSearchIndex } from "@/hooks/useSearchIndex";
import { UnitMixStats } from "@/components/unit-mix/unit-mix-stats";
import { DeficitAllocationPanel } from "@/components/unit-mix/deficit-allocation-panel";
import { CurrentPlanLock } from "@/components/unit-mix/current-plan-lock";
import { formatKrwEok } from "@/utils/currency";
import { UnitConfigPanel } from "@/components/unit-mix/unit-config-panel";
import { IncomeCategorySection } from "@/components/unit-mix/income-category-section";
import { SearchHeader } from "@/components/search-header";
import { ManagementHeaderActions } from "@/components/management-header-actions";
import { useSettings } from "@/components/settings-context";
import { ChevronDown, Settings } from "lucide-react";

export default function IncomePage() {
    const [searchQuery, setSearchQuery] = useState("");
    const [showConfig, setShowConfig] = useState(false);
    const { isEditMode, setIsEditMode } = useSettings();

    const {
        inputs,
        updateUnitAllocation,
        changeHouseholdScenario,
        unlockHouseholdAdmin,
        isHouseholdAdmin,
        householdAdminError,
        isHouseholdSaving,
        saveContributionPlan,
        unlockCurrentPlan,
        lockCurrentPlan,
        currentPlanUnlocked,
        isLoaded,
        updateIncomeCategoryTitle,
        updateIncomeCategoryNote,
        updateUnitTypeName,
        addUnitAllocation,
        addMiscIncomeItem,
        deleteUnitAllocation,
        result
    } = useCalculator();

    const { groupedSearch } = useSearchIndex({ inputs, result });
    const searchResults = groupedSearch(searchQuery);

    return (
        <main className="min-h-screen bg-background pt-14">
            {/* Header with Search and Settings */}
            <SearchHeader
                title="수입 관리"
                searchResults={searchResults}
                onSearch={setSearchQuery}
                actions={
                    <ManagementHeaderActions
                        isEditMode={isEditMode}
                        onEditModeChange={value => { lockCurrentPlan(); setIsEditMode(value); }}
                        addLabel="평형별 배정"
                        onAdd={() => setShowConfig((value) => !value)}
                        addTitle={showConfig ? "평형별 배정 닫기" : "평형별 배정 열기"}
                        addDisabledTitle="편집 모드에서 평형별 배정을 열 수 있습니다"
                        addIcon={<Settings className="h-4 w-4" />}
                    />
                }
            />

            <div className="p-4 space-y-4 max-w-7xl mx-auto">
                {/* Collapsible Configuration Panel */}
                {isEditMode && showConfig && !isLoaded && (
                    <p role="status" className="rounded-xl border p-4 text-sm text-muted-foreground">
                        세대 배분안을 불러오는 중입니다.
                    </p>
                )}
                {isLoaded && (
                    <UnitConfigPanel
                        inputs={inputs}
                        visible={isEditMode && showConfig}
                        canManage={isHouseholdAdmin}
                        isSaving={isHouseholdSaving}
                        error={householdAdminError}
                        onUnlock={unlockHouseholdAdmin}
                        onChange={changeHouseholdScenario}
                    />
                )}

                {isLoaded && result.deficitAllocation && (
                    <details open className="group scroll-mt-16 rounded-xl border bg-white p-3 shadow-sm sm:p-4" id="contributions" onToggle={event => { if (!event.currentTarget.open) lockCurrentPlan(); }}>
                        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
                            <span className="flex items-center gap-2 font-bold text-slate-900 sm:text-lg">
                                조합원 분담금
                                <span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">{currentPlanUnlocked ? "현재안 잠금 해제됨" : "현재안 잠김"}</span>
                            </span>
                            <ChevronDown className="transition-transform group-open:rotate-180" size={20} />
                            <span className="flex w-full flex-wrap gap-x-4 text-sm text-slate-600 group-open:hidden">
                                <span>추가분담금 <b>{formatKrwEok(result.deficitAllocation.allocatedTotal, 2)}</b></span>
                                <span>잔여 부족금 <b className="text-amber-800">{formatKrwEok(result.deficitAllocation.remainingDeficit, 2)}</b></span>
                            </span>
                        </summary>
                        <div className="mt-4">
                            <DeficitAllocationPanel key={String(isEditMode)} inputs={inputs} result={result}
                                isEditMode={isEditMode} unlocked={currentPlanUnlocked} onSave={saveContributionPlan}
                                lockControl={<CurrentPlanLock isEditMode={isEditMode} unlocked={currentPlanUnlocked}
                                    onLock={lockCurrentPlan} onUnlock={unlockCurrentPlan} />} />
                        </div>
                    </details>
                )}

                {/* Income category cards and detail editor */}
                <IncomeCategorySection
                    unitTypes={inputs.unitTypes}
                    allocations={inputs.unitAllocations}
                    onUpdateAllocation={updateUnitAllocation}
                    onAddAllocation={addUnitAllocation}
                    onDeleteAllocation={deleteUnitAllocation}
                    incomeCategoryMetadata={inputs.incomeCategoryMetadata}
                    onUpdateCategoryTitle={updateIncomeCategoryTitle}
                    onUpdateCategoryNote={updateIncomeCategoryNote}
                    onUpdateUnitTypeName={updateUnitTypeName}
                    unitPricing={result.unitPricing}
                    isEditMode={isEditMode}
                    deficitAllocation={result.deficitAllocation && {
                        enabled: result.deficitAllocation.enabled,
                        scope: result.deficitAllocation.scope,
                        unlocked: currentPlanUnlocked,
                    }}
                    onAddMiscIncomeItem={addMiscIncomeItem}
                    summaryContent={
                        <UnitMixStats
                            unitTypes={inputs.unitTypes}
                            allocations={inputs.unitAllocations}
                            unitPricing={result.unitPricing}
                        />
                    }
                />
            </div>
        </main>
    );
}

