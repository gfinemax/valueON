"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { HouseholdAdminPinForm } from "@/components/unit-mix/household-admin-pin-dialog";
import {
    describeHouseholdBalance, formatHouseholds as format, HouseholdAdjustmentActions, householdLabels as labels,
} from "@/components/unit-mix/household-adjustment-actions";
import { buildHouseholdPlan, generalHouseholdTarget, getHouseholdRows, householdRowBalance, sumHouseholdRows } from "@/lib/household-allocation";
import type { HouseholdCounts, HouseholdRow } from "@/lib/household-allocation";
import type { HouseholdScenario, HouseholdTargets } from "@/types";

const fixedFields = ["first", "second", "rental", "general"] as const;
const fields = ["supply", ...fixedFields] as const;
const parse = (value: string) => value === "" ? Number.NaN : Number(value);
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const stickyCell = "sticky left-0 z-10 bg-inherit px-3 py-2 text-left";
const totalLabel = "사업 전체 세대수";

export function HouseholdAdjustmentDialog({ plan, targets, canManage, onUnlock, onReview }: {
    plan: HouseholdScenario;
    targets: HouseholdTargets;
    canManage: boolean;
    onUnlock: (pin: string) => Promise<string | null>;
    onReview: (plan: HouseholdScenario) => void;
}) {
    return (
        <DialogContent className={`max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg ${canManage ? "max-w-5xl" : "max-w-sm"}`}>
            {!canManage && <HouseholdAdminPinForm onUnlock={onUnlock} />}
            <div className={canManage ? "grid gap-4" : "hidden"}>
                {canManage && (
                    <DialogHeader>
                        <DialogTitle>2단계 · 평형별 배정 · {plan.name}</DialogTitle>
                        <DialogDescription>1단계에서 확정한 정원에 맞춰 평형별 공급과 배정을 조정합니다.</DialogDescription>
                    </DialogHeader>
                )}
                <AllocationGrid plan={plan} targets={targets} canManage={canManage} onReview={onReview} />
            </div>
        </DialogContent>
    );
}

function AllocationGrid({ plan, targets, canManage, onReview }: {
    plan: HouseholdScenario;
    targets: HouseholdTargets;
    canManage: boolean;
    onReview: (plan: HouseholdScenario) => void;
}) {
    const original = getHouseholdRows(plan);
    const fixed = { ...targets, general: generalHouseholdTarget(targets) };
    const [edits, setEdits] = useState<Record<string, Partial<Record<keyof HouseholdCounts, string>>>>({});
    const rows = original.map((row) => ({
        ...row,
        ...Object.fromEntries(Object.entries(edits[row.id] ?? {}).map(([field, value]) => [field, parse(value)])),
    }));
    const totals = sumHouseholdRows(rows);
    const supplyDifference = targets.supply - totals.supply;
    const balance = householdRowBalance(totals);
    const next = canManage ? buildHouseholdPlan(plan, targets, Object.fromEntries(rows.map((row) => [row.id, row]))) : null;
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
                <dl className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                    <dt className="text-xs text-slate-600">{totalLabel} · 공급 / 확정</dt>
                    <dd className="font-semibold tabular-nums">{format(totals.supply)} / {format(targets.supply)}세대</dd>
                </dl>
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

            {canManage && (
                <>
                    <div role="status" className={next ? "text-sm font-semibold text-emerald-800" : "text-sm font-semibold text-amber-900"}>
                        {next ? `확정 정원과 일치 · ${format(targets.supply)}세대` : "확정 정원에 맞춰 공급과 배정을 조정해 주세요."}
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
                                            {row.rentalOnly && field !== "supply" && field !== "rental" ? "—" : (
                                                <Input type="number" min={0} step={1} aria-label={row.name + " " + labels[field]}
                                                    aria-invalid={!validCount(row[field])} value={edits[row.id]?.[field] ?? row[field]}
                                                    className="mx-auto h-8 w-20 text-center tabular-nums"
                                                    onChange={(event) => {
                                                        const value = event.target.value;
                                                        setEdits((previous) => ({ ...previous, [row.id]: { ...previous[row.id], [field]: value } }));
                                                    }} />
                                            )}
                                        </td>
                                    ))}
                                    <td className="min-w-28 whitespace-nowrap px-3 py-2">
                                        {remaining === 0 ? "평형 일치" : (
                                            <span className="font-medium text-amber-800">
                                                {describeHouseholdBalance(remaining)}
                                            </span>
                                        )}
                                        {validCount(remaining) && remaining > 0 && !row.rentalOnly && (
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

            <div role="status" className="space-y-1 text-sm">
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
                <DialogClose asChild><Button type="button" variant="outline">취소</Button></DialogClose>
                <Button type="submit" disabled={!next}>배분안에 반영</Button>
            </DialogFooter>
        </form>
    );
}
