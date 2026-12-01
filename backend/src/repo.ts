import { createHash, randomBytes } from 'node:crypto';
import {
  DEFAULT_SCORING,
  type Bracket,
  type CommsLogEntry,
  type CommsTemplate,
  type PublicUser,
  type Season,
  type UserRole,
  type UserStatus,
} from '@bracket/shared';
import { config } from './config';
import { getStore, type Item } from './db/store';

/*
 * Table layout (single DynamoDB table, PK + SK):
 *   USER            | <email>          user profile
 *   TOKEN#<sha256>  | TOKEN            one-time magic link token (TTL)
 *   SESSION#<sha256>| SESSION          login session (TTL)
 *   SEASON          | <year>           season config, teams, results
 *   CONFIG          | ACTIVE_SEASON    which season is current
 *   BRACKETS#<year> | <id>             a user's bracket
 *   SETTLED#<year>  | <bracket id>     admin note that a bracket entry is settled (absent = not settled)
 *   COMMS_TEMPLATE  | <id>             editable email template
 *   COMMS_LOG       | <iso>#<id>       record of a sent communication
 *
 * Tokens and session IDs are stored hashed so a leaked table can't be used to sign in.
 */

export interface User {
  email: string;
  firstName: string;
  lastName: string;
  status: UserStatus;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
  lastLinkSentAt?: string;
}

type Row<T> = T & Item;
const strip = <T extends object>(row: Item): T => {
  const { PK, SK, ttl, ...rest } = row;
  return rest as unknown as T;
};

const now = () => new Date().toISOString();
const epoch = (ms: number) => Math.floor(ms / 1000);
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export const normalizeEmail = (e: string) => e.trim().toLowerCase();

// ---------------------------------------------------------------- users

export function isAdmin(u: User): boolean {
  return u.role === 'admin' || config.adminEmails.has(u.email);
}

export function toPublicUser(u: User): PublicUser {
  return {
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    status: u.status,
    role: u.role,
    isAdmin: isAdmin(u),
    createdAt: u.createdAt,
  };
}

export async function getUser(email: string): Promise<User | null> {
  const row = await (await getStore()).get<Row<User>>('USER', normalizeEmail(email));
  return row ? strip<User>(row) : null;
}

export async function listUsers(): Promise<User[]> {
  const rows = await (await getStore()).query<Row<User>>('USER');
  return rows.map((r) => strip<User>(r));
}

/** Returns false if the user already exists. */
export async function createUser(u: Omit<User, 'createdAt' | 'updatedAt'>): Promise<boolean> {
  const t = now();
  return (await getStore()).put({ PK: 'USER', SK: u.email, ...u, createdAt: t, updatedAt: t }, { ifNotExists: true });
}

export async function saveUser(u: User): Promise<void> {
  await (await getStore()).put({ PK: 'USER', SK: u.email, ...u, updatedAt: now() });
}

export async function listAdmins(): Promise<User[]> {
  return (await listUsers()).filter((u) => u.status === 'approved' && isAdmin(u));
}

// ---------------------------------------------------------------- magic links

export async function createLoginToken(email: string): Promise<string> {
  const token = randomToken();
  const expires = Date.now() + config.magicLinkMinutes * 60_000;
  await (await getStore()).put({
    PK: `TOKEN#${sha256(token)}`,
    SK: 'TOKEN',
    email,
    expiresAt: expires,
    ttl: epoch(expires),
  });
  return token;
}

/** Single use: the token is deleted as it is read. Returns the email or null. */
export async function consumeLoginToken(token: string): Promise<string | null> {
  const row = await (await getStore()).delete<Row<{ email: string; expiresAt: number }>>(`TOKEN#${sha256(token)}`, 'TOKEN');
  if (!row || row.expiresAt < Date.now()) return null;
  return row.email;
}

// ---------------------------------------------------------------- sessions

export async function createSession(email: string): Promise<{ id: string; expires: Date }> {
  const id = randomToken();
  const expires = Date.now() + config.sessionDays * 86_400_000;
  await (await getStore()).put({
    PK: `SESSION#${sha256(id)}`,
    SK: 'SESSION',
    email,
    expiresAt: expires,
    ttl: epoch(expires),
  });
  return { id, expires: new Date(expires) };
}

export async function getSessionEmail(id: string): Promise<string | null> {
  const row = await (await getStore()).get<Row<{ email: string; expiresAt: number }>>(`SESSION#${sha256(id)}`, 'SESSION');
  if (!row || row.expiresAt < Date.now()) return null;
  return row.email;
}

export async function deleteSession(id: string): Promise<void> {
  await (await getStore()).delete(`SESSION#${sha256(id)}`, 'SESSION');
}

// ---------------------------------------------------------------- seasons

export async function listSeasons(): Promise<Season[]> {
  const rows = await (await getStore()).query<Row<Season>>('SEASON');
  return rows.map((r) => strip<Season>(r)).sort((a, b) => b.year - a.year);
}

export async function getSeason(year: number): Promise<Season | null> {
  const row = await (await getStore()).get<Row<Season>>('SEASON', String(year));
  return row ? strip<Season>(row) : null;
}

export async function createSeason(year: number, name: string): Promise<Season | null> {
  const t = now();
  const season: Season = {
    year,
    name,
    teams: {},
    lockAt: null,
    scoring: { ...DEFAULT_SCORING },
    maxBrackets: 3,
    results: {},
    sbTotalPoints: null,
    createdAt: t,
    updatedAt: t,
  };
  const ok = await (await getStore()).put({ PK: 'SEASON', SK: String(year), ...season }, { ifNotExists: true });
  return ok ? season : null;
}

export async function saveSeason(s: Season): Promise<Season> {
  const updated = { ...s, updatedAt: now() };
  await (await getStore()).put({ PK: 'SEASON', SK: String(s.year), ...updated });
  return updated;
}

export async function getActiveYear(): Promise<number | null> {
  const row = await (await getStore()).get<Row<{ year: number }>>('CONFIG', 'ACTIVE_SEASON');
  return row?.year ?? null;
}

export async function setActiveYear(year: number): Promise<void> {
  await (await getStore()).put({ PK: 'CONFIG', SK: 'ACTIVE_SEASON', year });
}

/** Deletes every bracket in a season (and their settled records). Returns how many brackets were removed. */
export async function deleteAllBrackets(year: number): Promise<number> {
  const store = await getStore();
  const rows = await store.query(`BRACKETS#${year}`);
  for (const r of rows) await store.delete(r.PK, r.SK);
  for (const r of await store.query(`SETTLED#${year}`)) await store.delete(r.PK, r.SK);
  return rows.length;
}

/**
 * Deletes a season and all of its brackets. If it was the active season, the most recent
 * remaining season becomes active (or none). Returns the new active year.
 */
export async function deleteSeason(year: number): Promise<number | null> {
  const store = await getStore();
  await deleteAllBrackets(year);
  await store.delete('SEASON', String(year));
  let active = await getActiveYear();
  if (active === year) {
    const next = (await listSeasons())[0]; // newest first
    if (next) await setActiveYear(next.year);
    else await store.delete('CONFIG', 'ACTIVE_SEASON');
    active = next?.year ?? null;
  }
  return active;
}

export async function getActiveSeason(): Promise<Season | null> {
  const year = await getActiveYear();
  return year === null ? null : getSeason(year);
}

// ---------------------------------------------------------------- brackets

export async function listBrackets(year: number): Promise<Bracket[]> {
  const rows = await (await getStore()).query<Row<Bracket>>(`BRACKETS#${year}`);
  return rows.map((r) => strip<Bracket>(r)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getBracket(year: number, id: string): Promise<Bracket | null> {
  const row = await (await getStore()).get<Row<Bracket>>(`BRACKETS#${year}`, id);
  return row ? strip<Bracket>(row) : null;
}

export async function saveBracket(b: Bracket): Promise<void> {
  await (await getStore()).put({ PK: `BRACKETS#${b.year}`, SK: b.id, ...b });
}

export async function deleteBracket(year: number, id: string): Promise<void> {
  const store = await getStore();
  await store.delete(`BRACKETS#${year}`, id);
  await store.delete(`SETTLED#${year}`, id);
}

// ---------------------------------------------------------------- settlements

export interface Settlement {
  bracketId: string;
  settledAt: string;
  settledBy: string;
}

/** Settled records for a season, keyed by bracket id. */
export async function listSettlements(year: number): Promise<Map<string, Settlement>> {
  const rows = await (await getStore()).query<Row<Settlement>>(`SETTLED#${year}`);
  return new Map(rows.map((r) => [r.SK, strip<Settlement>(r)]));
}

export async function isSettled(year: number, bracketId: string): Promise<boolean> {
  return !!(await (await getStore()).get(`SETTLED#${year}`, bracketId));
}

export async function setSettled(year: number, bracketId: string, settled: boolean, by: string): Promise<void> {
  const store = await getStore();
  if (!settled) {
    await store.delete(`SETTLED#${year}`, bracketId);
    return;
  }
  // Keep the original date and admin if it was already settled.
  const settlement: Settlement = { bracketId, settledAt: now(), settledBy: by };
  await store.put({ PK: `SETTLED#${year}`, SK: bracketId, ...settlement }, { ifNotExists: true });
}

// ---------------------------------------------------------------- communications

export async function listTemplates(): Promise<CommsTemplate[]> {
  const rows = await (await getStore()).query<Row<CommsTemplate>>('COMMS_TEMPLATE');
  return rows.map((r) => strip<CommsTemplate>(r));
}

export async function getTemplate(id: string): Promise<CommsTemplate | null> {
  const row = await (await getStore()).get<Row<CommsTemplate>>('COMMS_TEMPLATE', id);
  return row ? strip<CommsTemplate>(row) : null;
}

export async function saveTemplate(t: Omit<CommsTemplate, 'updatedAt'>): Promise<CommsTemplate> {
  const saved = { ...t, updatedAt: now() };
  await (await getStore()).put({ PK: 'COMMS_TEMPLATE', SK: t.id, ...saved });
  return saved;
}

export async function deleteTemplate(id: string): Promise<boolean> {
  return !!(await (await getStore()).delete('COMMS_TEMPLATE', id));
}

/** True the first time it is called, so the default templates are only ever added once. */
export async function claimTemplateSeeding(): Promise<boolean> {
  return (await getStore()).put({ PK: 'CONFIG', SK: 'COMMS_SEEDED', at: now() }, { ifNotExists: true });
}

export async function logCommunication(entry: CommsLogEntry): Promise<void> {
  await (await getStore()).put({ PK: 'COMMS_LOG', SK: `${entry.sentAt}#${entry.id}`, ...entry });
}

/** Most recent first. */
export async function listCommunications(limit = 25): Promise<CommsLogEntry[]> {
  const rows = await (await getStore()).query<Row<CommsLogEntry>>('COMMS_LOG');
  return rows
    .map((r) => strip<CommsLogEntry>(r))
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
    .slice(0, limit);
}
