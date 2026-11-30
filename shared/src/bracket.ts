/**
 * NFL playoff bracket rules.
 *
 * Each conference has 7 seeds. The #1 seed gets a bye.
 *   Wild Card:   2 v 7, 3 v 6, 4 v 5
 *   Divisional:  re-seeded — #1 hosts the LOWEST remaining seed, the other two play each other
 *   Conference:  the two divisional winners
 *   Super Bowl:  AFC champion v NFC champion
 *
 * Teams are identified by conference + seed ("AFC1", "NFC7"), so picks remain valid
 * even if an admin edits a team's display name.
 */

export const CONFERENCES = ['AFC', 'NFC'] as const;
export type Conference = (typeof CONFERENCES)[number];

export const SEEDS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Seed = (typeof SEEDS)[number];

export type TeamId = `${Conference}${Seed}`;

export const ROUNDS = ['WC', 'DIV', 'CONF', 'SB'] as const;
export type Round = (typeof ROUNDS)[number];

export const ROUND_NAMES: Record<Round, string> = {
  WC: 'Wild Card',
  DIV: 'Divisional',
  CONF: 'Conference Championship',
  SB: 'Super Bowl',
};

export type GameId =
  | `${Conference}-WC${1 | 2 | 3}`
  | `${Conference}-DIV${1 | 2}`
  | `${Conference}-CONF`
  | 'SB';

export interface GameDef {
  id: GameId;
  round: Round;
  conference: Conference | null;
}

/** All 13 games, in dependency order (a game only depends on games listed before it). */
export const GAMES: readonly GameDef[] = [
  ...CONFERENCES.flatMap((c): GameDef[] => [
    { id: `${c}-WC1`, round: 'WC', conference: c },
    { id: `${c}-WC2`, round: 'WC', conference: c },
    { id: `${c}-WC3`, round: 'WC', conference: c },
    { id: `${c}-DIV1`, round: 'DIV', conference: c },
    { id: `${c}-DIV2`, round: 'DIV', conference: c },
    { id: `${c}-CONF`, round: 'CONF', conference: c },
  ]),
  { id: 'SB', round: 'SB', conference: null },
];

export const GAME_IDS: readonly GameId[] = GAMES.map((g) => g.id);
const GAME_BY_ID = new Map<string, GameDef>(GAMES.map((g) => [g.id, g]));

/** Map of game -> picked winner. Partial brackets are allowed. */
export type Picks = Partial<Record<GameId, TeamId>>;

export interface Matchup extends GameDef {
  /** Better seed (or AFC team in the Super Bowl). null = not yet determined. */
  top: TeamId | null;
  bottom: TeamId | null;
}

export type Scoring = Record<Round, number>;
export const DEFAULT_SCORING: Scoring = { WC: 1, DIV: 2, CONF: 4, SB: 8 };

const WC_PAIRS: ReadonlyArray<readonly [Seed, Seed]> = [
  [2, 7],
  [3, 6],
  [4, 5],
];

export function teamId(conference: Conference, seed: Seed): TeamId {
  return `${conference}${seed}`;
}

export function parseTeamId(id: TeamId): { conference: Conference; seed: Seed } {
  return { conference: id.slice(0, 3) as Conference, seed: Number(id.slice(3)) as Seed };
}

export function isTeamId(x: unknown): x is TeamId {
  return typeof x === 'string' && /^(AFC|NFC)[1-7]$/.test(x);
}

export function isGameId(x: unknown): x is GameId {
  return typeof x === 'string' && GAME_BY_ID.has(x);
}

export function getGame(id: GameId): GameDef {
  return GAME_BY_ID.get(id)!;
}

export const seedOf = (id: TeamId): Seed => parseTeamId(id).seed;

/** Order two (possibly unknown) teams so the better seed is on top. */
function bySeed(a: TeamId | null, b: TeamId | null): [TeamId | null, TeamId | null] {
  if (a && b && seedOf(b) < seedOf(a)) return [b, a];
  return [a, b];
}

export interface ResolvedBracket {
  /** Every game with its participants as implied by the (valid) picks. */
  matchups: Record<GameId, Matchup>;
  /** Picks with anything invalid (or orphaned by an upstream change) removed. */
  picks: Picks;
}

/**
 * Walk the bracket in order, computing each matchup from earlier winners and
 * keeping only picks where the chosen team actually plays in that game.
 */
export function resolveBracket(input: Picks): ResolvedBracket {
  const picks: Picks = {};
  const matchups = {} as Record<GameId, Matchup>;

  const place = (id: GameId, top: TeamId | null, bottom: TeamId | null) => {
    matchups[id] = { ...getGame(id), top, bottom };
    const pick = input[id];
    if (pick && (pick === top || pick === bottom)) picks[id] = pick;
  };
  const winner = (id: GameId): TeamId | null => picks[id] ?? null;

  for (const c of CONFERENCES) {
    WC_PAIRS.forEach(([hi, lo], i) => {
      place(`${c}-WC${(i + 1) as 1 | 2 | 3}`, teamId(c, hi), teamId(c, lo));
    });

    const wcWinners = [winner(`${c}-WC1`), winner(`${c}-WC2`), winner(`${c}-WC3`)];
    if (wcWinners.every((w): w is TeamId => w !== null)) {
      const [a, b, lowest] = [...(wcWinners as TeamId[])].sort((x, y) => seedOf(x) - seedOf(y));
      place(`${c}-DIV1`, teamId(c, 1), lowest);
      place(`${c}-DIV2`, a, b);
    } else {
      // Re-seeding means the divisional matchups are unknown until every wild card game is picked.
      place(`${c}-DIV1`, teamId(c, 1), null);
      place(`${c}-DIV2`, null, null);
    }

    place(`${c}-CONF`, ...bySeed(winner(`${c}-DIV1`), winner(`${c}-DIV2`)));
  }

  place('SB', winner('AFC-CONF'), winner('NFC-CONF'));
  return { matchups, picks };
}

/** Return new picks with `gameId` set (or cleared) and any now-invalid downstream picks removed. */
export function setPick(picks: Picks, gameId: GameId, team: TeamId | null): Picks {
  const next: Picks = { ...picks };
  if (team) next[gameId] = team;
  else delete next[gameId];
  return resolveBracket(next).picks;
}

export function countPicks(picks: Picks): number {
  return Object.keys(picks).length;
}

export function isComplete(picks: Picks): boolean {
  return GAME_IDS.every((id) => picks[id]);
}

/**
 * Strictly validate untrusted input. Returns the typed picks or an error message.
 * Every pick must reference a real game, a real team, and a team that actually plays in that game.
 */
export function validatePicks(input: unknown): { ok: true; picks: Picks } | { ok: false; error: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, error: 'Picks must be an object' };
  }
  const raw: Picks = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === null || v === undefined) continue;
    if (!isGameId(k)) return { ok: false, error: `Unknown game "${k}"` };
    if (!isTeamId(v)) return { ok: false, error: `Invalid team "${String(v)}" for ${k}` };
    raw[k] = v;
  }
  const { picks } = resolveBracket(raw);
  for (const id of Object.keys(raw) as GameId[]) {
    if (picks[id] !== raw[id]) {
      return { ok: false, error: `${raw[id]} does not play in ${id} given the earlier picks` };
    }
  }
  return { ok: true, picks };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** Teams picked to win each round (scoring is per-round, so re-seeding can't cause mismatches). */
export function winnersByRound(picks: Picks): Record<Round, Set<TeamId>> {
  const out: Record<Round, Set<TeamId>> = { WC: new Set(), DIV: new Set(), CONF: new Set(), SB: new Set() };
  for (const g of GAMES) {
    const w = picks[g.id];
    if (w) out[g.round].add(w);
  }
  return out;
}

/** Teams that have lost an actual game. */
export function eliminatedTeams(results: Picks): Set<TeamId> {
  const { matchups, picks } = resolveBracket(results);
  const out = new Set<TeamId>();
  for (const g of GAMES) {
    const w = picks[g.id];
    const m = matchups[g.id];
    if (!w || !m.top || !m.bottom) continue;
    out.add(w === m.top ? m.bottom : m.top);
  }
  return out;
}

export type PickStatus = 'correct' | 'wrong' | 'pending';

/** Status of a single pick against actual results. */
export function pickStatus(team: TeamId, round: Round, results: Picks, eliminated?: Set<TeamId>): PickStatus {
  if (winnersByRound(results)[round].has(team)) return 'correct';
  if ((eliminated ?? eliminatedTeams(results)).has(team)) return 'wrong';
  return 'pending';
}

/** A pick's status, or 'none' if the bracket has no pick for that game. */
export type GameStatus = PickStatus | 'none';

/**
 * Status of each of a bracket's picks, in GAMES order. Correctness is per round (like scoring),
 * so a pick turns 'wrong' as soon as its team is eliminated, even before that round is played.
 */
export function gameStatuses(picks: Picks, results: Picks): GameStatus[] {
  const actual = resolveBracket(results).picks;
  const winners = winnersByRound(actual);
  const eliminated = eliminatedTeams(actual);
  const mine = resolveBracket(picks).picks;
  return GAMES.map((g) => {
    const team = mine[g.id];
    if (!team) return 'none';
    if (winners[g.round].has(team)) return 'correct';
    if (eliminated.has(team)) return 'wrong';
    return 'pending';
  });
}

function pointsFor(userW: Record<Round, Set<TeamId>>, actualW: Record<Round, Set<TeamId>>, scoring: Scoring) {
  let points = 0;
  let correct = 0;
  for (const r of ROUNDS) {
    for (const t of userW[r]) {
      if (actualW[r].has(t)) {
        points += scoring[r];
        correct++;
      }
    }
  }
  return { points, correct };
}

/** Every way the remaining (undecided) games could play out, given the results so far. */
export function possibleOutcomes(results: Picks): Picks[] {
  const known = resolveBracket(results).picks;
  const out: Picks[] = [];
  const walk = (i: number, current: Picks) => {
    if (i === GAMES.length) {
      out.push(current);
      return;
    }
    const g = GAMES[i];
    if (current[g.id]) return walk(i + 1, current);
    const m = resolveBracket(current).matchups[g.id];
    for (const team of [m.top, m.bottom]) {
      if (team) walk(i + 1, { ...current, [g.id]: team });
    }
  };
  walk(0, known);
  return out;
}

export interface BracketScore {
  points: number;
  correct: number;
  /** Highest score still mathematically reachable. */
  maxPossible: number;
}

/**
 * Score many brackets at once. Max-possible is exact: we enumerate every possible
 * completion of the real results (at most 2^13 = 8192) and take the best for each bracket.
 */
export function scoreBrackets(brackets: Picks[], results: Picks, scoring: Scoring = DEFAULT_SCORING): BracketScore[] {
  const actualW = winnersByRound(resolveBracket(results).picks);
  const userWs = brackets.map((p) => winnersByRound(resolveBracket(p).picks));
  const outcomes = possibleOutcomes(results).map(winnersByRound);

  return userWs.map((userW) => {
    const { points, correct } = pointsFor(userW, actualW, scoring);
    let maxPossible = points;
    for (const o of outcomes) {
      const p = pointsFor(userW, o, scoring).points;
      if (p > maxPossible) maxPossible = p;
    }
    return { points, correct, maxPossible };
  });
}

export function maxScore(scoring: Scoring = DEFAULT_SCORING): number {
  return GAMES.reduce((sum, g) => sum + scoring[g.round], 0);
}
