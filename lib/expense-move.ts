import type { AnalysisInputs, CostItem } from "@/types";
import { defaultValues } from "@/constants/defaultValues";

export interface ExpenseMove {
    from: string;
    itemId: string;
    to: string;
    parentId?: string;
}

// Preserve each item's own calculation. Nesting changes presentation, not billing.
export function expenseRows(items: CostItem[]) {
    const rows: { item: CostItem; depth: number; parent?: CostItem; group: CostItem[]; lockedAbove: boolean }[] = [];
    const seen = new Set<string>();
    function visit(item: CostItem, depth: number, lockedAbove: boolean, parent?: CostItem): CostItem[] {
        if (seen.has(item.id)) return [];
        seen.add(item.id);
        const group = [item];
        rows.push({ item, depth, parent, group, lockedAbove });
        for (const child of items.filter(c => c.parentId === item.id)) {
            group.push(...visit(child, depth + 1, lockedAbove || !!item.isLocked, item));
        }
        return group;
    }
    for (const item of items) if (!item.parentId) visit(item, 0, false);
    for (const item of items) if (!seen.has(item.id)) visit(item, 0, false);
    return rows;
}

export function moveExpense(inputs: AnalysisInputs, move: ExpenseMove): AnalysisInputs {
    const { from, to, itemId, parentId } = move;
    const source = inputs.advancedCategories.find(c => c.id === from);
    const target = inputs.advancedCategories.find(c => c.id === to);
    if (!source || !target) return inputs;
    const row = expenseRows(source.items).find(r => r.item.id === itemId);
    if (!row || row.lockedAbove || row.group.some(i => i.isLocked)) return inputs;
    if (from === to && row.item.parentId === parentId) return inputs;
    const ids = new Set(row.group.map(i => i.id));
    if (from !== to && target.items.some(i => ids.has(i.id))) return inputs;
    if (parentId) {
        const parent = expenseRows(target.items).find(r => r.item.id === parentId);
        if (!parent || parent.item.isLocked || parent.lockedAbove || ids.has(parentId)) return inputs;
    }
    const moved = row.group.map(i => i.id === itemId ? { ...i, parentId } : i);
    const advancedCategories = inputs.advancedCategories.map(category => {
        if (category !== source && category !== target) return category;
        const items = category === source ? category.items.filter(i => !ids.has(i.id)) : category.items;
        return { ...category, items: category === target ? [...items, ...moved] : items };
    });
    // Normalization restores missing built-in items unless their home category records the move.
    const deletedDefaultItemIds = { ...inputs.deletedDefaultItemIds };
    if (from !== to) {
        for (const category of defaultValues.advancedCategories) {
            if (category.id !== from && category.id !== to) continue;
            const missing = new Set(deletedDefaultItemIds[category.id]);
            for (const item of category.items) {
                if (!ids.has(item.id)) continue;
                if (category.id === from) missing.add(item.id);
                else missing.delete(item.id);
            }
            deletedDefaultItemIds[category.id] = [...missing];
        }
    }
    return { ...inputs, advancedCategories, deletedDefaultItemIds };
}
