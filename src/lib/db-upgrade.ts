import type { PGlite, Transaction } from '@electric-sql/pglite';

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
    req.onblocked = () => reject(new Error('Your other Receipt Ledger tabs still have the old copy open. Close them without saving anything there, then try again.'));
  });
}

export async function openOldDatabase(): Promise<PGlite> {
  const { PGlite: OldPGlite } = await import('pglite-pg18');
  const old = new OldPGlite(OLD_DATA_DIR);
  await old.waitReady;
  // Same query API; only the engine version differs
  return old as unknown as PGlite;
}

export interface ImportRecord {
  receipts: number;
  /** Highest receipt id copied so far; anything above it was saved later by an old tab. */
  lastReceiptId: number;
}

type Queryable = Pick<PGlite, 'query'>;

/**
 * Runs a transaction and waits until it is stored in the browser. PGlite does
 * not write to IndexedDB when a transaction commits, only on a later query.
 * Rejects if the browser refuses the write, for example when it is out of space.
 */
async function storeTransaction<T>(db: PGlite, run: (tx: Transaction) => Promise<T>): Promise<T> {
  const result = await db.transaction(run);
  await db.syncToFs();
  return result;
}

/** Null until the old database has been copied, or found not to exist. */
export async function readImport(db: Queryable): Promise<ImportRecord | null> {
  const { rows } = await db.query<{ value: string }>('SELECT value FROM app_meta WHERE key = $1', [MARKER]);
  return rows.length > 0 ? (JSON.parse(rows[0].value) as ImportRecord) : null;
}

export async function saveImport(db: Queryable, record: ImportRecord): Promise<void> {
  await db.query(
    'INSERT INTO app_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
    [MARKER, JSON.stringify(record)],
  );
}

/**
 * Copies receipts that a tab still running the old app saved after the upgrade.
 * They get new ids, because the new database may already use theirs.
 */
export async function copyLateReceipts(from: PGlite, to: PGlite): Promise<number> {
  return storeTransaction(to, async tx => {
    const record = await readImport(tx);
    if (!record) throw new Error('The old database is still in use.');
    const { rows: late } = await from.query<{ id: number }>(
      'SELECT id FROM receipts WHERE id > $1 ORDER BY id',
      [record.lastReceiptId],
    );
    if (late.length === 0) return 0;

    for (const { id } of late) {
      const { rows } = await from.query<{ row: string; merchant: string | null }>(
        `SELECT row_to_json(r)::text AS row, row_to_json(m)::text AS merchant
         FROM receipts r LEFT JOIN merchants m ON m.id = r.merchant_id WHERE r.id = $1`,
        [id],
      );
      let merchantId: number | null = null;
      if (rows[0].merchant) {
        const merchant = await tx.query<{ id: number }>(
          `INSERT INTO merchants (name, normalized_name, category, created_at)
           SELECT name, normalized_name, category, created_at
           FROM json_populate_record(NULL::merchants, $1::text::json)
           ON CONFLICT (normalized_name) DO UPDATE SET name = merchants.name
           RETURNING id`,
          [rows[0].merchant],
        );
        merchantId = merchant.rows[0].id;
      }
      const receipt = await tx.query<{ id: number }>(
        `INSERT INTO receipts (merchant_id, receipt_date, total, tax, currency, image_data_url, raw_ocr_text, ocr_confidence, created_at)
         SELECT $2::int, receipt_date, total, tax, currency, image_data_url, raw_ocr_text, ocr_confidence, created_at
         FROM json_populate_record(NULL::receipts, $1::text::json) RETURNING id`,
        [rows[0].row, merchantId],
      );
      const { rows: items } = await from.query<{ row: string }>(
        'SELECT row_to_json(l)::text AS row FROM line_items l WHERE receipt_id = $1 ORDER BY id',
        [id],
      );
      for (const item of items) {
        await tx.query(
          `INSERT INTO line_items (receipt_id, description, quantity, unit_price, amount, category, position_index, created_at)
           SELECT $2::int, description, quantity, unit_price, amount, category, position_index, created_at
           FROM json_populate_record(NULL::line_items, $1::text::json)`,
          [item.row, receipt.rows[0].id],
        );
      }
    }
    await saveImport(tx, { receipts: record.receipts + late.length, lastReceiptId: late[late.length - 1].id });
    return late.length;
  });
}

/** Copies every row in one transaction, so a failure leaves the new database empty. */
export async function copyReceipts(from: PGlite, to: PGlite): Promise<number> {
  return storeTransaction(to, async tx => {
    const record: ImportRecord = { receipts: 0, lastReceiptId: 0 };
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
      if (table === 'receipts' && ids.length > 0) {
        record.receipts = ids.length;
        record.lastReceiptId = ids[ids.length - 1].id;
      }
    }
    await saveImport(tx, record);
    return record.receipts;
  });
}
