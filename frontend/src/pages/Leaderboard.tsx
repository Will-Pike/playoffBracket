import { Fragment } from 'react';
import { Link } from 'react-router';
import { maxScore, type LeaderboardResponse } from '@bracket/shared';
import { api } from '../api';
import { PickBar } from '../components/PickBar';
import { formatDateTime, useLoad, useSeason } from '../hooks';

export function Leaderboard() {
  const { season } = useSeason();
  const { data, error } = useLoad(
    () => (season ? api<LeaderboardResponse>('/leaderboard') : Promise.resolve(null)),
    [season?.year],
  );

  if (error) return <p className="error">{error}</p>;
  if (!season || data === undefined) return <div className="loading">{season === null ? 'No season yet.' : 'Loading…'}</div>;
  if (!data) return null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Leaderboard</h1>
          <p className="muted">
            {season.name} · {data.entries.length} bracket{data.entries.length === 1 ? '' : 's'} · max {maxScore(season.scoring)} pts
          </p>
        </div>
      </div>

      {!data.locked && (
        <div className="card notice">
          🔒 Everyone's picks are hidden until brackets lock{season.lockAt && <> on {formatDateTime(season.lockAt)}</>}.
        </div>
      )}

      <div className="card table-card">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Bracket</th>
              <th>Player</th>
              <th className="num">Pts</th>
              <th className="num" title="Highest score still possible">Max</th>
              <th className="num" title="Super Bowl total points guess">TB</th>
            </tr>
          </thead>
          <tbody>
            {data.entries.map((e) => (
              <Fragment key={e.id}>
                <tr className={`entry ${e.isMine ? 'mine' : ''}`}>
                  <td>{e.rank}</td>
                  <td>
                    {data.locked || e.isMine ? <Link to={`/brackets/${e.id}`}>{e.name}</Link> : e.name}
                    {!e.complete && <span className="pill warn">incomplete</span>}
                  </td>
                  <td>{e.ownerName}</td>
                  <td className="num strong">{e.points}</td>
                  <td className="num">{e.maxPossible}</td>
                  <td className="num">{e.tiebreaker ?? '–'}</td>
                </tr>
                <tr className={`bar-row ${e.isMine ? 'mine' : ''}`}>
                  <td />
                  <td colSpan={5}>
                    <PickBar statuses={e.statuses} />
                  </td>
                </tr>
              </Fragment>
            ))}
            {data.entries.length === 0 && (
              <tr>
                <td colSpan={6} className="muted center">
                  No brackets yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Scoring: Wild Card {season.scoring.WC} · Divisional {season.scoring.DIV} · Conference {season.scoring.CONF} · Super
        Bowl {season.scoring.SB} per correct pick. Ties are broken by closest Super Bowl total points.
      </p>
      <p className="muted small pickbar-legend">
        <span>
          <span className="pb pb-correct" /> correct
        </span>
        <span>
          <span className="pb pb-wrong" /> wrong
        </span>
        <span>
          <span className="pb pb-pending" /> not decided yet
        </span>
        <span>Boxes run Wild Card → Divisional → Conference → Super Bowl, wider for later rounds.</span>
      </p>
    </>
  );
}
