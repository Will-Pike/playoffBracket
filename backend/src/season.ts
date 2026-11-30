import { CONFERENCES, SEEDS, teamId, type Season, type SeasonView } from '@bracket/shared';

export function isLocked(s: Season, at = Date.now()): boolean {
  return !!s.lockAt && Date.parse(s.lockAt) <= at;
}

export function teamsReady(s: Season): boolean {
  return CONFERENCES.every((c) => SEEDS.every((seed) => !!s.teams[teamId(c, seed)]?.name));
}

export function seasonView(s: Season): SeasonView {
  return { ...s, locked: isLocked(s), teamsReady: teamsReady(s) };
}
