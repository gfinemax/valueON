"use client";

import { useState } from "react";
import { ArrowRightLeft, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    changeHouseholdSupply, fixedHouseholdGroups, householdGroups, householdRowBalance,
    moveHouseholdAllocation, suggestGeneralAllocation,
} from "@/lib/household-allocation";
import type { HouseholdCounts, HouseholdGroup, HouseholdRow } from "@/lib/household-allocation";

export const householdLabels: Record<keyof HouseholdCounts, string> = {
    supply: "공급 세대수",
    first: "1차 조합원",
    second: "2차 조합원",
    rental: "공공임대",
    general: "일반분양",
};
const countFormat = new Intl.NumberFormat("ko-KR");
export const formatHouseholds = (count: number) => Number.isFinite(count) ? countFormat.format(count) : "—";

type Reconciliation = { id: string; group: HouseholdGroup; count: number };
type QuickAction = { kind: "supply" } | { kind: "transfer"; reconciliation?: Reconciliation };
const selectClass = "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const labelClass = "grid gap-1 text-sm font-medium";

export function describeHouseholdBalance(remaining: number) {
    if (!Number.isFinite(remaining)) return "입력 확인";
    if (remaining === 0) return "일치";
    return `${formatHouseholds(Math.abs(remaining))}세대 ${remaining > 0 ? "미배정" : "초과"}`;
}

export function HouseholdAdjustmentActions({ rows, original, fixed, totals, onUpdate }: {
    rows: HouseholdRow[];
    original: HouseholdRow[];
    fixed: HouseholdCounts;
    totals: HouseholdCounts;
    onUpdate: (rows: HouseholdRow[]) => void;
}) {
    const [action, setAction] = useState<QuickAction | null>(null);
    const baseline = new Map(original.map((row) => [row.id, row]));
    const suggestions = rows.flatMap((row) => {
        const before = baseline.get(row.id);
        if (!before) return [];
        const revised = suggestGeneralAllocation(before, row, fixed, totals);
        return revised ? [{ row, revised }] : [];
    });
    const reconciliations = rows.flatMap((row) => fixedHouseholdGroups.flatMap((group) => {
        const before = baseline.get(row.id);
        if (!before) return [];
        const count = Math.min(totals[group] - fixed[group], row[group] - before[group]);
        const sourceExists = rows.some((source) => source.id !== row.id && source[group] > 0
            && (!source.rentalOnly || group === "rental"));
        return Number.isSafeInteger(count) && count > 0 && sourceExists ? [{ row, group, count }] : [];
    }));
    const selected = action?.kind === "transfer" ? action.reconciliation : undefined;
    const currentReconciliation = selected ? reconciliations.find(({ row, group }) => row.id === selected.id && group === selected.group) : undefined;
    const transferOpen = action?.kind === "transfer" && (!selected || !!currentReconciliation);
    const finish = (updated: HouseholdRow[]) => {
        onUpdate(updated);
        setAction(null);
    };

    return (
        <div className="grid gap-3">
            <div className="flex flex-wrap gap-2" aria-label="빠른 세대수 조정" role="group">
                <Button type="button" variant={action?.kind === "supply" ? "secondary" : "outline"} size="sm"
                    aria-expanded={action?.kind === "supply"} onClick={() => setAction(action?.kind === "supply" ? null : { kind: "supply" })}>
                    <SlidersHorizontal aria-hidden />공급 늘리기·줄이기
                </Button>
                <Button type="button" variant={transferOpen ? "secondary" : "outline"} size="sm"
                    aria-expanded={transferOpen} onClick={() => setAction(transferOpen ? null : { kind: "transfer" })}>
                    <ArrowRightLeft aria-hidden />배정 옮기기
                </Button>
            </div>

            {suggestions.map(({ row, revised }) => (
                <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <div className="space-y-1 text-sm text-amber-950">
                        <p className="font-semibold">{row.name} 공급 증가분을 일반분양으로 배정할 수 있습니다.</p>
                        <p>{householdGroups.filter((group) => row[group] !== revised[group]).map((group) =>
                            `${householdLabels[group]} ${formatHouseholds(row[group])} → ${formatHouseholds(revised[group])}세대`).join(" · ")}</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={() => finish([revised])}>
                        일반분양 {formatHouseholds(revised.general - row.general)}세대로 변경
                    </Button>
                </div>
            ))}
            {reconciliations.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground">입력한 배정을 유지하려면</span>
                    {reconciliations.map(({ row, group, count }) => (
                        <Button key={row.id + group} type="button" variant="outline" size="sm"
                            aria-label={row.name + " " + householdLabels[group] + " 다른 평형에서 가져오기"}
                            onClick={() => setAction({ kind: "transfer", reconciliation: { id: row.id, group, count } })}>
                            {row.name} {householdLabels[group]} 가져오기
                        </Button>
                    ))}
                </div>
            )}
            {action?.kind === "supply" && <SupplyAdjustment rows={rows} totals={totals} fixed={fixed} onUpdate={finish} onCancel={() => setAction(null)} />}
            {transferOpen && (
                <AllocationTransfer key={currentReconciliation ? currentReconciliation.row.id + currentReconciliation.group : "transfer"}
                    rows={rows}
                    reconciliation={currentReconciliation ? { id: currentReconciliation.row.id, group: currentReconciliation.group, count: currentReconciliation.count } : undefined}
                    onUpdate={finish} onCancel={() => setAction(null)} />
            )}
        </div>
    );
}

function SupplyAdjustment({ rows, totals, fixed, onUpdate, onCancel }: {
    rows: HouseholdRow[];
    totals: HouseholdCounts;
    fixed: HouseholdCounts;
    onUpdate: (rows: HouseholdRow[]) => void;
    onCancel: () => void;
}) {
    const [id, setId] = useState(rows[0]?.id ?? "");
    const [direction, setDirection] = useState(1);
    const [amount, setAmount] = useState("1");
    const [adjustGeneral, setAdjustGeneral] = useState(false);
    const row = rows.find((item) => item.id === id);
    const delta = Number(amount) * direction;
    const next = row ? changeHouseholdSupply(row, delta, adjustGeneral && !row.rentalOnly) : null;
    const nextSupply = totals.supply + delta;
    const minimum = Math.max(1, fixed.first + fixed.second + fixed.rental);
    const canApply = !!next && Number(amount) > 0 && Number.isSafeInteger(nextSupply) && nextSupply >= minimum;

    return (
        <section aria-label="공급량 빠른 편집" className="grid gap-3 rounded-lg border bg-slate-50 p-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <label className={labelClass}>공급을 변경할 주택형
                    <select className={selectClass} value={id} onChange={(event) => setId(event.target.value)}>
                        {rows.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>
                <label className={labelClass}>변경 방식
                    <select className={selectClass} value={direction} onChange={(event) => setDirection(Number(event.target.value))}>
                        <option value={1}>늘리기</option>
                        <option value={-1}>줄이기</option>
                    </select>
                </label>
                <label className={labelClass}>변경할 세대수
                    <Input type="number" min={1} step={1} value={amount} onChange={(event) => setAmount(event.target.value)} />
                </label>
            </div>
            {row && !row.rentalOnly && (
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={adjustGeneral} onChange={(event) => setAdjustGeneral(event.target.checked)} />
                    일반분양도 {direction > 0 ? "같은 수만큼 늘리기" : "같은 수만큼 줄이기"}
                </label>
            )}
            <p role="status" className="text-sm">
                {canApply && row && next ? (
                    <>
                        <strong>{row.name} 공급 {formatHouseholds(row.supply)} → {formatHouseholds(next.supply)}세대</strong>
                        {" · 전체 공급 "}{formatHouseholds(totals.supply)} → {formatHouseholds(nextSupply)}세대
                        {next.general !== row.general && ` · 일반분양 ${formatHouseholds(row.general)} → ${formatHouseholds(next.general)}세대`}
                        {" · "}{describeHouseholdBalance(householdRowBalance(next))}
                    </>
                ) : (
                    <span className="text-amber-800">
                        {Number(amount) > 0 && nextSupply < minimum
                            ? `전체 공급은 최소 ${formatHouseholds(minimum)}세대여야 합니다.`
                            : "공급이나 일반분양이 음수가 되지 않는 양의 정수를 입력해 주세요."}
                    </span>
                )}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={onCancel}>닫기</Button>
                <Button type="button" size="sm" disabled={!canApply} onClick={() => { if (next && canApply) onUpdate([next]); }}>
                    공급 변경 반영
                </Button>
            </div>
        </section>
    );
}

function AllocationTransfer({ rows, reconciliation, onUpdate, onCancel }: {
    rows: HouseholdRow[];
    reconciliation?: Reconciliation;
    onUpdate: (rows: HouseholdRow[]) => void;
    onCancel: () => void;
}) {
    const [group, setGroup] = useState<HouseholdGroup>(reconciliation?.group ?? "first");
    const [fromId, setFromId] = useState("");
    const [toId, setToId] = useState(reconciliation?.id ?? "");
    const [amount, setAmount] = useState(String(reconciliation?.count ?? 1));
    const eligible = rows.filter((row) => !row.rentalOnly || group === "rental");
    const from = eligible.find((row) => row.id === fromId);
    const to = eligible.find((row) => row.id === toId);
    const limit = Math.min(from?.[group] ?? 0, reconciliation?.count ?? Infinity);
    const next = from && to ? moveHouseholdAllocation(from, to, group, Number(amount), reconciliation?.count) : null;

    return (
        <section aria-label="배정 빠른 이동" className="grid gap-3 rounded-lg border bg-slate-50 p-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className={labelClass}>배정 그룹
                    <select className={selectClass} value={group} disabled={!!reconciliation} onChange={(event) => {
                        const selected = householdGroups.find((item) => item === event.target.value);
                        if (selected) setGroup(selected);
                        setFromId("");
                        setToId("");
                    }}>
                        {householdGroups.map((item) => <option key={item} value={item}>{householdLabels[item]}</option>)}
                    </select>
                </label>
                <label className={labelClass}>출발 평형
                    <select className={selectClass} value={fromId} onChange={(event) => setFromId(event.target.value)}>
                        <option value="">주택형 선택</option>
                        {eligible.filter((row) => row.id !== toId && row[group] > 0).map((row) => (
                            <option key={row.id} value={row.id}>{row.name} · {formatHouseholds(row[group])}세대</option>
                        ))}
                    </select>
                </label>
                <label className={labelClass}>도착 평형
                    <select className={selectClass} value={toId} disabled={!!reconciliation} onChange={(event) => setToId(event.target.value)}>
                        <option value="">주택형 선택</option>
                        {eligible.filter((row) => row.id !== fromId).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                    </select>
                </label>
                <label className={labelClass}>옮길 세대수
                    <Input type="number" min={1} step={1} max={from ? limit : undefined} value={amount} onChange={(event) => setAmount(event.target.value)} />
                </label>
            </div>
            <div role="status" className="space-y-1 text-sm">
                {next && from && to ? (
                    <>
                        <p>{from.name} {formatHouseholds(from[group])} → {formatHouseholds(next.from[group])}세대
                            {" · "}{to.name} {reconciliation ? `입력한 ${formatHouseholds(to[group])}세대 유지` :
                                `${formatHouseholds(to[group])} → ${formatHouseholds(next.to[group])}세대`}</p>
                        <p className="text-muted-foreground">{from.name} {describeHouseholdBalance(householdRowBalance(next.from))}
                            {" · "}{to.name} {describeHouseholdBalance(householdRowBalance(next.to))}</p>
                    </>
                ) : from && to ? (
                    <p className="text-amber-800">1~{formatHouseholds(limit)}세대 사이의 정수를 입력해 주세요.</p>
                ) : (
                    <p className="text-muted-foreground">{reconciliation ? "도착 평형에 이미 입력한 배정을 유지할 수 있도록 출발 평형을 선택해 주세요." : "같은 그룹 안에서 배정을 옮길 두 평형을 선택해 주세요."}</p>
                )}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={onCancel}>닫기</Button>
                <Button type="button" size="sm" disabled={!next} onClick={() => { if (next) onUpdate([next.from, next.to]); }}>
                    이동 내역 반영
                </Button>
            </div>
        </section>
    );
}
