import { Link } from 'react-router';
import { GAMES, countPicks, scoreBrackets, type Bracket } from '@bracket/shared';
import { api } from '../api';
import { TeamLabel } from '../components/BracketBoard';
import { formatDateTime, useLoad, useSeason, useUser } from '../hooks';

export function Dashboard() {
  const user = useUser();
  const { season } = useSeason();
  const { data, error } = useLoad(
    () => (season ? api<{ brackets: Bracket[] }>('/brackets/mine') : Promise.resolve({ brackets: [] })),
    [season?.year],
  );

  if (season === undefined) return <div className="loading">Loading…</div>;
  if (season === null) {
    return (
      <div className="card empty">
        <h2>No season yet</h2>
        <p>The playoffs haven't been set up yet.{user.isAdmin && <> Create a season in the <Link to="/admin">admin area</Link>.</>}</p>
      </div>
    );
  }

  const brackets = data?.brackets ?? [];
  const hasResults = Object.keys(season.results).length > 0;
  const scores = hasResults ? scoreBrackets(brackets.map((b) => b.picks), season.results, season.scoring) : null;
  const canCreate = season.teamsReady && !season.locked && brackets.length < season.maxBrackets;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{season.name}</h1>
          <LockStatus lockAt={season.lockAt} locked={season.locked} />
        </div>
        {canCreate && (
          <Link to="/brackets/new" className="button primary">
            + New bracket
          </Link>
        )}
      </div>

      {!season.teamsReady && (
        <div className="card notice">
          The playoff field hasn't been set yet — check back once the regular season wraps up.
          {user.isAdmin && <> Set the seeds in the <Link to="/admin">admin area</Link>.</>}
        </div>
      )}

      {error && <p className="error">{error}</p>}

      {season.teamsReady && brackets.length === 0 && data && (
        <div className="card empty">
          <h2>No brackets yet</h2>
          <p>
            {season.locked
              ? 'Brackets are locked for this season.'
              : `You can create up to ${season.maxBrackets} bracket${season.maxBrackets === 1 ? '' : 's'}.`}
          </p>
          {canCreate && (
            <Link to="/brackets/new" className="button primary">
              Fill out a bracket
            </Link>
          )}
        </div>
      )}

      <div className="bracket-list">
        {brackets.map((b, i) => {
          const n = countPicks(b.picks);
          return (
            <Link key={b.id} to={`/brackets/${b.id}`} className="card bracket-card">
              <div className="bracket-card-head">
                <h3>{b.name}</h3>
                {scores && <span className="pill">{scores[i].points} pts</span>}
              </div>
              <div className="champ-line">
                🏆 <TeamLabel team={b.picks.SB} teams={season.teams} />
              </div>
              <div className="progress">
                <div className="bar" style={{ width: `${(n / GAMES.length) * 100}%` }} />
              </div>
              <div className="muted small">
                {n === GAMES.length ? 'Complete' : `${n} of ${GAMES.length} picks`} · updated {formatDateTime(b.updatedAt)}
              </div>
            </Link>
          );
        })}
      </div>

      {!canCreate && season.teamsReady && !season.locked && brackets.length >= season.maxBrackets && (
        <p className="muted small">You've reached the limit of {season.maxBrackets} brackets.</p>
      )}
    </>
  );
}

export function LockStatus({ lockAt, locked }: { lockAt: string | null; locked: boolean }) {
  if (locked) return <p className="muted">🔒 Brackets are locked{lockAt && <> since {formatDateTime(lockAt)}</>}</p>;
  if (lockAt) return <p className="muted">⏰ Picks lock {formatDateTime(lockAt)}</p>;
  return <p className="muted">Lock time not set yet</p>;
}
