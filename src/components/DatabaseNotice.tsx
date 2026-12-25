import { useState } from 'react';
import { Database, TriangleAlert } from 'lucide-react';
import { db, type DatabaseStatus } from '../lib/db';

interface DatabaseNoticeProps {
  status: DatabaseStatus;
  onChange: (status: DatabaseStatus) => void;
}

const box = 'mx-4 mt-4 p-4 rounded-xl bg-card border text-sm';
const button = 'h-11 px-4 rounded-lg text-sm font-medium min-h-[44px] disabled:opacity-50';

/** Tells the user what is happening to their saved receipts. */
export default function DatabaseNotice({ status, onChange }: DatabaseNoticeProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lateNote, setLateNote] = useState<string | null>(null);

  if (status.kind === 'opening' || status.kind === 'ready') return null;

  if (status.kind === 'upgrading') {
    return (
      <div role="status" className={`${box} border-primary/50`}>
        <p className="font-semibold flex items-center gap-2"><Database className="w-4 h-4 text-primary" />Upgrading your receipt database</p>
        <p className="text-xs text-muted-foreground mt-1">
          Keep this page open and close other Receipt Ledger tabs. Your existing receipts are being copied, not changed.
        </p>
      </div>
    );
  }

  if (status.kind === 'upgrade-failed' || status.kind === 'error') {
    return (
      <div role="alert" className={`${box} border-destructive/60`}>
        <p className="font-semibold flex items-center gap-2">
          <TriangleAlert className="w-4 h-4 text-destructive" />
          {status.kind === 'error' ? 'Your receipts could not be opened' : 'The database upgrade did not finish'}
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          {status.kind === 'error'
            ? 'Nothing has been deleted. Close other Receipt Ledger tabs and try again. Do not clear this site’s data, or your receipts will be lost.'
            : 'Your receipts are safe and you can keep using the app with the old database. Download a CSV copy in Settings, then try again. Do not clear this site’s data.'}
        </p>
        <p className="text-xs text-muted-foreground mt-1 break-words">Details: {status.message}</p>
        <button onClick={() => location.reload()} className={`${button} mt-3 bg-secondary text-secondary-foreground`}>
          Try again
        </button>
      </div>
    );
  }

  const removeOld = async () => {
    setDeleting(true);
    setError(null);
    try {
      const late = await db.deleteOldCopy();
      if (late === 0) {
        onChange({ kind: 'ready' });
        return;
      }
      setLateNote(`${late} more receipt${late === 1 ? ' was' : 's were'} saved in the old version by another tab, so nothing was deleted. Copied now: close your other Receipt Ledger tabs, check the list, then delete the old copy.`);
      setConfirming(false);
      setDeleting(false);
      onChange({ kind: 'upgraded', receipts: status.receipts + late });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the old copy.');
      setDeleting(false);
    }
  };

  return (
    <div role="status" className={`${box} border-border`}>
      <p className="font-semibold flex items-center gap-2"><Database className="w-4 h-4 text-primary" />Your receipt database was upgraded</p>
      <p className="text-xs text-muted-foreground mt-1">
        {confirming
          ? 'Delete the old copy for good? Check first that all your receipts are listed here.'
          : `${status.receipts} receipt${status.receipts === 1 ? ' was' : 's were'} copied to the new version. The old copy is still on this device. Check that your receipts are all here, then delete it to free the space.`}
      </p>
      {lateNote && <p role="alert" className="text-xs mt-1">{lateNote}</p>}
      {error && <p role="alert" className="text-xs text-destructive mt-1">{error}</p>}
      <div className="flex gap-2 mt-3">
        {confirming ? (
          <>
            <button onClick={removeOld} disabled={deleting} className={`${button} bg-destructive text-destructive-foreground`}>
              {deleting ? 'Deleting…' : 'Delete old copy'}
            </button>
            <button onClick={() => setConfirming(false)} disabled={deleting} className={`${button} bg-secondary text-secondary-foreground`}>
              Keep it
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setConfirming(true)} className={`${button} bg-secondary text-secondary-foreground`}>
              Delete old copy…
            </button>
            <button onClick={() => onChange({ kind: 'ready' })} className={`${button} text-muted-foreground`}>
              Not now
            </button>
          </>
        )}
      </div>
    </div>
  );
}
