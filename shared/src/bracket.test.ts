import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCORING,
  GAME_IDS,
  gameStatuses,
  isComplete,
  maxScore,
  possibleOutcomes,
  resolveBracket,
  scoreBrackets,
  setPick,
  validatePicks,
  type Picks,
} from './bracket';

/** A full chalk bracket: higher seed always wins. */
const chalk: Picks = {
  'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC3', 'AFC-WC3': 'AFC4',
  'AFC-DIV1': 'AFC1', 'AFC-DIV2': 'AFC2', 'AFC-CONF': 'AFC1',
  'NFC-WC1': 'NFC2', 'NFC-WC2': 'NFC3', 'NFC-WC3': 'NFC4',
  'NFC-DIV1': 'NFC1', 'NFC-DIV2': 'NFC2', 'NFC-CONF': 'NFC1',
  SB: 'AFC1',
};

describe('matchups', () => {
  it('sets wild card games as 2v7, 3v6, 4v5', () => {
    const { matchups } = resolveBracket({});
    expect([matchups['AFC-WC1'].top, matchups['AFC-WC1'].bottom]).toEqual(['AFC2', 'AFC7']);
    expect([matchups['NFC-WC2'].top, matchups['NFC-WC2'].bottom]).toEqual(['NFC3', 'NFC6']);
    expect([matchups['AFC-WC3'].top, matchups['AFC-WC3'].bottom]).toEqual(['AFC4', 'AFC5']);
  });

  it('leaves divisional opponents TBD until all wild card games are picked', () => {
    const { matchups } = resolveBracket({ 'AFC-WC1': 'AFC7', 'AFC-WC2': 'AFC3' });
    expect(matchups['AFC-DIV1'].top).toBe('AFC1');
    expect(matchups['AFC-DIV1'].bottom).toBeNull();
    expect(matchups['AFC-DIV2'].top).toBeNull();
  });

  it('re-seeds: #1 plays the lowest remaining seed', () => {
    const { matchups } = resolveBracket({ 'NFC-WC1': 'NFC7', 'NFC-WC2': 'NFC3', 'NFC-WC3': 'NFC5' });
    expect([matchups['NFC-DIV1'].top, matchups['NFC-DIV1'].bottom]).toEqual(['NFC1', 'NFC7']);
    expect([matchups['NFC-DIV2'].top, matchups['NFC-DIV2'].bottom]).toEqual(['NFC3', 'NFC5']);
  });

  it('chalk: #1 plays #4, #2 hosts #3', () => {
    const { matchups } = resolveBracket(chalk);
    expect(matchups['AFC-DIV1'].bottom).toBe('AFC4');
    expect([matchups['AFC-DIV2'].top, matchups['AFC-DIV2'].bottom]).toEqual(['AFC2', 'AFC3']);
    expect([matchups.SB.top, matchups.SB.bottom]).toEqual(['AFC1', 'NFC1']);
  });
});

describe('editing picks', () => {
  it('drops downstream picks that become impossible', () => {
    // In chalk, AFC4 is the lowest remaining seed and plays AFC1; AFC2 beats AFC3 in DIV2.
    // Flip WC1 so AFC7 advances: now AFC1 v AFC7 and AFC3 v AFC4. AFC2's DIV2 pick must go.
    const next = setPick(chalk, 'AFC-WC1', 'AFC7');
    expect(next['AFC-WC1']).toBe('AFC7');
    expect(next['AFC-DIV1']).toBe('AFC1'); // still valid: AFC1 still plays in DIV1
    expect(next['AFC-DIV2']).toBeUndefined();
    expect(next['AFC-CONF']).toBe('AFC1');
    expect(next.SB).toBe('AFC1');
    expect(next['NFC-CONF']).toBe('NFC1'); // other conference untouched
  });

  it('clearing a pick cascades', () => {
    const next = setPick(chalk, 'AFC-CONF', null);
    expect(next['AFC-CONF']).toBeUndefined();
    expect(next.SB).toBeUndefined(); // AFC1 no longer reaches the Super Bowl
    expect(next['NFC-CONF']).toBe('NFC1');
    // Clearing the other side keeps an SB pick whose team still plays in it.
    expect(setPick(chalk, 'NFC-CONF', null).SB).toBe('AFC1');
  });

  it('detects completeness', () => {
    expect(isComplete(chalk)).toBe(true);
    expect(isComplete(setPick(chalk, 'SB', null))).toBe(false);
  });
});

describe('validatePicks', () => {
  it('accepts valid partial and full brackets', () => {
    expect(validatePicks(chalk).ok).toBe(true);
    expect(validatePicks({ 'AFC-WC1': 'AFC7' }).ok).toBe(true);
    expect(validatePicks({}).ok).toBe(true);
  });

  it('rejects a team that does not play in the game', () => {
    expect(validatePicks({ 'AFC-WC1': 'AFC3' }).ok).toBe(false);
    expect(validatePicks({ ...chalk, 'AFC-DIV1': 'AFC2' }).ok).toBe(false);
    expect(validatePicks({ SB: 'AFC1' }).ok).toBe(false); // conference winners not picked
  });

  it('rejects junk', () => {
    expect(validatePicks({ 'XFL-WC1': 'AFC2' }).ok).toBe(false);
    expect(validatePicks({ 'AFC-WC1': 'AFC9' }).ok).toBe(false);
    expect(validatePicks([]).ok).toBe(false);
    expect(validatePicks(null).ok).toBe(false);
  });
});

describe('scoring', () => {
  it('a perfect bracket scores the max', () => {
    const [s] = scoreBrackets([chalk], chalk);
    expect(s.points).toBe(maxScore());
    expect(s.points).toBe(6 * 1 + 4 * 2 + 2 * 4 + 8);
    expect(s.correct).toBe(13);
  });

  it('there are 2^13 possible outcomes before any games', () => {
    expect(possibleOutcomes({})).toHaveLength(8192);
  });

  it('scores per round regardless of which divisional slot a team lands in', () => {
    // User: AFC WC winners 2,3,7 -> DIV1 = 1v7, DIV2 = 2v3; picks AFC3 to win DIV2.
    const user: Picks = { 'AFC-WC1': 'AFC7', 'AFC-WC2': 'AFC3', 'AFC-WC3': 'AFC4', 'AFC-DIV2': 'AFC3' };
    // Actual: WC winners 2,3,4 -> DIV1 = 1v4, DIV2 = 2v3; AFC3 wins DIV2.
    const actual: Picks = { 'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC3', 'AFC-WC3': 'AFC4', 'AFC-DIV2': 'AFC3' };
    const [s] = scoreBrackets([user], actual, DEFAULT_SCORING);
    // Correct: WC AFC3, WC AFC4 (2 pts), DIV AFC3 (2 pts)
    expect(s.points).toBe(4);
  });

  it('max possible drops when picked teams are eliminated', () => {
    const results: Picks = { 'AFC-WC1': 'AFC7' }; // chalk picked AFC2, which lost
    const [s] = scoreBrackets([chalk], results);
    expect(s.points).toBe(0);
    // Lost: WC (1) for AFC2, DIV (2) for AFC2 in DIV2.
    expect(s.maxPossible).toBe(maxScore() - 1 - 2);
  });

  it('max possible only counts picks that are still alive', () => {
    // User's WC winners are 2,3,5 -> DIV1 = 1v5, DIV2 = 2v3; user picks AFC5 and AFC2.
    const user: Picks = {
      'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC3', 'AFC-WC3': 'AFC5',
      'AFC-DIV1': 'AFC5', 'AFC-DIV2': 'AFC2',
    };
    // Reality: WC winners 2,3,4 -> 2 v 3 meet in DIV2; user's DIV1 pick (AFC5) is eliminated.
    const results: Picks = { 'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC3', 'AFC-WC3': 'AFC4' };
    const [s] = scoreBrackets([user], results);
    expect(s.points).toBe(2);
    expect(s.maxPossible).toBe(2 + 2); // only AFC2's DIV win is still possible
  });
});

describe('gameStatuses', () => {
  it('is all pending (or none) before any results', () => {
    expect(new Set(gameStatuses(chalk, {}))).toEqual(new Set(['pending']));
    expect(gameStatuses({}, {}).every((s) => s === 'none')).toBe(true);
  });

  it('marks wins green and eliminated picks red, even for later rounds', () => {
    const statuses = gameStatuses(chalk, { 'AFC-WC1': 'AFC7', 'AFC-WC2': 'AFC3' });
    const at = (id: string) => statuses[GAME_IDS.indexOf(id as never)];
    expect(at('AFC-WC1')).toBe('wrong'); // picked AFC2, who lost
    expect(at('AFC-WC2')).toBe('correct');
    expect(at('AFC-WC3')).toBe('pending');
    expect(at('AFC-DIV2')).toBe('wrong'); // AFC2 can no longer win a divisional game
    expect(at('AFC-DIV1')).toBe('pending');
    expect(at('SB')).toBe('pending');
  });
});
