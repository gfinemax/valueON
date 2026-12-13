"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatHouseholds } from "@/components/unit-mix/household-adjustment-actions";
import { HouseholdAdminPinForm } from "@/components/unit-mix/household-admin-pin-dialog";
import { generalHouseholdTarget, householdTargetFields, validHouseholdTargets } from "@/lib/household-allocation";
import type { HouseholdTargets } from "@/types";

const labels: Record<keyof HouseholdTargets, string> = {
    supply: "전체 세대수",
    first: "1차 조합원 총 세대수",
    second: "2차 조합원 총 세대수",
    rental: "공공임대 총 세대수",
};

export function HouseholdTargetsDialog({ targets, canManage, isSaving, error, onUnlock, onSave, onReview }: {
    targets: HouseholdTargets;
    canManage: boolean;
    isSaving: boolean;
    error: string;
    onUnlock: (pin: string) => Promise<string | null>;
    onSave: (targets: HouseholdTargets) => Promise<boolean>;
    onReview: () => void;
}) {
    const [showPin, setShowPin] = useState(false);
    const [authenticated, setAuthenticated] = useState(false);
    const [edits, setEdits] = useState<Partial<Record<keyof HouseholdTargets, string>>>({});
    const editable = authenticated && canManage;
    const text = (field: keyof HouseholdTargets) => edits[field] ?? String(targets[field]);
    const count = (field: keyof HouseholdTargets) => text(field) === "" ? Number.NaN : Number(text(field));
    const draft = editable
        ? { supply: count("supply"), first: count("first"), second: count("second"), rental: count("rental") }
        : targets;
    const general = generalHouseholdTarget(draft);
    const changed = householdTargetFields.some((field) => draft[field] !== targets[field]);
    const valid = validHouseholdTargets(draft);

    return (
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
            {showPin ? (
                <HouseholdAdminPinForm onCancel={() => setShowPin(false)} onUnlock={async (pin) => {
                    const message = await onUnlock(pin);
                    if (!message) {
                        setAuthenticated(true);
                        setShowPin(false);
                    }
                    return message;
                }} />
            ) : (
                <>
                    <DialogHeader>
                        <DialogTitle>1단계 · 사업 세대수 확정</DialogTitle>
                        <DialogDescription>기준안의 사업 정원입니다. 세 배분안에 공통으로 적용됩니다.</DialogDescription>
                    </DialogHeader>
                    <form className="grid gap-4" noValidate onSubmit={async (event) => {
                        event.preventDefault();
                        if (editable && valid && changed && !isSaving && await onSave(draft)) onReview();
                    }}>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {householdTargetFields.map((field) => editable ? (
                                <label key={field} className="grid gap-1 rounded-lg border bg-slate-50 p-3 text-sm font-medium">
                                    {labels[field]}
                                    <Input type="number" min={field === "supply" ? 1 : 0} step={1} disabled={isSaving}
                                        autoFocus={field === "supply"} className="w-full text-center tabular-nums"
                                        value={text(field)} onChange={(event) => {
                                            const value = event.target.value;
                                            setEdits((previous) => ({ ...previous, [field]: value }));
                                        }} />
                                </label>
                            ) : (
                                <div key={field} className="rounded-lg border bg-slate-50 p-3 text-sm">
                                    <span className="text-slate-600">{labels[field]}</span>
                                    <strong className="mt-1 block text-base tabular-nums">{formatHouseholds(targets[field])}세대</strong>
                                </div>
                            ))}
                        </div>
                        <div role="status" className={valid ? "text-sm font-semibold text-slate-700" : "text-sm text-destructive"}>
                            {valid ? `일반분양 배정 가능 ${formatHouseholds(general)}세대`
                                : general < 0 ? "1차·2차 조합원과 공공임대 합계는 전체 세대수를 넘을 수 없습니다."
                                    : "전체 세대수는 1 이상, 나머지는 0 이상의 정수로 입력해 주세요."}
                        </div>
                        {editable && changed && <p className="text-sm text-muted-foreground">정원을 저장한 뒤 기준안의 평형별 배정을 맞춰 주세요. 계산에는 2단계에서 적용합니다.</p>}
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <DialogFooter>
                            <DialogClose asChild><Button type="button" variant="outline" disabled={isSaving}>닫기</Button></DialogClose>
                            {editable ? (
                                <Button type="submit" disabled={!valid || !changed || isSaving}>{isSaving ? "저장 중" : "정원 저장 후 기준안 배정"}</Button>
                            ) : (
                                <>
                                    <Button type="button" variant="outline" onClick={onReview}>기준안 배정 보기</Button>
                                    <Button type="button" onClick={() => setShowPin(true)}>사업 정원 수정</Button>
                                </>
                            )}
                        </DialogFooter>
                    </form>
                </>
            )}
        </DialogContent>
    );
}
