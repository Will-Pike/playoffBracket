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
