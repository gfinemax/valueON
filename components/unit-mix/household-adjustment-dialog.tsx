"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { getMemberSwapOptions, swapMemberHouseholds } from "@/lib/household-allocation";
import type { HouseholdScenario, HouseholdScenarioId } from "@/types";

interface PlanChoice {
    id: HouseholdScenarioId;
    plan: HouseholdScenario;
}

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const formatCount = new Intl.NumberFormat("ko-KR").format;

export function HouseholdAdjustmentDialog({ choices, initialId, onReview }: {
    choices: PlanChoice[];
    initialId: HouseholdScenarioId;
    onReview: (id: HouseholdScenarioId, plan?: HouseholdScenario) => void;
}) {
    const [id, setId] = useState(initialId);
    const choice = choices.find((item) => item.id === id) ?? choices[0];

    return (
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg sm:max-w-xl">
            <DialogHeader>
                <DialogTitle>세대수 조정</DialogTitle>
                <DialogDescription>1차 조합원의 주택형 배정을 옮기고, 2차 조합원 맞교환을 확인합니다.</DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-sm font-medium">
                배분안
                <select value={choice.id} className={selectClass}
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
                <SwapForm key={choice.id} plan={choice.plan} onReview={(plan) => onReview(choice.id, plan)} />
            )}
        </DialogContent>
    );
}

function SwapForm({ plan, onReview }: { plan: HouseholdScenario; onReview: (plan: HouseholdScenario) => void }) {
    const [fromId, setFromId] = useState("");
    const [toId, setToId] = useState("");
    const [amount, setAmount] = useState("1");
    const options = getMemberSwapOptions(plan);
    const from = options.find(({ type }) => type.id === fromId);
    const to = options.find(({ type }) => type.id === toId);
    const count = Number(amount);
    const max = from && to ? Math.min(from.first, to.second) : 0;
    const next = swapMemberHouseholds(plan, fromId, toId, count);
    const valid = next !== plan;
    const proposed = valid ? getMemberSwapOptions(next) : [];
    const rows = options.filter(({ type }) => type.id === fromId || type.id === toId);
    const after = new Map(proposed.map((row) => [row.type.id, row]));

    return (
        <form className="grid gap-4" noValidate onSubmit={(event) => {
            event.preventDefault();
            if (valid) onReview(next);
        }}>
            <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium">
                    1차 배정을 줄일 주택형
                    <select className={selectClass} value={fromId}
                        onChange={(event) => {
                            setFromId(event.target.value);
                            if (toId === event.target.value) setToId("");
                        }}>
                        <option value="">주택형 선택</option>
                        {options.map(({ type, first }) => <option key={type.id} value={type.id}>{type.name} · 1차 {formatCount(first)}세대</option>)}
                    </select>
                </label>
                <label className="grid gap-1 text-sm font-medium">
                    1차 배정을 늘릴 주택형
                    <select className={selectClass} value={toId} onChange={(event) => setToId(event.target.value)}>
                        <option value="">주택형 선택</option>
                        {options.filter(({ type }) => type.id !== fromId).map(({ type, second }) =>
                            <option key={type.id} value={type.id}>{type.name} · 2차 {formatCount(second)}세대</option>)}
                    </select>
                </label>
            </div>
            <label className="grid gap-1 text-sm font-medium">
                이동할 세대수
                <Input className="w-28 text-center tabular-nums" type="number" min={1} step={1}
                    max={from && to ? max : undefined} value={amount}
                    onChange={(event) => setAmount(event.target.value)} />
            </label>
            <div role="status" className="space-y-1 text-sm">
                {from && to && (
                    valid ? (
                        <>
                            <p>1차 조합원은 <strong>{from.type.name} → {to.type.name}</strong>, 2차 조합원은 <strong>{to.type.name} → {from.type.name}</strong>으로 각각 {formatCount(count)}세대를 맞교환합니다.</p>
                            <p className="text-muted-foreground">
                                1차 {formatCount(options.reduce((sum, row) => sum + row.first, 0))}세대와 2차 {formatCount(options.reduce((sum, row) => sum + row.second, 0))}세대,
                                주택형별 공급 세대수와 공공임대 배정은 유지됩니다.
                            </p>
                        </>
                    ) : (
                        <>
                            {(!Number.isSafeInteger(count) || count <= 0) && <p className="text-destructive">1 이상의 정수로 입력해 주세요.</p>}
                            {count > max && (
                                <p className="text-destructive">
                                    최대 {formatCount(max)}세대까지 조정할 수 있습니다. {from.type.name} 1차 배정은 {formatCount(from.first)}세대이고, {to.type.name}에서 맞교환할 2차 배정은 {formatCount(to.second)}세대입니다.
                                </p>
                            )}
                        </>
                    )
                )}
            </div>
            {options.length < 2 && <p className="text-sm text-muted-foreground">서로 다른 아파트 주택형이 두 개 이상 있어야 조정할 수 있습니다.</p>}
            {valid && (
                <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-center text-sm tabular-nums">
                        <caption className="sr-only">맞교환 전후 주택형별 세대수</caption>
                        <thead className="bg-slate-50 text-slate-700">
                            <tr>
                                <th scope="col" className="p-2 text-left">주택형</th>
                                <th scope="col" className="p-2">1차 조합원</th>
                                <th scope="col" className="p-2">2차 조합원</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(({ type, first, second }) => {
                                const updated = after.get(type.id);
                                if (!updated) return null;
                                return (
                                    <tr key={type.id} className="border-t">
                                        <th scope="row" className="p-2 text-left">{type.name}</th>
                                        <td className="p-2">{formatCount(first)} → {formatCount(updated.first)}</td>
                                        <td className="p-2">{formatCount(second)} → {formatCount(updated.second)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">취소</Button></DialogClose>
                <Button type="submit" disabled={!valid}>맞교환안 반영</Button>
            </DialogFooter>
        </form>
    );
}
