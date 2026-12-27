import React, { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  PROFILE_COLORS,
  ProfileSummary,
  SUPPORTED_CURRENCIES,
} from '@/types/finance';
import { cn } from '@/utils/cn';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input, Select } from '@/components/ui/Input';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export function ProfileManagerModal({
  open,
  onOpenChange,
  onOpenCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenCreate: () => void;
}) {
  const profilesRegistry = useFinanceStore((s) => s.profilesRegistry);
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);
  const isSwitchingProfile = useFinanceStore((s) => s.isSwitchingProfile);
  const switchProfile = useFinanceStore((s) => s.switchProfile);
  const updateProfile = useFinanceStore((s) => s.updateProfile);
  const deleteProfile = useFinanceStore((s) => s.deleteProfile);

  const activeProfiles = useMemo(
    () => profilesRegistry.profiles.filter((p) => !p.isDeleted),
    [profilesRegistry.profiles],
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCurrency, setEditCurrency] = useState('USD');
  const [editColor, setEditColor] = useState<string>(PROFILE_COLORS[0]);
  const [pendingDelete, setPendingDelete] = useState<ProfileSummary | null>(null);

  const startEdit = (profile: ProfileSummary) => {
    setEditingId(profile.id);
    setEditName(profile.name);
    setEditCurrency(profile.currency);
    setEditColor(profile.color);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!editingId || !trimmed) return;
    const duplicate = activeProfiles.some(
      (p) => p.id !== editingId && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      toast.error(`A profile named "${trimmed}" already exists`);
      return;
    }
    await updateProfile(editingId, {
      name: trimmed,
      currency: editCurrency,
      color: editColor,
    });
    setEditingId(null);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          title="Manage Finance Profiles"
          description="Rename profiles, change display currency, or switch between completely separate ledgers in your Google Drive."
          maxWidthClass="max-w-xl"
        >
          <div className="space-y-3">
            {activeProfiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              const isEditing = editingId === profile.id;

              return (
                <div
                  key={profile.id}
                  className={cn(
                    'rounded-xl border p-3.5 transition',
                    isActive
                      ? 'border-blue-300 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-950/20'
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900',
                  )}
                >
                  {isEditing ? (
                    <form onSubmit={handleSaveEdit} className="space-y-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Input
                          aria-label="Profile name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Profile name"
                          required
                          autoFocus
                        />
                        <Select
                          aria-label="Profile currency"
                          value={editCurrency}
                          onChange={(e) => setEditCurrency(e.target.value)}
                        >
                          {SUPPORTED_CURRENCIES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.code} ({c.symbol}) — {c.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {PROFILE_COLORS.map((swatch) => (
                            <button
                              key={swatch}
                              type="button"
                              onClick={() => setEditColor(swatch)}
                              aria-label={`Select color ${swatch}`}
                              className={cn(
                                'flex h-6 w-6 items-center justify-center rounded-full cursor-pointer',
                                editColor === swatch &&
                                  'ring-2 ring-slate-900 ring-offset-1 dark:ring-slate-100',
                              )}
                              style={{ backgroundColor: swatch }}
                            >
                              {editColor === swatch && (
                                <Check className="h-3 w-3 text-white" />
                              )}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </Button>
                          <Button type="submit" size="sm">
                            Save
                          </Button>
                        </div>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full"
                          style={{ backgroundColor: profile.color }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {profile.name}
                            </span>
                            <Badge variant="neutral">{profile.currency}</Badge>
                            {isActive && <Badge variant="info">Active</Badge>}
                          </div>
                          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {profile.dataFileName}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {!isActive && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isSwitchingProfile}
                            onClick={() => {
                              void switchProfile(profile.id).then(() => {
                                onOpenChange(false);
                              });
                            }}
                          >
                            Switch
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => startEdit(profile)}
                          aria-label={`Rename or edit ${profile.name}`}
                          title="Rename / Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={activeProfiles.length <= 1}
                          onClick={() => setPendingDelete(profile)}
                          aria-label={`Delete ${profile.name}`}
                          title={
                            activeProfiles.length <= 1
                              ? 'At least one profile is required'
                              : 'Remove profile'
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                onOpenCreate();
              }}
            >
              <Plus className="h-4 w-4" />
              New Profile
            </Button>
            <Button type="button" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null);
        }}
        title={`Remove "${pendingDelete?.name ?? ''}"?`}
        description={`This removes "${pendingDelete?.name ?? ''}" from your profile switcher and clears its local cache. Its JSON file (${pendingDelete?.dataFileName ?? ''}) remains untouched in Google Drive if you ever want to recover it.`}
        confirmLabel="Remove Profile"
        variant="danger"
        onConfirm={() => {
          if (pendingDelete) {
            void deleteProfile(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />
    </>
  );
}
