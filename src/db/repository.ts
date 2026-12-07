import type {
  AppSettings,
  CatchFishermanShare,
  Client,
  DailySummary,
  Dispatch,
  DispatchItem,
  FishCatch,
  Fisherman,
  FishermanDailyBreakdown,
  FishType,
  SaleStatus,
  SyncQueueItem,
  SyncStatus,
} from '../types/domain';
import {getSqliteDriver, type SqliteDriver, type SqliteExecutor} from './sqliteAdapter';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

let initialized = false;

export async function initDatabase(): Promise<SqliteDriver> {
  const db = await getSqliteDriver();
  if (initialized) {
    return db;
  }

  await db.execute('PRAGMA foreign_keys = ON');

  await db.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS fishermen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      boat_or_zone TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS fish_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      price_per_kg REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS catches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      catch_date TEXT NOT NULL,
      fisherman_id INTEGER NOT NULL,
      fish_type_id INTEGER,
      species TEXT NOT NULL,
      kilos REAL NOT NULL,
      price_per_kg REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (fisherman_id) REFERENCES fishermen(id) ON DELETE RESTRICT,
      FOREIGN KEY (fish_type_id) REFERENCES fish_types(id) ON DELETE SET NULL
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS catch_fishermen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      catch_id INTEGER NOT NULL,
      fisherman_id INTEGER NOT NULL,
      kilos_share REAL NOT NULL,
      FOREIGN KEY (catch_id) REFERENCES catches(id) ON DELETE CASCADE,
      FOREIGN KEY (fisherman_id) REFERENCES fishermen(id) ON DELETE RESTRICT,
      UNIQUE(catch_id, fisherman_id)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS dispatches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL,
      dispatch_date TEXT NOT NULL,
      total_kilos REAL NOT NULL,
      total_amount REAL NOT NULL,
      payment_received INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'entregado',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS dispatch_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dispatch_id INTEGER NOT NULL,
      catch_id INTEGER,
      fisherman_name TEXT NOT NULL,
      species TEXT NOT NULL,
      kilos REAL NOT NULL,
      price_per_kg REAL NOT NULL,
      subtotal REAL NOT NULL,
      FOREIGN KEY (dispatch_id) REFERENCES dispatches(id) ON DELETE CASCADE,
      FOREIGN KEY (catch_id) REFERENCES catches(id) ON DELETE SET NULL
    )
  `);

  // Safe migrations for existing v1 databases
  const catchCols = await db.query<{name: string}>(`PRAGMA table_info(catches)`);
  if (!catchCols.some((c) => c.name === 'fish_type_id')) {
    await db.execute(`ALTER TABLE catches ADD COLUMN fish_type_id INTEGER`);
  }

  const dispatchCols = await db.query<{name: string}>(`PRAGMA table_info(dispatches)`);
  if (!dispatchCols.some((c) => c.name === 'payment_received')) {
    await db.execute(`ALTER TABLE dispatches ADD COLUMN payment_received INTEGER NOT NULL DEFAULT 0`);
  }
  if (!dispatchCols.some((c) => c.name === 'status')) {
    await db.execute(`ALTER TABLE dispatches ADD COLUMN status TEXT NOT NULL DEFAULT 'entregado'`);
  }

  // Backfill catch_fishermen for any legacy catch rows
  await db.execute(`
    INSERT OR IGNORE INTO catch_fishermen (catch_id, fisherman_id, kilos_share)
    SELECT c.id, c.fisherman_id, c.kilos
    FROM catches c
    WHERE NOT EXISTS (
      SELECT 1 FROM catch_fishermen cf WHERE cf.catch_id = c.id
    )
  `);

  // Backfill fish_types from existing catches if fish_types is empty
  const ftCount = await db.query<{cnt: number}>(`SELECT COUNT(*) AS cnt FROM fish_types`);
  if ((ftCount[0]?.cnt ?? 0) === 0) {
    const existingSpecies = await db.query<{species: string; price_per_kg: number}>(
      `SELECT species, MAX(price_per_kg) AS price_per_kg FROM catches GROUP BY LOWER(species)`,
    );
    const now = new Date().toISOString();
    for (const sp of existingSpecies) {
      await db.execute(
        `INSERT OR IGNORE INTO fish_types (name, price_per_kg, active, created_at) VALUES (?, ?, 1, ?)`,
        [sp.species, sp.price_per_kg ?? 0, now],
      );
    }
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity TEXT NOT NULL,
      action TEXT NOT NULL,
      record_id INTEGER,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      synced_at TEXT
    )
  `);

  await db.execute(`CREATE INDEX IF NOT EXISTS idx_catches_date ON catches(catch_date)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_catch_fishermen_catch ON catch_fishermen(catch_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_dispatches_date ON dispatches(dispatch_date)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_dispatch_items_catch ON dispatch_items(catch_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status)`);

  const existingCurrency = await db.query<{value: string}>(
    `SELECT value FROM settings WHERE key = 'currency_symbol'`,
  );
  if (existingCurrency.length === 0) {
    await db.execute(`INSERT INTO settings (key, value) VALUES ('currency_symbol', '$')`);
  }

  initialized = true;
  return db;
}

function isOnlineNow(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

async function enqueueSyncEvent(
  executor: SqliteExecutor,
  entity: string,
  action: string,
  recordId: number | null,
  payload: Record<string, unknown>,
): Promise<void> {
  const now = new Date().toISOString();
  const endpointRows = await executor.query<{value: string}>(
    `SELECT value FROM settings WHERE key = 'sync_endpoint'`,
  );
  const endpoint = endpointRows[0]?.value?.trim() || '';
  const shouldRemainPending = !isOnlineNow() || Boolean(endpoint);

  await executor.execute(
    `INSERT INTO sync_queue (entity, action, record_id, payload, status, error_message, created_at, synced_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?)`,
    [
      entity,
      action,
      recordId,
      JSON.stringify(payload),
      shouldRemainPending ? 'pending' : 'synced',
      now,
      shouldRemainPending ? null : now,
    ],
  );
}

async function saveLastSyncedAt(db: SqliteDriver, iso: string): Promise<void> {
  await db.execute(
    `INSERT INTO settings (key, value) VALUES ('last_synced_at', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [iso],
  );
}

export async function getSettings(): Promise<AppSettings> {
  const db = await initDatabase();
  const rows = await db.query<{key: string; value: string}>(`SELECT key, value FROM settings`);
  const currency = rows.find((r) => r.key === 'currency_symbol')?.value || '$';
  const endpoint = rows.find((r) => r.key === 'sync_endpoint')?.value ?? '';
  return {currency_symbol: currency, sync_endpoint: endpoint};
}

export async function updateCurrencySymbol(symbol: string): Promise<void> {
  const clean = symbol.trim() || '$';
  const db = await initDatabase();
  await db.execute(
    `INSERT INTO settings (key, value) VALUES ('currency_symbol', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [clean],
  );
  await enqueueSyncEvent(db, 'settings', 'update_currency', null, {currency_symbol: clean});
}

export async function updateSyncEndpoint(url: string): Promise<void> {
  const clean = url.trim();
  const db = await initDatabase();
  await db.execute(
    `INSERT INTO settings (key, value) VALUES ('sync_endpoint', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [clean],
  );
}

export async function getSyncStatus(): Promise<SyncStatus> {
  const db = await initDatabase();
  const [pendingRow, lastSyncedRow, settings] = await Promise.all([
    db.query<{cnt: number}>(`SELECT COUNT(*) AS cnt FROM sync_queue WHERE status != 'synced'`),
    db.query<{value: string}>(`SELECT value FROM settings WHERE key = 'last_synced_at'`),
    getSettings(),
  ]);
  return {
    pendingCount: pendingRow[0]?.cnt ?? 0,
    lastSyncedAt: lastSyncedRow[0]?.value || null,
    syncEndpoint: settings.sync_endpoint,
  };
}

export async function runSyncNow(): Promise<{
  syncedCount: number;
  pendingCount: number;
  mode: 'remote' | 'local';
}> {
  const db = await initDatabase();

  const pending = await db.query<SyncQueueItem>(
    `SELECT * FROM sync_queue WHERE status != 'synced' ORDER BY id ASC`,
  );

  if (!isOnlineNow()) {
    return {syncedCount: 0, pendingCount: pending.length, mode: 'local'};
  }

  const settings = await getSettings();
  const endpoint = settings.sync_endpoint.trim();

  if (endpoint) {
    if (pending.length === 0) {
      const now = new Date().toISOString();
      await saveLastSyncedAt(db, now);
      return {syncedCount: 0, pendingCount: 0, mode: 'remote'};
    }

    const [clients, fishermen, fishTypes, catches, dispatches] = await Promise.all([
      listClients(),
      listFishermen(),
      listFishTypes(),
      db.query<FishCatch>(`SELECT * FROM catches ORDER BY id DESC LIMIT 250`),
      listDispatches(),
    ]);
    const snapshot = {
      updatedAt: new Date().toISOString(),
      currencySymbol: settings.currency_symbol,
      clients,
      fishermen,
      fishTypes,
      catches,
      dispatches: dispatches.slice(0, 250),
    };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          app: 'riopesca',
          timestamp: new Date().toISOString(),
          operations: pending.map((item) => ({
            id: item.id,
            entity: item.entity,
            action: item.action,
            record_id: item.record_id,
            payload: JSON.parse(item.payload),
            created_at: item.created_at,
          })),
          snapshot,
        }),
      });

      if (!response.ok) {
        const msg = `HTTP ${response.status}`;
        await db.execute(
          `UPDATE sync_queue SET status = 'error', error_message = ? WHERE status != 'synced'`,
          [msg],
        );
        throw new Error(`El servidor respondió ${msg}. Los datos siguen guardados localmente.`);
      }

      const now = new Date().toISOString();
      const ids = pending.map((p) => p.id);
      const placeholders = ids.map(() => '?').join(',');
      await db.execute(
        `UPDATE sync_queue SET status = 'synced', error_message = '', synced_at = ? WHERE id IN (${placeholders})`,
        [now, ...ids],
      );
      await saveLastSyncedAt(db, now);
      return {syncedCount: pending.length, pendingCount: 0, mode: 'remote'};
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de red';
      await db.execute(
        `UPDATE sync_queue SET status = 'error', error_message = ? WHERE status != 'synced'`,
        [msg],
      );
      throw err;
    }
  }

  // Local-only mode: reconcile offline SQLite queue once connectivity returns
  if (pending.length > 0) {
    const now = new Date().toISOString();
    const ids = pending.map((p) => p.id);
    const placeholders = ids.map(() => '?').join(',');
    await db.execute(
      `UPDATE sync_queue SET status = 'synced', error_message = '', synced_at = ? WHERE id IN (${placeholders})`,
      [now, ...ids],
    );
    await saveLastSyncedAt(db, now);
    return {syncedCount: pending.length, pendingCount: 0, mode: 'local'};
  }

  return {syncedCount: 0, pendingCount: 0, mode: 'local'};
}

// ---------- CLIENTS ----------

export async function listClients(search = ''): Promise<Client[]> {
  const db = await initDatabase();
  const q = `%${search.trim().toLowerCase()}%`;
  return db.query<Client>(
    `
    SELECT
      c.id,
      c.name,
      c.description,
      c.created_at,
      COUNT(CASE WHEN d.status != 'anulado' THEN d.id END) AS dispatch_count,
      COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN d.total_kilos ELSE 0 END), 0) AS total_kilos,
      COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN d.total_amount ELSE 0 END), 0) AS total_spent,
      COALESCE(SUM(CASE WHEN d.status != 'anulado' AND d.payment_received = 0 THEN d.total_amount ELSE 0 END), 0) AS pending_amount
    FROM clients c
    LEFT JOIN dispatches d ON d.client_id = c.id
    WHERE (? = '%%' OR LOWER(c.name) LIKE ? OR LOWER(c.description) LIKE ?)
    GROUP BY c.id
    ORDER BY c.name COLLATE NOCASE ASC
    `,
    [q, q, q],
  );
}

export async function createClient(name: string, description: string): Promise<Client> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('El nombre del cliente es obligatorio.');
  }
  const db = await initDatabase();
  const now = new Date().toISOString();
  const res = await db.execute(
    `INSERT INTO clients (name, description, created_at) VALUES (?, ?, ?)`,
    [cleanName, description.trim(), now],
  );
  const id = res.insertId ?? 0;
  await enqueueSyncEvent(db, 'clients', 'create', id, {name: cleanName, description: description.trim()});
  return {
    id,
    name: cleanName,
    description: description.trim(),
    created_at: now,
    dispatch_count: 0,
    total_kilos: 0,
    total_spent: 0,
    pending_amount: 0,
  };
}

export async function updateClient(id: number, name: string, description: string): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('El nombre del cliente es obligatorio.');
  }
  const db = await initDatabase();
  await db.execute(`UPDATE clients SET name = ?, description = ? WHERE id = ?`, [
    cleanName,
    description.trim(),
    id,
  ]);
  await enqueueSyncEvent(db, 'clients', 'update', id, {name: cleanName, description: description.trim()});
}

export async function deleteClient(id: number): Promise<void> {
  const db = await initDatabase();
  const deps = await db.query<{cnt: number}>(
    `SELECT COUNT(*) AS cnt FROM dispatches WHERE client_id = ?`,
    [id],
  );
  if ((deps[0]?.cnt ?? 0) > 0) {
    throw new Error('No se puede eliminar este cliente porque ya tiene ventas registradas.');
  }
  await db.execute(`DELETE FROM clients WHERE id = ?`, [id]);
  await enqueueSyncEvent(db, 'clients', 'delete', id, {id});
}

// ---------- FISHERMEN ----------

export async function listFishermen(): Promise<Fisherman[]> {
  const db = await initDatabase();
  return db.query<Fisherman>(
    `SELECT id, name, boat_or_zone, active, created_at FROM fishermen ORDER BY name COLLATE NOCASE ASC`,
  );
}

export async function createFisherman(name: string, boatOrZone = ''): Promise<Fisherman> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('El nombre del pescador es obligatorio.');
  }
  const db = await initDatabase();
  const existing = await db.query<Fisherman>(
    `SELECT id, name, boat_or_zone, active, created_at FROM fishermen WHERE LOWER(name) = LOWER(?)`,
    [cleanName],
  );
  if (existing.length > 0) {
    return existing[0];
  }
  const now = new Date().toISOString();
  const res = await db.execute(
    `INSERT INTO fishermen (name, boat_or_zone, active, created_at) VALUES (?, ?, 1, ?)`,
    [cleanName, boatOrZone.trim(), now],
  );
  const id = res.insertId ?? 0;
  await enqueueSyncEvent(db, 'fishermen', 'create', id, {
    name: cleanName,
    boat_or_zone: boatOrZone.trim(),
  });
  return {
    id,
    name: cleanName,
    boat_or_zone: boatOrZone.trim(),
    active: 1,
    created_at: now,
  };
}

export async function updateFisherman(id: number, name: string, boatOrZone: string): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('El nombre del pescador es obligatorio.');
  }
  const db = await initDatabase();
  await db.execute(`UPDATE fishermen SET name = ?, boat_or_zone = ? WHERE id = ?`, [
    cleanName,
    boatOrZone.trim(),
    id,
  ]);
  await enqueueSyncEvent(db, 'fishermen', 'update', id, {
    name: cleanName,
    boat_or_zone: boatOrZone.trim(),
  });
}

export async function deleteFisherman(id: number): Promise<void> {
  const db = await initDatabase();
  const deps = await db.query<{cnt: number}>(
    `SELECT COUNT(*) AS cnt FROM catch_fishermen WHERE fisherman_id = ?`,
    [id],
  );
  if ((deps[0]?.cnt ?? 0) > 0) {
    throw new Error('No se puede eliminar este pescador porque tiene capturas registradas.');
  }
  await db.execute(`DELETE FROM fishermen WHERE id = ?`, [id]);
  await enqueueSyncEvent(db, 'fishermen', 'delete', id, {id});
}

// ---------- FISH TYPES & PRICES ----------

export async function listFishTypes(): Promise<FishType[]> {
  const db = await initDatabase();
  return db.query<FishType>(
    `SELECT id, name, price_per_kg, active, created_at FROM fish_types ORDER BY name COLLATE NOCASE ASC`,
  );
}

export async function createFishType(name: string, pricePerKg: number): Promise<FishType> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('El nombre del tipo de pescado es obligatorio.');
  }
  const price = round2(Math.max(0, pricePerKg || 0));
  const db = await initDatabase();
  const existing = await db.query<FishType>(
    `SELECT id, name, price_per_kg, active, created_at FROM fish_types WHERE LOWER(name) = LOWER(?)`,
    [cleanName],
  );
  if (existing.length > 0) {
    await db.execute(`UPDATE fish_types SET price_per_kg = ? WHERE id = ?`, [price, existing[0].id]);
    await enqueueSyncEvent(db, 'fish_types', 'update', existing[0].id, {
      name: existing[0].name,
      price_per_kg: price,
    });
      return {...existing[0], price_per_kg: price};
  }
  const now = new Date().toISOString();
  const res = await db.execute(
    `INSERT INTO fish_types (name, price_per_kg, active, created_at) VALUES (?, ?, 1, ?)`,
    [cleanName, price, now],
  );
  const id = res.insertId ?? 0;
  await enqueueSyncEvent(db, 'fish_types', 'create', id, {name: cleanName, price_per_kg: price});
  return {
    id,
    name: cleanName,
    price_per_kg: price,
    active: 1,
    created_at: now,
  };
}

export async function updateFishType(
  id: number,
  name: string,
  pricePerKg: number,
  applyToDateCatches?: string,
): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new Error('El nombre del tipo de pescado es obligatorio.');
  }
  const price = round2(Math.max(0, pricePerKg || 0));
  const db = await initDatabase();
  await db.transaction(async (tx) => {
    const oldRows = await tx.query<{name: string}>(`SELECT name FROM fish_types WHERE id = ?`, [id]);
    const oldName = oldRows[0]?.name;
    await tx.execute(`UPDATE fish_types SET name = ?, price_per_kg = ? WHERE id = ?`, [
      cleanName,
      price,
      id,
    ]);
    if (oldName) {
      await tx.execute(`UPDATE catches SET species = ? WHERE fish_type_id = ?`, [cleanName, id]);
    }
    if (applyToDateCatches) {
      await tx.execute(
        `UPDATE catches SET price_per_kg = ? WHERE catch_date = ? AND (fish_type_id = ? OR LOWER(species) = LOWER(?))`,
        [price, applyToDateCatches, id, cleanName],
      );
    }
    await enqueueSyncEvent(tx, 'fish_types', 'update', id, {
      name: cleanName,
      price_per_kg: price,
      applyToDateCatches: applyToDateCatches ?? null,
    });
  });
}

export async function deleteFishType(id: number): Promise<void> {
  const db = await initDatabase();
  const deps = await db.query<{cnt: number}>(
    `SELECT COUNT(*) AS cnt FROM catches WHERE fish_type_id = ?`,
    [id],
  );
  if ((deps[0]?.cnt ?? 0) > 0) {
    throw new Error('No se puede eliminar este tipo porque ya tiene pesca registrada.');
  }
  await db.execute(`DELETE FROM fish_types WHERE id = ?`, [id]);
  await enqueueSyncEvent(db, 'fish_types', 'delete', id, {id});
}

// ---------- CATCHES (MULTI-FISHERMAN) ----------

async function hydrateCatchFishermen(
  db: SqliteDriver,
  rows: Array<Omit<FishCatch, 'fishermen'>>,
): Promise<FishCatch[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const shares = await db.query<{
    catch_id: number;
    fisherman_id: number;
    fisherman_name: string;
    kilos_share: number;
  }>(
    `
    SELECT
      cf.catch_id,
      cf.fisherman_id,
      f.name AS fisherman_name,
      cf.kilos_share
    FROM catch_fishermen cf
    INNER JOIN fishermen f ON f.id = cf.fisherman_id
    WHERE cf.catch_id IN (${placeholders})
    ORDER BY cf.id ASC
    `,
    ids,
  );

  const map = new Map<number, CatchFishermanShare[]>();
  for (const s of shares) {
    const arr = map.get(s.catch_id) ?? [];
    arr.push({
      fisherman_id: s.fisherman_id,
      fisherman_name: s.fisherman_name,
      kilos_share: s.kilos_share,
    });
    map.set(s.catch_id, arr);
  }

  return rows.map((r) => {
    const list = map.get(r.id) ?? [
      {fisherman_id: r.fisherman_id, fisherman_name: r.fisherman_name, kilos_share: r.kilos},
    ];
    return {
      ...r,
      fishermen: list,
      fisherman_name: list.map((f) => f.fisherman_name).join(', '),
    };
  });
}

export async function listCatchesByDate(catchDate: string): Promise<FishCatch[]> {
  const db = await initDatabase();
  const rows = await db.query<Omit<FishCatch, 'fishermen'>>(
    `
    SELECT
      c.id,
      c.catch_date,
      c.fisherman_id,
      f.name AS fisherman_name,
      c.fish_type_id,
      c.species,
      c.kilos,
      COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0) AS sold_kilos,
      MAX(0, ROUND(c.kilos - COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0), 3)) AS remaining_kilos,
      c.price_per_kg,
      c.notes,
      c.created_at
    FROM catches c
    INNER JOIN fishermen f ON f.id = c.fisherman_id
    LEFT JOIN dispatch_items di ON di.catch_id = c.id
    LEFT JOIN dispatches d ON d.id = di.dispatch_id
    WHERE c.catch_date = ?
    GROUP BY c.id
    ORDER BY c.created_at DESC, c.id DESC
    `,
    [catchDate],
  );
  return hydrateCatchFishermen(db, rows);
}

export async function listAvailableCatches(preferredDate?: string): Promise<FishCatch[]> {
  const db = await initDatabase();
  const rows = await db.query<Omit<FishCatch, 'fishermen'>>(
    `
    SELECT
      c.id,
      c.catch_date,
      c.fisherman_id,
      f.name AS fisherman_name,
      c.fish_type_id,
      c.species,
      c.kilos,
      COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0) AS sold_kilos,
      ROUND(c.kilos - COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0), 3) AS remaining_kilos,
      c.price_per_kg,
      c.notes,
      c.created_at
    FROM catches c
    INNER JOIN fishermen f ON f.id = c.fisherman_id
    LEFT JOIN dispatch_items di ON di.catch_id = c.id
    LEFT JOIN dispatches d ON d.id = di.dispatch_id
    GROUP BY c.id
    HAVING ROUND(c.kilos - COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0), 3) > 0.001
    ORDER BY
      CASE WHEN c.catch_date = ? THEN 0 ELSE 1 END ASC,
      c.catch_date DESC,
      c.id DESC
    `,
    [preferredDate ?? ''],
  );
  return hydrateCatchFishermen(db, rows);
}

export interface CatchFishermanInput {
  fisherman_id: number;
  kilos_share: number;
}

export async function createCatch(input: {
  catch_date: string;
  fishermen: CatchFishermanInput[];
  fish_type_id?: number | null;
  species: string;
  price_per_kg: number;
  notes?: string;
}): Promise<number> {
  if (!input.fishermen || input.fishermen.length === 0) {
    throw new Error('Selecciona al menos un pescador.');
  }
  const cleanSpecies = input.species.trim();
  if (!cleanSpecies) {
    throw new Error('Indica el tipo de pescado.');
  }

  const normalizedShares: CatchFishermanInput[] = [];
  let totalKilos = 0;
  for (const f of input.fishermen) {
    const k = round3(f.kilos_share);
    if (!(k > 0)) {
      throw new Error('Cada pescador seleccionado debe tener kilos mayores a 0.');
    }
    totalKilos = round3(totalKilos + k);
    normalizedShares.push({fisherman_id: f.fisherman_id, kilos_share: k});
  }

  const price = round2(Math.max(0, input.price_per_kg || 0));
  const db = await initDatabase();

  const catchId = await db.transaction(async (tx) => {
    let resolvedTypeId = input.fish_type_id ?? null;
    if (!resolvedTypeId) {
      const existingType = await tx.query<{id: number}>(
        `SELECT id FROM fish_types WHERE LOWER(name) = LOWER(?)`,
        [cleanSpecies],
      );
      if (existingType.length > 0) {
        resolvedTypeId = existingType[0].id;
      } else {
        const now = new Date().toISOString();
        const typeRes = await tx.execute(
          `INSERT INTO fish_types (name, price_per_kg, active, created_at) VALUES (?, ?, 1, ?)`,
          [cleanSpecies, price, now],
        );
        resolvedTypeId = typeRes.insertId ?? null;
      }
    }

    const now = new Date().toISOString();
    const res = await tx.execute(
      `INSERT INTO catches (catch_date, fisherman_id, fish_type_id, species, kilos, price_per_kg, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.catch_date,
        normalizedShares[0].fisherman_id,
        resolvedTypeId,
        cleanSpecies,
        totalKilos,
        price,
        (input.notes ?? '').trim(),
        now,
      ],
    );
    const createdId = res.insertId ?? 0;

    for (const share of normalizedShares) {
      await tx.execute(
        `INSERT INTO catch_fishermen (catch_id, fisherman_id, kilos_share) VALUES (?, ?, ?)`,
        [createdId, share.fisherman_id, share.kilos_share],
      );
    }

    await enqueueSyncEvent(tx, 'catches', 'create', createdId, {
      catch_date: input.catch_date,
      species: cleanSpecies,
      kilos: totalKilos,
      price_per_kg: price,
      fishermen: normalizedShares,
    });

    return createdId;
  });
  return catchId;
}

export async function updateCatchPrice(id: number, pricePerKg: number): Promise<void> {
  const price = round2(Math.max(0, pricePerKg));
  const db = await initDatabase();
  await db.execute(`UPDATE catches SET price_per_kg = ? WHERE id = ?`, [price, id]);
  await enqueueSyncEvent(db, 'catches', 'update_price', id, {price_per_kg: price});
}

export async function updateCatch(
  id: number,
  input: {
    fishermen: CatchFishermanInput[];
    fish_type_id?: number | null;
    species: string;
    price_per_kg: number;
    notes?: string;
  },
): Promise<void> {
  if (!input.fishermen || input.fishermen.length === 0) {
    throw new Error('Selecciona al menos un pescador.');
  }
  const cleanSpecies = input.species.trim();
  if (!cleanSpecies) {
    throw new Error('Indica el tipo de pescado.');
  }

  let newTotalKilos = 0;
  for (const f of input.fishermen) {
    if (!(f.kilos_share > 0)) {
      throw new Error('Cada pescador debe tener kilos mayores a 0.');
    }
    newTotalKilos = round3(newTotalKilos + round3(f.kilos_share));
  }

  const db = await initDatabase();
  const soldRows = await db.query<{sold: number}>(
    `SELECT COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0) AS sold
     FROM dispatch_items di
     LEFT JOIN dispatches d ON d.id = di.dispatch_id
     WHERE di.catch_id = ?`,
    [id],
  );
  const sold = round3(soldRows[0]?.sold ?? 0);
  if (newTotalKilos < sold) {
    throw new Error(
      `No puedes reducir a ${newTotalKilos} kg porque ya se despacharon ${sold} kg de este lote.`,
    );
  }

  await db.transaction(async (tx) => {
    await tx.execute(
      `UPDATE catches
       SET fisherman_id = ?, fish_type_id = ?, species = ?, kilos = ?, price_per_kg = ?, notes = ?
       WHERE id = ?`,
      [
        input.fishermen[0].fisherman_id,
        input.fish_type_id ?? null,
        cleanSpecies,
        newTotalKilos,
        round2(Math.max(0, input.price_per_kg)),
        (input.notes ?? '').trim(),
        id,
      ],
    );
    await tx.execute(`DELETE FROM catch_fishermen WHERE catch_id = ?`, [id]);
    for (const share of input.fishermen) {
      await tx.execute(
        `INSERT INTO catch_fishermen (catch_id, fisherman_id, kilos_share) VALUES (?, ?, ?)`,
        [id, share.fisherman_id, round3(share.kilos_share)],
      );
    }
    await enqueueSyncEvent(tx, 'catches', 'update', id, {
      species: cleanSpecies,
      kilos: newTotalKilos,
      price_per_kg: round2(Math.max(0, input.price_per_kg)),
      fishermen: input.fishermen,
    });
  });
}

export async function deleteCatch(id: number): Promise<void> {
  const db = await initDatabase();
  const deps = await db.query<{cnt: number}>(
    `SELECT COUNT(*) AS cnt
     FROM dispatch_items di
     INNER JOIN dispatches d ON d.id = di.dispatch_id
     WHERE di.catch_id = ? AND d.status != 'anulado'`,
    [id],
  );
  if ((deps[0]?.cnt ?? 0) > 0) {
    throw new Error('No se puede eliminar este lote porque ya tiene ventas activas.');
  }
  await db.execute(`DELETE FROM catches WHERE id = ?`, [id]);
  await enqueueSyncEvent(db, 'catches', 'delete', id, {id});
}

// ---------- DISPATCHES / SALES ----------

export interface DispatchLineInput {
  catch_id: number;
  kilos: number;
  price_per_kg: number;
}

export async function createDispatch(input: {
  client_id: number;
  dispatch_date: string;
  payment_received: boolean;
  status: SaleStatus;
  notes?: string;
  items: DispatchLineInput[];
}): Promise<number> {
  if (!input.client_id) {
    throw new Error('Selecciona un cliente para despachar.');
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('Agrega al menos un lote de pescado.');
  }

  const db = await initDatabase();

  const dispatchId = await db.transaction(async (tx) => {
    let totalKilos = 0;
    let totalAmount = 0;
    const preparedItems: Array<{
      catch_id: number;
      fisherman_name: string;
      species: string;
      kilos: number;
      price_per_kg: number;
      subtotal: number;
    }> = [];

    for (const line of input.items) {
      const qty = round3(line.kilos);
      const price = round2(line.price_per_kg);
      if (!(qty > 0)) {
        throw new Error('Cada línea debe tener kilos mayores a 0.');
      }
      if (!(price > 0)) {
        throw new Error('Cada línea debe tener un precio por kilo mayor a 0.');
      }

      const catchRows = await tx.query<{
        id: number;
        species: string;
        kilos: number;
        sold_kilos: number;
      }>(
        `
        SELECT
          c.id,
          c.species,
          c.kilos,
          COALESCE(SUM(CASE WHEN d.status != 'anulado' THEN di.kilos ELSE 0 END), 0) AS sold_kilos
        FROM catches c
        LEFT JOIN dispatch_items di ON di.catch_id = c.id
        LEFT JOIN dispatches d ON d.id = di.dispatch_id
        WHERE c.id = ?
        GROUP BY c.id
        `,
        [line.catch_id],
      );

      if (catchRows.length === 0) {
        throw new Error('Uno de los lotes seleccionados ya no existe.');
      }
      const row = catchRows[0];
      const available = round3(row.kilos - row.sold_kilos);
      if (qty - available > 0.001) {
        throw new Error(`Solo quedan ${available} kg disponibles de ${row.species}.`);
      }

      const fmRows = await tx.query<{name: string}>(
        `SELECT f.name FROM catch_fishermen cf INNER JOIN fishermen f ON f.id = cf.fisherman_id WHERE cf.catch_id = ? ORDER BY cf.id ASC`,
        [row.id],
      );
      const fishermanNames = fmRows.map((f) => f.name).join(', ') || 'Pescador';

      const subtotal = round2(qty * price);
      totalKilos = round3(totalKilos + qty);
      totalAmount = round2(totalAmount + subtotal);

      preparedItems.push({
        catch_id: row.id,
        fisherman_name: fishermanNames,
        species: row.species,
        kilos: qty,
        price_per_kg: price,
        subtotal,
      });
    }

    const now = new Date().toISOString();
    const headerRes = await tx.execute(
      `INSERT INTO dispatches (client_id, dispatch_date, total_kilos, total_amount, payment_received, status, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.client_id,
        input.dispatch_date,
        totalKilos,
        totalAmount,
        input.payment_received ? 1 : 0,
        input.status,
        (input.notes ?? '').trim(),
        now,
      ],
    );
    const createdDispatchId = headerRes.insertId ?? 0;

    for (const item of preparedItems) {
      await tx.execute(
        `INSERT INTO dispatch_items (dispatch_id, catch_id, fisherman_name, species, kilos, price_per_kg, subtotal)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          createdDispatchId,
          item.catch_id,
          item.fisherman_name,
          item.species,
          item.kilos,
          item.price_per_kg,
          item.subtotal,
        ],
      );
    }

    await enqueueSyncEvent(tx, 'dispatches', 'create', createdDispatchId, {
      client_id: input.client_id,
      dispatch_date: input.dispatch_date,
      total_kilos: totalKilos,
      total_amount: totalAmount,
      payment_received: input.payment_received,
      status: input.status,
      items: preparedItems,
    });

    return createdDispatchId;
  });
  return dispatchId;
}

export async function updateDispatchPaymentAndStatus(
  id: number,
  patch: {payment_received?: boolean; status?: SaleStatus},
): Promise<void> {
  const db = await initDatabase();
  if (typeof patch.payment_received === 'boolean') {
    await db.execute(`UPDATE dispatches SET payment_received = ? WHERE id = ?`, [
      patch.payment_received ? 1 : 0,
      id,
    ]);
  }
  if (patch.status) {
    await db.execute(`UPDATE dispatches SET status = ? WHERE id = ?`, [patch.status, id]);
  }
  await enqueueSyncEvent(db, 'dispatches', 'update_status', id, patch);
}

export async function listDispatches(filters?: {
  date?: string;
  clientId?: number;
  paymentFilter?: 'all' | 'paid' | 'unpaid';
  statusFilter?: 'all' | SaleStatus;
  search?: string;
}): Promise<Dispatch[]> {
  const db = await initDatabase();
  const dateFilter = filters?.date ?? '';
  const clientIdFilter = filters?.clientId ?? 0;
  const paymentFilter = filters?.paymentFilter ?? 'all';
  const statusFilter = filters?.statusFilter ?? 'all';
  const search = `%${(filters?.search ?? '').trim().toLowerCase()}%`;

  const headers = await db.query<Omit<Dispatch, 'items'>>(
    `
    SELECT
      d.id,
      d.client_id,
      c.name AS client_name,
      c.description AS client_description,
      d.dispatch_date,
      d.total_kilos,
      d.total_amount,
      d.payment_received,
      d.status,
      d.notes,
      d.created_at
    FROM dispatches d
    INNER JOIN clients c ON c.id = d.client_id
    WHERE (? = '' OR d.dispatch_date = ?)
      AND (? = 0 OR d.client_id = ?)
      AND (? = 'all' OR (? = 'paid' AND d.payment_received = 1) OR (? = 'unpaid' AND d.payment_received = 0))
      AND (? = 'all' OR d.status = ?)
      AND (
        ? = '%%'
        OR LOWER(c.name) LIKE ?
        OR LOWER(c.description) LIKE ?
        OR LOWER(d.notes) LIKE ?
      )
    ORDER BY d.dispatch_date DESC, d.created_at DESC, d.id DESC
    `,
    [
      dateFilter,
      dateFilter,
      clientIdFilter,
      clientIdFilter,
      paymentFilter,
      paymentFilter,
      paymentFilter,
      statusFilter,
      statusFilter,
      search,
      search,
      search,
      search,
    ],
  );

  if (headers.length === 0) {
    return [];
  }

  const ids = headers.map((h) => h.id);
  const placeholders = ids.map(() => '?').join(',');
  const items = await db.query<DispatchItem>(
    `SELECT id, dispatch_id, catch_id, fisherman_name, species, kilos, price_per_kg, subtotal
     FROM dispatch_items
     WHERE dispatch_id IN (${placeholders})
     ORDER BY id ASC`,
    ids,
  );

  const itemsByDispatch = new Map<number, DispatchItem[]>();
  for (const item of items) {
    const arr = itemsByDispatch.get(item.dispatch_id) ?? [];
    arr.push(item);
    itemsByDispatch.set(item.dispatch_id, arr);
  }

  return headers.map((h) => ({
    ...h,
    items: itemsByDispatch.get(h.id) ?? [],
  }));
}

export async function deleteDispatch(id: number): Promise<void> {
  const db = await initDatabase();
  await db.execute(`DELETE FROM dispatches WHERE id = ?`, [id]);
  await enqueueSyncEvent(db, 'dispatches', 'delete', id, {id});
}

// ---------- SUMMARIES ----------

export async function getDailySummary(date: string): Promise<DailySummary> {
  const db = await initDatabase();

  const catchAgg = await db.query<{
    total_caught_kg: number;
    total_dispatched_from_day: number;
  }>(
    `
    SELECT
      COALESCE(SUM(c.kilos), 0) AS total_caught_kg,
      COALESCE(SUM(di_sub.sold_kg), 0) AS total_dispatched_from_day
    FROM catches c
    LEFT JOIN (
      SELECT di.catch_id, SUM(di.kilos) AS sold_kg
      FROM dispatch_items di
      INNER JOIN dispatches d ON d.id = di.dispatch_id
      WHERE d.status != 'anulado'
      GROUP BY di.catch_id
    ) di_sub ON di_sub.catch_id = c.id
    WHERE c.catch_date = ?
    `,
    [date],
  );

  const fmCountRow = await db.query<{fisherman_count: number}>(
    `
    SELECT COUNT(DISTINCT cf.fisherman_id) AS fisherman_count
    FROM catch_fishermen cf
    INNER JOIN catches c ON c.id = cf.catch_id
    WHERE c.catch_date = ?
    `,
    [date],
  );

  const dispatchAgg = await db.query<{
    total_sales_amount: number;
    total_paid_amount: number;
    total_unpaid_amount: number;
    total_dispatched_kg: number;
    dispatch_count: number;
  }>(
    `
    SELECT
      COALESCE(SUM(CASE WHEN status != 'anulado' THEN total_amount ELSE 0 END), 0) AS total_sales_amount,
      COALESCE(SUM(CASE WHEN status != 'anulado' AND payment_received = 1 THEN total_amount ELSE 0 END), 0) AS total_paid_amount,
      COALESCE(SUM(CASE WHEN status != 'anulado' AND payment_received = 0 THEN total_amount ELSE 0 END), 0) AS total_unpaid_amount,
      COALESCE(SUM(CASE WHEN status != 'anulado' THEN total_kilos ELSE 0 END), 0) AS total_dispatched_kg,
      COUNT(CASE WHEN status != 'anulado' THEN id END) AS dispatch_count
    FROM dispatches
    WHERE dispatch_date = ?
    `,
    [date],
  );

  const caught = round3(catchAgg[0]?.total_caught_kg ?? 0);
  const dispatchedFromDay = round3(catchAgg[0]?.total_dispatched_from_day ?? 0);

  return {
    date,
    total_caught_kg: caught,
    total_dispatched_kg: round3(dispatchAgg[0]?.total_dispatched_kg ?? 0),
    total_available_kg: Math.max(0, round3(caught - dispatchedFromDay)),
    total_sales_amount: round2(dispatchAgg[0]?.total_sales_amount ?? 0),
    total_paid_amount: round2(dispatchAgg[0]?.total_paid_amount ?? 0),
    total_unpaid_amount: round2(dispatchAgg[0]?.total_unpaid_amount ?? 0),
    dispatch_count: dispatchAgg[0]?.dispatch_count ?? 0,
    fisherman_count: fmCountRow[0]?.fisherman_count ?? 0,
  };
}

export async function getFishermanBreakdownByDate(date: string): Promise<FishermanDailyBreakdown[]> {
  const db = await initDatabase();
  return db.query<FishermanDailyBreakdown>(
    `
    SELECT
      f.id AS fisherman_id,
      f.name AS fisherman_name,
      f.boat_or_zone,
      ROUND(COALESCE(SUM(cf.kilos_share), 0), 3) AS caught_kilos,
      ROUND(COALESCE(SUM(
        CASE WHEN c.kilos > 0 THEN (cf.kilos_share / c.kilos) * COALESCE(di_sub.sold_kg, 0) ELSE 0 END
      ), 0), 3) AS dispatched_kilos,
      ROUND(MAX(0, COALESCE(SUM(cf.kilos_share), 0) - COALESCE(SUM(
        CASE WHEN c.kilos > 0 THEN (cf.kilos_share / c.kilos) * COALESCE(di_sub.sold_kg, 0) ELSE 0 END
      ), 0)), 3) AS available_kilos,
      ROUND(COALESCE(SUM(
        CASE WHEN c.kilos > 0 THEN (cf.kilos_share / c.kilos) * COALESCE(di_sub.sold_val, 0) ELSE 0 END
      ), 0), 2) AS sold_value,
      COUNT(DISTINCT c.id) AS catch_count
    FROM catch_fishermen cf
    INNER JOIN catches c ON c.id = cf.catch_id
    INNER JOIN fishermen f ON f.id = cf.fisherman_id
    LEFT JOIN (
      SELECT di.catch_id, SUM(di.kilos) AS sold_kg, SUM(di.subtotal) AS sold_val
      FROM dispatch_items di
      INNER JOIN dispatches d ON d.id = di.dispatch_id
      WHERE d.status != 'anulado'
      GROUP BY di.catch_id
    ) di_sub ON di_sub.catch_id = c.id
    WHERE c.catch_date = ?
    GROUP BY f.id
    ORDER BY caught_kilos DESC, f.name COLLATE NOCASE ASC
    `,
    [date],
  );
}
