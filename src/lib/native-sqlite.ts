import { Capacitor } from '@capacitor/core';
import type { SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import { db } from './db';
import type { GuestEntry, OutboxItem } from '../types';

const DATABASE = 'bukutamu-offline';
const REVISION_KEY = 'native.sqlite.revision';
const TABLES = ['events', 'guests', 'staff', 'outbox', 'auditLogs', 'media', 'meta'] as const;
type TableName = typeof TABLES[number];
type NativeRecord = { tableName: TableName; recordId: string; payload: unknown };

let connectionPromise: Promise<SQLiteDBConnection> | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();
let snapshotTimer: number | undefined;
let nativeError = '';

export interface NativePersistenceStatus {
  supported: boolean;
  available: boolean;
  error: string;
}

export function getNativePersistenceStatus(): NativePersistenceStatus {
  const supported = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  return { supported, available: supported && Boolean(connectionPromise) && !nativeError, error: nativeError };
}

export function shouldRestoreNativeSnapshot(nativeRevision: number, localRevision: number): boolean {
  return nativeRevision > localRevision;
}

export function nextNativeRevision(now: number, nativeRevision: number, localRevision: number): number {
  return Math.max(now, nativeRevision + 1, localRevision + 1);
}

function reportNativeError(): void {
  nativeError = 'SQLite native tidak dapat diperbarui. Cache WebView tetap ada, tetapi pemulihan native belum terjamin.';
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('bukutamu:native-persistence-error'));
}

async function connection(): Promise<SQLiteDBConnection> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') throw new Error('NOT_ANDROID');
  if (!connectionPromise) {
    connectionPromise = (async () => {
      const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite');
      const sqlite: SQLiteConnection = new SQLiteConnection(CapacitorSQLite);
      await sqlite.checkConnectionsConsistency();
      const existing = await sqlite.isConnection(DATABASE, false);
      const database = existing.result
        ? await sqlite.retrieveConnection(DATABASE, false)
        : await sqlite.createConnection(DATABASE, false, 'no-encryption', 1, false);
      await database.open();
      await database.execute(`
        CREATE TABLE IF NOT EXISTS local_records (
          table_name TEXT NOT NULL,
          record_id TEXT NOT NULL,
          payload TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (table_name, record_id)
        );
        CREATE TABLE IF NOT EXISTS native_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS local_records_table_idx ON local_records(table_name);
      `);
      return database;
    })();
    connectionPromise.catch(() => { connectionPromise = null; });
  }
  return connectionPromise;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBlob(data: string, type: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type });
}

async function currentRecords(): Promise<NativeRecord[]> {
  const records: NativeRecord[] = [];
  for (const tableName of TABLES) {
    const rows = await db[tableName].toArray() as any[];
    for (const row of rows) {
      const recordId = tableName === 'meta' ? row.key : row.id;
      let payload = row;
      if (tableName === 'media') {
        payload = { ...row, blob: { type: row.blob.type, base64: await blobToBase64(row.blob) } };
      }
      records.push({ tableName, recordId, payload });
    }
  }
  return records;
}

async function nativeRevision(database: SQLiteDBConnection): Promise<number> {
  const result = await database.query("SELECT value FROM native_meta WHERE key = 'revision'", []);
  return Number(result.values?.[0]?.value || 0);
}

async function touchRevision(database: SQLiteDBConnection, requestedRevision: number): Promise<void> {
  const localRevision = Number((await db.meta.get(REVISION_KEY))?.value || 0);
  const revision = nextNativeRevision(requestedRevision, await nativeRevision(database), localRevision);
  await database.run("INSERT OR REPLACE INTO native_meta(key, value) VALUES('revision', ?)", [String(revision)]);
  await db.meta.put({ key: REVISION_KEY, value: String(revision) });
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation, operation);
  writeQueue = result.catch(() => undefined);
  return result;
}

async function upsertRecords(records: NativeRecord[]): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android' || !records.length) return;
  return enqueue(async () => {
    try {
      const database = await connection();
      const now = new Date().toISOString();
      await database.executeTransaction(records.map((record) => ({
        statement: 'INSERT OR REPLACE INTO local_records(table_name, record_id, payload, updated_at) VALUES(?, ?, ?, ?)',
        values: [record.tableName, record.recordId, JSON.stringify(record.payload), now],
      })));
      await touchRevision(database, Date.now());
      nativeError = '';
    } catch { reportNativeError(); }
  });
}

export async function persistNativeGuestQueue(entry: GuestEntry, outbox: OutboxItem): Promise<void> {
  return upsertRecords([{ tableName: 'guests', recordId: entry.id, payload: entry }, { tableName: 'outbox', recordId: outbox.id, payload: outbox }]);
}

export async function persistNativeMedia(mediaId: string): Promise<void> {
  const media = await db.media.get(mediaId);
  if (!media) return;
  return upsertRecords([{
    tableName: 'media', recordId: media.id,
    payload: { ...media, blob: { type: media.blob.type, base64: await blobToBase64(media.blob) } },
  }]);
}

export async function persistNativeSnapshotNow(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return true;
  return enqueue(async () => {
    try {
      const database = await connection();
      const records = await currentRecords();
      const now = new Date().toISOString();
      await database.executeTransaction([
        { statement: 'DELETE FROM local_records' },
        ...records.map((record) => ({
          statement: 'INSERT INTO local_records(table_name, record_id, payload, updated_at) VALUES(?, ?, ?, ?)',
          values: [record.tableName, record.recordId, JSON.stringify(record.payload), now],
        })),
      ]);
      await touchRevision(database, Date.now());
      nativeError = '';
      return true;
    } catch { reportNativeError(); return false; }
  });
}

export function scheduleNativeSnapshot(): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  if (snapshotTimer !== undefined) window.clearTimeout(snapshotTimer);
  snapshotTimer = window.setTimeout(() => { void persistNativeSnapshotNow(); }, 400);
}

export async function initializeNativePersistence(): Promise<NativePersistenceStatus> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return getNativePersistenceStatus();
  try {
    const database = await connection();
    const remoteRevision = await nativeRevision(database);
    const localRevision = Number((await db.meta.get(REVISION_KEY))?.value || 0);
    if (shouldRestoreNativeSnapshot(remoteRevision, localRevision)) {
      const result = await database.query('SELECT table_name, record_id, payload FROM local_records', []);
      const rows = result.values || [];
      await db.transaction('rw', [db.events, db.guests, db.staff, db.outbox, db.auditLogs, db.media, db.meta], async () => {
        for (const row of rows) {
          const tableName = row.table_name as TableName;
          if (!TABLES.includes(tableName)) continue;
          let payload = JSON.parse(row.payload);
          if (tableName === 'media' && payload.blob?.base64) payload = { ...payload, blob: base64ToBlob(payload.blob.base64, payload.blob.type) };
          await db[tableName].put(payload);
        }
        await db.meta.put({ key: REVISION_KEY, value: String(remoteRevision) });
      });
    }
    nativeError = '';
  } catch { reportNativeError(); }
  return getNativePersistenceStatus();
}
