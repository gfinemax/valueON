"use client";

import { useState } from "react";
import { useCalculator } from "@/hooks/useCalculator";
import { useSearchIndex } from "@/hooks/useSearchIndex";
import { UnitMixStats } from "@/components/unit-mix/unit-mix-stats";
import { DeficitAllocationPanel } from "@/components/unit-mix/deficit-allocation-panel";
import { UnitConfigPanel } from "@/components/unit-mix/unit-config-panel";
import { IncomeCategorySection } from "@/components/unit-mix/income-category-section";
import { SearchHeader } from "@/components/search-header";
import { ManagementHeaderActions } from "@/components/management-header-actions";
import { useSettings } from "@/components/settings-context";
import { Settings } from "lucide-react";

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
        setDeficitAllocationEnabled,
        saveContributionPlan,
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
                        onEditModeChange={setIsEditMode}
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

                {isLoaded && <DeficitAllocationPanel
                    key={String(isEditMode)}
                    inputs={inputs}
                    result={result}
                    isEditMode={isEditMode}
                    onSave={saveContributionPlan}
                />}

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
    );
}

