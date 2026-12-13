"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { HouseholdAdminPinForm } from "@/components/unit-mix/household-admin-pin-dialog";
import {
    describeHouseholdBalance, formatHouseholds as format, HouseholdAdjustmentActions, householdLabels as labels,
} from "@/components/unit-mix/household-adjustment-actions";
import { buildHouseholdPlan, fixedHouseholdGroups, getHouseholdRows, householdRowBalance, sumHouseholdRows } from "@/lib/household-allocation";
import type { HouseholdCounts, HouseholdRow } from "@/lib/household-allocation";
import type { HouseholdScenario, HouseholdScenarioId } from "@/types";

interface PlanChoice {
    id: HouseholdScenarioId;
    plan: HouseholdScenario;
}

const fixedFields = fixedHouseholdGroups;
const fields = ["supply", ...fixedFields, "general"] as const;
const parse = (value: string) => value === "" ? Number.NaN : Number(value);
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const stickyCell = "sticky left-0 z-10 bg-inherit px-3 py-2 text-left";
const totalLabel = "사업 전체 세대수";

export function HouseholdAdjustmentDialog({ choices, initialId, canManage, onUnlock, onReview }: {
    choices: PlanChoice[];
    initialId: HouseholdScenarioId;
    canManage: boolean;
    onUnlock: (pin: string) => Promise<string | null>;
    onReview: (id: HouseholdScenarioId, plan?: HouseholdScenario) => void;
}) {
    const [id, setId] = useState(initialId);
    const [pinTarget, setPinTarget] = useState<string | null>(null);
    const [editTarget, setEditTarget] = useState<string | null>(null);
    const choice = choices.find((item) => item.id === id) ?? choices[0];
    const editable = editTarget !== null && canManage && !choice.plan.locked;
    const requestEdit = (field = totalLabel) => {
        if (editTarget !== null && canManage && choice.plan.locked) {
            onReview(choice.id);
            return;
        }
        setPinTarget(field);
    };

    return (
        <DialogContent className={`max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg ${pinTarget ? "max-w-sm" : "max-w-5xl"}`}>
            {pinTarget && (
                <HouseholdAdminPinForm onCancel={() => setPinTarget(null)} onUnlock={async (pin) => {
                    const error = await onUnlock(pin);
                    if (error) return error;
                    setEditTarget(pinTarget);
                    setPinTarget(null);
                    if (choice.plan.locked) onReview(choice.id);
                    return null;
                }} />
            )}
            <div className={pinTarget ? "hidden" : "grid gap-4"}>
                {!pinTarget && (
                    <DialogHeader>
                        <DialogTitle>세대수 조정</DialogTitle>
                        <DialogDescription>
                            {editable ? "사업 전체와 주택형별 공급량을 정하고, 세대별 배정을 맞춥니다."
                                : "세대 배정 현황을 확인할 수 있습니다. 수정하려면 관리자 PIN을 입력해 주세요."}
                        </DialogDescription>
                    </DialogHeader>
                )}
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <label className="grid w-full max-w-64 gap-1 text-sm font-medium">
                        배분안
                        <select value={choice.id} className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                            onChange={(event) => {
                                const next = choices.find((item) => item.id === event.target.value);
                                if (next) setId(next.id);
                            }}>
                            {choices.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.plan.name}{item.plan.locked ? " (잠김)" : ""}
                                </option>
                            ))}
                        </select>
                    </label>
                    {!editable && <Button type="button" onClick={() => requestEdit()}>수정하기</Button>}
                </div>
                {choice.plan.locked && (
                    <p className="text-sm text-muted-foreground">잠긴 배분안입니다. 관리자 인증 후 세대 배분 설정에서 잠금을 해제할 수 있습니다.</p>
                )}
                <AllocationGrid key={choice.id} plan={choice.plan} editable={editable && !pinTarget}
                    focusField={editTarget} onRequestEdit={requestEdit} onReview={(plan) => onReview(choice.id, plan)} />
            </div>
        </DialogContent>
    );
}

function NumberPreview({ label, value, className, onEdit }: {
    label: string;
    value: number;
    className: string;
    onEdit: (field: string) => void;
}) {
    return (
        <Button type="button" variant="ghost" className={className + " tabular-nums"}
            aria-label={label + " " + format(value) + "세대 수정"} title="관리자 PIN 확인 후 수정"
            onClick={() => onEdit(label)}>
            {format(value)}
        </Button>
    );
}

function AllocationGrid({ plan, editable, focusField, onRequestEdit, onReview }: {
    plan: HouseholdScenario;
    editable: boolean;
    focusField: string | null;
    onRequestEdit: (field: string) => void;
    onReview: (plan: HouseholdScenario) => void;
}) {
    const original = getHouseholdRows(plan);
    const fixed = sumHouseholdRows(original);
    const [targetText, setTargetText] = useState<string | null>(null);
    const [edits, setEdits] = useState<Record<string, Partial<Record<keyof HouseholdCounts, string>>>>({});
    const rows = original.map((row) => ({
        ...row,
        ...Object.fromEntries(Object.entries(edits[row.id] ?? {}).map(([field, value]) => [field, parse(value)])),
    }));
    const totals = sumHouseholdRows(rows);
    const target = targetText === null ? totals.supply : parse(targetText);
    const supplyDifference = target - totals.supply;
    const balance = householdRowBalance(totals);
    const fixedTotal = fixed.first + fixed.second + fixed.rental;
    const next = editable ? buildHouseholdPlan(plan, target, Object.fromEntries(rows.map((row) => [row.id, row]))) : null;
    const missingPrice = next?.unitAllocations.some((row) => row.count > 0 && row.tier === "General" && row.targetPricePerPyung === 0
        && next.unitTypes.some((type) => type.id === row.unitTypeId && type.category === "APARTMENT"));
    const mismatchedRows = rows.filter((row) => householdRowBalance(row) !== 0).length;
    const hasInvalidCounts = rows.some((row) => fields.some((field) => !validCount(row[field])));
    const updateRows = (updated: HouseholdRow[]) => {
        setEdits((previous) => {
            const nextEdits = { ...previous };
            for (const row of updated) {
                const before = rows.find((item) => item.id === row.id);
                const values = { ...nextEdits[row.id] };
                for (const field of fields) {
                    if (!Object.is(before?.[field], row[field])) values[field] = String(row[field]);
                }
                nextEdits[row.id] = values;
            }
            return nextEdits;
        });
    };

    return (
        <form className="grid min-w-0 gap-4" noValidate onSubmit={(event) => {
            event.preventDefault();
            if (next) onReview(next);
        }}>
            <div className="flex flex-wrap items-end gap-3">
                <div className="grid gap-1">
                    {editable ? (
                        <label className="grid gap-1 text-sm font-semibold">
                            {totalLabel}
                            <Input className="w-32 text-center tabular-nums" type="number" min={Math.max(1, fixedTotal)} step={1}
                                value={targetText ?? (Number.isFinite(target) ? target : "")}
                                autoFocus={focusField === totalLabel}
                                aria-invalid={!validCount(target) || target < Math.max(1, fixedTotal)}
                                onChange={(event) => setTargetText(event.target.value)} />
                        </label>
                    ) : (
                        <div className="grid gap-1 text-sm font-semibold">
                            <span>{totalLabel}</span>
                            <NumberPreview label={totalLabel} value={target} className="w-32 border border-slate-200 bg-slate-50" onEdit={onRequestEdit} />
                        </div>
                    )}
                    {editable && (targetText === null ? (
                        <span className="text-xs text-muted-foreground">평형별 공급 합계 자동 반영</span>
                    ) : (
                        <Button type="button" variant="link" size="xs" className="h-auto justify-start px-0" onClick={() => setTargetText(null)}>
                            공급 합계 사용
                        </Button>
                    ))}
                </div>
                <div className="flex flex-wrap gap-2" aria-label="그룹별 고정 정원">
                    {fixedFields.map((field) => {
                        const difference = totals[field] - fixed[field];
                        return (
                            <dl key={field} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                                <dt className="text-xs text-slate-600">{labels[field]} 배정 / 고정</dt>
                                <dd className="font-semibold tabular-nums">
                                    {format(totals[field])} / {format(fixed[field])}세대
                                    {Number.isFinite(difference) && difference !== 0 && (
                                        <span className="ml-1 text-amber-800">({difference > 0 ? "+" : "−"}{format(Math.abs(difference))})</span>
                                    )}
                                </dd>
                            </dl>
                        );
                    })}
                </div>
            </div>

            {editable && (
                <>
                    <div role="status" className={next ? "text-sm font-semibold text-emerald-800" : "text-sm font-semibold text-amber-900"}>
                        {next ? `전체 배정 일치 · ${format(target)}세대` : "전체 확인 필요 · 아래 배정 상태와 고정 정원을 확인해 주세요."}
                    </div>
                    <HouseholdAdjustmentActions rows={rows} original={original} fixed={fixed} totals={totals} onUpdate={updateRows} />
                </>
            )}

            <div className="max-h-[min(48dvh,32rem)] overflow-auto rounded-lg border border-slate-200"
                tabIndex={0} role="region" aria-label="주택형별 전체 세대 배정표">
                <table className="w-full min-w-max text-center text-sm tabular-nums">
                    <caption className="sr-only">주택형별 공급과 조합원·공공임대·일반분양 배정</caption>
                    <thead className="sticky top-0 z-20 bg-slate-100 text-slate-800">
                        <tr>
                            <th scope="col" className={stickyCell}>주택형</th>
                            {fields.map((field) => <th key={field} scope="col" className="whitespace-nowrap px-3 py-2">{labels[field]}</th>)}
                            <th scope="col" className="whitespace-nowrap px-3 py-2">배정 상태</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => {
                            const remaining = householdRowBalance(row);
                            return (
                                <tr key={row.id} className="border-t border-slate-200 bg-white">
                                    <th scope="row" className={stickyCell}>{row.name}</th>
                                    {fields.map((field) => (
                                        <td key={field} className="px-2 py-1.5">
                                            {row.rentalOnly && field !== "supply" && field !== "rental" ? "—" : editable ? (
                                                <Input type="number" min={0} step={1} aria-label={row.name + " " + labels[field]}
                                                    autoFocus={focusField === row.name + " " + labels[field]}
                                                    aria-invalid={!validCount(row[field])} value={edits[row.id]?.[field] ?? row[field]}
                                                    className="mx-auto h-8 w-20 text-center tabular-nums"
                                                    onChange={(event) => {
                                                        const value = event.target.value;
                                                        setEdits((previous) => ({ ...previous, [row.id]: { ...previous[row.id], [field]: value } }));
                                                    }} />
                                            ) : (
                                                <NumberPreview label={row.name + " " + labels[field]} value={row[field]}
                                                    className="mx-auto h-8 w-20" onEdit={onRequestEdit} />
                                            )}
                                        </td>
                                    ))}
                                    <td className="min-w-28 whitespace-nowrap px-3 py-2">
                                        {remaining === 0 ? "평형 일치" : (
                                            <span className="font-medium text-amber-800">
                                                {describeHouseholdBalance(remaining)}
                                            </span>
                                        )}
                                        {editable && validCount(remaining) && remaining > 0 && !row.rentalOnly && (
                                            <Button type="button" variant="link" size="xs" className="mx-auto block px-0"
                                                aria-label={row.name + " 미배정분 일반분양으로 배정"}
                                                onClick={() => updateRows([{ ...row, general: row.general + remaining }])}>
                                                일반분양 +{format(remaining)}
                                            </Button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                    <tfoot className="sticky bottom-0 z-20 border-t border-slate-200 bg-slate-100 font-semibold">
                        <tr>
                            <th scope="row" className={stickyCell}>합계</th>
                            {fields.map((field) => <td key={field} className="px-3 py-2">{format(totals[field])}</td>)}
                            <td className="whitespace-nowrap px-3 py-2">배정 {format(totals.supply - balance)}세대</td>
                        </tr>
                    </tfoot>
                </table>
            </div>

            <div hidden={!editable} role="status" className="space-y-1 text-sm">
                {(!validCount(target) || target === 0) && <p className="text-destructive">사업 전체 세대수는 1 이상의 정수로 입력해 주세요.</p>}
                {validCount(target) && target < fixedTotal && (
                    <p className="text-destructive">고정 배정 합계가 {format(fixedTotal)}세대입니다. 전체 세대수는 이보다 작을 수 없습니다.</p>
                )}
                {Number.isFinite(supplyDifference) && supplyDifference !== 0 && (
                    <p className="text-amber-800">평형별 공급 세대수를 합계 {format(Math.abs(supplyDifference))}세대 {supplyDifference > 0 ? "늘려" : "줄여"} 주세요.</p>
                )}
                {fixedFields.map((field) => {
                    const difference = totals[field] - fixed[field];
                    return Number.isFinite(difference) && difference !== 0 && (
                        <p key={field} className="text-amber-800">
                            {labels[field]} {format(totals[field])} / {format(fixed[field])}세대 · 다른 평형에서 {format(Math.abs(difference))}세대를 {difference > 0 ? "줄여" : "늘려"} 주세요.
                        </p>
                    );
                })}
                {hasInvalidCounts && <p className="text-destructive">평형별 세대수는 0 이상의 정수로 입력해 주세요.</p>}
                {mismatchedRows > 0 && !hasInvalidCounts && (
                    <p className="text-amber-800">배정 상태를 확인해 {format(mismatchedRows)}개 평형의 공급과 배정을 맞춰 주세요.</p>
                )}
                {missingPrice && <p className="text-amber-800">단가가 0원인 일반분양이 있습니다. 계산 적용 후 수입 상세에서 기본 평당 단가를 입력할 수 있습니다.</p>}
            </div>
            <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">{editable ? "취소" : "닫기"}</Button></DialogClose>
                {editable && <Button type="submit" disabled={!next}>배분안에 반영</Button>}
            </DialogFooter>
        </form>
    );
}
