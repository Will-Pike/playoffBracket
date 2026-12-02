/**
 * Pulls playoff seeds and final scores from ESPN's public (unofficial, keyless) JSON API.
 *
 * Parsing and bracket-matching are pure functions so they can be tested without the network.
 * Everything here is best-effort: the admin screens remain the source of truth and can always
 * override what ESPN says.
 */
import {
  CONFERENCES,
  GAMES,
  NFL_TEAMS,
  ROUND_NAMES,
  resolveBracket,
  setPick,
  teamId,
  type Conference,
  type Picks,
  type Season,
  type TeamId,
  type TeamInfo,
} from '@bracket/shared';
import { getActiveSeason, getSeason, saveSeason } from './repo';

const BASE = 'https://site.api.espn.com/apis';

/** ESPN abbreviations that differ from ours. */
const ESPN_TO_OURS: Record<string, string> = { WSH: 'WAS' };
const toOurAbbr = (a: string) => ESPN_TO_OURS[a] ?? a;

/** Postseason "weeks": 1 Wild Card, 2 Divisional, 3 Conference, 4 Pro Bowl (skipped), 5 Super Bowl. */
const PLAYOFF_WEEKS = [1, 2, 3, 5];

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ESPN responded ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------- seeds

export interface SeedImport {
  teams: Partial<Record<TeamId, TeamInfo>>;
  /** True when ESPN gave all 14 seeds. */
  complete: boolean;
  warnings: string[];
}

export function parseStandings(json: any): SeedImport {
  const teams: Partial<Record<TeamId, TeamInfo>> = {};
  for (const conf of json?.children ?? []) {
    const c = conf?.abbreviation as Conference;
    if (!CONFERENCES.includes(c)) continue;
    for (const entry of conf?.standings?.entries ?? []) {
      const seed = entry?.stats?.find((s: any) => s?.name === 'playoffSeed')?.value;
      if (!Number.isInteger(seed) || seed < 1 || seed > 7) continue;
      const abbr = toOurAbbr(String(entry.team?.abbreviation ?? ''));
      const known = NFL_TEAMS.find((t) => t.abbr === abbr);
      teams[teamId(c, seed)] = { name: known?.name ?? String(entry.team?.displayName ?? abbr), abbr };
    }
  }
  const count = Object.keys(teams).length;
  const warnings = count < 14 ? [`ESPN listed ${count} of 14 playoff seeds.`] : [];
  return { teams, complete: count === 14, warnings };
}

export async function fetchEspnSeeds(year: number): Promise<SeedImport> {
  return parseStandings(await getJson(`${BASE}/v2/sports/football/nfl/standings?season=${year}`));
}

// ---------------------------------------------------------------- games

export interface EspnGame {
  week: number;
  date: string;
  final: boolean;
  /** Our abbreviations, e.g. ["KC", "BUF"]. */
  teams: [string, string];
  scores: [number, number];
  winner: string | null;
}

export function parseScoreboard(json: any, week: number): EspnGame[] {
  const games: EspnGame[] = [];
  for (const ev of json?.events ?? []) {
    const comp = ev?.competitions?.[0];
    const sides = comp?.competitors ?? [];
    if (sides.length !== 2) continue;
    const abbr = (s: any) => toOurAbbr(String(s?.team?.abbreviation ?? ''));
    const winner = sides.find((s: any) => s?.winner === true);
    games.push({
      week,
      date: String(ev?.date ?? comp?.date ?? ''),
      final: comp?.status?.type?.completed === true,
      teams: [abbr(sides[0]), abbr(sides[1])],
      scores: [Number(sides[0]?.score ?? 0), Number(sides[1]?.score ?? 0)],
      winner: winner ? abbr(winner) : null,
    });
  }
  return games;
}

/** `year` is the NFL season year (the 2025 season's playoffs are played in early 2026). */
export async function fetchPlayoffGames(year: number): Promise<EspnGame[]> {
  const weeks = await Promise.all(
    PLAYOFF_WEEKS.map((w) =>
      getJson(`${BASE}/site/v2/sports/football/nfl/scoreboard?dates=${year}&seasontype=3&week=${w}`).then((j) =>
        parseScoreboard(j, w),
      ),
    ),
  );
  return weeks.flat().sort((a, b) => a.week - b.week || a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- applying results

export interface SyncOutcome {
  results: Picks;
  sbTotalPoints: number | null;
  /** Human-readable list of what changed, e.g. "Wild Card: BUF beat JAX". */
  changes: string[];
  warnings: string[];
}

/**
 * Fold finished ESPN games into the season's results. Each game is placed by finding the
 * bracket matchup with exactly those two teams, which handles re-seeding naturally because
 * earlier rounds are applied first. ESPN wins over a conflicting manual entry.
 */
export function applyGames(season: Season, games: EspnGame[]): SyncOutcome {
  const byAbbr = new Map<string, TeamId>();
  for (const [id, info] of Object.entries(season.teams)) {
    if (info?.abbr) byAbbr.set(info.abbr.toUpperCase(), id as TeamId);
  }
  const label = (id: TeamId) => season.teams[id]?.abbr || id;

  let results: Picks = { ...season.results };
  let sbTotalPoints = season.sbTotalPoints;
  const changes: string[] = [];
  const warnings: string[] = [];

  for (const g of games) {
    if (!g.final || !g.winner) continue;
    const a = byAbbr.get(g.teams[0].toUpperCase());
    const b = byAbbr.get(g.teams[1].toUpperCase());
    const winner = byAbbr.get(g.winner.toUpperCase());
    if (!a || !b || !winner) {
      warnings.push(`Skipped ${g.teams.join(' vs ')}: not both teams are in this season's seeds.`);
      continue;
    }
    const { matchups } = resolveBracket(results);
    const game = GAMES.find((x) => {
      const m = matchups[x.id];
      return (m.top === a && m.bottom === b) || (m.top === b && m.bottom === a);
    });
    if (!game) {
      warnings.push(`Couldn't place ${label(a)} vs ${label(b)} in the bracket. Check the earlier results.`);
      continue;
    }
    const loser = winner === a ? b : a;
    if (results[game.id] !== winner) {
      const corrected = results[game.id] ? ' (corrected)' : '';
      changes.push(`${ROUND_NAMES[game.round]}: ${label(winner)} beat ${label(loser)}${corrected}`);
      results = setPick(results, game.id, winner);
    }
    if (game.id === 'SB') {
      const total = g.scores[0] + g.scores[1];
      if (sbTotalPoints !== total) {
        changes.push(`Super Bowl total points: ${total}`);
        sbTotalPoints = total;
      }
    }
  }
  return { results, sbTotalPoints, changes, warnings };
}

// ---------------------------------------------------------------- sync jobs

export async function syncSeasonFromEspn(year: number): Promise<{ season: Season; outcome: SyncOutcome }> {
  const season = await getSeason(year);
  if (!season) throw new Error(`Season ${year} not found`);
  const at = new Date().toISOString();
  try {
    const outcome = applyGames(season, await fetchPlayoffGames(year));
    const message = outcome.changes.length
      ? `Applied ${outcome.changes.length} change${outcome.changes.length === 1 ? '' : 's'}`
      : 'No new results';
    const saved = await saveSeason({
      ...season,
      results: outcome.results,
      sbTotalPoints: outcome.sbTotalPoints,
      lastSync: { at, ok: true, message: outcome.warnings.length ? `${message}; ${outcome.warnings.join(' ')}` : message },
    });
    return { season: saved, outcome };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await saveSeason({ ...season, lastSync: { at, ok: false, message } });
    throw err;
  }
}

/** Entry point for the scheduled (every 15 minutes) Lambda invocation. */
export async function runScheduledSync(): Promise<string> {
  const season = await getActiveSeason();
  if (!season?.autoSync) return 'auto-sync off';
  try {
    const { outcome } = await syncSeasonFromEspn(season.year);
    return `synced ${season.year}: ${outcome.changes.length} change(s)`;
  } catch (err) {
    console.error('Scheduled ESPN sync failed', err);
    return 'sync failed';
  }
}
