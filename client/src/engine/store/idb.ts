import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  EntityType,
  SessionSnapshotPayload,
  SyncOp,
} from '@savepoint/shared';
import { getSimSlot } from '@/engine/clock/clock';

export interface StoredEntityField {
  key: string; // `${entityType}:${entityId}:${fieldKey}`
  entityType: EntityType;
  entityId: string;
  fieldKey: string;
  value: unknown;
  version: number;
  flagged?: boolean;
  flagReason?: string;
  updatedAt: number;
}

export interface OutboxEntry extends SyncOp {
  createdAt: number;
  retryCount: number;
  quarantined?: boolean;
}

export interface StoredSnapshot extends SessionSnapshotPayload {
  key: string; // `workflow:entityId`
  localUpdatedAt: number;
}

interface SavePointDB extends DBSchema {
  entities: {
    key: string;
    value: StoredEntityField;
    indexes: { 'by-entity': [string, string] };
  };
  outbox: {
    key: string;
    value: OutboxEntry;
    indexes: { 'by-created': number };
  };
  snapshots: {
    key: string;
    value: StoredSnapshot;
  };
  meta: {
    key: string;
    value: { key: string; value: unknown };
  };
}

let dbPromise: Promise<IDBPDatabase<SavePointDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<SavePointDB>> {
  if (!dbPromise) {
    const slot = getSimSlot();
    const dbName = slot ? `savepoint-db-${slot}` : 'savepoint-db';
    dbPromise = openDB<SavePointDB>(dbName, 1, {
      upgrade(db) {
        const entityStore = db.createObjectStore('entities', { keyPath: 'key' });
        entityStore.createIndex('by-entity', ['entityType', 'entityId']);

        const outboxStore = db.createObjectStore('outbox', { keyPath: 'opId' });
        outboxStore.createIndex('by-created', 'createdAt');

        db.createObjectStore('snapshots', { keyPath: 'key' });
        db.createObjectStore('meta', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

export async function idbGetMeta<T>(key: string): Promise<T | null> {
  try {
    const db = await getDB();
    const row = await db.get('meta', key);
    return (row?.value as T) ?? null;
  } catch {
    return null;
  }
}

export async function idbSetMeta(key: string, value: unknown): Promise<void> {
  try {
    const db = await getDB();
    await db.put('meta', { key, value });
  } catch {
    // Ignore storage errors (e.g. Safari private mode)
  }
}

export function entityCompositeKey(
  entityType: EntityType,
  entityId: string,
  fieldKey: string
): string {
  return `${entityType}:${entityId}:${fieldKey}`;
}

export async function idbGetEntityFields(
  entityType: EntityType,
  entityId: string
): Promise<StoredEntityField[]> {
  const db = await getDB();
  return db.getAllFromIndex('entities', 'by-entity', [entityType, entityId]);
}

export async function idbPutEntityField(field: StoredEntityField): Promise<void> {
  const db = await getDB();
  await db.put('entities', field);
}

export async function idbGetOutbox(): Promise<OutboxEntry[]> {
  const db = await getDB();
  return db.getAllFromIndex('outbox', 'by-created');
}

export async function idbPutOutbox(entry: OutboxEntry): Promise<void> {
  const db = await getDB();
  await db.put('outbox', entry);
}

export async function idbDeleteOutbox(opId: string): Promise<void> {
  const db = await getDB();
  await db.delete('outbox', opId);
}

export async function idbPutSnapshot(snapshot: StoredSnapshot): Promise<void> {
  const db = await getDB();
  await db.put('snapshots', snapshot);
}

export async function idbGetSnapshot(key: string): Promise<StoredSnapshot | undefined> {
  const db = await getDB();
  return db.get('snapshots', key);
}

export async function idbGetAllSnapshots(): Promise<StoredSnapshot[]> {
  const db = await getDB();
  return db.getAll('snapshots');
}

export async function idbDeleteSnapshot(key: string): Promise<void> {
  try {
    const db = await getDB();
    await db.delete('snapshots', key);
  } catch {
    // Ignore storage errors
  }
}

export async function idbClearUserCache(): Promise<void> {
  try {
    const db = await getDB();
    await db.clear('entities');
    await db.clear('outbox');
    await db.clear('snapshots');
    await db.delete('meta', 'cachedUser');
    await db.delete('meta', 'cachedTests');
  } catch {
    // Ignore
  }
}
