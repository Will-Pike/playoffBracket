import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Item, Store } from './store';

/** Local-dev store: a Map persisted to a JSON file (or memory only if path is empty). */
export class FileStore implements Store {
  private items = new Map<string, Item>();

  constructor(private path: string) {
    if (path && existsSync(path)) {
      for (const item of JSON.parse(readFileSync(path, 'utf8')) as Item[]) {
        this.items.set(key(item.PK, item.SK), item);
      }
    }
  }

  private save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify([...this.items.values()], null, 2));
  }

  private live(item: Item | undefined): Item | null {
    if (!item) return null;
    if (item.ttl && item.ttl < Date.now() / 1000) return null;
    return structuredClone(item);
  }

  async get<T extends Item>(pk: string, sk: string): Promise<T | null> {
    return this.live(this.items.get(key(pk, sk))) as T | null;
  }

  async put(item: Item, opts?: { ifNotExists?: boolean }): Promise<boolean> {
    const k = key(item.PK, item.SK);
    if (opts?.ifNotExists && this.live(this.items.get(k))) return false;
    this.items.set(k, structuredClone(item));
    this.save();
    return true;
  }

  async delete<T extends Item>(pk: string, sk: string): Promise<T | null> {
    const k = key(pk, sk);
    const old = this.live(this.items.get(k));
    if (this.items.delete(k)) this.save();
    return old as T | null;
  }

  async query<T extends Item>(pk: string, skPrefix = ''): Promise<T[]> {
    return [...this.items.values()]
      .filter((i) => i.PK === pk && i.SK.startsWith(skPrefix))
      .sort((a, b) => a.SK.localeCompare(b.SK))
      .map((i) => this.live(i))
      .filter((i): i is Item => i !== null) as T[];
  }
}

const key = (pk: string, sk: string) => `${pk}\u0000${sk}`;
