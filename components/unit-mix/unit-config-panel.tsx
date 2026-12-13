"use client";

import { useState } from "react";
import { currentContributionPlan } from "@/lib/contribution-plan";
import { Lock, LockOpen } from "lucide-react";
import { Tabs } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { HouseholdAdjustmentDialog } from "@/components/unit-mix/household-adjustment-dialog";
import { HouseholdAdminPinDialog } from "@/components/unit-mix/household-admin-pin-dialog";
import { HouseholdTargetsDialog } from "@/components/unit-mix/household-targets-dialog";
import { describeHouseholdBalance, formatHouseholds as format, householdLabels } from "@/components/unit-mix/household-adjustment-actions";
import {
    applyHouseholdPresetToInputs, applyHouseholdRowEdits, buildHouseholdPlan, generalHouseholdTarget,
    getHouseholdRows, getHouseholdScenarios, getHouseholdTargets, householdRowBalance, householdRowsMatchTargets,
    preserveHouseholdSupplyAreas, snapshotHouseholds, sumHouseholdRows, updateHouseholdSupplyArea,
} from "@/lib/household-allocation";
import type { HouseholdCounts, HouseholdRow, HouseholdRowEdits } from "@/lib/household-allocation";
import type { AnalysisInputs, HouseholdScenario, HouseholdScenarioAction, HouseholdScenarioId, UnitType } from "@/types";

const ids: HouseholdScenarioId[] = ["baseline", "alternative1", "alternative2"];
const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
const sticky = "sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2 text-left text-slate-900";
const calculated = "bg-slate-100 px-3 py-2 text-center font-semibold text-slate-800";
const emptyRowEdits: HouseholdRowEdits = {};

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

export function UnitConfigPanel({ inputs, visible, canManage, isSaving, error, onUnlock, onChange }: {
    inputs: AnalysisInputs;
    visible: boolean;
    canManage: boolean;
    isSaving: boolean;
    error: string;
    onUnlock: (pin: string) => Promise<string | null>;
    onChange: (action: HouseholdScenarioAction) => Promise<boolean>;
}) {
    const pricing = currentContributionPlan(inputs);
    const scenarios = getHouseholdScenarios(inputs);
    const { activeId, plans } = scenarios;
    const targets = getHouseholdTargets(scenarios);
    const [selected, setSelected] = useState<HouseholdScenarioId>("baseline");
    const [showTargets, setShowTargets] = useState(false);
    const [drafts, setDrafts] = useState<Partial<Record<HouseholdScenarioId, HouseholdScenario>>>({});
    const [countEdits, setCountEdits] = useState<Partial<Record<HouseholdScenarioId, HouseholdRowEdits>>>({});
    const [access, setAccess] = useState({ selected, visible, canManage, baselineUnlocked: false, areasUnlocked: false });
    if (access.selected !== selected || access.visible !== visible || access.canManage !== canManage) {
        setAccess({ selected, visible, canManage, baselineUnlocked: false, areasUnlocked: false });
    }
    const [confirmation, setConfirmation] = useState<"preset" | "copy" | "apply" | null>(null);
    const [showAuthorization, setShowAuthorization] = useState(false);
    const [showAllocation, setShowAllocation] = useState(false);
    const [notice, setNotice] = useState<{ id: HouseholdScenarioId; text: string } | null>(null);
    const saved = plans[selected];
    const isBaseline = selected === "baseline";
    const locked = isBaseline ? !access.baselineUnlocked : saved.locked;
    const unlocked = canManage && !locked;
    const draft = unlocked ? drafts[selected] : undefined;
    const inlineEdits = unlocked ? countEdits[selected] : undefined;
    const hasDraft = !!draft || !!inlineEdits;
    const canEdit = unlocked && !isSaving;
    const plan = draft ?? saved;
    const rows = applyHouseholdRowEdits(getHouseholdRows(plan), inlineEdits ?? emptyRowEdits);
    const totals = sumHouseholdRows(rows);
    const generalTarget = generalHouseholdTarget(targets);
    const currentSnapshot = snapshotHouseholds(inputs);
    const current = summarize(currentSnapshot);
    const activePlan = plans[activeId];
    const activeMatchesSaved = allocationValues(currentSnapshot, activePlan.usePresetPrices)
        === allocationValues(activePlan, activePlan.usePresetPrices);
    const match = (scenario: HouseholdScenario) => householdRowsMatchTargets(getHouseholdRows(scenario), targets);
    const activeMatchesTargets = match({ ...activePlan, ...currentSnapshot }) && inputs.projectTarget.totalHouseholds === targets.supply;
    const baselineMatches = match(plans.baseline);
    const savedMatches = match(saved);
    const planMatches = hasDraft ? householdRowsMatchTargets(rows, targets) : savedMatches;
    const targetGaps = (["supply", "first", "second", "rental", "general"] as const).flatMap((field) => {
        const difference = (field === "general" ? generalTarget : targets[field]) - totals[field];
        return Number.isFinite(difference) && difference !== 0 ? [{ field, difference }] : [];
    });
    const canApply = !drafts[selected] && !countEdits[selected] && !isSaving && savedMatches && (isBaseline || baselineMatches);
    const setPlanNotice = (text: string) => setNotice({ id: selected, text });
    const setDraft = (next?: HouseholdScenario) => {
        setDrafts((previous) => ({ ...previous, [selected]: next }));
        setNotice(null);
    };
    const clearCountEdits = () => setCountEdits((previous) => ({ ...previous, [selected]: undefined }));
    const replaceDraft = (next: HouseholdScenario) => {
        if (!canEdit) return;
        clearCountEdits();
        setDraft(next);
    };
    const edit = (next: HouseholdScenario) => {
        if (canEdit) setDraft(next);
    };
    const changeTable = (update: (value: AnalysisInputs) => AnalysisInputs) =>
        edit({ ...plan, ...snapshotHouseholds(update({ ...inputs, unitTypes: plan.unitTypes, unitAllocations: plan.unitAllocations })) });
    const units = new Map(plan.unitTypes.map((type) => [type.id, type]));
    const showGeneral = generalHouseholdTarget(targets) > 0 || rows.some((row) => row.general !== 0);
    const renderArea = (type: UnitType) => !canEdit || !access.areasUnlocked ? number.format(type.supplyArea) : (
        <SupplyAreaInput key={selected + type.id} type={type}
            onChange={(area) => changeTable((data) => updateHouseholdSupplyArea(data, type.id, area))} />
    );
    const renderCount = (row: HouseholdRow, field: keyof HouseholdCounts) => {
        if (row.rentalOnly && field !== "supply" && field !== "rental") return "—";
        if (!unlocked) return format(row[field]);
        return (
            <Input type="number" min={0} step={1} disabled={isSaving} aria-label={row.name + " " + householdLabels[field]}
                value={inlineEdits?.[row.id]?.[field] ?? row[field]}
                aria-invalid={!Number.isSafeInteger(row[field]) || row[field] < 0}
                className="mx-auto h-8 w-20 text-center tabular-nums"
                onChange={(event) => {
                    const value = event.target.value;
                    setCountEdits((previous) => ({
                        ...previous,
                        [selected]: { ...previous[selected], [row.id]: { ...previous[selected]?.[row.id], [field]: value } },
                    }));
                    setNotice(null);
                }} />
        );
    };
    const apply = async () => {
        if (!canManage || isSaving) return;
        if (confirmation === "preset") {
            const preset = { ...plan, ...snapshotHouseholds(applyHouseholdPresetToInputs(inputs)), usePresetPrices: true };
            replaceDraft(access.areasUnlocked ? preset : preserveHouseholdSupplyAreas(preset, plan));
        } else if (confirmation === "copy" && baselineMatches) {
            const copied = { ...plans.baseline, name: plan.name, locked: false };
            replaceDraft(access.areasUnlocked ? copied : preserveHouseholdSupplyAreas(copied, plan));
        } else if (confirmation === "apply" && canApply && await onChange({ type: "apply", id: selected })) {
            setPlanNotice(saved.name + "을 계산에 적용했습니다.");
        }
        setConfirmation(null);
    };

    return (
        <section id="household-allocation-settings" hidden={!visible} className="scroll-mt-16 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 sm:p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-semibold">평형별 배정</h2>
                <p className="text-sm text-slate-600">계산 적용 중 <strong>{activePlan.name}</strong> · {number.format(current.total)}세대
                    {!activeMatchesTargets ? " · 기존 계산 유지 중" : !activeMatchesSaved && " · 저장본과 다름"}</p>
            </div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-slate-700 tabular-nums">
                    <strong className="text-slate-900">사업 정원 {format(targets.supply)}세대</strong>
                    <span>1차 {format(targets.first)}</span>
                    <span>2차 {format(targets.second)}</span>
                    <span>공공임대 {format(targets.rental)}</span>
                </div>
                <Dialog open={showTargets} onOpenChange={setShowTargets}>
                    <DialogTrigger asChild>
                        <Button type="button" variant="outline" size="sm" disabled={isSaving}>사업 정원 변경</Button>
                    </DialogTrigger>
                    {showTargets && (
                        <HouseholdTargetsDialog targets={targets} canManage={canManage} isSaving={isSaving}
                            error={error} onUnlock={onUnlock}
                            onSave={(next) => onChange({ type: "targets", targets: next })}
                            onReview={() => {
                                setSelected("baseline");
                                setAccess((previous) => ({ ...previous, baselineUnlocked: false, areasUnlocked: false }));
                                setShowTargets(false);
                            }}
                        />
                    )}
                </Dialog>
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
                if (id) setSelected(id);
            }}>
                <Tabs.List aria-label="세대 배분안" className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                    {ids.map((id) => (
                        <Tabs.Trigger key={id} value={id}
                            className="min-h-11 min-w-0 rounded-md px-2 py-2 text-center text-sm font-semibold text-slate-700 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700 data-[state=active]:bg-slate-800 data-[state=active]:text-white">
                            <span className="block truncate" title={plans[id].name}>{plans[id].name}</span>
                            {!match(plans[id]) && <span className="block text-xs">정원 검토 필요</span>}
                            {((canManage && (drafts[id] || countEdits[id])) || id === activeId) && (
                                <span className="block text-xs">{canManage && (drafts[id] || countEdits[id]) ? "미저장" : "계산 적용 중"}</span>
                            )}
                        </Tabs.Trigger>
                    ))}
                </Tabs.List>
                <Tabs.Content value={selected} className="mt-4 space-y-4">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-slate-50 px-3 py-2 text-sm tabular-nums">
                        <strong>공급 {format(totals.supply)} / {format(targets.supply)}</strong>
                        <span>1차 {format(totals.first)} / {format(targets.first)}</span>
                        <span>2차 {format(totals.second)} / {format(targets.second)}</span>
                        <span>공공임대 {format(totals.rental)} / {format(targets.rental)}</span>
                        <span>일반분양 {format(totals.general)} / {format(generalTarget)}세대</span>
                    </div>
                    {!planMatches && (
                        <div className="space-y-1 text-sm text-amber-800" role="status">
                            <p>{isBaseline ? "기준안의 평형별 배정을 사업 정원에 맞춰 주세요." : "사업 정원에 맞춰 평형별 배정을 조정한 뒤 저장할 수 있습니다."}</p>
                            {isBaseline && targetGaps.length > 0 && (
                                <ul className="list-disc pl-5">
                                    {targetGaps.map(({ field, difference }) => (
                                        <li key={field}>{householdLabels[field]} {format(Math.abs(difference))}세대 {difference > 0 ? "추가" : "감소"}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                    {selected !== "baseline" && !baselineMatches && <p className="text-sm text-amber-800">먼저 기준안의 배정을 확정 정원에 맞춰 저장해 주세요.</p>}
                    <div className="flex flex-wrap items-center gap-2">
                        {isBaseline && locked && <span className="inline-flex items-center gap-1 text-sm text-slate-600"><Lock className="size-4" aria-hidden />기준안 잠김</span>}
                        {!isBaseline && canEdit && (
                            <Input value={plan.name} maxLength={30} aria-label="배분안 이름" className="w-40"
                                onChange={(event) => edit({ ...plan, name: event.target.value })} />
                        )}
                        {canManage && (
                            <Button type="button" variant="outline" size="sm" disabled={hasDraft || isSaving}
                                onClick={async () => {
                                    if (isBaseline) {
                                        setAccess({ ...access, baselineUnlocked: locked, areasUnlocked: false });
                                    } else if (await onChange({ type: "lock", id: selected, locked: !locked })) {
                                        setPlanNotice(locked ? "잠금을 해제했습니다." : "배분안을 잠갔습니다.");
                                    }
                                }}>
                                {locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
                                {isBaseline ? (locked ? "기준안 잠금 해제" : "기준안 잠그기") : (locked ? "잠금 해제" : "잠그기")}
                            </Button>
                        )}
                        {canEdit && (
                            <Button type="button" variant="outline" size="sm" aria-pressed={access.areasUnlocked}
                                onClick={() => setAccess({ ...access, areasUnlocked: !access.areasUnlocked })}>
                                {access.areasUnlocked ? <LockOpen aria-hidden /> : <Lock aria-hidden />}
                                {access.areasUnlocked ? "공급면적 잠그기" : "공급면적 잠금 해제"}
                            </Button>
                        )}
                        {unlocked && (
                            <Dialog open={showAllocation} onOpenChange={setShowAllocation}>
                                <DialogTrigger asChild><Button type="button" variant="outline" size="sm" disabled={isSaving}>빠른 배정 도구</Button></DialogTrigger>
                                {showAllocation && <HouseholdAdjustmentDialog
                                    plan={{ ...plan, locked: false }}
                                    targets={targets}
                                    initialEdits={inlineEdits ?? emptyRowEdits}
                                    canManage={canManage}
                                    onUnlock={onUnlock}
                                    onReview={(next) => {
                                        replaceDraft(next);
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
                                    <th scope="col" className="whitespace-nowrap px-3 py-2 text-center">
                                        <span className="inline-flex items-center gap-1">
                                            공급면적(평)
                                            {!access.areasUnlocked && <Lock className="size-3" aria-label="잠김" />}
                                        </span>
                                    </th>
                                    {["공급 세대수", "1차 조합원", "2차 조합원", "공공임대", ...(showGeneral ? ["일반분양"] : [])].map((label) =>
                                        <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 text-center">{label}</th>)}
                                    <th scope="col" className={calculated}>조합원 소계</th>
                                    <th scope="col" className={calculated}>배정 상태</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row) => {
                                    const type = units.get(row.id);
                                    const balance = householdRowBalance(row);
                                    return (
                                        <tr key={row.id} className="border-b border-slate-200">
                                            <th scope="row" className={sticky}>{row.name}</th>
                                            <td className="p-2">{type && renderArea(type)}</td>
                                            <td className="p-2">{renderCount(row, "supply")}</td>
                                            <td className="p-2">{renderCount(row, "first")}</td>
                                            <td className="p-2">{renderCount(row, "second")}</td>
                                            <td className="p-2">{renderCount(row, "rental")}</td>
                                            {showGeneral && <td className="p-2">{renderCount(row, "general")}</td>}
                                            <td className={calculated}>{row.rentalOnly ? "—" : format(row.first + row.second)}</td>
                                            <td className={calculated}>{balance === 0 ? "일치" : (
                                                <span className="whitespace-nowrap text-amber-800">{describeHouseholdBalance(balance)}</span>
                                            )}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot className="bg-slate-50 font-semibold">
                                <tr>
                                    <th scope="row" className={sticky}>합계</th>
                                    <td>—</td>
                                    <td>{format(totals.supply)}</td>
                                    <td>{format(totals.first)}</td>
                                    <td>{format(totals.second)}</td>
                                    <td>{format(totals.rental)}</td>
                                    {showGeneral && <td>{format(totals.general)}</td>}
                                    <td className={calculated}>{format(totals.first + totals.second)}</td>
                                    <td className={calculated}>배정 {format(totals.first + totals.second + totals.rental + totals.general)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    {plan.usePresetPrices && <p className="text-sm text-slate-600">계산에 적용하면 제공 배분표의 평당가도 반영됩니다.</p>}
                    {canManage && (
                        <div className="flex flex-wrap items-center gap-2">
                            {hasDraft && (
                                <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => {
                                    clearCountEdits();
                                    setDraft();
                                }}>변경 취소</Button>
                            )}
                            <Button type="button" variant="outline" size="sm" disabled={!hasDraft || !canEdit || !planMatches || !plan.name.trim()}
                                onClick={async () => {
                                    const next = inlineEdits
                                        ? buildHouseholdPlan({ ...plan, locked: false }, targets, Object.fromEntries(rows.map((row) => [row.id, row])))
                                        : plan;
                                    if (next && await onChange({ type: "save", id: selected, plan: next, baselineUnlocked: access.baselineUnlocked })) {
                                        clearCountEdits();
                                        setDraft();
                                        setAccess((previous) => ({ ...previous, baselineUnlocked: false, areasUnlocked: false }));
                                        setPlanNotice(isBaseline ? "기준안을 저장하고 다시 잠갔습니다." : plan.name.trim() + "을 저장했습니다.");
                                    }
                                }}>저장</Button>
                            <Button type="button" size="sm" disabled={!canApply} onClick={() => setConfirmation("apply")}>계산에 적용</Button>
                            <span className="text-sm text-slate-600" role="status">{isSaving ? "서버에 저장 중입니다." : hasDraft ? "저장 후 계산에 적용할 수 있습니다." : notice?.id === selected ? notice.text : ""}</span>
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
                                        <dt>전체 세대</dt><dd>{number.format(current.total)} → {format(totals.supply)}</dd>
                                        <dt>조합원</dt><dd>{number.format(current.first + current.second)} → {number.format(totals.first + totals.second)}</dd>
                                        <dt>공공임대</dt><dd>{number.format(current.rental)} → {number.format(totals.rental)}</dd>
                                        {(current.general > 0 || totals.general > 0) && (
                                            <><dt>일반분양</dt><dd>{number.format(current.general)} → {number.format(totals.general)}</dd></>
                                        )}
                                    </dl>
                                )}
                                {(confirmation === "preset" || (confirmation === "apply" && saved.usePresetPrices)) && (
                                    <p>기준 평당가 1차 {number.format(pricing.rate / 10000)}만원 · 2차 {number.format(pricing.secondRate / 10000)}만원 · 공공임대 건축비 1,300만원/평 (토지비 제외)</p>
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
