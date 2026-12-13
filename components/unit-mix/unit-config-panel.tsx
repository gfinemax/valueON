"use client";

import { useState } from "react";
import { Lock, LockOpen } from "lucide-react";
import { Tabs } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { HouseholdAdjustmentDialog } from "@/components/unit-mix/household-adjustment-dialog";
import { HouseholdAdminPinDialog } from "@/components/unit-mix/household-admin-pin-dialog";
import {
    applyHouseholdPresetToInputs, generalHouseholdTarget, getHouseholdRows, getHouseholdScenarios, getHouseholdTargets,
    householdRentalId, householdRowsMatchTargets, snapshotHouseholds,
    updateHouseholdSupplyArea,
} from "@/lib/household-allocation";
import type { AnalysisInputs, HouseholdScenario, HouseholdScenarioAction, HouseholdScenarioId, MemberTier, UnitType } from "@/types";

const ids: HouseholdScenarioId[] = ["baseline", "alternative1", "alternative2"];
const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
const sticky = "sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2 text-left text-slate-900";
const calculated = "bg-slate-100 px-3 py-2 text-center font-semibold text-slate-800";

function summarize({ unitTypes, unitAllocations }: ReturnType<typeof snapshotHouseholds>) {
    const rentalIds = new Set(unitTypes.filter((type) => type.category === "RENTAL").map((type) => type.id));
    const totals = { first: 0, second: 0, general: 0, rental: 0, total: 0 };
    for (const allocation of unitAllocations) {
        if (rentalIds.has(allocation.unitTypeId)) totals.rental += allocation.count;
        else if (allocation.tier === "1st") totals.first += allocation.count;
        else if (allocation.tier === "2nd") totals.second += allocation.count;
        else totals.general += allocation.count;
        totals.total += allocation.count;
    }
    return totals;
}

function allocationValues({ unitTypes, unitAllocations }: ReturnType<typeof snapshotHouseholds>, includePrices?: boolean) {
    const areas = unitTypes.map(({ id, supplyArea }) => JSON.stringify([id, supplyArea])).sort();
    const counts = unitAllocations.map(({ id, count, targetPricePerPyung, fixedTotalPrice }) =>
        JSON.stringify(includePrices ? [id, count, targetPricePerPyung, fixedTotalPrice] : [id, count])).sort();
    return JSON.stringify([areas, counts]);
}

function SupplyAreaInput({ type, onChange }: { type: UnitType; onChange: (area: number) => void }) {
    const [text, setText] = useState<string | null>(null);
    return (
        <Input type="number" min={0.01} step="any" aria-label={type.name + " 공급면적(평)"}
            className="mx-auto h-8 w-24 text-center tabular-nums" value={text ?? type.supplyArea}
            onChange={(event) => {
                setText(event.target.value);
                const area = Number(event.target.value);
                if (Number.isFinite(area) && area > 0) onChange(area);
            }}
            onBlur={() => setText(null)} />
    );
}

export function UnitConfigPanel({ inputs, visible, selected, onSelect, canManage, isSaving, error, onUnlock, onChange }: {
    inputs: AnalysisInputs;
    visible: boolean;
    selected: HouseholdScenarioId;
    onSelect: (id: HouseholdScenarioId) => void;
    canManage: boolean;
    isSaving: boolean;
    error: string;
    onUnlock: (pin: string) => Promise<string | null>;
    onChange: (action: HouseholdScenarioAction) => Promise<boolean>;
}) {
    const scenarios = getHouseholdScenarios(inputs);
    const { activeId, plans } = scenarios;
    const targets = getHouseholdTargets(scenarios);
    const [drafts, setDrafts] = useState<Partial<Record<HouseholdScenarioId, HouseholdScenario>>>({});
    const [confirmation, setConfirmation] = useState<"preset" | "copy" | "apply" | null>(null);
    const [showAuthorization, setShowAuthorization] = useState(false);
    const [showAllocation, setShowAllocation] = useState(false);
    const [notice, setNotice] = useState<{ id: HouseholdScenarioId; text: string } | null>(null);
    const saved = plans[selected];
    const draft = canManage ? drafts[selected] : undefined;
    const canEdit = canManage && !isSaving && !saved.locked;
    const plan = draft ?? saved;
    const totals = summarize(plan);
    const currentSnapshot = snapshotHouseholds(inputs);
    const current = summarize(currentSnapshot);
    const activePlan = plans[activeId];
    const activeMatchesSaved = allocationValues(currentSnapshot, activePlan.usePresetPrices)
        === allocationValues(activePlan, activePlan.usePresetPrices);
    const match = (scenario: HouseholdScenario) => householdRowsMatchTargets(getHouseholdRows(scenario), targets);
    const activeMatchesTargets = match({ ...activePlan, ...currentSnapshot }) && inputs.projectTarget.totalHouseholds === targets.supply;
    const baselineMatches = match(plans.baseline);
    const savedMatches = match(saved);
    const planMatches = draft ? match(plan) : savedMatches;
    const canApply = !draft && !isSaving && savedMatches && (selected === "baseline" || baselineMatches);
    const setPlanNotice = (text: string) => setNotice({ id: selected, text });
    const setDraft = (next?: HouseholdScenario) => {
        setDrafts((previous) => ({ ...previous, [selected]: next }));
        setNotice(null);
    };
    const edit = (next: HouseholdScenario) => {
        if (canEdit) setDraft(next);
    };
    const changeTable = (update: (value: AnalysisInputs) => AnalysisInputs) =>
        edit({ ...plan, ...snapshotHouseholds(update({ ...inputs, unitTypes: plan.unitTypes, unitAllocations: plan.unitAllocations })) });
    const count = (id: string, tier?: MemberTier) => plan.unitAllocations.reduce((sum, allocation) =>
        sum + (allocation.unitTypeId === id && (!tier || allocation.tier === tier) ? allocation.count : 0), 0);
    const apartments = plan.unitTypes.filter((type) => type.category === "APARTMENT");
    const rentals = plan.unitTypes.filter((type) => type.category === "RENTAL");
    const matchingRental = (type: UnitType) => rentals.find((rental) => rental.id === householdRentalId(type.id));
    const extraRentals = rentals.filter((rental) => !apartments.some((type) => matchingRental(type)?.id === rental.id));
    const showGeneral = totals.general > 0;
    const renderArea = (type: UnitType) => !canEdit ? number.format(type.supplyArea) : (
        <SupplyAreaInput key={selected + type.id} type={type}
            onChange={(area) => changeTable((data) => updateHouseholdSupplyArea(data, type.id, area))} />
    );
    const apply = async () => {
        if (!canManage || isSaving) return;
        if (confirmation === "preset") {
            edit({ ...plan, ...snapshotHouseholds(applyHouseholdPresetToInputs(inputs)), usePresetPrices: true });
        } else if (confirmation === "copy" && baselineMatches) {
            edit({ ...plans.baseline, name: plan.name, locked: false });
        } else if (confirmation === "apply" && canApply && await onChange({ type: "apply", id: selected })) {
            setPlanNotice(saved.name + "을 계산에 적용했습니다.");
        }
        setConfirmation(null);
    };

    return (
        <section id="household-allocation-settings" hidden={!visible} className="scroll-mt-16 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 sm:p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-semibold">2단계 · 평형별 배정</h2>
                <p className="text-sm text-slate-600">계산 적용 중 <strong>{activePlan.name}</strong> · {number.format(current.total)}세대
                    {!activeMatchesTargets ? " · 기존 계산 유지 중" : !activeMatchesSaved && " · 저장본과 다름"}</p>
            </div>
            {!canManage && (
                <Dialog open={showAuthorization} onOpenChange={setShowAuthorization}>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                        <p>평형별 배정을 변경하려면 관리자 인증이 필요합니다.</p>
                        <DialogTrigger asChild><Button type="button" variant="outline" size="sm">관리자 인증</Button></DialogTrigger>
                    </div>
                    {showAuthorization && <HouseholdAdminPinDialog onUnlock={async (pin) => {
                        const message = await onUnlock(pin);
                        if (!message) setShowAuthorization(false);
                        return message;
                    }} />}
                </Dialog>
            )}
            {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
            <Tabs.Root value={selected} onValueChange={(value) => {
                const id = ids.find((item) => item === value);
                if (id) onSelect(id);
            }}>
                <Tabs.List aria-label="세대 배분안" className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                    {ids.map((id) => (
                        <Tabs.Trigger key={id} value={id}
                            className="min-h-11 min-w-0 rounded-md px-2 py-2 text-center text-sm font-semibold text-slate-700 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700 data-[state=active]:bg-slate-800 data-[state=active]:text-white">
                            <span className="block truncate" title={plans[id].name}>{plans[id].name}</span>
                            {!match(plans[id]) && <span className="block text-xs">정원 검토 필요</span>}
                            {((canManage && drafts[id]) || id === activeId) && <span className="block text-xs">{canManage && drafts[id] ? "미저장" : "계산 적용 중"}</span>}
                        </Tabs.Trigger>
                    ))}
                </Tabs.List>
                <Tabs.Content value={selected} className="mt-4 space-y-4">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-slate-50 px-3 py-2 text-sm tabular-nums">
                        <strong>전체 {number.format(totals.total)} / {number.format(targets.supply)}</strong>
                        <span>1차 {number.format(totals.first)} / {number.format(targets.first)}</span>
                        <span>2차 {number.format(totals.second)} / {number.format(targets.second)}</span>
                        <span>공공임대 {number.format(totals.rental)} / {number.format(targets.rental)}</span>
                        <span>일반분양 {number.format(totals.general)} / {number.format(generalHouseholdTarget(targets))}세대</span>
                    </div>
                    {!planMatches && <p className="text-sm text-amber-800">확정 정원에 맞춰 평형별 배정을 조정한 뒤 저장할 수 있습니다.</p>}
                    {selected !== "baseline" && !baselineMatches && <p className="text-sm text-amber-800">먼저 기준안의 배정을 확정 정원에 맞춰 저장해 주세요.</p>}
                    <div className="flex flex-wrap items-center gap-2">
                        {selected !== "baseline" && canEdit && (
                            <Input value={plan.name} maxLength={30} aria-label="배분안 이름" className="w-40"
                                onChange={(event) => edit({ ...plan, name: event.target.value })} />
                        )}
                        {canManage && (
                            <Button type="button" variant="outline" size="sm" disabled={!!draft || isSaving}
                                onClick={async () => {
                                    if (await onChange({ type: "lock", id: selected, locked: !saved.locked })) {
                                        setPlanNotice(saved.locked ? "잠금을 해제했습니다." : "배분안을 잠갔습니다.");
                                    }
                                }}>
                                {saved.locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
                                {saved.locked ? "잠금 해제" : "잠그기"}
                            </Button>
                        )}
                        {!saved.locked && (
                            <Dialog open={showAllocation} onOpenChange={setShowAllocation}>
                                <DialogTrigger asChild><Button type="button" variant="outline" size="sm" disabled={isSaving}>평형별 배정 편집</Button></DialogTrigger>
                                {showAllocation && <HouseholdAdjustmentDialog
                                    plan={plan}
                                    targets={targets}
                                    canManage={canManage}
                                    onUnlock={onUnlock}
                                    onReview={(next) => {
                                        edit(next);
                                        setShowAllocation(false);
                                    }}
                                />}
                            </Dialog>
                        )}
                        {canEdit && selected !== "baseline" && (
                            <Button type="button" variant="outline" size="sm" disabled={!baselineMatches}
                                onClick={() => setConfirmation("copy")}>기준안에서 복사</Button>
                        )}
                        {canEdit && selected === "baseline" && (
                            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmation("preset")}>
                                제공 배분표 적용
                            </Button>
                        )}
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-slate-200 focus-visible:outline-2 focus-visible:outline-slate-700"
                        tabIndex={0} role="region" aria-label="평형별 세대 배분표">
                        <table className="w-full min-w-max text-center text-sm tabular-nums">
                            <caption className="sr-only">평형별 공공임대 및 조합원 세대 배분</caption>
                            <thead className="border-b bg-slate-50">
                                <tr>
                                    <th scope="col" className={sticky}>구분</th>
                                    {["공급면적(평)", "1차 조합원", "2차 조합원", "공공임대", ...(showGeneral ? ["일반분양"] : [])].map((label) =>
                                        <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 text-center">{label}</th>)}
                                    <th scope="col" className={calculated}>조합원 소계</th>
                                    <th scope="col" className={calculated}>전체</th>
                                </tr>
                            </thead>
                            <tbody>
                                {apartments.map((type) => {
                                    const rental = matchingRental(type);
                                    const first = count(type.id, "1st");
                                    const second = count(type.id, "2nd");
                                    const general = count(type.id, "General");
                                    const rentalCount = rental ? count(rental.id) : 0;
                                    return (
                                        <tr key={type.id} className="border-b border-slate-200">
                                            <th scope="row" className={sticky}>{type.name}</th>
                                            <td className="p-2">{renderArea(type)}</td>
                                            <td className="p-2">{number.format(first)}</td>
                                            <td className="p-2">{number.format(second)}</td>
                                            <td className="p-2">{rental ? number.format(rentalCount) : "—"}</td>
                                            {showGeneral && <td className="p-2">{number.format(general)}</td>}
                                            <td className={calculated}>{number.format(first + second)}</td>
                                            <td className={calculated}>{number.format(first + second + general + rentalCount)}</td>
                                        </tr>
                                    );
                                })}
                                {extraRentals.map((type) => (
                                    <tr key={type.id} className="border-b border-slate-200">
                                        <th scope="row" className={sticky}>{type.name}</th>
                                        <td className="p-2">{renderArea(type)}</td>
                                        <td>—</td><td>—</td>
                                        <td className="p-2">{number.format(count(type.id))}</td>
                                        {showGeneral && <td>—</td>}
                                        <td className={calculated}>—</td>
                                        <td className={calculated}>{number.format(count(type.id))}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="bg-slate-50 font-semibold">
                                <tr>
                                    <th scope="row" className={sticky}>합계</th>
                                    <td>—</td>
                                    <td>{number.format(totals.first)}</td>
                                    <td>{number.format(totals.second)}</td>
                                    <td>{number.format(totals.rental)}</td>
                                    {showGeneral && <td>{number.format(totals.general)}</td>}
                                    <td className={calculated}>{number.format(totals.first + totals.second)}</td>
                                    <td className={calculated}>{number.format(totals.total)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    <p className="text-sm text-slate-600">사업 전체 정원은 상단의 사업 세대수 확정에서 변경합니다.</p>
                    {plan.usePresetPrices && <p className="text-sm text-slate-600">계산에 적용하면 제공 배분표의 평당가도 반영됩니다.</p>}
                    {canManage && (
                        <div className="flex flex-wrap items-center gap-2">
                            {draft && <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setDraft()}>변경 취소</Button>}
                            <Button type="button" variant="outline" size="sm" disabled={!draft || !canEdit || !planMatches || !plan.name.trim()}
                                onClick={async () => {
                                    if (await onChange({ type: "save", id: selected, plan })) {
                                        setDraft();
                                        setPlanNotice(plan.name.trim() + "을 저장했습니다.");
                                    }
                                }}>저장</Button>
                            <Button type="button" size="sm" disabled={!canApply} onClick={() => setConfirmation("apply")}>계산에 적용</Button>
                            <span className="text-sm text-slate-600" role="status">{isSaving ? "서버에 저장 중입니다." : draft ? "저장 후 계산에 적용할 수 있습니다." : notice?.id === selected ? notice.text : ""}</span>
                        </div>
                    )}
                </Tabs.Content>
            </Tabs.Root>
            <Dialog open={canManage && confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{confirmation === "preset" ? "제공 배분표 불러오기"
                            : confirmation === "copy" ? "기준안에서 복사" : saved.name + " 계산에 적용"}</DialogTitle>
                        <DialogDescription asChild>
                            <div className="space-y-2">
                                {confirmation === "preset" ? (
                                    <p>기준안에 기본 262세대 배분표를 불러옵니다. 확정 정원에 맞춘 뒤 저장할 수 있습니다.</p>
                                ) : confirmation === "copy" ? (
                                    <p>저장된 기준안의 평형별 배정을 {saved.name} 편집본으로 복사합니다. 저장하면 이 대안의 기존 배정이 교체됩니다.</p>
                                ) : (
                                    <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
                                        <dt>전체 세대</dt><dd>{number.format(current.total)} → {number.format(totals.total)}</dd>
                                        <dt>조합원</dt><dd>{number.format(current.first + current.second)} → {number.format(totals.first + totals.second)}</dd>
                                        <dt>공공임대</dt><dd>{number.format(current.rental)} → {number.format(totals.rental)}</dd>
                                        {(current.general > 0 || totals.general > 0) && (
                                            <><dt>일반분양</dt><dd>{number.format(current.general)} → {number.format(totals.general)}</dd></>
                                        )}
                                    </dl>
                                )}
                                {(confirmation === "preset" || (confirmation === "apply" && saved.usePresetPrices)) && (
                                    <p>1차 4,500만원/평 · 2차 5,500만원/평 · 공공임대 건축비 1,300만원/평 (토지비 제외)</p>
                                )}
                            </div>
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setConfirmation(null)}>취소</Button>
                        <Button type="button" disabled={isSaving} onClick={apply}>{confirmation === "preset" ? "배분표 불러오기"
                            : confirmation === "copy" ? "기준안 복사" : "적용"}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </section>
    );
}
