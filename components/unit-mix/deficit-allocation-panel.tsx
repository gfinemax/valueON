"use client";

import { useId, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { calculateAnalysisResult } from "@/lib/analysis";
import { applyContributionPlan, changedRates, currentContributionPlan, DEFAULT_EXTRA_34, scopeLabels } from "@/lib/contribution-plan";
import { formatKoreanCurrency, formatKrwEok } from "@/utils/currency";
import type { AnalysisInputs, AnalysisResult, ContributionPlan, MemberComparison } from "@/types";
import s from "./contribution.module.css";

export function DeficitAllocationSwitch({ enabled, isEditMode, onEnabledChange }: {
    enabled: boolean;
    isEditMode: boolean;
    onEnabledChange: (enabled: boolean) => void;
}) {
    const id = useId();
    return (
        <div className="flex items-center gap-2" title={isEditMode ? undefined : "편집 모드에서 변경할 수 있습니다"}>
            <label htmlFor={id} className="text-sm font-medium text-slate-700">적자 자동 배분</label>
            <Switch id={id} checked={enabled} disabled={!isEditMode} onCheckedChange={onEnabledChange} />
        </div>
    );
}

type Slot = "current" | "one" | "two";
const slots = { current: "현재안", one: "대안 1", two: "대안 2" } as const;
const man = (amount: number) => Math.round(amount / 10000).toLocaleString("ko-KR");
type Props = {
    inputs: AnalysisInputs;
    result: AnalysisResult;
    isEditMode: boolean;
    unlocked: boolean;
    onSave: (plan: ContributionPlan, slot?: "one" | "two", reprice?: boolean) => boolean;
};

function NumberField({ label, value, unit, change, step = 1, min = 0 }: {
    label: string; value: number; unit: string; change: (n: number) => void; step?: number; min?: number;
}) {
    return <label>{label}<span className={s.input}>
        <input type="number" inputMode="decimal" step={step} min={min}
            value={Number.isFinite(value) ? value : ""}
            onChange={e => change(e.currentTarget.valueAsNumber)} />
        <span>{unit}</span>
    </span></label>;
}

// Only combine types if a household would see exactly the same amounts.
function groupComparisons(rows: MemberComparison[]) {
    const groups = new Map<string, typeof rows[number]>();
    for (const row of rows) {
        const key = [row.area, row.base, row.extra, row.difference, row.requestedExtra, row.linkedTo34].join("/");
        const previous = groups.get(key);
        groups.set(key, previous
            ? { ...row, allocationIds: [...previous.allocationIds, ...row.allocationIds], count: previous.count + row.count, name: row.area + "평" }
            : { ...row });
    }
    return Array.from(groups.values());
}

type ChangeExtra = (ids: string[], amount?: number) => void;

function ExtraInput({ row, change }: { row: MemberComparison; change: ChangeExtra }) {
    const [editing, setEditing] = useState<string | null>(null);
    const manual = row.requestedExtra !== undefined;
    const value = row.requestedExtra ?? row.extra;
    return <div className={s.extraInput}>
        <input aria-label={row.name + " 1차 추가분담금 만원"} inputMode="numeric"
            value={editing ?? man(value)}
            onFocus={e => {
                setEditing(String(Math.round(value / 10000)));
                e.target.select();
            }}
            onChange={e => {
                const text = e.target.value.replaceAll(",", "");
                if (!/^\d{0,8}$/.test(text)) return;
                setEditing(text);
                change(row.allocationIds, text === "" ? undefined : Number(text) * 10000);
            }}
            onBlur={() => setEditing(null)}
            onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        {manual && <button type="button" aria-label={row.name + " 자동 계산 복원"}
            onClick={() => change(row.allocationIds)}>자동 복원</button>}
    </div>;
}

function PremiumComparison({ first, second, plan }: {
    first: MemberComparison[]; second: MemberComparison[]; plan: ContributionPlan;
}) {
    function premium(rows: MemberComparison[], area: number) {
        const rate = (size: number) => {
            const matching = rows.filter(row => row.area === size);
            const count = matching.reduce((sum, r) => sum + r.count, 0);
            return count ? matching.reduce((sum, r) => sum + r.final * r.count, 0) / count / size : null;
        };
        const reference = rate(34);
        const price = rate(area);
        return reference && price !== null ? (price / reference - 1) * 100 : null;
    }
    const rows = [18, 25, 34].map(area => ({
        area, target: area === 18 ? plan.premium18 : area === 25 ? plan.premium25 : 0,
        first: premium(first, area), second: premium(second, area),
    }));
    const differs = (n: number | null, target: number) => n !== null && Math.abs(n - target) >= 0.005;
    const mismatch = rows.some(r => differs(r.first, r.target) || differs(r.second, r.target));
    const missing = rows.some(r => r.first === null || r.second === null);
    return <article>
        <div className={s.row}><h3>최종 가중치 비교</h3><small>34평 최종 평당가 기준</small></div>
        <div className={s.scroll}>
            <table aria-label="최종 가중치 비교">
                <thead><tr><th>평형</th><th>설정 가중치</th><th>1차 최종</th><th>2차 최종</th></tr></thead>
                <tbody>{rows.map(r => <tr key={r.area}>
                    <th>{r.area}평형</th><td>{r.target}%</td>
                    {[r.first, r.second].map((n, i) => <td key={i} className={differs(n, r.target) ? s.error : undefined}>
                        {n === null ? "—" : n.toFixed(2) + "%"}
                    </td>)}
                </tr>)}</tbody>
            </table>
        </div>
        {mismatch ? <div className={s.warning}>최종 가중치가 설정과 다릅니다. 최소 차액과 개별 기준 단가를 확인하세요.</div>
            : missing ? <p>배정 세대나 34평 기준가가 없으면 비교할 수 없습니다.</p>
            : <div className={s.ok}>1·2차 최종 평당가에 설정 가중치가 동일하게 반영됐습니다.</div>}
    </article>;
}

function discount(row: MemberComparison, second: boolean) {
    if (row.difference === null) return "—";
    const secondFinal = second ? row.final : row.final + row.difference;
    return secondFinal > 0 ? (row.difference / secondFinal * 100).toFixed(2) + "%" : "—";
}

function PriceTable({ rows, gap, change, second = false, weighted = false }: { second?: boolean; weighted?: boolean; rows: MemberComparison[]; gap: number; change?: ChangeExtra }) {
    return <>
        <div className={s.scroll}>
            <table><thead><tr>{["평형", "세대수", weighted ? "최종 평당가" : "기준 평당가", "기준 분담금", "추가분담금", "최종 분담금", "2차 − 1차", "1차 할인율"].map(label =>
                <th key={label}>{label}</th>)}</tr></thead>
                <tbody>{rows.map((row, i) => <tr key={i}>
                    <th>{row.name.endsWith("평") ? row.name : row.name + " · " + row.area + "평"}</th><td>{row.count}</td>
                    {[(weighted ? row.final : row.base) / row.area, row.base, row.extra, row.final].map((value, j) =>
                        <td key={j} title={formatKoreanCurrency(Math.round(value)) + "원"}>
                            {j === 2 && row.linkedTo34 ? <span title="34평 감액률 연동">{man(value)} <small>연동</small></span> : j === 2 && change && (!weighted || row.is84) ? <ExtraInput key={row.allocationIds.join(",")} row={row} change={change} /> : <>{man(value)}{j === 2 && row.requestedExtra !== undefined && " (수동)"}</>}
                        </td>)}
                    <td className={row.difference !== null && Math.round(row.difference) < gap ? s.error : ""}>{row.difference === null ? "—" : man(row.difference)}</td>
                    <td title="(2차 최종 분담금 − 1차 최종 분담금) ÷ 2차 최종 분담금">{discount(row, second)}</td>
                </tr>)}</tbody>
            </table>
        </div>
        {!rows.length && <p>배정된 조합원이 없습니다.</p>}
    </>;
}

export function DeficitAllocationPanel({ inputs, result, isEditMode, unlocked, onSave }: Props) {
    const [slot, setSlot] = useState<Slot>("current");
    const [drafts, setDrafts] = useState<Partial<Record<Slot, ContributionPlan>>>({});
    const [message, setMessage] = useState("");
    const canEdit = isEditMode && (unlocked || slot !== "current");
    const current = currentContributionPlan(inputs);
    const saved = slot === "current" ? current : inputs.contributionAlternatives?.[slot];
    const draft = canEdit ? drafts[slot] : undefined;
    const plan = draft ?? saved ?? current;
    const weighted = plan.scope === "weightedFinal";
    const extra34 = plan.weightedExtra34 ?? DEFAULT_EXTRA_34;
    const fixedSecond = plan.scope === "fixedSecond";
    const staged = plan.scope === "firstThenSecond" || plan.scope === "firstThenAll";
    const basisOptions = <><option value="area">공급면적 비례</option><option value="equal">세대별 균등</option><option value="price">기준 분담금 비례</option></>;
    const dirty = !!draft;
    const preview = dirty || slot !== "current";
    const changes = changedRates(inputs, plan);
    const reprice = changes.first || changes.second;
    const changedTier = changes.first && changes.second ? "1·2차" : changes.second ? "2차" : "1차";
    const valid = (!weighted || (Number.isSafeInteger(extra34) && extra34 >= 0)) && (!fixedSecond || (Number.isSafeInteger(plan.fixedSecondTotal) && (plan.fixedSecondTotal ?? -1) >= 0)) && plan.rate > 0 && plan.secondRate > 0 &&
        [plan.rate, plan.secondRate, plan.gap, plan.premium18, plan.premium25].every(n => Number.isFinite(n) && n >= 0) &&
        Number.isSafeInteger(Math.round(plan.gap)) &&
        Math.max(plan.rate, plan.secondRate) * (1 + Math.max(plan.premium18, plan.premium25) / 100) < Number.MAX_SAFE_INTEGER / 10000;
    const display = preview && valid ? calculateAnalysisResult(applyContributionPlan(inputs, plan, reprice)) : result;
    const a = display.deficitAllocation;
    if (!a) return null;
    const active = valid ? plan : current;
    const gap = active.scope === "weightedFinal" && !active.enforceWeightedGap ? -Infinity : active.gap;
    const cost = display.totalProjectCost;
    const percent = (v: number) => cost > 0 ? Math.max(0, Math.min(100, v / cost * 100)) : 0;
    const rows = groupComparisons(a.comparisons);
    const type84 = a.comparisons.find(row => row.is84);
    const aboveCeiling = weighted && a.comparisons.some(row => row.is84 && row.base > 1_300_000_000);
    const secondRows = groupComparisons(a.secondComparisons);
    const chartRows = a.scope === "second" ? secondRows : rows;
    const max = Math.max(1, ...chartRows.map(row => row.final));
    const secondExtra = a.secondComparisons.reduce((sum, row) => sum + row.extra * row.count, 0);
    const violations = rows.filter(row => row.difference !== null && Math.round(row.difference) < gap);
    const update = (patch: Partial<ContributionPlan>) => {
        if (!canEdit) return;
        setMessage("");
        setDrafts(prev => ({ ...prev, [slot]: { ...plan, ...patch } }));
    };
    const canAdjust = canEdit && valid && a.enabled && a.scope !== "second";
    const hasManual = rows.some(row => row.requestedExtra !== undefined);
    // Previously saved manual plans stay independent until the user enables linking.
    const linkedMode = plan.linkFirstTo34 ?? !rows.some(row => row.is84 && row.requestedExtra !== undefined);
    const changeExtra: ChangeExtra = (ids, amount) => {
        if (weighted) {
            update({ weightedExtra34: amount ?? DEFAULT_EXTRA_34 });
            return;
        }
        const manualFirst = { ...plan.manualFirst };
        for (const id of ids) {
            if (amount === undefined) delete manualFirst[id];
            else manualFirst[id] = amount;
        }
        update({ linkFirstTo34: linkedMode, manualFirst: Object.keys(manualFirst).length ? manualFirst : undefined });
    };
    function save(apply: boolean) {
        if (!canEdit || !valid || aboveCeiling || (apply && !unlocked)) return;
        if (!apply && slot !== "current") {
            onSave(plan, slot);
            setDrafts(prev => ({ ...prev, [slot]: undefined }));
            setMessage(slots[slot] + " 설정을 저장했습니다.");
        } else {
            if (!onSave(plan, undefined, reprice)) {
                setMessage("인증이 만료되었습니다. 다시 잠금을 해제해 주세요.");
                return;
            }
            setDrafts(prev => ({ ...prev, current: undefined, [slot]: undefined }));
            setSlot("current");
            setMessage("현재 수입에 반영했습니다.");
        }
    }
    return <section className={s.panel} aria-label="조합원 분담금">
        <div className={s.row}>
            <h2 className="text-slate-900">분담금 비교</h2>
            <div className={s.tabs}>{(Object.keys(slots) as Slot[]).map(id =>
                <button key={id} type="button" aria-pressed={slot === id}
                    onClick={() => { setSlot(id); setMessage(""); }}>
                    {slots[id]}{drafts[id] && (id !== "current" || unlocked) ? " *" : ""}
                </button>)}</div>
        </div>
        {preview && <p className="text-sm font-semibold text-emerald-800">{slots[slot]} 미리보기 · 현재 수입에는 아직 적용되지 않았습니다.</p>}
        <div className={s.summary} aria-live="polite">
            <div className={s.metrics}>{([
                ["총사업비", cost], ["기본 수입", a.baseRevenue], ["필요 추가분담금", a.deficit],
                ["실제 반영액", a.allocatedTotal], ["잔여 부족금", a.remainingDeficit],
            ] as const).map(([label, amount]) =>
                <div key={label} title={formatKoreanCurrency(Math.round(amount)) + "원"}>
                    {label}<strong>{formatKrwEok(amount, 2)}</strong>
                </div>)}</div>
            {cost > 0 && <>
                <div className={s.track}>
                    <i style={{ width: percent(a.baseRevenue) + "%" }} />
                    <i style={{ width: percent(a.allocatedTotal) + "%" }} />
                </div>
                <div className={s.row}>
                    <div className={s.legend}><span>기본 수입</span><span>추가분담금</span><span>잔여 부족금</span></div>
                    <span>사업비 충당률 {percent(display.totalRevenue ?? 0).toFixed(1)}%</span>
                </div>
            </>}
        </div>
        <div className={s.layout}>
            <details className={s.settings} open>
                <summary><SlidersHorizontal size={17} />분담금 설정<ChevronDown size={18} /></summary>
                <fieldset disabled={!canEdit}>
                    <div className={s.row}><span>총사업비 · 지출 연동</span><b>{formatKrwEok(cost, 2)}</b></div>
                    <NumberField label="1차 기준 평당가" value={Number((plan.rate / 10000).toFixed(5))} unit="만원" step={50} min={1}
                        change={v => update({ rate: Math.round(v * 10000) })} />
                    {type84 && <NumberField label={"1차 " + type84.area + "평 기준가"} unit="억원" step={0.1} min={0.0001}
                        value={Number((plan.rate * type84.area / 1e8).toFixed(6))}
                        change={value => update({ rate: value * 1e8 / type84.area })} />}
                    <NumberField label="2차 기준 평당가" value={plan.secondRate / 10000} unit="만원" step={50} min={1}
                        change={v => update({ secondRate: Math.round(v * 10000) })} />
                    <hr />
                    <b>평형별 가중치</b>
                    <div className={s.weights}>
                        <NumberField label="18평형" unit="%" value={plan.premium18} change={v => update({ premium18: v })} />
                        <NumberField label="25평형" unit="%" value={plan.premium25} change={v => update({ premium25: v })} />
                        <label>34평형<span className={s.input}><input disabled value="0" readOnly /><span>%</span></span></label>
                    </div>
                    <label>1·2차 동일 가중치 적용
                        <Switch aria-label="1·2차 동일 가중치 적용" checked={plan.sharePremiums} disabled={!canEdit}
                            onCheckedChange={sharePremiums => update({ sharePremiums })} />
                    </label>
                    <p>{plan.sharePremiums ? "1·2차 각각의 기준 평당가에 가중치를 적용합니다." : "2차는 모든 평형에 기준 평당가를 동일하게 적용합니다."}</p>
                    <hr />
                    <DeficitAllocationSwitch enabled={plan.enabled} isEditMode={canEdit} onEnabledChange={enabled => update({ enabled })} />
                    <label className={s.scope}>추가분담금 배분대상<select value={plan.scope} onChange={e => {
                        const scope = e.target.value as ContributionPlan["scope"];
                        if (scope === "weightedFinal") {
                            update({ scope, enabled: true, weightedExtra34: plan.weightedExtra34 ?? type84?.requestedExtra ?? DEFAULT_EXTRA_34 });
                        } else if (scope === "fixedSecond") {
                            update({ scope, fixedSecondTotal: Math.round(secondExtra - a.secondAdjustment),
                                residualBasis: staged ? plan.residualBasis ?? "area" : plan.basis });
                        } else update({ scope });
                    }}>
                        {Object.entries(scopeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select></label>
                    {weighted && <>
                        <NumberField label="34평 추가분담금" value={extra34 / 10000} unit="만원" step={100}
                            change={v => update({ weightedExtra34: Math.round(v * 10000) })} />
                        <p>34평 최종 분담금은 최대 13억원입니다. 최종 평당가에 18평은 {plan.premium18}%, 25평은 {plan.premium25}%를 가산하고 남은 부족금은 2차에 {plan.sharePremiums ? "평형별 가중치를 반영한 공급면적" : "공급면적"} 비례로 배분합니다.</p>
                        <label>최소 차액 적용
                            <Switch aria-label="최소 차액 적용" checked={!!plan.enforceWeightedGap} disabled={!canEdit}
                                onCheckedChange={enforceWeightedGap => update({ enforceWeightedGap })} />
                        </label>
                    </>}
                    {(!weighted || plan.enforceWeightedGap) && <NumberField label="최소 차액" value={plan.gap / 1e8} unit="억원" step={0.1}
                        change={v => update({ gap: Math.round(v * 1e8) })} />}
                    {fixedSecond && <>
                        <NumberField label="2차 고정 총액" unit="억원" step={0.01}
                            value={(plan.fixedSecondTotal ?? 0) / 1e8}
                            change={v => update({ fixedSecondTotal: Math.round(v * 1e8) })} />
                        <p>수동 조정 전에는 선택 당시 2차 추가분담금 총액을 유지하고 나머지를 1차에 배분합니다. 부족금이 고정액보다 작으면 2차도 부족금까지만 반영합니다.</p>
                        {plan.fixedSecondTotal === 0 && <p>현재 2차 추가분담금은 0원입니다. 잔여 부족금을 2차가 부담할 경우 위 고정 총액에 입력하세요.</p>}
                        <p>1차 34평 최종 상한은 13억원입니다. 최소 차액에 따라 더 낮아질 수 있습니다.</p>
                        <label>2차 배분 방식<select value={plan.residualBasis ?? "area"} onChange={e => update({ residualBasis: e.target.value as ContributionPlan["basis"] })}>
                            {basisOptions}
                        </select></label>
                    </>}
                    {!weighted && <label>{staged || fixedSecond ? "1차 배분 방식" : "배분 방식"}<select value={plan.basis} onChange={e => update({ basis: e.target.value as ContributionPlan["basis"] })}>
                        {basisOptions}
                    </select></label>}
                    {hasManual && !fixedSecond && !staged && <label>2차 조정분 배분<select value={plan.residualBasis ?? plan.basis} onChange={e => update({ residualBasis: e.target.value as ContributionPlan["basis"] })}>
                        {basisOptions}
                    </select></label>}
                    {plan.scope === "second" && <p>1차는 기준 분담금을 유지하고, 부족금 전액을 2차 조합원에게만 배분합니다.</p>}
                    {staged && <>
                        <label>잔여액 배분<select value={plan.residualBasis ?? "area"} onChange={e => update({ residualBasis: e.target.value as ContributionPlan["basis"] })}>
                            {basisOptions}
                        </select></label>
                        <p>최소 차액을 지키며 1차에 먼저 배분하고, 남은 금액만 {plan.scope === "firstThenSecond" ? "2차 조합원에게" : "전체 조합원에게"} 배분합니다.</p>
                    </>}
                </fieldset>
                {isEditMode && !unlocked && <p>현재안 변경과 대안 적용에는 평형별 배정 관리자 PIN이 필요합니다. 대안 작성과 저장은 잠금 상태에서도 가능합니다.</p>}
                {!isEditMode && <p>현재안은 상단에서 잠금을 해제하고, 대안은 편집 모드에서 변경할 수 있습니다.</p>}
                {canEdit && <p>{!valid ? "평당가는 0보다 크게, 나머지는 0 이상으로 입력하세요. 현재안 결과를 표시합니다." :
                    preview ? "적용 전에는 기존 수입이 유지됩니다. " + (reprice ? "적용 시 " + changedTier + " 개별 단가를 위 기준으로 다시 계산합니다." : "개별 단가는 유지됩니다.") : "값을 바꾸면 결과를 먼저 확인할 수 있습니다."}</p>}
                {slot !== "current" && !saved && <p>저장 전인 대안입니다. 현재안의 설정을 기준으로 시작합니다.</p>}
                {isEditMode && preview && <div className={s.actions}>
                    <button onClick={() => { setDrafts(prev => ({ ...prev, [slot]: undefined })); setMessage(""); }}>변경 취소</button>
                    {slot !== "current" && <button disabled={!valid || aboveCeiling} onClick={() => save(false)}>대안 저장</button>}
                    <button disabled={!valid || aboveCeiling || !unlocked} onClick={() => save(true)}>현재 수입에 적용</button>
                </div>}
                {message && <p role="status">{message}</p>}
            </details>
            <div className={s.results}>
                <article>
                    <div className={s.row}><h3>1차조합원</h3><small>세대당 · 단위 만원</small></div>
                    {!weighted && type84 && a.enabled && a.scope !== "second" && (canAdjust || linkedMode) && (
                        <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                            <label className="flex items-center gap-2 font-semibold">
                                <input type="checkbox" className="size-4 accent-emerald-700" disabled={!canAdjust}
                                    checked={linkedMode} onChange={e => update({ linkFirstTo34: e.target.checked })} />
                                34평 감액률을 18평·25평에 연동
                            </label>
                            {linkedMode && <div className="mt-1 text-xs text-slate-600">
                                {a.linkedReduction > 0 ? "가중치 반영 후 세대당 " + (a.linkedReduction * 100).toFixed(2) + "% 감액 중입니다. 개별 입력은 연동을 해제하세요."
                                    : "34평을 자동 계산액보다 낮추면 18평·25평도 가중치가 반영된 자동 계산액에서 같은 비율로 줄어듭니다."}
                            </div>}
                        </div>
                    )}
                    <PriceTable weighted={weighted} rows={rows} gap={gap} change={canAdjust ? changeExtra : undefined} />
                    {weighted && a.enabled && <p>1차 할인율은 2차 최종 분담금 대비 차액 비율입니다. {canAdjust && "34평 추가분담금을 수정하면 18평과 25평도 함께 조정됩니다."}</p>}
                    {weighted && valid && a.enabled && type84 && Math.abs(type84.extra - extra34) > 0.5 &&
                        <p className={s.warning}>34평 입력액은 {man(extra34)}만원입니다. 상한·필요 금액{plan.enforceWeightedGap && "·최소 차액"}을 고려해 {man(type84.extra)}만원을 반영했습니다.</p>}
                    {!weighted && canAdjust && <p>추가분담금 칸에 세대당 금액을 만원 단위로 입력하세요. 줄인 금액은 2차에 자동 배분합니다. 34평 최종 상한은 13억원입니다.</p>}
                    {hasManual && <>
                        <p>수동 조정에 따른 2차 변동액 {a.secondAdjustment >= 0 ? "+" : "−"}{formatKrwEok(Math.abs(a.secondAdjustment), 4)}
                            {canEdit && <button type="button" className="ml-3 font-semibold text-blue-700" onClick={() => update({ manualFirst: undefined })}>전체 자동 복원</button>}
                        </p>
                        {rows.map((row, i) => row.requestedExtra !== undefined && Math.abs(row.requestedExtra - row.extra) > 0.5 &&
                            <p className={s.error} key={i}>{row.name}은 상한·최소 차액 또는 필요 금액에 따라 {man(row.extra)}만원만 반영됩니다.</p>)}
                    </>}
                    {(weighted || a.scope === "fixedSecond") && a.comparisons.some(r => r.is84 && r.base > 1_300_000_000) &&
                        <p className={s.error}>34평 기준 분담금이 이미 13억원을 초과해 추가분담금만으로 상한을 맞출 수 없습니다. 기준 단가를 확인하세요.</p>}
                    {!!violations.length && <p className={s.error}>{violations.map(row => row.name).join(", ")}의 차액이 {formatKrwEok(gap, 4)} 미만입니다. 기본 단가를 확인하세요.</p>}
                    {staged && !hasManual && valid && a.enabled && <p>1차 우선 배분 {formatKrwEok(a.allocatedTotal - a.residualAllocated, 2)} · 잔여액 배분({a.scope === "firstThenSecond" ? "2차" : "전체"}) {formatKrwEok(a.residualAllocated, 2)}</p>}
                    {(a.scope !== "first" || hasManual) && a.enabled && <p>1차 추가분담금 {formatKrwEok(Math.max(0, a.allocatedTotal - secondExtra), 2)} · 2차 추가분담금 {formatKrwEok(Math.max(0, secondExtra), 2)}</p>}
                    <div className={a.remainingDeficit > 0 ? s.warning : s.ok}>
                        {!a.enabled ? "자동 배분이 꺼져 있어 기본 수입만 반영합니다." :
                            !a.memberCount ? "배분 대상 세대수와 공급면적을 확인하세요." :
                            a.remainingDeficit > 0 ? "배분 후 " + formatKoreanCurrency(Math.round(a.remainingDeficit)) + "원이 부족합니다." + (a.scope === "fixedSecond" ? " 1차 상한과 2차 고정 총액을 확인하세요." : " 최소 차액과 배분 대상을 확인하세요.") :
                            a.deficit === 0 ? "기본 수입으로 총사업비를 충당합니다." : [...a.comparisons, ...a.secondComparisons].reduce((n, r) => n + (r.extra > 0 ? r.count : 0), 0) + "세대에 배분해 총사업비를 충당합니다."}
                    </div>
                </article>
                <article>
                    <div className={s.row}><h3>2차조합원</h3><small>세대당 · 단위 만원</small></div>
                    <PriceTable weighted={weighted} second rows={secondRows} gap={gap} />
                </article>
                {a.scope === "weightedFinal" && active.sharePremiums && <PremiumComparison first={a.comparisons} second={a.secondComparisons} plan={active} />}
                <article>
                    <div className={s.row}><h3>{a.scope === "second" ? "2차" : "1차"} 최종 분담금 구성</h3><div className={s.legend}><span>기준 분담금</span><span>추가분담금</span></div></div>
                    {chartRows.map((row, i) => <div className={s.bar} key={i}>
                        <b>{row.name}</b>
                        <div className={s.track}><i style={{ width: row.base / max * 100 + "%" }} /><i style={{ width: row.extra / max * 100 + "%" }} /></div>
                        <b>{formatKrwEok(row.final, 4)}</b>
                    </div>)}
                </article>
            </div>
        </div>
    </section>;
}
