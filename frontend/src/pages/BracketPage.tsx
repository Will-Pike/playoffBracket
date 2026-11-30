import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { GAMES, countPicks, maxScore, scoreBrackets, setPick, type Bracket, type Picks } from '@bracket/shared';
import { api, errorMessage } from '../api';
import { BracketBoard } from '../components/BracketBoard';
import { useLoad, useSeason, useUser } from '../hooks';
import { LockStatus } from './Dashboard';

export function BracketPage() {
  const { id } = useParams();
  const { season } = useSeason();
  const { data, error } = useLoad<{ bracket: Bracket | null }>(
    () => (id ? api<{ bracket: Bracket }>(`/brackets/${id}`) : Promise.resolve({ bracket: null })),
    [id],
  );

  if (error) {
    return (
      <div className="card empty">
        <h2>Bracket unavailable</h2>
        <p>{error}</p>
        <Link to="/">Back to my brackets</Link>
      </div>
    );
  }
  if (!season || !data) return <div className="loading">Loading…</div>;
  return <Editor key={id ?? 'new'} existing={data.bracket} />;
}

function Editor({ existing }: { existing: Bracket | null }) {
  const user = useUser();
  const { season } = useSeason();
  const navigate = useNavigate();
  const s = season!;

  const [name, setName] = useState(existing?.name ?? `${user.firstName}'s Bracket`);
  const [picks, setPicks] = useState<Picks>(existing?.picks ?? {});
  const [tiebreaker, setTiebreaker] = useState<string>(existing?.tiebreaker?.toString() ?? '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const isMine = !existing || existing.ownerEmail === user.email;
  const editable = isMine && !s.locked && s.teamsReady;
  const n = countPicks(picks);
  const hasResults = Object.keys(s.results).length > 0;
  const score = useMemo(
    () => (hasResults ? scoreBrackets([picks], s.results, s.scoring)[0] : null),
    [hasResults, picks, s.results, s.scoring],
  );

  // Warn before closing the tab with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const change = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setDirty(true);
    setSavedAt(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const payload = { name, picks, tiebreaker: tiebreaker === '' ? null : Number(tiebreaker) };
    try {
      if (existing) {
        await api(`/brackets/${existing.id}`, { method: 'PUT', body: payload });
      } else {
        const { bracket } = await api<{ bracket: Bracket }>('/brackets', { body: payload });
        navigate(`/brackets/${bracket.id}`, { replace: true });
      }
      setDirty(false);
      setSavedAt(Date.now());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!existing || !confirm(`Delete "${existing.name}"? This can't be undone.`)) return;
    try {
      await api(`/brackets/${existing.id}`, { method: 'DELETE' });
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <Link to={isMine ? '/' : '/leaderboard'} className="muted small back-link">
            ← {isMine ? 'My brackets' : 'Leaderboard'}
          </Link>
          {editable ? (
            <input
              className="title-input"
              value={name}
              maxLength={40}
              onChange={(e) => change(setName)(e.target.value)}
              aria-label="Bracket name"
            />
          ) : (
            <h1>{name}</h1>
          )}
          {!isMine && existing && <p className="muted">by {existing.ownerName}</p>}
          {isMine && <LockStatus lockAt={s.lockAt} locked={s.locked} />}
        </div>
        <div className="score-box">
          {score ? (
            <>
              <div className="big-num">{score.points}</div>
              <div className="muted small">
                pts · max {score.maxPossible}/{maxScore(s.scoring)}
              </div>
            </>
          ) : (
            <>
              <div className="big-num">
                {n}/{GAMES.length}
              </div>
              <div className="muted small">picks made</div>
            </>
          )}
        </div>
      </div>

      {editable && (
        <p className="muted small instructions">
          Click a team to advance it. Divisional matchups fill in once all three wild card games in a conference are
          picked — the #1 seed always hosts the lowest remaining seed. Changing an early pick clears any later picks it
          affects.
        </p>
      )}

      <BracketBoard
        picks={picks}
        teams={s.teams}
        results={s.results}
        onPick={editable ? (g, t) => change(setPicks)(setPick(picks, g, t)) : undefined}
      />

      <div className="card editor-footer">
        <label className="tiebreaker">
          Tiebreaker: total points in the Super Bowl
          <input
            type="number"
            min={0}
            max={200}
            value={tiebreaker}
            disabled={!editable}
            onChange={(e) => change(setTiebreaker)(e.target.value)}
            placeholder="e.g. 47"
          />
        </label>
        {s.sbTotalPoints !== null && <span className="muted">Actual: {s.sbTotalPoints}</span>}
        <div className="grow" />
        {error && <span className="error">{error}</span>}
        {savedAt && !dirty && <span className="ok">Saved ✓</span>}
        {editable && existing && (
          <button className="danger" onClick={remove} disabled={busy}>
            Delete
          </button>
        )}
        {editable && (
          <button className="primary" onClick={save} disabled={busy || (!dirty && !!existing)}>
            {busy ? 'Saving…' : existing ? 'Save changes' : 'Save bracket'}
          </button>
        )}
      </div>
    </>
  );
}
