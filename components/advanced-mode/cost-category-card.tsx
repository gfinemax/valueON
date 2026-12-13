"use client";

import { ExpenseDeleteContext } from "./expense-delete-dialog";
import { useContext, useState, useEffect, useRef } from "react";
import { Plus, Trash2, GripVertical, PanelRight } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { AnnualOperatingCost, CostCategory, CostItem, ProjectTarget, UnitAllocation, UnitType } from "@/types";

import { SortableCostItemRow } from "./sortable-cost-item-row";
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    DragEndEvent
} from "@dnd-kit/core";
import {
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { formatKrwEok, formatKrwThousands, parseKoreanMoney } from "@/utils/currency";
import { expenseRows, type ExpenseMove } from "@/lib/expense-move";
import { calculateCostItemAmount } from "@/lib/analysis";

import { getCategoryColor } from "@/constants/category-colors";

// Remove local CATEGORY_COLORS definition
// const getColors = ... removed


interface CostCategoryDetailsProps {
    destinations?: CostCategory[];
    onMove?: (move: ExpenseMove) => void;
    category: CostCategory;
    projectTarget: ProjectTarget;
    unitAllocations?: UnitAllocation[];
    unitTypes?: UnitType[];
    onUpdateItem: (catId: string, itemId: string, val: number | AnnualOperatingCost) => void;
    onUpdateItemBasis: (catId: string, itemId: string, basis: CostItem['calculationBasis']) => void;
    onUpdateItemCondition?: (catId: string, itemId: string, allocationId: string, amount: number) => void;
    onUpdateItemRate: (catId: string, itemId: string, rate: number) => void;
    onUpdateItemVat: (catId: string, itemId: string, includeVat: boolean, subId?: string) => void;
    onUpdateItemArea?: (catId: string, itemId: string, area: number) => void;
    onUpdateItemMemo: (catId: string, itemId: string, memo: string) => void;
    onToggleItemLock: (catId: string, itemId: string, locked: boolean) => void;
    onAddItem: (catId: string, name: string, amount: number) => void;
    onRemoveCategory: (id: string) => void;
    onRemoveItem: (catId: string, itemId: string) => void;
    onAddSubItem: (catId: string, itemId: string, name: string, amount: number) => void;
    onUpdateSubItem: (catId: string, itemId: string, subItemId: string, field: 'name' | 'amount', value: string | number) => void;
    onRemoveSubItem: (catId: string, itemId: string, subItemId: string) => void;
    onUpdateCategoryMemo: (catId: string, memo: string) => void;
    onUpdateSubItemMemo: (catId: string, itemId: string, subItemId: string, memo: string) => void;
    onUpdateItemName: (catId: string, itemId: string, newName: string) => void;
    onUpdateCategoryTitle: (catId: string, newTitle: string) => void;
    reorderCategoryItem: (catId: string, activeId: string, overId: string) => void;
    highlightItemId?: string;
    allowItemMoving?: boolean;
    allowCategoryAdding?: boolean;
    allowItemDeleting?: boolean;
    forceItemsLocked?: boolean;
}

interface CostCategoryCardProps extends CostCategoryDetailsProps {
    totalExpense?: number;
    dragAttributes?: React.HTMLAttributes<HTMLDivElement>;
    dragListeners?: React.HTMLAttributes<HTMLDivElement>;
    isExpanded?: boolean;
    isSelected?: boolean;
    onSelect?: () => void;
}

export function CostCategoryDetails({
    category,
    projectTarget,
    unitAllocations,
    unitTypes,
    onUpdateItem,
    onUpdateItemBasis,
    onUpdateItemCondition,
    onUpdateItemRate,
    onUpdateItemVat,
    onUpdateItemArea,
    onUpdateItemMemo,
    onToggleItemLock,
    onAddItem,
    onRemoveItem,
    onAddSubItem,
    onUpdateSubItem,
    onRemoveSubItem,
    onUpdateSubItemMemo,
    onUpdateItemName,
    reorderCategoryItem,
    destinations = [], onMove, allowItemMoving = true,
    highlightItemId,
    allowCategoryAdding = true,
    allowItemDeleting = true,
    forceItemsLocked = false,
}: CostCategoryDetailsProps) {
    const colors = getCategoryColor(category.title);

    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 8,
            },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

    // We always pass sensors to avoid Hook errors about changing array size.
    // Dragging is disabled by not passing listeners to items.

    function handleDragEnd(event: DragEndEvent) {
        const { active, over } = event;

        if (over && active.id !== over.id) {
            reorderCategoryItem(category.id, active.id as string, over.id as string);
        }
    }

    const [move, setMove] = useState<ExpenseMove | null>(null);
    const rows = expenseRows(category.items);
    const moving = rows.find(r => r.item.id === move?.itemId);
    const target = destinations.find(c => c.id === move?.to);
    const parents = expenseRows(target?.items ?? []).filter(r =>
        !r.lockedAbove && !r.item.isLocked && !moving?.group.some(i => i.id === r.item.id));
    const canMove = move && moving && target && allowItemMoving && !forceItemsLocked &&
        !moving.lockedAbove && !moving.group.some(i => i.isLocked) &&
        (move.from !== move.to || move.parentId !== moving.item.parentId) &&
        (!move.parentId || parents.some(p => p.item.id === move.parentId));
    const subtotal = (items: CostItem[]) => items.reduce((sum, item) =>
        sum + calculateCostItemAmount(item, { projectTarget, unitAllocations }), 0);
    const [isAddItemOpen, setIsAddItemOpen] = useState(false);
    const [newItemName, setNewItemName] = useState("");
    const [newItemAmount, setNewItemAmount] = useState("");

    const handleAddItemSubmit = () => {
        if (!newItemName.trim()) return;
        const amount = parseKoreanMoney(newItemAmount) || 0;
        if (!isNaN(amount)) {
            onAddItem(category.id, newItemName.trim(), amount);
            setIsAddItemOpen(false);
            setNewItemName("");
            setNewItemAmount("");
        } else {
            alert("올바른 금액 형식이 아닙니다.");
        }
    };

    return (
        <CardContent className={`p-3 ${colors.bg}`}>
            {move && moving && onMove && (
                <Dialog open onOpenChange={open => { if (!open) setMove(null); }}>
                    <DialogContent className="sm:max-w-md">
                        <DialogHeader>
                            <DialogTitle>지출 항목 이동</DialogTitle>
                            <DialogDescription>{category.title} · {moving.item.name} {moving.group.length > 1 && "(하위 항목 포함)"}</DialogDescription>
                        </DialogHeader>
                        <label className="grid gap-2 text-sm font-semibold">이동할 카테고리
                            <select className="w-full min-w-0 rounded-lg border bg-white p-2.5" value={move.to}
                                onChange={e => setMove({ ...move, to: e.target.value, parentId: undefined })}>
                                {destinations.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                            </select>
                        </label>
                        <label className="grid gap-2 text-sm font-semibold">상위 항목
                            <select className="w-full min-w-0 rounded-lg border bg-white p-2.5" value={move.parentId ?? ""}
                                onChange={e => setMove({ ...move, parentId: e.target.value || undefined })}>
                                <option value="">독립 항목으로 이동</option>
                                {parents.map(({item, depth}) => <option key={item.id} value={item.id}>
                                    {"　".repeat(depth)}{item.name} 아래 세부항목
                                </option>)}
                            </select>
                        </label>
                        <div className="space-y-1 rounded-xl bg-blue-50 p-3 text-sm text-blue-950">
                            <b>이동 금액 {subtotal(moving.group).toLocaleString("ko-KR")}원</b>
                            <p>계산식과 메모를 유지하며 총사업비는 그대로입니다.</p>
                            {move.parentId && <p>상위 항목의 기존 금액과 별도로 계산해 소계에 더합니다.</p>}
                        </div>
                        <DialogFooter>
                            <Button variant="outline" onClick={() => setMove(null)}>취소</Button>
                            <Button disabled={!canMove} onClick={() => {
                                onMove(move);
                                setMove(null);
                            }}>이동하기</Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            )}
            <div className="space-y-1.5 mb-2">
                <DndContext
                    id={`dnd-context-${category.id}`}
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleDragEnd}
                >
                    <SortableContext
                        items={rows.map(r => r.item.id)}
                        strategy={verticalListSortingStrategy}
                    >
                        {rows.map(({item, group, parent, depth, lockedAbove}) => (
                            <div key={item.id} data-expense-id={item.id}
                                className={parent ? "border-l-2 border-blue-200 pl-3" : ""}
                                style={{ marginLeft: Math.min(depth, 3) * 8 }}>
                            {parent && <p className="pt-2 text-xs font-semibold text-blue-700">↳ {parent.name} · 세부항목</p>}
                            <SortableCostItemRow
                                onMove={onMove && allowItemMoving && !group.some(i => i.isLocked) ? () =>
                                    setMove({ from: category.id, to: category.id, itemId: item.id, parentId: item.parentId }) : undefined}
                                id={item.id}
                                name={item.name}
                                amount={item.amount}
                                operatingCost={item.operatingCost}
                                calculationBasis={item.calculationBasis}
                                mixConditions={item.mixConditions}
                                projectTarget={projectTarget}
                                unitAllocations={unitAllocations}
                                unitTypes={unitTypes}
                                onUpdate={(itemId, val) => onUpdateItem(category.id, itemId, val)}
                                onUpdateBasis={(itemId, basis) => onUpdateItemBasis(category.id, itemId, basis)}
                                onUpdateCondition={(itemId, allocId, val) => onUpdateItemCondition?.(category.id, itemId, allocId, val)}
                                onUpdateRate={(itemId, rate) => onUpdateItemRate(category.id, itemId, rate)}
                                includeVat={item.includeVat}
                                onUpdateVat={(included, subId) => onUpdateItemVat(category.id, item.id, included, subId)}
                                onUpdateArea={(itemId, area) => onUpdateItemArea?.(category.id, itemId, area)}
                                onUpdateMemo={(itemId, memo) => onUpdateItemMemo(category.id, itemId, memo)}
                                onToggleLock={(itemId, locked) => onToggleItemLock(category.id, itemId, locked)}
                                onRemove={(itemId) => onRemoveItem(category.id, itemId)}
                                applicationRate={item.applicationRate}
                                manualArea={item.manualArea}
                                memo={item.note}
                                isLocked={forceItemsLocked || lockedAbove || item.isLocked}
                                isLockForced={forceItemsLocked || lockedAbove}
                                subItems={item.subItems}
                                onAddSubItem={(name, amount) => onAddSubItem(category.id, item.id, name, amount)}
                                onUpdateSubItem={(subId, field, val) => onUpdateSubItem(category.id, item.id, subId, field, val)}
                                onRemoveSubItem={(subId) => onRemoveSubItem(category.id, item.id, subId)}
                                onUpdateSubItemMemo={(subId, memo) => onUpdateSubItemMemo(category.id, item.id, subId, memo)}
                                onUpdateName={(itemId, newName) => onUpdateItemName(category.id, itemId, newName)}
                                isHighlighted={item.id === highlightItemId}
                                compact
                                allowCategoryAdding={allowCategoryAdding}
                                allowItemDeleting={allowItemDeleting && group.length === 1}
                            />
                            {group.length > 1 && <p className="rounded-lg bg-white px-3 py-2 text-right text-xs font-semibold text-blue-800">
                                하위 항목 포함 소계 {subtotal(group).toLocaleString("ko-KR")}원
                            </p>}
                            </div>
                        ))}
                    </SortableContext>
                </DndContext>
            </div>
            {allowCategoryAdding && (
                <Dialog open={isAddItemOpen} onOpenChange={setIsAddItemOpen}>
                    <DialogTrigger asChild>
                        <Button
                            variant="ghost"
                            size="sm"
                            className="w-full text-blue-600 hover:bg-blue-100 hover:text-blue-700 py-1.5 h-auto border border-dashed border-blue-300 rounded-lg mt-2"
                        >
                            <Plus className="h-4 w-4 mr-1" /> 항목 추가하기
                        </Button>
                    </DialogTrigger>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>새 항목 추가</DialogTitle>
                            <DialogDescription>{category.title}에 추가할 항목 정보를 입력하세요.</DialogDescription>
                        </DialogHeader>
                        <div className="py-4 space-y-4">
                            <div className="space-y-2">
                                <label className="text-sm font-medium">항목명</label>
                                <Input
                                    value={newItemName}
                                    onChange={(e) => setNewItemName(e.target.value)}
                                    placeholder="예: 추가 공사비"
                                    autoFocus
                                />
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-medium">금액 (원)</label>
                                <Input
                                    value={newItemAmount}
                                    onChange={(e) => setNewItemAmount(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleAddItemSubmit()}
                                    placeholder="예: 1000만원, 1.5억, 500000"
                                />
                            </div>
                        </div>
                        <DialogFooter>
                            <Button variant="outline" onClick={() => setIsAddItemOpen(false)}>취소</Button>
                            <Button onClick={handleAddItemSubmit}>추가</Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            )}
        </CardContent>
    );
}

export function CostCategoryCard({
    category,
    projectTarget,
    unitAllocations,
    totalExpense = 0,
    onRemoveCategory,
    onUpdateCategoryMemo,
    onUpdateCategoryTitle,
    dragAttributes,
    dragListeners,
    isExpanded: initialExpanded,
    isSelected = false,
    onSelect,
    allowItemDeleting = true,
}: CostCategoryCardProps) {
    const cardRef = useRef<HTMLDivElement>(null);
    const colors = getCategoryColor(category.title);

    useEffect(() => {
        if (initialExpanded || isSelected) {
            setTimeout(() => {
                cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 100);
        }
    }, [initialExpanded, isSelected]);

    // Calculate actual total value
    const totalAmount = category.items.reduce(
        (acc, item) => acc + calculateCostItemAmount(item, { projectTarget, unitAllocations }),
        0
    );

    const percentage = totalExpense > 0 ? (totalAmount / totalExpense) * 100 : 0;

    const formatMoney = (val: number) => formatKrwEok(val);

    const requestDelete = useContext(ExpenseDeleteContext);
    const handleDeleteCategory = (e: React.MouseEvent) => {
        e.stopPropagation();
        requestDelete?.({
            title: "카테고리 삭제",
            description: "‘" + category.title + "’ 카테고리와 포함된 항목 " + category.items.length + "개 및 모든 세부항목이 삭제됩니다.",
            blocked: category.items.some(item => item.isLocked) ? "잠긴 항목이 포함되어 있습니다. 해당 항목의 잠금을 먼저 해제해 주세요." : undefined,
            confirm: () => onRemoveCategory(category.id),
        });
    };

    return (
        <Card ref={cardRef} className={`
            group overflow-hidden py-0 gap-0 transition-all duration-300 ease-out border-l-[5px]
            ${colors.border}
            ${isSelected ? "min-h-[86px] ring-2 ring-blue-400 shadow-md border-y-slate-200 border-r-slate-200" : "min-h-[86px] hover:shadow-md border-y-slate-200 border-r-slate-200"}
            ${initialExpanded || isSelected ? "animate-pulse-once" : ""}
        `}>
            <CardHeader
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-controls={`${category.id}-detail-panel`}
                className="p-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/30"
                onClick={onSelect}
                onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelect?.();
                    }
                }}
            >
                {/* Top Row: Title + Drag + Delete */}
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                        {/* Drag Handle */}
                        {dragListeners && (
                            <div
                                {...dragAttributes}
                                {...dragListeners}
                                className="cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 p-1 rounded hover:bg-slate-100 touch-none"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <GripVertical className="w-5 h-5" />
                            </div>
                        )}

                        <Popover>
                            <PopoverTrigger asChild>
                                <span
                                    className="truncate text-base font-bold text-slate-800 tracking-tight cursor-pointer hover:text-blue-600 transition-colors"
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {category.title}
                                    {category.note ? (
                                        <span className="ml-1 text-blue-400 text-xs">💬</span>
                                    ) : (
                                        <span className="ml-1 text-slate-300 text-xs opacity-0 group-hover:opacity-100 transition-opacity">+ 메모</span>
                                    )}
                                </span>
                            </PopoverTrigger>
                            <PopoverContent className="w-80 p-3" side="top" align="start" onClick={(e) => e.stopPropagation()}>
                                <div className="space-y-3">
                                    <div className="space-y-1">
                                        <label className="text-sm font-medium text-slate-700">카테고리 이름</label>
                                        <Input
                                            type="text"
                                            value={category.title}
                                            onChange={(e) => onUpdateCategoryTitle(category.id, e.target.value)}
                                            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                                            className="h-9 text-sm w-full font-medium"
                                            placeholder="카테고리 이름..."
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-sm font-medium text-slate-700">메모</label>
                                        <Input
                                            type="text"
                                            value={category.note || ""}
                                            onChange={(e) => onUpdateCategoryMemo(category.id, e.target.value)}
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
                        {allowItemDeleting && (
                            <button
                                onClick={handleDeleteCategory}
                                className="text-slate-300 hover:text-red-500 p-1 rounded-full hover:bg-red-50 transition-colors opacity-0 group-hover:opacity-100"
                                title="카테고리 삭제"
                            >
                                <Trash2 className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <span
                                className={`
                                    flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-bold transition-colors
                                    ${isSelected
                                        ? "border-blue-500 bg-blue-600 text-white shadow-sm"
                                        : "border-slate-200 bg-slate-50 text-slate-500 group-hover:border-blue-200 group-hover:bg-blue-50 group-hover:text-blue-700"}
                                `}
                            >
                                <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{isSelected ? "열림" : "상세"}</span>
                            </span>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                            {isSelected ? "다시 클릭하면 상세 패널이 닫힙니다" : "상세 패널 열기"}
                        </TooltipContent>
                    </Tooltip>
                </div>

                {/* Bottom Row: Amount + Percentage */}
                <div className="mt-2 grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-2">
                    <span className="text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                        {percentage.toFixed(1)}%
                    </span>
                    <span className="text-xs text-slate-400">
                        항목 {category.items.length}개
                    </span>
                    <span
                        className={`justify-self-end text-lg font-extrabold ${totalAmount === 0 ? 'text-slate-300' : 'text-slate-900'}`}
                        title={`정확값 ${formatKrwThousands(totalAmount)}`}
                    >
                        {formatMoney(totalAmount)}
                    </span>
                </div>
            </CardHeader>
        </Card>
    );
}
