import { config } from '../config';

/**
 * A deliberately tiny key-value interface over a DynamoDB-style (PK, SK) table.
 * Production uses DynamoDB; local dev uses a JSON file so no AWS setup is needed.
 */
export interface Item {
  PK: string;
  SK: string;
  /** Epoch seconds; DynamoDB TTL deletes the item some time after this. */
  ttl?: number;
  [key: string]: unknown;
}

export interface Store {
  get<T extends Item>(pk: string, sk: string): Promise<T | null>;
  /** Returns false if `ifNotExists` was set and the item already existed. */
  put(item: Item, opts?: { ifNotExists?: boolean }): Promise<boolean>;
  /** Atomically deletes and returns the previous item (null if it didn't exist). */
  delete<T extends Item>(pk: string, sk: string): Promise<T | null>;
  /** All items in a partition, optionally filtered by sort key prefix. */
  query<T extends Item>(pk: string, skPrefix?: string): Promise<T[]>;
}

let store: Store | undefined;

export async function getStore(): Promise<Store> {
  if (!store) {
    if (config.tableName) {
      const { DynamoStore } = await import('./dynamo');
      store = new DynamoStore(config.tableName);
    } else {
      const { FileStore } = await import('./file');
      store = new FileStore(config.dataFile);
    }
  }
  return store;
}
