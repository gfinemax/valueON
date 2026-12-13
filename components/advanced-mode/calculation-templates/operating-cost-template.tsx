"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { expenseVat } from "@/lib/analysis";
import type { AnnualOperatingCost } from "@/types";
import { formatKrwMan } from "@/utils/currency";

export function OperatingCostTemplate({ name, initial, applicationRate, includeVat, hasChildren, onClose, onApply }: {
    name: string;
    initial?: AnnualOperatingCost;
    applicationRate: number;
    includeVat: boolean;
    hasChildren: boolean;
    onClose: () => void;
    onApply: (params: AnnualOperatingCost) => void;
}) {
    const [annual, setAnnual] = useState(String(initial ? initial.annualWon / 10000 : 2300));
    const [period, setPeriod] = useState(String(initial?.years ?? 6));
    const annualWon = Number(annual) * 10000;
    const years = Number(period);
    const total = annualWon * years;
    const supply = total * (applicationRate / 100);
    const applied = supply + expenseVat(supply, includeVat);
    const valid = annual !== "" && Number.isInteger(Number(annual)) && annualWon >= 0 &&
        Number.isSafeInteger(years) && years > 0 && Number.isSafeInteger(total);

    return (
        <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>조합운영비</DialogTitle>
                    <DialogDescription>{name} 항목에 연간 운영비와 기간을 곱한 합계를 고정 금액으로 적용합니다.</DialogDescription>
                </DialogHeader>
                <form className="space-y-5" onSubmit={event => {
                    event.preventDefault();
                    if (!valid || hasChildren) return;
                    onApply({ annualWon, years });
                    onClose();
                }}>
                    <div className="grid grid-cols-2 gap-3 text-sm font-medium">
                        <label>연간 운영비 (만원)
                            <Input className="mt-2" type="number" min="0" required value={annual} onChange={e => setAnnual(e.target.value)} />
                        </label>
                        <label>운영 기간 (년)
                            <Input className="mt-2" type="number" min="1" required value={period} onChange={e => setPeriod(e.target.value)} />
                        </label>
                    </div>
                    <div aria-live="polite" className="space-y-2 rounded-xl bg-blue-50 p-4 text-sm text-blue-950">
                        {valid ? <>
                            <p>연 {formatKrwMan(annualWon)} × {years}년 = {formatKrwMan(total)}</p>
                            <p>적용률 {applicationRate}% · 부가세 {includeVat ? "포함 (+10%)" : "제외"}</p>
                            <p className="text-lg font-bold">최종 반영액 {applied.toLocaleString("ko-KR")}원</p>
                        </> : <p>연간 금액은 0 이상, 기간은 1년 이상 정수로 입력하세요.</p>}
                    </div>
                    {hasChildren && <p className="text-sm text-amber-800">세부항목을 합산하는 항목입니다. 조합운영비는 별도 항목에 적용해 주세요.</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>취소</Button>
                        <Button type="submit" disabled={!valid || hasChildren}>합계 적용</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
