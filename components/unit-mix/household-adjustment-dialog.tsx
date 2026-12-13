"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { buildHouseholdPlan, getHouseholdRows, householdRowBalance, sumHouseholdRows } from "@/lib/household-allocation";
import type { HouseholdCounts } from "@/lib/household-allocation";
import type { HouseholdScenario, HouseholdScenarioId } from "@/types";

interface PlanChoice {
    id: HouseholdScenarioId;
    plan: HouseholdScenario;
}

const fixedFields = ["first", "second", "rental"] as const;
const fields = ["supply", ...fixedFields, "general"] as const;
const labels: Record<keyof HouseholdCounts, string> = {
    supply: "공급 세대수",
    first: "1차 조합원",
    second: "2차 조합원",
    rental: "공공임대",
    general: "일반분양",
};
const countFormat = new Intl.NumberFormat("ko-KR");
const format = (count: number) => Number.isFinite(count) ? countFormat.format(count) : "—";
const parse = (value: string) => value === "" ? Number.NaN : Number(value);
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const stickyCell = "sticky left-0 z-10 bg-inherit px-3 py-2 text-left";

export function HouseholdAdjustmentDialog({ choices, initialId, onReview }: {
    choices: PlanChoice[];
    initialId: HouseholdScenarioId;
    onReview: (id: HouseholdScenarioId, plan?: HouseholdScenario) => void;
}) {
    const [id, setId] = useState(initialId);
    const choice = choices.find((item) => item.id === id) ?? choices[0];

    return (
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-lg">
            <DialogHeader>
                <DialogTitle>세대수 조정</DialogTitle>
                <DialogDescription>사업 전체와 주택형별 공급량을 정하고, 세대별 배정을 맞춥니다.</DialogDescription>
            </DialogHeader>
            <label className="grid max-w-64 gap-1 text-sm font-medium">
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
            {choice.plan.locked ? (
                <>
                    <p className="text-sm text-muted-foreground">이 배분안은 잠겨 있습니다. 세대 배분 설정에서 잠금을 해제하면 조정할 수 있습니다.</p>
                    <DialogFooter>
                        <DialogClose asChild><Button type="button" variant="outline">닫기</Button></DialogClose>
                        <Button type="button" onClick={() => onReview(choice.id)}>세대 배분 설정 열기</Button>
                    </DialogFooter>
                </>
            ) : (
                <AllocationGrid key={choice.id} plan={choice.plan} onReview={(plan) => onReview(choice.id, plan)} />
            )}
        </DialogContent>
    );
}

function AllocationGrid({ plan, onReview }: { plan: HouseholdScenario; onReview: (plan: HouseholdScenario) => void }) {
    const original = getHouseholdRows(plan);
    const fixed = sumHouseholdRows(original);
    const [targetText, setTargetText] = useState(() => String(fixed.supply));
    const [edits, setEdits] = useState<Record<string, Partial<Record<keyof HouseholdCounts, string>>>>({});
    const rows = original.map((row) => ({
        ...row,
        ...Object.fromEntries(Object.entries(edits[row.id] ?? {}).map(([field, value]) => [field, parse(value)])),
    }));
    const target = parse(targetText);
    const totals = sumHouseholdRows(rows);
    const supplyDifference = target - totals.supply;
    const balance = householdRowBalance(totals);
    const fixedTotal = fixed.first + fixed.second + fixed.rental;
    const next = buildHouseholdPlan(plan, target, Object.fromEntries(rows.map((row) => [row.id, row])));
    const missingPrice = next?.unitAllocations.some((row) => row.count > 0 && row.tier === "General" && row.targetPricePerPyung === 0
        && next.unitTypes.some((type) => type.id === row.unitTypeId && type.category === "APARTMENT"));
    const mismatchedRows = rows.filter((row) => householdRowBalance(row) !== 0).length;
    const hasInvalidCounts = rows.some((row) => fields.some((field) => !validCount(row[field])));

    return (
        <form className="grid min-w-0 gap-4" noValidate onSubmit={(event) => {
            event.preventDefault();
            if (next) onReview(next);
        }}>
            <div className="flex flex-wrap items-end gap-3">
                <label className="grid gap-1 text-sm font-semibold">
                    사업 전체 세대수
                    <Input className="w-32 text-center tabular-nums" type="number" min={Math.max(1, fixedTotal)} step={1}
                        value={targetText} aria-invalid={!validCount(target) || target < Math.max(1, fixedTotal)}
                        onChange={(event) => setTargetText(event.target.value)} />
                </label>
                {fixedFields.map((field) => (
                    <dl key={field} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                        <dt className="text-xs text-slate-600">{labels[field]} 고정</dt>
                        <dd className="font-semibold tabular-nums">{format(fixed[field])}세대</dd>
                    </dl>
                ))}
            </div>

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
                                        {remaining === 0 ? "완료" : (
                                            <span className="font-medium text-amber-800">
                                                {!Number.isFinite(remaining) ? "입력 확인" :
                                                    remaining > 0 ? format(remaining) + "세대 미배정" : format(-remaining) + "세대 초과"}
                                            </span>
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
                {next && <p className="text-emerald-700">총 {format(target)}세대의 공급과 배정이 모두 일치합니다.</p>}
                {missingPrice && <p className="text-amber-800">단가가 0원인 일반분양이 있습니다. 계산 적용 후 수입 상세에서 기본 평당 단가를 입력할 수 있습니다.</p>}
            </div>
            <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">취소</Button></DialogClose>
                <Button type="submit" disabled={!next}>배분안에 반영</Button>
            </DialogFooter>
        </form>
    );
}
