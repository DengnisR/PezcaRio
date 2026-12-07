import initSqlJs, {type Database as SqlJsDatabase} from 'sql.js';
import type {SqlValue} from '../types/domain';

interface CordovaSqlResultSet {
  insertId?: number;
  rowsAffected: number;
  rows: {
    length: number;
    item(index: number): Record<string, unknown>;
  };
}

interface CordovaSqlTransaction {
  executeSql(
    sql: string,
    params?: SqlValue[],
    success?: (tx: CordovaSqlTransaction, res: CordovaSqlResultSet) => void,
    error?: (tx: CordovaSqlTransaction, err: unknown) => boolean | void,
  ): void;
}

interface CordovaSqliteDatabase {
  transaction(
    fn: (tx: CordovaSqlTransaction) => void,
    error?: (err: unknown) => void,
    success?: () => void,
  ): void;
  readTransaction?(
    fn: (tx: CordovaSqlTransaction) => void,
    error?: (err: unknown) => void,
    success?: () => void,
  ): void;
  executeSql(
    sql: string,
    params?: SqlValue[],
    success?: (res: CordovaSqlResultSet) => void,
    error?: (err: unknown) => void,
  ): void;
}

declare global {
  interface Window {
    cordova?: unknown;
    sqlitePlugin?: {
      openDatabase(options: {name: string; location: string}): CordovaSqliteDatabase;
    };
  }
}

export interface QueryExecResult {
  insertId?: number;
  rowsAffected: number;
}

export interface SqliteExecutor {
  execute(sql: string, params?: SqlValue[]): Promise<QueryExecResult>;
  query<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
}

export interface SqliteDriver extends SqliteExecutor {
  readonly engine: 'cordova-sqlite' | 'sqljs-web';
  transaction<T>(fn: (tx: SqliteExecutor) => Promise<T>): Promise<T>;
  exportBytes(): Promise<Uint8Array | null>;
  importBytes(bytes: Uint8Array): Promise<void>;
}

const IDB_NAME = 'riopesca-sqlite-storage';
const IDB_STORE = 'databases';
const IDB_KEY = 'riopesca.db';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbLoadBytes(): Promise<Uint8Array | null> {
  try {
    const idb = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const result = req.result;
        if (result instanceof Uint8Array) {
          resolve(result);
        } else if (result instanceof ArrayBuffer) {
          resolve(new Uint8Array(result));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSaveBytes(bytes: Uint8Array): Promise<void> {
  const idb = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.put(bytes, IDB_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function waitForCordovaReady(): Promise<boolean> {
  if (typeof window === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.sqlitePlugin) {
    return Promise.resolve(true);
  }
  if (!window.cordova) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const onReady = () => {
      if (settled) return;
      settled = true;
      resolve(Boolean(window.sqlitePlugin));
    };
    document.addEventListener('deviceready', onReady, {once: true});
    window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(Boolean(window.sqlitePlugin));
    }, 2500);
  });
}

function createCordovaDriver(db: CordovaSqliteDatabase): SqliteDriver {
  const runSql = (sql: string, params: SqlValue[] = []): Promise<CordovaSqlResultSet> => {
    return new Promise((resolve, reject) => {
      db.executeSql(
        sql,
        params,
        (res) => resolve(res),
        (err) => reject(err),
      );
    });
  };

  const mapRows = <T>(res: CordovaSqlResultSet): T[] => {
    const out: T[] = [];
    for (let i = 0; i < res.rows.length; i += 1) {
      out.push(res.rows.item(i) as T);
    }
    return out;
  };

  const executor: SqliteExecutor = {
    async execute(sql: string, params: SqlValue[] = []): Promise<QueryExecResult> {
      const res = await runSql(sql, params);
      return {
        insertId: res.insertId,
        rowsAffected: res.rowsAffected,
      };
    },
    async query<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
      const res = await runSql(sql, params);
      return mapRows<T>(res);
    },
  };

  return {
    engine: 'cordova-sqlite',
    ...executor,
    async transaction<T>(fn: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      await runSql('BEGIN IMMEDIATE TRANSACTION');
      try {
        const result = await fn(executor);
        await runSql('COMMIT');
        return result;
      } catch (error) {
        try {
          await runSql('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw error;
      }
    },
    async exportBytes(): Promise<Uint8Array | null> {
      return null;
    },
    async importBytes(): Promise<void> {
      throw new Error('La importación binaria directa solo está disponible en la versión web.');
    },
  };
}

async function createSqlJsDriver(): Promise<SqliteDriver> {
  const SQL = await initSqlJs({
    locateFile: () => './sql-wasm.wasm',
  });

  const saved = await idbLoadBytes();
  let db: SqlJsDatabase = saved ? new SQL.Database(saved) : new SQL.Database();

  let inTransaction = false;

  const persist = async () => {
    if (!inTransaction) {
      await idbSaveBytes(db.export());
    }
  };

  const runQuery = <T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] => {
    const stmt = db.prepare(sql);
    try {
      if (params.length > 0) {
        stmt.bind(params);
      }
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  };

  const runExecute = async (sql: string, params: SqlValue[] = []): Promise<QueryExecResult> => {
    const stmt = db.prepare(sql);
    try {
      if (params.length > 0) {
        stmt.bind(params);
      }
      stmt.step();
    } finally {
      stmt.free();
    }
    const rowsAffected = db.getRowsModified();
    const lastIdRow = runQuery<{id: number}>('SELECT last_insert_rowid() AS id');
    const insertId = lastIdRow[0]?.id;
    await persist();
    return {insertId, rowsAffected};
  };

  const executor: SqliteExecutor = {
    execute: runExecute,
    async query<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
      return runQuery<T>(sql, params);
    },
  };

  return {
    engine: 'sqljs-web',
    ...executor,
    async transaction<T>(fn: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      db.run('BEGIN TRANSACTION');
      try {
        const result = await fn(executor);
        db.run('COMMIT');
        inTransaction = false;
        await persist();
        return result;
      } catch (error) {
        try {
          db.run('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        inTransaction = false;
        throw error;
      }
    },
    async exportBytes(): Promise<Uint8Array | null> {
      return db.export();
    },
    async importBytes(bytes: Uint8Array): Promise<void> {
      const nextDb = new SQL.Database(bytes);
      db.close();
      db = nextDb;
      await idbSaveBytes(db.export());
    },
  };
}

let driverPromise: Promise<SqliteDriver> | null = null;

export function getSqliteDriver(): Promise<SqliteDriver> {
  if (!driverPromise) {
    driverPromise = (async () => {
      const hasCordovaSqlite = await waitForCordovaReady();
      if (hasCordovaSqlite && window.sqlitePlugin) {
        const nativeDb = window.sqlitePlugin.openDatabase({
          name: 'riopesca.db',
          location: 'default',
        });
        return createCordovaDriver(nativeDb);
      }
      return createSqlJsDriver();
    })();
  }
  return driverPromise;
}
