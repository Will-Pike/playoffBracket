import {
  GAMES,
  gameStatuses,
  isComplete,
  scoreBrackets,
  type Bracket,
  type LeaderboardEntry,
  type Season,
} from '@bracket/shared';
import { isLocked } from './season';

/** Ranked leaderboard for a season. `viewerEmail` decides `isMine` and which tiebreakers are visible. */
export function buildLeaderboard(s: Season, brackets: Bracket[], viewerEmail: string | null): LeaderboardEntry[] {
  const locked = isLocked(s);
  const scores = scoreBrackets(
    brackets.map((b) => b.picks),
    s.results,
    s.scoring,
  );
  const tbDiff = (b: Bracket) =>
    s.sbTotalPoints === null || b.tiebreaker === null ? Infinity : Math.abs(b.tiebreaker - s.sbTotalPoints);

  const rows = brackets
    .map((b, i) => ({ b, score: scores[i] }))
    .sort(
      (x, y) =>
        y.score.points - x.score.points ||
        tbDiff(x.b) - tbDiff(y.b) ||
        y.score.maxPossible - x.score.maxPossible ||
        x.b.createdAt.localeCompare(y.b.createdAt),
    );

  const entries: LeaderboardEntry[] = [];
  rows.forEach(({ b, score }, i) => {
    const prev = rows[i - 1];
    const tied = prev && prev.score.points === score.points && tbDiff(prev.b) === tbDiff(b);
    const mine = b.ownerEmail === viewerEmail;
    entries.push({
      id: b.id,
      name: b.name,
      ownerName: b.ownerName,
      isMine: mine,
      complete: isComplete(b.picks),
      ...score,
      tiebreaker: locked || mine ? b.tiebreaker : null,
      rank: tied ? entries[i - 1].rank : i + 1,
      // Hidden before the lock so results entered early can't reveal anyone's picks.
      statuses: locked ? gameStatuses(b.picks, s.results) : GAMES.map(() => 'pending'),
    });
  });
  return entries;
}
