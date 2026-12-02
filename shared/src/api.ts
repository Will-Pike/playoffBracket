import type { GameStatus, Picks, Scoring, TeamId } from './bracket';

/** Shapes exchanged between the frontend and the API. */

export type UserStatus = 'pending' | 'approved' | 'rejected';
export type UserRole = 'user' | 'admin';

export interface PublicUser {
  email: string;
  firstName: string;
  lastName: string;
  status: UserStatus;
  role: UserRole;
  isAdmin: boolean;
  createdAt: string;
}

export interface TeamInfo {
  name: string;
  abbr: string;
}

export interface Season {
  year: number;
  name: string;
  teams: Partial<Record<TeamId, TeamInfo>>;
  /** ISO timestamp after which brackets are locked and become public. */
  lockAt: string | null;
  scoring: Scoring;
  maxBrackets: number;
  /** Actual winners, entered by admins as games finish. */
  results: Picks;
  /** Actual Super Bowl combined score (tiebreaker). */
  sbTotalPoints: number | null;
  /** Pull results from ESPN automatically every 15 minutes (active season only). */
  autoSync?: boolean;
  /** Outcome of the most recent ESPN sync, manual or automatic. */
  lastSync?: { at: string; ok: boolean; message: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeasonView extends Season {
  locked: boolean;
  teamsReady: boolean;
}

export interface Bracket {
  id: string;
  year: number;
  ownerEmail: string;
  ownerName: string;
  name: string;
  picks: Picks;
  /** Predicted Super Bowl combined score. */
  tiebreaker: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  ownerName: string;
  isMine: boolean;
  complete: boolean;
  points: number;
  correct: number;
  maxPossible: number;
  tiebreaker: number | null;
  rank: number;
  /** Per-game pick status in GAMES order (all 'pending' until brackets lock). */
  statuses: GameStatus[];
}

export interface LeaderboardResponse {
  locked: boolean;
  entries: LeaderboardEntry[];
}

// ---------------------------------------------------------------- settlements (admin only)

/**
 * Entries are settled outside the app; admins record it here. Wording is deliberately
 * neutral ("settled" / "not settled yet") everywhere it is shown.
 */
export interface SettlementEntry {
  bracketId: string;
  name: string;
  createdAt: string;
  settled: boolean;
  settledAt: string | null;
  /** Name of the admin who marked it settled. */
  settledBy: string | null;
}

export interface SettlementGroup {
  email: string;
  name: string;
  entries: SettlementEntry[];
}

export interface SettlementsResponse {
  year: number;
  groups: SettlementGroup[];
}

// ---------------------------------------------------------------- communications (admin only)

export const AUDIENCES = ['all', 'unsettled', 'settled', 'no-brackets', 'custom'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const AUDIENCE_LABELS: Record<Audience, string> = {
  all: 'All users',
  unsettled: 'All unsettled users',
  settled: 'All fully settled users',
  'no-brackets': 'Users without a bracket',
  custom: 'Hand-picked users',
};

/** An approved user, with this season's entry counts, as a possible email recipient. */
export interface CommsRecipient {
  email: string;
  firstName: string;
  lastName: string;
  bracketCount: number;
  unsettledCount: number;
}

/** Does a recipient belong to an audience? ("custom" matches nobody: the admin picks.) */
export function inAudience(audience: Audience, r: CommsRecipient): boolean {
  switch (audience) {
    case 'all':
      return true;
    case 'unsettled':
      return r.unsettledCount > 0;
    case 'settled':
      return r.bracketCount > 0 && r.unsettledCount === 0;
    case 'no-brackets':
      return r.bracketCount === 0;
    case 'custom':
      return false;
  }
}

export const CONTENT_BLOCKS = ['top3', 'top10', 'leaderboard', 'results', 'unsettled'] as const;
export type ContentBlock = (typeof CONTENT_BLOCKS)[number];

export const CONTENT_BLOCK_LABELS: Record<ContentBlock, string> = {
  top3: 'Top 3',
  top10: 'Top 10',
  leaderboard: 'Full leaderboard',
  results: 'Playoff results so far',
  unsettled: 'Unsettled users list',
};

/** Per-recipient placeholders that can be used in the subject and body. */
export const PLACEHOLDERS = ['firstName', 'lastName', 'bracketCount', 'unsettledCount', 'unsettledBrackets'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

export interface CommsMessage {
  subject: string;
  body: string;
  blocks: ContentBlock[];
}

export interface CommsTemplate extends CommsMessage {
  id: string;
  name: string;
  audience: Audience;
  updatedAt: string;
}

export interface CommsLogEntry {
  id: string;
  sentAt: string;
  sentBy: string;
  subject: string;
  blocks: ContentBlock[];
  recipients: string[];
  failed: string[];
}

export interface CommsOverview {
  seasonName: string | null;
  templates: CommsTemplate[];
  recipients: CommsRecipient[];
  history: CommsLogEntry[];
}
