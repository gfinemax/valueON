"use client";

import { useState } from "react";
import { useCalculator } from "@/hooks/useCalculator";
import { useSearchIndex } from "@/hooks/useSearchIndex";
import { UnitMixStats } from "@/components/unit-mix/unit-mix-stats";
import { DeficitAllocationPanel } from "@/components/unit-mix/deficit-allocation-panel";
import { UnitConfigPanel } from "@/components/unit-mix/unit-config-panel";
import { HouseholdTargetsDialog } from "@/components/unit-mix/household-targets-dialog";
import { IncomeCategorySection } from "@/components/unit-mix/income-category-section";
import { SearchHeader } from "@/components/search-header";
import { ManagementHeaderActions } from "@/components/management-header-actions";
import { useSettings } from "@/components/settings-context";
import { ArrowRightLeft, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { getHouseholdScenarios, getHouseholdTargets } from "@/lib/household-allocation";
import type { HouseholdScenarioId } from "@/types";

export default function IncomePage() {
    const [searchQuery, setSearchQuery] = useState("");
    const [showConfig, setShowConfig] = useState(false);
    const [showTargets, setShowTargets] = useState(false);
    const [selectedPlan, setSelectedPlan] = useState<HouseholdScenarioId>("baseline");
    const { isEditMode, setIsEditMode } = useSettings();

    const {
        inputs,
        updateUnitAllocation,
        changeHouseholdScenario,
        unlockHouseholdAdmin,
        isHouseholdAdmin,
        householdAdminError,
        isHouseholdSaving,
        setDeficitAllocationEnabled,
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
    const targets = getHouseholdTargets(getHouseholdScenarios(inputs));

    return (
        <Dialog open={showTargets} onOpenChange={setShowTargets}>
            <main className="min-h-screen bg-background pt-14">
                {/* Header with Search and Settings */}
                <SearchHeader
                    title="수입 관리"
                    searchResults={searchResults}
                    onSearch={setSearchQuery}
                    actions={
                        <ManagementHeaderActions
                            isEditMode={isEditMode}
                            onEditModeChange={setIsEditMode}
                            addLabel="평형별 배정"
                            onAdd={() => setShowConfig((value) => !value)}
                            addTitle={showConfig ? "평형별 배정 닫기" : "평형별 배정 열기"}
                            addDisabledTitle="편집 모드에서 평형별 배정을 열 수 있습니다"
                            addIcon={<Settings className="h-4 w-4" />}
                            secondaryActions={
                                <DialogTrigger asChild>
                                    <Button type="button" variant="outline" className="rounded-full px-2.5 text-xs font-bold"
                                        disabled={!isEditMode || !isLoaded || isHouseholdSaving} aria-label="사업 세대수 확정"
                                        title={isEditMode ? "사업 세대수 확정 · 기준안 정원" : "편집 모드에서 사업 세대수 확정을 열 수 있습니다"}>
                                        <ArrowRightLeft aria-hidden />
                                        <span className="sm:hidden">사업 정원</span><span className="hidden sm:inline">사업 세대수 확정</span>
                                    </Button>
                                </DialogTrigger>
                            }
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
                            selected={selectedPlan}
                            onSelect={setSelectedPlan}
                            canManage={isHouseholdAdmin}
                            isSaving={isHouseholdSaving}
                            error={householdAdminError}
                            onUnlock={unlockHouseholdAdmin}
                            onChange={changeHouseholdScenario}
                        />
                    )}
                    {showTargets && (
                        <HouseholdTargetsDialog targets={targets} canManage={isHouseholdAdmin} isSaving={isHouseholdSaving}
                            error={householdAdminError} onUnlock={unlockHouseholdAdmin}
                            onSave={(next) => changeHouseholdScenario({ type: "targets", targets: next })}
                            onReview={() => {
                                setSelectedPlan("baseline");
                                setShowConfig(true);
                                setShowTargets(false);
                                requestAnimationFrame(() => document.getElementById("household-allocation-settings")?.scrollIntoView());
                            }}
                        />
                    )}

                    <DeficitAllocationPanel
                        result={result}
                        isEditMode={isEditMode}
                        onEnabledChange={setDeficitAllocationEnabled}
                    />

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
                            onEnabledChange: setDeficitAllocationEnabled,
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
        </Dialog>
    );
}

