import type { PGlite } from '@electric-sql/pglite';

/**
 * Moves receipts from the PostgreSQL 18 database (PGlite 0.5) to the
 * PostgreSQL 19 one (PGlite 0.6). A newer Postgres cannot open an older data
 * directory, so the old engine reads the rows and the new engine writes them.
 * The old database is only ever read here; the user decides when to delete it.
 */

export const OLD_DATA_DIR = 'idb://receipt-ledger';
export const NEW_DATA_DIR = 'idb://receipt-ledger-pg19';
const OLD_IDB_NAME = '/pglite/receipt-ledger';
const MARKER = 'pg18_import';

// Parents before children, so foreign keys hold while copying
const TABLES = ['merchants', 'receipts', 'line_items'] as const;

export const META_SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

/** Checks for the old database without creating it. */
export function oldDatabaseExists(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(OLD_IDB_NAME);
    let created = false;
    req.onupgradeneeded = () => {
      created = true;
      req.transaction?.abort();
    };
    req.onsuccess = () => {
      req.result.close();
      resolve(true);
    };
    req.onerror = () => (created ? resolve(false) : reject(req.error));
  });
}

export function deleteOldDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(OLD_IDB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other Receipt Ledger tabs and try again.'));
  });
}

export async function openOldDatabase(): Promise<PGlite> {
  const { PGlite: OldPGlite } = await import('pglite-pg18');
  const old = new OldPGlite(OLD_DATA_DIR);
  await old.waitReady;
  // Same query API; only the engine version differs
  return old as unknown as PGlite;
}

export async function isUpgradeDone(db: PGlite): Promise<boolean> {
  const { rows } = await db.query('SELECT 1 FROM app_meta WHERE key = $1', [MARKER]);
  return rows.length > 0;
}

export async function markUpgradeDone(db: Pick<PGlite, 'query'>, receipts: number): Promise<void> {
  await db.query('INSERT INTO app_meta (key, value) VALUES ($1, $2)', [MARKER, String(receipts)]);
}

/** Copies every row in one transaction, so a failure leaves the new database empty. */
export async function copyReceipts(from: PGlite, to: PGlite): Promise<number> {
  return to.transaction(async tx => {
    let receipts = 0;
    for (const table of TABLES) {
      const { rows: ids } = await from.query<{ id: number }>(`SELECT id FROM ${table} ORDER BY id`);
      for (const { id } of ids) {
        // One row at a time: receipts hold whole photos
        const { rows } = await from.query<{ row: string }>(
          `SELECT row_to_json(t)::text AS row FROM ${table} t WHERE id = $1`,
          [id],
        );
        const inserted = await tx.query<{ row: string }>(
          `INSERT INTO ${table} SELECT * FROM json_populate_record(NULL::${table}, $1::text::json)
           RETURNING id`,
          [rows[0].row],
        );
        if (inserted.rows.length !== 1) throw new Error(`Could not copy ${table} ${id}`);
      }

      const { rows: count } = await tx.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${table}`);
      if (count[0].n !== ids.length) {
        throw new Error(`Copied ${count[0].n} of ${ids.length} rows in ${table}`);
      }
      // New rows must not reuse the ids that were just copied
      await tx.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE(MAX(id), 1), COUNT(*) > 0) FROM ${table}`,
      );
      if (table === 'receipts') receipts = ids.length;
    }
    await markUpgradeDone(tx, receipts);
    return receipts;
  });
}
