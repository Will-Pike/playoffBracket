import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING, type Season } from '@bracket/shared';
import { applyGames, parseScoreboard, parseStandings, type EspnGame } from './espn';

// Minimal shapes copied from ESPN's real responses (2025 season).
const standings = {
  children: [
    {
      abbreviation: 'AFC',
      standings: {
        entries: [
          ['DEN', 1], ['NE', 2], ['JAX', 3], ['PIT', 4], ['HOU', 5], ['BUF', 6], ['LAC', 7], ['KC', 9],
        ].map(([abbr, seed]) => ({ team: { abbreviation: abbr, displayName: abbr }, stats: [{ name: 'playoffSeed', value: seed }] })),
      },
    },
    {
      abbreviation: 'NFC',
      standings: {
        entries: [
          ['SEA', 1], ['CHI', 2], ['PHI', 3], ['CAR', 4], ['LAR', 5], ['SF', 6], ['GB', 7], ['WSH', 12],
        ].map(([abbr, seed]) => ({ team: { abbreviation: abbr, displayName: abbr }, stats: [{ name: 'playoffSeed', value: seed }] })),
      },
    },
  ],
};

const ev = (away: string, as: number, home: string, hs: number, completed = true) => ({
  date: '2026-01-10T21:30Z',
  competitions: [
    {
      status: { type: { completed } },
      competitors: [
        { homeAway: 'home', score: String(hs), winner: completed && hs > as, team: { abbreviation: home } },
        { homeAway: 'away', score: String(as), winner: completed && as > hs, team: { abbreviation: away } },
      ],
    },
  ],
});

const wildCard = {
  events: [
    ev('LAR', 34, 'CAR', 31),
    ev('GB', 27, 'CHI', 31),
    ev('BUF', 27, 'JAX', 24),
    ev('SF', 23, 'PHI', 19),
    ev('LAC', 3, 'NE', 16),
    ev('HOU', 30, 'PIT', 6),
  ],
};

function season(): Season {
  const { teams } = parseStandings(standings);
  return {
    year: 2025, name: 'Test', teams, lockAt: null, scoring: DEFAULT_SCORING, maxBrackets: 3,
    results: {}, sbTotalPoints: null, createdAt: '', updatedAt: '',
  };
}

describe('parseStandings', () => {
  it('takes seeds 1-7 per conference and uses our names', () => {
    const { teams, complete } = parseStandings(standings);
    expect(complete).toBe(true);
    expect(teams.AFC1).toEqual({ name: 'Denver Broncos', abbr: 'DEN' });
    expect(teams.NFC7).toEqual({ name: 'Green Bay Packers', abbr: 'GB' });
    expect(Object.keys(teams)).toHaveLength(14); // KC (9th) and WSH (12th) excluded
  });

  it('maps ESPN abbreviations that differ from ours', () => {
    const s = structuredClone(standings);
    s.children[1].standings.entries[0].team.abbreviation = 'WSH';
    expect(parseStandings(s).teams.NFC1).toEqual({ name: 'Washington Commanders', abbr: 'WAS' });
  });

  it('flags missing seeds', () => {
    const r = parseStandings({ children: [standings.children[0]] });
    expect(r.complete).toBe(false);
    expect(r.warnings[0]).toMatch(/7 of 14/);
  });
});

describe('applyGames', () => {
  const wc = parseScoreboard(wildCard, 1);

  it('places wild card winners', () => {
    const out = applyGames(season(), wc);
    expect(out.results).toMatchObject({
      'AFC-WC1': 'AFC2', // NE
      'AFC-WC2': 'AFC6', // BUF upset JAX
      'AFC-WC3': 'AFC5', // HOU beat PIT
      'NFC-WC1': 'NFC2', // CHI
      'NFC-WC2': 'NFC6', // SF
      'NFC-WC3': 'NFC5', // LAR
    });
    expect(out.changes).toContain('Wild Card: BUF beat JAX');
    expect(out.warnings).toEqual([]);
  });

  it('places divisional games using re-seeding (#1 hosts the lowest remaining seed)', () => {
    const div: EspnGame[] = [
      { week: 2, date: 'b', final: true, teams: ['DEN', 'BUF'], scores: [33, 30], winner: 'DEN' },
      { week: 2, date: 'b', final: true, teams: ['NE', 'HOU'], scores: [28, 16], winner: 'NE' },
      { week: 2, date: 'c', final: false, teams: ['SEA', 'SF'], scores: [0, 0], winner: null },
    ];
    const out = applyGames(season(), [...wc, ...div]);
    expect(out.results['AFC-DIV1']).toBe('AFC1'); // DEN beat #6 BUF
    expect(out.results['AFC-DIV2']).toBe('AFC2'); // NE beat HOU
    expect(out.results['NFC-DIV1']).toBeUndefined(); // not final yet
  });

  it('records the Super Bowl winner and total points', () => {
    const s = season();
    s.results = {
      'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC6', 'AFC-WC3': 'AFC5', 'AFC-DIV1': 'AFC1', 'AFC-DIV2': 'AFC2', 'AFC-CONF': 'AFC2',
      'NFC-WC1': 'NFC2', 'NFC-WC2': 'NFC6', 'NFC-WC3': 'NFC5', 'NFC-DIV1': 'NFC1', 'NFC-DIV2': 'NFC5', 'NFC-CONF': 'NFC1',
    };
    const out = applyGames(s, [{ week: 5, date: 'z', final: true, teams: ['NE', 'SEA'], scores: [13, 29], winner: 'SEA' }]);
    expect(out.results.SB).toBe('NFC1');
    expect(out.sbTotalPoints).toBe(42);
  });

  it('ESPN overrides a wrong manual entry and later picks are re-applied', () => {
    const s = season();
    s.results = { 'AFC-WC2': 'AFC3' }; // admin mistakenly said JAX won
    const out = applyGames(s, wc);
    expect(out.results['AFC-WC2']).toBe('AFC6');
    expect(out.changes).toContain('Wild Card: BUF beat JAX (corrected)');
  });

  it('is idempotent', () => {
    const first = applyGames(season(), wc);
    const again = applyGames({ ...season(), results: first.results }, wc);
    expect(again.changes).toEqual([]);
  });

  it('warns about teams that are not seeded', () => {
    const out = applyGames(season(), [{ week: 1, date: 'a', final: true, teams: ['KC', 'LV'], scores: [1, 0], winner: 'KC' }]);
    expect(out.warnings[0]).toMatch(/KC vs LV/);
  });
});
