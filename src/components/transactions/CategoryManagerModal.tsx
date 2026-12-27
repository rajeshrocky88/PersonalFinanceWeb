import React, { useEffect, useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  BUDGET_GROUPS,
  BudgetGroup,
  CATEGORY_TYPES,
  Category,
  CategoryType,
} from '@/types/finance';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import {
  CATEGORY_ICON_KEYWORDS,
  CATEGORY_ICON_OPTIONS,
  CategoryIcon,
} from '@/components/ui/CategoryIcon';

const COLOR_SWATCHES = [
  '#2563EB',
  '#0EA5E9',
  '#10B981',
  '#22C55E',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#8B5CF6',
  '#6366F1',
  '#14B8A6',
  '#64748B',
];

const GROUP_LABELS: Record<BudgetGroup, string> = {
  fixed: 'Fixed',
  flexible: 'Flexible',
  non_monthly: 'Non-Monthly',
};

export function CategoryManagerModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const rawCategories = useFinanceStore((s) => s.data.categories);
  const categories = useMemo(() => rawCategories.filter((c) => !c.isDeleted), [rawCategories]);
  const addCategory = useFinanceStore((s) => s.addCategory);
  const updateCategory = useFinanceStore((s) => s.updateCategory);
  const deleteCategory = useFinanceStore((s) => s.deleteCategory);

  const [editing, setEditing] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<CategoryType>('expense');
  const [budgetGroup, setBudgetGroup] = useState<BudgetGroup>('flexible');
  const [color, setColor] = useState(COLOR_SWATCHES[0]);
  const [icon, setIcon] = useState('tag');
  const [iconSearch, setIconSearch] = useState('');
  const [pendingDeleteCat, setPendingDeleteCat] = useState<Category | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState<string>('');

  const filteredIcons = useMemo(() => {
    const q = iconSearch.trim().toLowerCase();
    if (!q) return CATEGORY_ICON_OPTIONS;
    return CATEGORY_ICON_OPTIONS.filter((ic) => {
      const kw = (CATEGORY_ICON_KEYWORDS[ic] ?? '').toLowerCase();
      return ic.includes(q) || kw.includes(q);
    });
  }, [iconSearch]);

  const typeCounts = useMemo(() => {
    const counts: Record<CategoryType, number> = { expense: 0, income: 0, transfer: 0 };
    for (const c of categories) {
      counts[c.type] = (counts[c.type] ?? 0) + 1;
    }
    return counts;
  }, [categories]);

  const resetForm = () => {
    setEditing(null);
    setName('');
    setType('expense');
    setBudgetGroup('flexible');
    setColor(COLOR_SWATCHES[0]);
    setIcon('tag');
    setIconSearch('');
  };

  useEffect(() => {
    if (!open) {
      resetForm();
      setPendingDeleteCat(null);
    }
  }, [open]);

  const startEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setType(cat.type);
    setBudgetGroup(cat.budgetGroup);
    setColor(cat.color);
    setIcon(cat.icon);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Category name is required');
      return;
    }

    const duplicate = categories.some(
      (c) =>
        c.id !== editing?.id &&
        c.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      toast.error(`A category named "${trimmed}" already exists`);
      return;
    }

    if (editing) {
      updateCategory(editing.id, {
        name: trimmed,
        type,
        budgetGroup,
        color,
        icon,
      });
    } else {
      addCategory({
        name: trimmed,
        type,
        budgetGroup,
        color,
        icon,
      });
    }
    resetForm();
  };

  const requestDelete = (cat: Category) => {
    const alternatives = categories.filter((c) => c.id !== cat.id && c.type === cat.type);
    if (alternatives.length === 0) {
      toast.error(`Cannot delete "${cat.name}" — at least one ${cat.type} category is required.`);
      return;
    }
    setReassignTargetId(alternatives[0].id);
    setPendingDeleteCat(cat);
  };

  const confirmDelete = () => {
    if (!pendingDeleteCat) return;
    const ok = deleteCategory(pendingDeleteCat.id, reassignTargetId);
    if (ok && editing?.id === pendingDeleteCat.id) resetForm();
    setPendingDeleteCat(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Manage Categories"
        description="Create, edit, color-code, and organize categories into Fixed, Flexible, or Non-Monthly budget groups."
        maxWidthClass="max-w-3xl"
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-5">
          {/* Form */}
          <form
            onSubmit={handleSave}
            className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 md:col-span-2 dark:border-slate-800 dark:bg-slate-800/40"
          >
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {editing ? 'Edit Category' : 'New Category'}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Name
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Pet Care"
                required
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Category Type
              </label>
              <Select
                value={type}
                onChange={(e) => setType(e.target.value as CategoryType)}
              >
                {CATEGORY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Budget Group
              </label>
              <Select
                value={budgetGroup}
                onChange={(e) => setBudgetGroup(e.target.value as BudgetGroup)}
              >
                {BUDGET_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {GROUP_LABELS[g]}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Color
              </label>
              <div className="flex flex-wrap gap-1.5">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setColor(swatch)}
                    className={`h-6 w-6 rounded-full border-2 transition cursor-pointer ${
                      color === swatch
                        ? 'scale-110 border-slate-900 dark:border-white'
                        : 'border-transparent'
                    }`}
                    style={{ backgroundColor: swatch }}
                    aria-label={`Color ${swatch}`}
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="category-icon-search"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Icon ({CATEGORY_ICON_OPTIONS.length})
                </label>
              </div>
              <Input
                id="category-icon-search"
                value={iconSearch}
                onChange={(e) => setIconSearch(e.target.value)}
                placeholder="Search icons (e.g. coffee, pet, gym, gas)..."
                className="mb-2 h-8 text-xs"
              />
              <div className="grid max-h-36 grid-cols-6 gap-1.5 overflow-y-auto pr-1">
                {filteredIcons.map((ic) => {
                  const label = CATEGORY_ICON_KEYWORDS[ic]?.split(' ')[0] ?? ic;
                  return (
                    <button
                      key={ic}
                      type="button"
                      onClick={() => setIcon(ic)}
                      className={`flex h-8 items-center justify-center rounded-lg border text-slate-600 transition cursor-pointer dark:text-slate-300 ${
                        icon === ic
                          ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900'
                      }`}
                      title={`${label} (${ic})`}
                      aria-label={`Select ${label} icon`}
                    >
                      <CategoryIcon name={ic} className="h-4 w-4" />
                    </button>
                  );
                })}
                {filteredIcons.length === 0 && (
                  <div className="col-span-6 py-3 text-center text-[11px] text-slate-400">
                    No matching icons
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              {editing && (
                <Button variant="outline" size="sm" onClick={resetForm} className="flex-1">
                  Cancel
                </Button>
              )}
              <Button type="submit" size="sm" className="flex-1">
                {editing ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {editing ? 'Update' : 'Add Category'}
              </Button>
            </div>
          </form>

          {/* List */}
          <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1 md:col-span-3">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
                    style={{ backgroundColor: cat.color }}
                  >
                    <CategoryIcon name={cat.icon} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {cat.name}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <Badge variant="neutral">{GROUP_LABELS[cat.budgetGroup]}</Badge>
                      <Badge
                        variant={
                          cat.type === 'income'
                            ? 'success'
                            : cat.type === 'transfer'
                              ? 'info'
                              : 'neutral'
                        }
                      >
                        {cat.type}
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => startEdit(cat)}
                    aria-label={`Edit ${cat.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={(typeCounts[cat.type] ?? 0) <= 1}
                    title={
                      (typeCounts[cat.type] ?? 0) <= 1
                        ? `At least one ${cat.type} category is required`
                        : `Delete ${cat.name}`
                    }
                    onClick={() => requestDelete(cat)}
                    aria-label={`Delete ${cat.name}`}
                    className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <ConfirmDialog
          open={Boolean(pendingDeleteCat)}
          onOpenChange={(o) => !o && setPendingDeleteCat(null)}
          title={`Delete Category "${pendingDeleteCat?.name ?? ''}"?`}
          description="Any transactions or rules using this category will be reassigned to the category you select below."
          confirmLabel="Delete Category"
          onConfirm={confirmDelete}
        >
          {pendingDeleteCat && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Reassign existing items to
              </label>
              <Select
                value={reassignTargetId}
                onChange={(e) => setReassignTargetId(e.target.value)}
              >
                {categories
                  .filter((c) => c.id !== pendingDeleteCat.id && c.type === pendingDeleteCat.type)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            </div>
          )}
        </ConfirmDialog>
      </DialogContent>
    </Dialog>
  );
}
