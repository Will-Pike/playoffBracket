import type { Conference } from './bracket';

export interface NflTeam {
  abbr: string;
  name: string;
  /** City/region shown in compact views, e.g. "Kansas City". */
  locale: string;
  conference: Conference;
}

/** Convenience list for the admin seeding screen. Admins can still type any name. */
export const NFL_TEAMS: readonly NflTeam[] = [
  { abbr: 'BAL', name: 'Baltimore Ravens', locale: 'Baltimore', conference: 'AFC' },
  { abbr: 'BUF', name: 'Buffalo Bills', locale: 'Buffalo', conference: 'AFC' },
  { abbr: 'CIN', name: 'Cincinnati Bengals', locale: 'Cincinnati', conference: 'AFC' },
  { abbr: 'CLE', name: 'Cleveland Browns', locale: 'Cleveland', conference: 'AFC' },
  { abbr: 'DEN', name: 'Denver Broncos', locale: 'Denver', conference: 'AFC' },
  { abbr: 'HOU', name: 'Houston Texans', locale: 'Houston', conference: 'AFC' },
  { abbr: 'IND', name: 'Indianapolis Colts', locale: 'Indianapolis', conference: 'AFC' },
  { abbr: 'JAX', name: 'Jacksonville Jaguars', locale: 'Jacksonville', conference: 'AFC' },
  { abbr: 'KC', name: 'Kansas City Chiefs', locale: 'Kansas City', conference: 'AFC' },
  { abbr: 'LV', name: 'Las Vegas Raiders', locale: 'Las Vegas', conference: 'AFC' },
  { abbr: 'LAC', name: 'Los Angeles Chargers', locale: 'Los Angeles', conference: 'AFC' },
  { abbr: 'MIA', name: 'Miami Dolphins', locale: 'Miami', conference: 'AFC' },
  { abbr: 'NE', name: 'New England Patriots', locale: 'New England', conference: 'AFC' },
  { abbr: 'NYJ', name: 'New York Jets', locale: 'New York', conference: 'AFC' },
  { abbr: 'PIT', name: 'Pittsburgh Steelers', locale: 'Pittsburgh', conference: 'AFC' },
  { abbr: 'TEN', name: 'Tennessee Titans', locale: 'Tennessee', conference: 'AFC' },
  { abbr: 'ARI', name: 'Arizona Cardinals', locale: 'Arizona', conference: 'NFC' },
  { abbr: 'ATL', name: 'Atlanta Falcons', locale: 'Atlanta', conference: 'NFC' },
  { abbr: 'CAR', name: 'Carolina Panthers', locale: 'Carolina', conference: 'NFC' },
  { abbr: 'CHI', name: 'Chicago Bears', locale: 'Chicago', conference: 'NFC' },
  { abbr: 'DAL', name: 'Dallas Cowboys', locale: 'Dallas', conference: 'NFC' },
  { abbr: 'DET', name: 'Detroit Lions', locale: 'Detroit', conference: 'NFC' },
  { abbr: 'GB', name: 'Green Bay Packers', locale: 'Green Bay', conference: 'NFC' },
  { abbr: 'LAR', name: 'Los Angeles Rams', locale: 'Los Angeles', conference: 'NFC' },
  { abbr: 'MIN', name: 'Minnesota Vikings', locale: 'Minnesota', conference: 'NFC' },
  { abbr: 'NO', name: 'New Orleans Saints', locale: 'New Orleans', conference: 'NFC' },
  { abbr: 'NYG', name: 'New York Giants', locale: 'New York', conference: 'NFC' },
  { abbr: 'PHI', name: 'Philadelphia Eagles', locale: 'Philadelphia', conference: 'NFC' },
  { abbr: 'SF', name: 'San Francisco 49ers', locale: 'San Francisco', conference: 'NFC' },
  { abbr: 'SEA', name: 'Seattle Seahawks', locale: 'Seattle', conference: 'NFC' },
  { abbr: 'TB', name: 'Tampa Bay Buccaneers', locale: 'Tampa Bay', conference: 'NFC' },
  { abbr: 'WAS', name: 'Washington Commanders', locale: 'Washington', conference: 'NFC' },
];

/** Locale for a seeded team: from the NFL list when known, else the name minus its nickname. */
export function teamLocale(info: { name: string; abbr: string } | undefined): string {
  if (!info) return '';
  const known = NFL_TEAMS.find((t) => t.abbr === info.abbr);
  if (known) return known.locale;
  const parts = info.name.trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(0, -1).join(' ') : info.name;
}
