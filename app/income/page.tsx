"use client";

import { useState } from "react";
import { useCalculator } from "@/hooks/useCalculator";
import { useSearchIndex } from "@/hooks/useSearchIndex";
import { UnitMixStats } from "@/components/unit-mix/unit-mix-stats";
import { DeficitAllocationPanel } from "@/components/unit-mix/deficit-allocation-panel";
import { UnitConfigPanel } from "@/components/unit-mix/unit-config-panel";
import { HouseholdAdminPinDialog } from "@/components/unit-mix/household-admin-pin-dialog";
import { IncomeCategorySection } from "@/components/unit-mix/income-category-section";
import { SearchHeader } from "@/components/search-header";
import { ManagementHeaderActions } from "@/components/management-header-actions";
import { useSettings } from "@/components/settings-context";
import { ArrowRightLeft, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";

export default function IncomePage() {
    const [searchQuery, setSearchQuery] = useState("");
    const [showConfig, setShowConfig] = useState(false);
    const [showAdjustment, setShowAdjustment] = useState(false);
    const [authorizeSettings, setAuthorizeSettings] = useState(false);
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

    return (
        <Dialog open={showAdjustment} onOpenChange={(open) => {
            if (!open) setAuthorizeSettings(false);
            setShowAdjustment(open);
        }}>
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
                            addLabel="세대 설정"
                            onAdd={() => setShowConfig((value) => !value)}
                            addTitle={showConfig ? "세대 배분 설정 닫기" : "세대 배분 설정 열기"}
                            addDisabledTitle="편집 모드에서 세대 설정을 변경할 수 있습니다"
                            addIcon={<Settings className="h-4 w-4" />}
                            secondaryActions={
                                <DialogTrigger asChild>
                                    <Button type="button" variant="outline" className="rounded-full px-2.5 text-xs font-bold"
                                        disabled={!isEditMode || !isLoaded || isHouseholdSaving} aria-label="세대수 조정"
                                        title={isEditMode ? "세대수 조정 · 수정 시 관리자 인증" : "편집 모드에서 세대수 조정을 열 수 있습니다"}>
                                        <ArrowRightLeft aria-hidden />
                                        <span>세대수 조정</span>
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
                            adjustmentOpen={showAdjustment && !authorizeSettings}
                            canManage={isHouseholdAdmin}
                            isSaving={isHouseholdSaving}
                            error={householdAdminError}
                            onAuthorize={() => {
                                setAuthorizeSettings(true);
                                setShowAdjustment(true);
                            }}
                            onUnlock={unlockHouseholdAdmin}
                            onAdjustmentReview={() => {
                                setShowConfig(true);
                                setShowAdjustment(false);
                            }}
                            onChange={changeHouseholdScenario}
                        />
                    )}
                    {showAdjustment && authorizeSettings && (
                        <HouseholdAdminPinDialog onUnlock={async (pin) => {
                            const error = await unlockHouseholdAdmin(pin);
                            if (!error && authorizeSettings) {
                                setAuthorizeSettings(false);
                                setShowAdjustment(false);
                            }
                            return error;
                        }} />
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

