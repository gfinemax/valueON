"use client";

import { useId, useState } from "react";
import { Store } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { calculateCommercialSale, commercialDefaults, commercialName } from "@/lib/commercial-sale";
import { formatKrwEok } from "@/utils/currency";
import type { CommercialSale } from "@/types";

type Props = {
    settings?: CommercialSale;
    onSave: (settings: CommercialSale) => void;
    editable: boolean;
    possibleDuplicate: boolean;
};

const money = (won: number) => formatKrwEok(won, 2);
const exact = (won: number) => won.toLocaleString("ko-KR") + "원";
const fields = [
    ["areaM2", "분양면적", "㎡"],
    ["pricePerPyung", "평당 분양가", "만원"],
    ["buildingPercent", "건물 비율", "%"],
    ["vatPercent", "부가세율", "%"],
    ["feePercent", "분양대행·광고비율", "%"],
] as const;

export function CommercialSalePanel({ settings = commercialDefaults, editable, onSave, possibleDuplicate }: Props) {
    const [draft, setDraft] = useState<CommercialSale | null>(null);
    const id = useId();
    const plan = draft ?? settings;
    const update = (change: Partial<CommercialSale>) => setDraft({ ...plan, ...change });
    const sale = calculateCommercialSale(plan);
    const applied = calculateCommercialSale(settings).applied;
    const lines = [
        ["총 분양수입", sale.gross],
        ["건물분 부가세", -sale.vat],
        ["분양대행·광고비", plan.deductFees ? -sale.fee : 0],
    ] as const;
    return (
        <section className="mb-4 space-y-4 rounded-xl border border-emerald-200 bg-white p-4 text-sm text-slate-800" aria-label={commercialName}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 font-bold"><Store size={18} className="text-emerald-700" />{commercialName}</h4>
                <span className="rounded bg-slate-100 px-2 py-1 text-xs font-semibold">{applied ? "현재 반영 " + money(applied) : "현재 미반영"}</span>
            </div>
            {possibleDuplicate && <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">기타수입에 상가 또는 부대시설 매각 항목이 있습니다. 같은 매출이면 한 곳에만 반영하세요.</p>}
            <fieldset disabled={!editable} className="grid grid-cols-2 gap-3">
                {fields.map(([name, label, unit]) => {
                    const scale = name === "pricePerPyung" ? 10000 : 1;
                    const value = plan[name] / scale;
                    return <label key={name} className="min-w-0 text-xs font-medium">{label}
                        <span className="mt-1 flex items-center gap-1 rounded-md border bg-slate-50 pr-2 text-slate-600">
                            <input type="number" inputMode="decimal" min={0} step="any" max={unit === "%" ? 100 : undefined}
                                value={Number.isFinite(value) ? value : ""}
                                className="min-w-0 flex-1 rounded-md px-2 py-2 text-right text-base font-semibold text-slate-900"
                                onChange={e => update({ [name]: e.currentTarget.valueAsNumber * scale })} />
                            <span>{unit}</span>
                        </span>
                        {name === "areaM2" && sale.valid && <span className="mt-1 block text-slate-500">약 {sale.area.toFixed(1)}평</span>}
                        {name === "buildingPercent" && sale.valid && <span className="mt-1 block text-slate-500">토지 {(100 - value).toLocaleString("ko-KR")}%</span>}
                    </label>;
                })}
            </fieldset>
            <p className="text-xs leading-relaxed text-slate-500">부가세 포함 분양가를 기준으로 건물분 부가세만 차감합니다. 평수는 반올림 전 값으로 계산합니다.</p>
            <fieldset disabled={!editable} className="space-y-2">
                <legend className="mb-2 font-bold">상가 분양경비 처리</legend>
                {[true, false].map(deduct => <label key={String(deduct)}
                    className={"flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-xs " + (plan.deductFees === deduct ? "border-emerald-500 bg-emerald-50" : "")}>
                    <input type="radio" name={id} checked={plan.deductFees === deduct} className="accent-emerald-700"
                        onChange={() => update({ deductFees: deduct })} />
                    <span className="flex-1">{deduct ? "별도 경비 · 수입에서 차감" : "지출에 이미 포함 · 추가 차감 없음"}</span>
                    {sale.valid && <b>{money(sale.afterVat - (deduct ? sale.fee : 0))}</b>}
                </label>)}
            </fieldset>
            <p className="text-xs leading-relaxed text-slate-600">지출 관리의 광고선전비·분양수수료에 상가 비용이 포함됐다면 두 번째를 선택하세요. 기존 지출 금액은 바뀌지 않습니다.</p>
            {sale.valid ? <dl className="space-y-2 rounded-lg bg-slate-50 p-3 tabular-nums">
                {lines.map(([label, amount]) => <div key={label} className="flex justify-between gap-2 text-xs">
                    <dt>{label}</dt><dd title={exact(amount)}>{money(amount)}</dd>
                </div>)}
                <div className="flex flex-wrap justify-between gap-2 border-t pt-2 font-bold text-emerald-800">
                    <dt>반영 가능 수입</dt><dd>{exact(sale.net)}</dd>
                </div>
            </dl> : <p role="alert" className="text-sm text-red-700">면적과 평당가는 0보다 크게, 비율은 0~100%로 입력하세요. 차감액 합계는 분양수입을 넘을 수 없습니다.</p>}
            <div className="flex items-center justify-between gap-2">
                <label htmlFor={id} className="font-bold">사업수지 반영</label>
                <Switch id={id} disabled={!editable} checked={plan.enabled} onCheckedChange={enabled => update({ enabled })} />
            </div>
            {editable && draft && <div className="space-y-2">
                {sale.valid && <p className="text-xs text-slate-600">저장 후 상가 반영액은 {exact(sale.applied)}입니다. 추가분담금도 다시 계산합니다.</p>}
                <div className="flex gap-2">
                    <button type="button" className="rounded-lg border px-3 py-2" onClick={() => setDraft(null)}>취소</button>
                    <button type="button" className="flex-1 rounded-lg bg-emerald-800 py-2 font-semibold text-white disabled:opacity-40"
                        disabled={!sale.valid} onClick={() => { onSave(plan); setDraft(null); }}>계산 설정 저장</button>
                </div>
            </div>}
            {!editable && <p className="text-xs text-slate-500">편집 모드에서 변경할 수 있습니다.</p>}
        </section>
    );
}
