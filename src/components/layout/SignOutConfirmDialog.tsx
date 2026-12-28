import { useState } from 'react';
import { format } from 'date-fns';
import { AlertTriangle, Download, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { loadCachedDataset } from '@/services/localCache';
import { exportDatabaseToJson, triggerFileDownload } from '@/utils/csvExporter';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';

export function SignOutConfirmDialog({
  open,
  onOpenChange,
  unsyncedProfiles,
  onSignedOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unsyncedProfiles: Array<{ id: string; name: string; currency: string }>;
  onSignedOut: () => void;
}) {
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);
  const data = useFinanceStore((s) => s.data);
  const syncNow = useFinanceStore((s) => s.syncNow);
  const switchProfile = useFinanceStore((s) => s.switchProfile);
  const disconnectGoogleDrive = useFinanceStore((s) => s.disconnectGoogleDrive);
  const getUnsyncedProfiles = useFinanceStore((s) => s.getUnsyncedProfiles);

  const [busy, setBusy] = useState<'sync' | 'export' | 'discard' | null>(null);

  const handleSyncAndSignOut = async () => {
    setBusy('sync');
    try {
      const originalProfileId = activeProfileId;
      for (const p of unsyncedProfiles) {
        if (p.id !== useFinanceStore.getState().activeProfileId) {
          await switchProfile(p.id);
        }
        await syncNow({ manual: true });
      }
      const remaining = await getUnsyncedProfiles();
      if (remaining.length > 0) {
        if (useFinanceStore.getState().activeProfileId !== originalProfileId) {
          await switchProfile(originalProfileId, { skipFlushCurrent: true }).catch(() => {});
        }
        toast.error(
          'Some changes could not be synced to Google Drive. Export a JSON backup before signing out.',
        );
        return;
      }
      await disconnectGoogleDrive(true);
      onOpenChange(false);
      onSignedOut();
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadBackup = async () => {
    setBusy('export');
    try {
      const dateStr = format(new Date(), 'yyyy-MM-dd');
      for (const p of unsyncedProfiles) {
        const db =
          p.id === activeProfileId ? data : await loadCachedDataset(p.id);
        if (!db) continue;
        const safeName = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        triggerFileDownload(
          exportDatabaseToJson(db),
          `backup_${safeName}_${dateStr}.json`,
          'application/json',
        );
      }
      toast.success('Downloaded JSON backup for unsynced profile(s)');
    } finally {
      setBusy(null);
    }
  };

  const handleDiscardAndSignOut = async () => {
    setBusy('discard');
    try {
      await disconnectGoogleDrive(true);
      onOpenChange(false);
      onSignedOut();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Unsynced Changes Found"
        description="Signing out clears all local browser caches for privacy on shared devices."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="font-semibold">
                The following profile(s) have changes not yet uploaded to Google Drive:
              </div>
              <ul className="mt-1 list-disc pl-4">
                {unsyncedProfiles.map((p) => (
                  <li key={p.id}>
                    {p.name} ({p.currency})
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Button
              onClick={() => void handleSyncAndSignOut()}
              disabled={busy !== null}
              className="w-full justify-center"
            >
              <RefreshCw className="h-4 w-4" />
              {busy === 'sync' ? 'Syncing & Signing Out...' : 'Sync to Drive & Sign Out'}
            </Button>

            <Button
              variant="outline"
              onClick={() => void handleDownloadBackup()}
              disabled={busy !== null}
              className="w-full justify-center"
            >
              <Download className="h-4 w-4" />
              Download JSON Backup First
            </Button>

            <Button
              variant="danger"
              onClick={() => void handleDiscardAndSignOut()}
              disabled={busy !== null}
              className="w-full justify-center"
            >
              <Trash2 className="h-4 w-4" />
              {busy === 'discard' ? 'Signing Out...' : 'Discard Unsynced Changes & Sign Out'}
            </Button>

            <Button
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={busy !== null}
              className="w-full justify-center"
            >
              Cancel
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
