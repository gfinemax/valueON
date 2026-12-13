"use client";

import type {
    CSSProperties,
    KeyboardEvent as ReactKeyboardEvent,
    PointerEvent as ReactPointerEvent,
} from "react";
import { ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { CommercialSalePanel } from "./commercial-sale-panel";
import { commercialId, commercialName } from "@/lib/commercial-sale";
import { scopeLabels } from "@/lib/contribution-plan";
import { ContributionPlan, CommercialSale, AnalysisResult, IncomeCategoryId, IncomeCategoryMetadata, MemberTier, UnitAllocation, UnitType } from "@/types";
import { Plus, Trash2, GripVertical, PanelRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatKoreanCurrency, formatKrwEok, formatKrwThousands, parseKoreanMoney } from "@/utils/currency";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type MiscIncomeSample = {
    name: string;
    amount: number;
    count?: number;
    note?: string;
};

interface IncomeCategorySectionProps {
    commercialSale?: CommercialSale;
    onSaveCommercialSale: (settings: CommercialSale) => void;
    unitTypes: UnitType[];
    allocations: UnitAllocation[];
    unitPricing?: AnalysisResult["unitPricing"];
    onUpdateAllocation: (id: string, field: keyof UnitAllocation, value: number | string) => void;
    isEditMode?: boolean;
    deficitAllocation?: { enabled: boolean; scope: ContributionPlan["scope"]; unlocked: boolean; onExpand: () => void };
    summaryContent?: ReactNode;
    incomeCategoryMetadata?: IncomeCategoryMetadata[];
    onUpdateCategoryTitle?: (id: string, title: string) => void;
    onUpdateCategoryNote?: (id: string, note: string) => void;
    onUpdateUnitTypeName?: (id: string, name: string) => void;
    onAddAllocation?: (unitTypeId: string, tier: MemberTier) => void;
    onAddMiscIncomeItem?: (sample: MiscIncomeSample) => void;
    onDeleteAllocation?: (id: string) => void;
}

interface IncomeRow {
    allocation: UnitAllocation;
    unitType: UnitType;
    label: string;
    totalPrice: number;
    pricePerPyung: number;
    revenue: number;
    baseTotalPrice: number;
    additionalContribution: number;
    finalPricePerPyung: number;
}

interface IncomeCategorySummary {
    id: IncomeCategoryId;
    title: string;
    description: string;
    color: string;
    border: string;
    rows: IncomeRow[];
    appliedRows: IncomeRow[];
    householdCount: number;
    revenue: number;
    note?: string;
}

const CATEGORY_META: Record<IncomeCategoryId, { title: string; description: string; color: string; border: string }> = {
    member1: {
        title: "1차 조합원",
        description: "1차 조합원 분담금",
        color: "bg-emerald-500",
        border: "border-l-emerald-500",
    },
    member2: {
        title: "2차 조합원",
        description: "2차 조합원 분담금",
        color: "bg-amber-500",
        border: "border-l-amber-500",
    },
    general: {
        title: "일반분양수입",
        description: "아파트 일반분양",
        color: "bg-blue-500",
        border: "border-l-blue-500",
    },
    rental: {
        title: "임대주택수입",
        description: "임대주택 분양/수입",
        color: "bg-violet-500",
        border: "border-l-violet-500",
    },
    other: {
        title: "기타수입",
        description: "업무대행비, 이자수입 등",
        color: "bg-slate-500",
        border: "border-l-slate-500",
    },
};

const TIER_LABELS: Record<MemberTier, string> = {
    "1st": "1차 조합원",
    "2nd": "2차 조합원",
    General: "일반분양",
};

const MISC_INCOME_SAMPLES: MiscIncomeSample[] = [
    {
        name: "업무대행비",
        amount: 3810000000,
        note: "조합 및 시행 업무대행 수입",
    },
    {
        name: "예금이자수입",
        amount: 120000000,
        note: "분양대금 및 운영자금 예치 이자",
    },
    {
        name: "연체료 수입",
        amount: 50000000,
        note: "납부 지연에 따른 연체료",
    },
    {
        name: "부대시설 매각수입",
        amount: 800000000,
        note: "상가, 부대시설 등 기타 매각 수입",
    },
    {
        name: "기타수입",
        amount: 0,
        note: "직접 입력",
    },
];

const INCOME_DETAIL_STORAGE_KEY = "valueon-income-selected-category-v1";
const MIN_DETAIL_PANEL_WIDTH = 360;
const MAX_DETAIL_PANEL_WIDTH = 720;

function isIncomeCategoryId(value: string | null): value is IncomeCategoryId {
    return value !== null && value in CATEGORY_META;
}

function formatEok(amount: number, precision = 2) {
    return amount !== 0 && Math.abs(amount) < 1_000_000
        ? Math.round(amount).toLocaleString("ko-KR") + "원"
        : formatKrwEok(amount, precision);
}

function IncomeBreakdown({ rows, misc }: { rows: IncomeRow[]; misc: boolean }) {
    return (
        <span className="mt-4 grid w-full grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-2 gap-y-2 border-t border-slate-100 pt-3 text-right text-xs tabular-nums text-slate-500 sm:gap-x-4 sm:text-sm">
            <span className="text-left">{misc ? "항목" : "평형"}</span>
            <span>{misc ? "건수" : "세대수"}</span>
            <span>{misc ? "건당" : "세대당"}</span>
            <span>수입 총액</span>
            {rows.map(row => {
                const count = row.allocation.count;
                const missing = count > 0 && !misc && row.baseTotalPrice === 0;
                return (
                    <span key={row.allocation.id} className="contents">
                        <span title={row.unitType.name} className="break-words text-left font-semibold text-slate-700">
                            {row.unitType.name.replace(/^공공임대\s+/, "")}
                            {missing && <span className="block text-xs text-amber-800">단가 미입력</span>}
                        </span>
                        <span className="text-slate-700">{count.toLocaleString("ko-KR")}</span>
                        <span title={Math.round(row.totalPrice).toLocaleString("ko-KR") + "원"}>{formatEok(row.totalPrice, 4)}</span>
                        <span className="font-bold text-slate-900" title={Math.round(row.revenue).toLocaleString("ko-KR") + "원"}>
                            {formatEok(row.revenue)}
                        </span>
                    </span>
                );
            })}
        </span>
    );
}

function getRows(
    unitTypes: UnitType[],
    allocations: UnitAllocation[],
    unitPricing?: AnalysisResult["unitPricing"]
) {
    return allocations.flatMap<IncomeRow>((allocation) => {
        const unitType = unitTypes.find((type) => type.id === allocation.unitTypeId);
        if (!unitType) return [];

        const pricing = unitPricing?.find((item) => item.allocationId === allocation.id);
        const pricePerPyung = allocation.targetPricePerPyung ?? pricing?.basePricePerPyung ?? pricing?.pricePerPyung ?? 0;
        const totalPrice = pricing?.totalPrice ?? unitType.supplyArea * pricePerPyung;

        return [{
            allocation,
            unitType,
            label: unitType.category === "MISC"
                ? "기타수입"
                : unitType.category === "RENTAL"
                    ? "임대수입"
                    : TIER_LABELS[allocation.tier],
            totalPrice,
            pricePerPyung,
            revenue: totalPrice * allocation.count,
            baseTotalPrice: pricing?.baseTotalPrice ?? totalPrice,
            additionalContribution: pricing?.additionalContribution ?? 0,
            finalPricePerPyung: pricing?.pricePerPyung ?? pricePerPyung,
        }];
    });
}

export function IncomeCategorySection({
    unitTypes,
    allocations,
    unitPricing,
    onUpdateAllocation,
    isEditMode = true,
    deficitAllocation,
    summaryContent,
    commercialSale,
    onSaveCommercialSale,
    incomeCategoryMetadata,
    onUpdateCategoryTitle,
    onUpdateCategoryNote,
    onUpdateUnitTypeName,
    onAddAllocation,
    onAddMiscIncomeItem,
    onDeleteAllocation,
}: IncomeCategorySectionProps) {
    const [appliedOnly, setAppliedOnly] = useState(true);
    const [selectedCategoryId, setSelectedCategoryId] = useState<IncomeCategoryId | null>();
    const canEditRows = isEditMode && (deficitAllocation?.unlocked ||
        (selectedCategoryId !== "member1" && selectedCategoryId !== "member2"));
    const [detailPanelWidth, setDetailPanelWidth] = useState(500);
    const layoutRef = useRef<HTMLElement>(null);

    const commercialAmount = unitPricing?.find(row => row.allocationId === commercialId)?.totalPrice ?? 0;
    const summaries = useMemo<IncomeCategorySummary[]>(() => {
        const rows = getRows(unitTypes, allocations, unitPricing);
        const apartmentRows = rows.filter((row) => (row.unitType.category ?? "APARTMENT") === "APARTMENT");
        const firstMemberRows = apartmentRows.filter((row) => row.allocation.tier === "1st");
        const secondMemberRows = apartmentRows.filter((row) => row.allocation.tier === "2nd");
        const generalRows = apartmentRows.filter((row) => row.allocation.tier === "General");
        const rentalRows = rows.filter((row) => row.unitType.category === "RENTAL");
        const otherRows = rows.filter((row) => row.unitType.category === "MISC");

        const buildSummary = (id: IncomeCategoryId, categoryRows: IncomeRow[]) => {
            const meta = CATEGORY_META[id];
            const commercial = id === "other" ? commercialAmount : 0;
            const customMeta = incomeCategoryMetadata?.find(m => m.id === id);
            return {
                id,
                ...meta,
                rows: categoryRows,
                // Keep allocated households visible even when their price still needs input.
                appliedRows: categoryRows.filter(row => row.allocation.count > 0 &&
                    (id !== "other" || row.revenue !== 0)),
                householdCount: categoryRows.reduce((sum, row) => sum + row.allocation.count, Number(commercial > 0)),
                revenue: categoryRows.reduce((sum, row) => sum + row.revenue, commercial),
                title: customMeta?.title || meta.title,
                note: customMeta?.note,
            };
        };

        return [
            buildSummary("member1", firstMemberRows),
            buildSummary("member2", secondMemberRows),
            buildSummary("general", generalRows),
            buildSummary("rental", rentalRows),
            buildSummary("other", otherRows),
        ];
    }, [allocations, unitPricing, unitTypes, incomeCategoryMetadata, commercialAmount]);

    const totalRevenue = summaries.reduce((sum, summary) => sum + summary.revenue, 0);
    const hasAppliedRows = (summary: IncomeCategorySummary) =>
        summary.appliedRows.length > 0 || (summary.id === "other" && commercialAmount > 0);
    const cards = appliedOnly ? summaries.filter(hasAppliedRows) : summaries;
    const inactive = appliedOnly && isEditMode ? summaries.filter(summary => !hasAppliedRows(summary)) : [];
    const selectedCategory = (isEditMode ? summaries : cards).find(summary => summary.id === selectedCategoryId);
    const detailRows = (isEditMode || !appliedOnly ? selectedCategory?.rows : selectedCategory?.appliedRows) ?? [];
    const toggleCategory = (id: IncomeCategoryId) => {
        setSelectedCategoryId(current => current === id ? null : id);
    };

    useEffect(() => {
        const saved = window.localStorage.getItem(INCOME_DETAIL_STORAGE_KEY);
        const timer = window.setTimeout(() => setSelectedCategoryId(isIncomeCategoryId(saved) ? saved : null), 0);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        if (selectedCategoryId === undefined) return;
        if (selectedCategoryId) window.localStorage.setItem(INCOME_DETAIL_STORAGE_KEY, selectedCategoryId);
        else window.localStorage.removeItem(INCOME_DETAIL_STORAGE_KEY);
    }, [selectedCategoryId]);

    const clampDetailPanelWidth = (width: number) => {
        const containerWidth = layoutRef.current?.getBoundingClientRect().width ?? 0;
        const dynamicMaxWidth = containerWidth > 0
            ? Math.min(MAX_DETAIL_PANEL_WIDTH, Math.max(MIN_DETAIL_PANEL_WIDTH, containerWidth - 360))
            : MAX_DETAIL_PANEL_WIDTH;

        return Math.min(Math.max(width, MIN_DETAIL_PANEL_WIDTH), dynamicMaxWidth);
    };

    const handleDetailResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!layoutRef.current) return;

        event.preventDefault();
        const previousCursor = document.body.style.cursor;
        const previousUserSelect = document.body.style.userSelect;

        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";

        const handlePointerMove = (pointerEvent: PointerEvent) => {
            const containerRect = layoutRef.current?.getBoundingClientRect();
            if (!containerRect) return;

            setDetailPanelWidth(clampDetailPanelWidth(containerRect.right - pointerEvent.clientX));
        };

        const handlePointerUp = () => {
            document.body.style.cursor = previousCursor;
            document.body.style.userSelect = previousUserSelect;
            window.removeEventListener("pointermove", handlePointerMove);
            window.removeEventListener("pointerup", handlePointerUp);
        };

        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp, { once: true });
    };

    const handleDetailResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

        event.preventDefault();
        const direction = event.key === "ArrowLeft" ? 24 : -24;
        setDetailPanelWidth((currentWidth) => clampDetailPanelWidth(currentWidth + direction));
    };

    return (
        <section
            ref={layoutRef}
            style={selectedCategory ? ({ "--detail-panel-width": `${detailPanelWidth}px` } as CSSProperties) : undefined}
            className={selectedCategory ? "grid grid-cols-1 gap-3 pb-10 lg:h-[calc(100vh-5.5rem)] lg:grid-cols-[minmax(320px,1fr)_0.5rem_minmax(360px,var(--detail-panel-width))] lg:gap-0 lg:overflow-hidden" : "grid grid-cols-1 gap-3 pb-10 lg:h-[calc(100vh-5.5rem)] lg:overflow-hidden"}
        >
            <div className="min-w-0 space-y-3 lg:h-full lg:overflow-y-auto lg:overscroll-contain lg:pr-2 lg:pb-10">
                {summaryContent}

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-slate-700">
                        <span className="inline-block h-4 w-1 rounded-full bg-slate-800" />
                        수입 카테고리
                    </h3>
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                        <input type="checkbox" checked={appliedOnly} className="size-4 accent-emerald-700"
                            onChange={event => {
                                const checked = event.target.checked;
                                if (checked && !isEditMode && selectedCategory && !hasAppliedRows(selectedCategory)) {
                                    setSelectedCategoryId(null);
                                }
                                setAppliedOnly(checked);
                            }} />
                        반영 항목만 보기
                    </label>
                </div>
                {inactive.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span>미반영 항목 관리</span>
                    {inactive.map(summary => <button key={summary.id} type="button"
                        aria-expanded={selectedCategoryId === summary.id}
                        className="rounded-lg border bg-white px-3 py-2 font-semibold hover:bg-slate-50 aria-expanded:border-blue-500 aria-expanded:text-blue-700"
                        onClick={() => toggleCategory(summary.id)}>{summary.title} 상세</button>)}
                </div>}
                {!cards.length && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-slate-600">
                    반영된 수입이 없습니다. ‘반영 항목만 보기’를 해제하면 전체 항목을 볼 수 있습니다.
                </p>}
                <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))]">
                    {cards.map((summary) => {
                        const percent = totalRevenue > 0 ? (summary.revenue / totalRevenue) * 100 : 0;
                        const selected = summary.id === selectedCategory?.id;
                        const misc = summary.id === "other";
                        const showCommercial = misc && (!appliedOnly || commercialAmount > 0);
                        const priceRows = (appliedOnly ? summary.appliedRows : summary.rows)
                            .slice()
                            .sort((a, b) => a.unitType.supplyArea - b.unitType.supplyArea);

                        const itemCount = misc ? priceRows.length + Number(commercialAmount > 0)
                            : new Set(priceRows.map(row => row.unitType.id)).size;
                        return (
                            <button
                                key={summary.id}
                                type="button"
                                aria-expanded={selected}
                                onClick={() => toggleCategory(summary.id)}
                                className={`group flex min-w-0 flex-col rounded-xl border border-slate-200 border-l-4 bg-white p-4 text-left shadow-sm transition hover:border-slate-300 hover:shadow-md ${summary.border} ${selected ? "ring-2 ring-blue-400 shadow-md" : ""}`}
                            >
                                <div className="flex w-full items-start justify-between gap-3">
                                    <div className="flex min-w-0 items-start gap-3">
                                        <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                                                <Popover>
                                                    <PopoverTrigger asChild>
                                                        <h4
                                                            className="truncate text-lg font-extrabold tracking-tight text-slate-950 cursor-pointer hover:text-blue-600 transition-colors"
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            {summary.title}
                                                            {summary.note ? (
                                                                <span className="ml-1 text-blue-400 text-xs">💬</span>
                                                            ) : (
                                                                <span className="ml-1 text-slate-300 text-xs opacity-0 group-hover:opacity-100 transition-opacity">+ 메모</span>
                                                            )}
                                                        </h4>
                                                    </PopoverTrigger>
                                                    <PopoverContent className="w-80 p-3" side="top" align="start" onClick={(e) => e.stopPropagation()}>
                                                        <div className="space-y-3">
                                                            <div className="space-y-1">
                                                                <label className="text-sm font-medium text-slate-700">카테고리 이름</label>
                                                                <Input
                                                                    type="text"
                                                                    value={summary.title}
                                                                    onChange={(e) => onUpdateCategoryTitle?.(summary.id, e.target.value)}
                                                                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                                                                    className="h-9 text-sm w-full font-medium"
                                                                    placeholder="카테고리 이름..."
                                                                />
                                                            </div>
                                                            <div className="space-y-1">
                                                                <label className="text-sm font-medium text-slate-700">메모</label>
                                                                <Input
                                                                    type="text"
                                                                    value={summary.note || ""}
                                                                    onChange={(e) => onUpdateCategoryNote?.(summary.id, e.target.value)}
                                                                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                                                                    className="h-9 text-sm w-full"
                                                                    placeholder="이 카테고리에 대한 메모..."
                                                                    autoFocus
                                                                />
                                                            </div>
                                                            <p className="text-xs text-slate-400">Enter 또는 바깥을 클릭하면 저장됩니다</p>
                                                        </div>
                                                    </PopoverContent>
                                                </Popover>
                                                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                                    {percent.toFixed(1)}%
                                                </span>
                                                <span className="text-sm text-slate-400">{itemCount}개 {misc ? "항목" : "평형"}</span>
                                                <span className="text-sm text-slate-400">{summary.householdCount}{summary.id === "other" ? "건" : "세대"}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <span
                                                className={`
                                                    inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-bold transition-colors
                                                    ${selected
                                                        ? "border-blue-500 bg-blue-600 text-white shadow-sm"
                                                        : "border-slate-200 bg-slate-50 text-slate-500 group-hover:border-blue-200 group-hover:bg-blue-50 group-hover:text-blue-700"}
                                                `}
                                            >
                                                <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
                                                <span>{selected ? "열림" : "상세"}</span>
                                            </span>
                                        </TooltipTrigger>
                                        <TooltipContent side="top">
                                            {selected ? "다시 클릭하면 상세 패널이 닫힙니다" : "상세 패널 열기"}
                                        </TooltipContent>
                                    </Tooltip>
                                </div>

                                {showCommercial && (
                                    <div className="mt-4 flex w-full flex-wrap justify-between gap-1 rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
                                        <span>{commercialName}</span>
                                        <span>{commercialAmount ? formatKrwEok(commercialAmount, 2) : "계산하기 · 미반영"}</span>
                                    </div>
                                )}
                                {priceRows.length > 0 && <IncomeBreakdown rows={priceRows} misc={misc} />}
                                {!priceRows.length && !showCommercial && (
                                    <span className="mt-4 text-sm text-slate-500">배정된 세대가 없습니다.</span>
                                )}
                                <div
                                    className="mt-auto w-full pt-4 text-right text-2xl font-extrabold tracking-tight text-slate-950"
                                    title={`정확값 ${formatKrwThousands(summary.revenue)}`}
                                >
                                    {formatEok(summary.revenue)}
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>

            {selectedCategory && (
                <div
                    role="separator"
                    aria-label="카테고리와 상세페이지 너비 조절"
                    aria-orientation="vertical"
                    tabIndex={0}
                    onPointerDown={handleDetailResizePointerDown}
                    onKeyDown={handleDetailResizeKeyDown}
                    className="group hidden h-full cursor-col-resize items-stretch justify-center px-0.5 outline-none lg:flex"
                >
                    <span className="h-full w-px bg-slate-200 transition-colors group-hover:bg-blue-400 group-focus-visible:bg-blue-500" />
                </div>
            )}

            {selectedCategory && (
                <aside className="rounded-xl border border-slate-200 bg-white shadow-sm lg:h-full lg:overflow-y-auto lg:overscroll-contain">
                    <div className={`sticky top-0 z-20 rounded-t-xl border-l-[5px] ${selectedCategory.border} border-b border-slate-200 bg-slate-50 p-4 shadow-sm`}>
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex min-w-0 items-center gap-2">
                                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${selectedCategory.color}`} />
                                    <h4 className="truncate text-base font-extrabold tracking-tight text-slate-900">
                                        {selectedCategory.title}
                                    </h4>
                                </div>
                                <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                        {totalRevenue > 0 ? ((selectedCategory.revenue / totalRevenue) * 100).toFixed(1) : "0.0"}%
                                    </span>
                                    <span
                                        className="font-bold text-slate-900 tabular-nums"
                                        title={`정확값 ${formatKrwThousands(selectedCategory.revenue)}`}
                                    >
                                        {formatEok(selectedCategory.revenue)}
                                    </span>
                                    <span className="text-xs text-slate-400">
                                        {selectedCategory.householdCount}{selectedCategory.id === "other" ? "건" : "세대"}
                                    </span>
                                </div>
                            </div>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label="상세 패널 닫기"
                                        className="shrink-0 rounded-full border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                                        onClick={() => setSelectedCategoryId(null)}
                                    >
                                        <X className="h-4 w-4" />
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent side="left">상세 패널 닫기</TooltipContent>
                            </Tooltip>
                        </div>
                        {deficitAllocation && (selectedCategory.id === "member1" || selectedCategory.id === "member2") && (
                            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                                <a className="text-xs font-semibold text-emerald-700 underline" href="#contributions" onClick={deficitAllocation.onExpand}>분담금 설정</a>
                                {!deficitAllocation.unlocked && <span className="text-xs text-slate-600">현재안 잠김</span>}
                                <span className="text-xs text-slate-500">{deficitAllocation.enabled ? scopeLabels[deficitAllocation.scope] : "기본 단가로 계산 중"}</span>
                            </div>
                        )}
                    </div>

                    <div className="rounded-b-xl bg-slate-50/60 p-4">
                        {selectedCategory.id === "other" && (isEditMode || !appliedOnly || commercialAmount > 0) && (
                            <CommercialSalePanel key={String(isEditMode)} settings={commercialSale} editable={isEditMode}
                                possibleDuplicate={selectedCategory.rows.some(row => row.revenue > 0 && /근린|상가|부대시설/.test(row.unitType.name))}
                                onSave={onSaveCommercialSale} />
                        )}
                        {detailRows.length > 0 ? (
                            <div className="space-y-3">
                                {detailRows.map((row) => (
                                    <IncomeDetailRow
                                        key={row.allocation.id}
                                        row={row}
                                        isEditMode={canEditRows}
                                        deficitAllocationEnabled={deficitAllocation?.enabled ?? false}
                                        onUpdateAllocation={onUpdateAllocation}
                                        onUpdateUnitTypeName={onUpdateUnitTypeName}
                                        onDeleteAllocation={onDeleteAllocation}
                                    />
                                ))}
                            </div>
                        ) : selectedCategory.id !== "other" && (
                            <div className="rounded-lg border border-dashed border-slate-200 p-5 text-sm text-slate-500 text-center">
                                등록된 세부 수입 항목이 없습니다.
                            </div>
                        )}

                        {canEditRows && (
                            <div className="mt-6 border-t border-slate-200 pt-6">
                                <h5 className="text-xs font-bold text-slate-500 mb-3 uppercase tracking-wider px-1">항목 추가하기</h5>
                                <div className="grid grid-cols-2 gap-2">
                                    {selectedCategoryId === 'other' ? (
                                        MISC_INCOME_SAMPLES.map((sample) => (
                                            <Button
                                                key={sample.name}
                                                variant="outline"
                                                size="sm"
                                                className="min-w-0 justify-start gap-2 h-11 border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-700 transition-all shadow-sm"
                                                onClick={() => (
                                                    onAddMiscIncomeItem
                                                        ? onAddMiscIncomeItem(sample)
                                                        : onAddAllocation?.('u-misc', 'General')
                                                )}
                                            >
                                                <Plus className="h-3.5 w-3.5 shrink-0" />
                                                <span className="min-w-0 truncate text-left">
                                                    {sample.name}
                                                </span>
                                                <span className="ml-auto shrink-0 text-[11px] text-slate-400">
                                                    {sample.amount > 0 ? formatKrwEok(sample.amount) : "직접 입력"}
                                                </span>
                                            </Button>
                                        ))
                                    ) : (
                                        unitTypes
                                            .filter(type => {
                                                if (selectedCategoryId === 'rental') return type.category === 'RENTAL';
                                                return type.category === 'APARTMENT';
                                            })
                                            .map((type) => (
                                                <Button
                                                    key={type.id}
                                                    variant="outline"
                                                    size="sm"
                                                    className="justify-start gap-2 h-10 border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 transition-all shadow-sm"
                                                    onClick={() => {
                                                        let tier: MemberTier = 'General';
                                                        if (selectedCategoryId === 'member1') tier = '1st';
                                                        else if (selectedCategoryId === 'member2') tier = '2nd';
                                                        onAddAllocation?.(type.id, tier);
                                                    }}
                                                >
                                                    <Plus className="h-3.5 w-3.5" />
                                                    <span className="truncate">{type.name}</span>
                                                </Button>
                                            ))
                                    )}
                                </div>
                                <p className="mt-3 px-1 text-[11px] text-slate-400">
                                    {selectedCategoryId === 'other'
                                        ? "샘플을 선택한 뒤 항목명, 수량, 금액을 수정할 수 있습니다."
                                        : "유형을 선택하면 현재 카테고리에 새로운 수입 항목이 추가됩니다."}
                                </p>
                            </div>
                        )}
                    </div>
                </aside>
            )}
        </section>
    );
}

function IncomeDetailRow({
    row,
    isEditMode,
    deficitAllocationEnabled,
    onUpdateAllocation,
    onUpdateUnitTypeName,
    onDeleteAllocation,
}: {
    row: IncomeRow;
    isEditMode: boolean;
    deficitAllocationEnabled: boolean;
    onUpdateAllocation: (id: string, field: keyof UnitAllocation, value: number | string) => void;
    onUpdateUnitTypeName?: (id: string, name: string) => void;
    onDeleteAllocation?: (id: string) => void;
}) {
    const isMiscIncome = row.unitType.category === 'MISC';
    const isApartment = (row.unitType.category ?? "APARTMENT") === "APARTMENT";
    const isHousehold = isApartment || row.unitType.category === "RENTAL";
    const isMemberAllocation = isApartment && row.allocation.tier !== "General";
    const priceInputId = useId();

    return (
        <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                    {isEditMode && isMiscIncome ? (
                        <div className="space-y-1">
                            <label className="block text-xs text-slate-500">항목명</label>
                            <Input
                                type="text"
                                className="h-8 text-sm font-bold"
                                value={row.unitType.name}
                                onChange={(event) => onUpdateUnitTypeName?.(row.unitType.id, event.target.value)}
                            />
                        </div>
                    ) : (
                        <h5 className="truncate text-sm font-extrabold text-slate-950">
                            {row.unitType.name} · {row.label}
                        </h5>
                    )}
                    <p className="mt-1 text-xs text-slate-500">
                        {isMiscIncome ? '일반 수입 항목' : `공급 ${row.unitType.supplyArea}평 · 전용 ${row.unitType.exclusiveAreaM2}㎡`}
                    </p>
                </div>
                <div className="text-right flex flex-col items-end gap-1">
                    <div className="text-xs text-slate-500">{isMiscIncome ? '항목 합계' : '평형 합계'}</div>
                    <div className="text-base font-extrabold text-slate-950">{formatKrwEok(row.revenue)}</div>
                    {isEditMode && (!isHousehold || row.allocation.count === 0) && (
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            className="text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                            onClick={() => onDeleteAllocation?.(row.allocation.id)}
                        >
                            <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                    )}
                </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                    <label className="mb-1 block text-xs text-slate-500">{isMiscIncome ? '수량' : '세대수'}</label>
                    {isEditMode && !isHousehold ? (
                        <div className="flex items-center gap-1">
                            <Input
                                type="number"
                                className="h-8 text-center text-sm font-medium"
                                value={row.allocation.count}
                                onChange={(event) => onUpdateAllocation(row.allocation.id, "count", Number(event.target.value))}
                            />
                            <span className="text-xs text-slate-400">{isMiscIncome ? '건' : '세대'}</span>
                        </div>
                    ) : (
                        <>
                            <div className="text-sm font-semibold text-slate-700">{row.allocation.count}{isMiscIncome ? '건' : '세대'}</div>
                            {isEditMode && isHousehold && <p className="mt-1 text-xs text-slate-500">상단 평형별 배정에서 변경</p>}
                        </>
                    )}
                </div>

                <div>
                    <label htmlFor={isEditMode ? priceInputId : undefined} className="mb-1 block text-xs text-slate-500">{isMiscIncome ? '금액' : '기본 평당 단가 (원/평)'}</label>
                    {isEditMode ? (
                        <MoneyInput
                            id={priceInputId}
                            value={row.pricePerPyung}
                            onChange={(value) => onUpdateAllocation(row.allocation.id, "targetPricePerPyung", value)}
                        />
                    ) : (
                        <div className="text-right text-sm font-semibold text-slate-700">
                            {isMiscIncome ? formatKrwThousands(row.pricePerPyung) : `${formatKoreanCurrency(row.pricePerPyung)}원`}
                        </div>
                    )}
                </div>
            </div>

            {isMemberAllocation && (
                <dl className="mt-3 space-y-1 rounded-md bg-slate-50 p-3 text-xs">
                    {deficitAllocationEnabled && (
                        <>
                            <div className="flex justify-between gap-2"><dt>기본 분담금 / 세대</dt><dd>{formatKoreanCurrency(row.baseTotalPrice)}원</dd></div>
                            <div className="flex justify-between gap-2 text-amber-700"><dt>적자 추가분담금 / 세대</dt><dd>{formatKoreanCurrency(row.additionalContribution)}원</dd></div>
                        </>
                    )}
                    <div className="flex justify-between gap-2 font-bold"><dt>{deficitAllocationEnabled ? "최종 분담금 / 세대" : "분담금 / 세대"}</dt><dd>{formatKoreanCurrency(row.totalPrice)}원</dd></div>
                    {deficitAllocationEnabled && (
                        <div className="flex justify-between gap-2 text-slate-500"><dt>최종 평당 단가</dt><dd>{formatKoreanCurrency(row.finalPricePerPyung)}원</dd></div>
                    )}
                </dl>
            )}

            {isEditMode && (
                <div className="mt-3">
                    <label className="mb-1 block text-xs text-slate-500">메모</label>
                    <Input
                        type="text"
                        placeholder="—"
                        className="h-8 text-sm"
                        value={row.allocation.note || ""}
                        onChange={(event) => onUpdateAllocation(row.allocation.id, "note", event.target.value)}
                    />
                </div>
            )}
        </div>
    );
}

function MoneyInput({ id, value, onChange }: { id: string; value: number; onChange: (value: number) => void }) {
    const [draft, setDraft] = useState<string | null>(null);

    const handleBlur = () => {
        if (draft !== null) {
            const parsed = parseKoreanMoney(draft);
            if (Number.isFinite(parsed) && parsed !== value) onChange(parsed);
        }
        setDraft(null);
    };

    return (
        <Input
            id={id}
            className="h-8 text-right text-sm"
            value={draft ?? formatKoreanCurrency(value)}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={() => setDraft(value > 0 ? String(value) : "")}
            onBlur={handleBlur}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    (event.target as HTMLInputElement).blur();
                }
            }}
        />
    );
}
