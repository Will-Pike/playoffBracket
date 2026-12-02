import { useEffect, useState, type FormEvent } from 'react';
import {
  CONFERENCES,
  NFL_TEAMS,
  ROUND_NAMES,
  ROUNDS,
  SEEDS,
  setPick,
  teamId,
  type Picks,
  type PublicUser,
  type SeasonView,
} from '@bracket/shared';
import { api, errorMessage } from '../api';
import { BracketBoard } from '../components/BracketBoard';
import { formatDateTime, fromLocalInput, toLocalInput, useLoad, useSeason, useUser } from '../hooks';
import { Comms } from './admin/Comms';
import { Settlements } from './admin/Settlements';

type Tab = 'users' | 'season' | 'results' | 'settlements' | 'comms';

export function Admin() {
  const [tab, setTab] = useState<Tab>('users');
  const users = useLoad(() => api<{ users: PublicUser[] }>('/admin/users'), []);
  const pending = users.data?.users.filter((u) => u.status === 'pending').length ?? 0;

  return (
    <>
      <div className="page-head">
        <h1>Admin</h1>
      </div>
      <div className="tabs wide">
        <button className={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}>
          Users {pending > 0 && <span className="badge">{pending}</span>}
        </button>
        <button className={tab === 'season' ? 'active' : ''} onClick={() => setTab('season')}>
          Season &amp; seeds
        </button>
        <button className={tab === 'results' ? 'active' : ''} onClick={() => setTab('results')}>
          Results
        </button>
        <button className={tab === 'settlements' ? 'active' : ''} onClick={() => setTab('settlements')}>
          Settlements
        </button>
        <button className={tab === 'comms' ? 'active' : ''} onClick={() => setTab('comms')}>
          Communications
        </button>
      </div>
      {tab === 'users' && <Users state={users} />}
      {tab === 'season' && <Seasons />}
      {tab === 'results' && <Results />}
      {tab === 'settlements' && <Settlements />}
      {tab === 'comms' && <Comms />}
    </>
  );
}

// ---------------------------------------------------------------- users

function Users({ state }: { state: ReturnType<typeof useLoad<{ users: PublicUser[] }>> }) {
  const me = useUser();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const act = async (u: PublicUser, label: string, fn: () => Promise<unknown>) => {
    setBusy(u.email);
    setMsg(null);
    try {
      await fn();
      setMsg(`${label}: ${u.firstName} ${u.lastName}`);
      state.reload();
    } catch (err) {
      setMsg(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const patch = (u: PublicUser, body: object) =>
    api(`/admin/users/${encodeURIComponent(u.email)}`, { method: 'PATCH', body });

  if (state.error) return <p className="error">{state.error}</p>;
  if (!state.data) return <div className="loading">Loading…</div>;

  return (
    <>
      {msg && <div className="card notice">{msg}</div>}
      <div className="card table-card">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Status</th>
              <th>Requested</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {state.data.users.map((u) => (
              <tr key={u.email} className={u.status === 'pending' ? 'highlight' : ''}>
                <td>
                  {u.firstName} {u.lastName} {u.isAdmin && <span className="pill">admin</span>}
                </td>
                <td>{u.email}</td>
                <td>
                  <span className={`status ${u.status}`}>{u.status}</span>
                </td>
                <td className="muted small">{u.createdAt ? formatDateTime(u.createdAt) : ''}</td>
                <td className="actions">
                  {u.email === me.email ? (
                    <span className="muted small">you</span>
                  ) : (
                    <fieldset disabled={busy === u.email}>
                      {u.status !== 'approved' && (
                        <button className="primary small" onClick={() => act(u, 'Approved & emailed', () => patch(u, { status: 'approved' }))}>
                          Approve
                        </button>
                      )}
                      {u.status === 'pending' && (
                        <button className="small" onClick={() => act(u, 'Rejected', () => patch(u, { status: 'rejected' }))}>
                          Reject
                        </button>
                      )}
                      {u.status === 'approved' && (
                        <>
                          <button
                            className="small"
                            onClick={() => act(u, 'Sign-in link sent', () => api(`/admin/users/${encodeURIComponent(u.email)}/send-link`, { method: 'POST' }))}
                          >
                            Send link
                          </button>
                          <button
                            className="small"
                            onClick={() => act(u, u.role === 'admin' ? 'Removed admin' : 'Made admin', () => patch(u, { role: u.role === 'admin' ? 'user' : 'admin' }))}
                          >
                            {u.role === 'admin' ? 'Remove admin' : 'Make admin'}
                          </button>
                          <button
                            className="small danger"
                            onClick={() => confirm(`Revoke access for ${u.email}?`) && act(u, 'Access revoked', () => patch(u, { status: 'rejected' }))}
                          >
                            Revoke
                          </button>
                        </>
                      )}
                    </fieldset>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- seasons

function Seasons() {
  const { reload: reloadActive } = useSeason();
  const { data, error, reload } = useLoad(() => api<{ seasons: SeasonView[]; activeYear: number | null }>('/admin/seasons'), []);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    // Pick a season when none is selected, or when the selected one was deleted.
    if (data && (selected === null || !data.seasons.some((s) => s.year === selected))) {
      setSelected(data.activeYear ?? data.seasons[0]?.year ?? null);
    }
  }, [data, selected]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <div className="loading">Loading…</div>;

  const season = data.seasons.find((s) => s.year === selected);
  const refresh = () => {
    reload();
    reloadActive();
  };

  return (
    <>
      <div className="card season-bar">
        {data.seasons.length > 0 && (
          <label>
            Season
            <select value={selected ?? ''} onChange={(e) => setSelected(Number(e.target.value))}>
              {data.seasons.map((s) => (
                <option key={s.year} value={s.year}>
                  {s.name} {s.year === data.activeYear ? '(active)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {season && season.year !== data.activeYear && (
          <button
            onClick={async () => {
              await api(`/admin/seasons/${season.year}/activate`, { method: 'POST' });
              refresh();
            }}
          >
            Make active
          </button>
        )}
        <div className="grow" />
        <NewSeason
          onCreated={(year) => {
            setSelected(year);
            refresh();
          }}
        />
      </div>
      {season && <SeasonForm key={season.year} season={season} onSaved={refresh} />}
      {season && (
        <DangerZone
          key={`dz-${season.year}`}
          season={season}
          onChanged={refresh}
          onDeleted={(activeYear) => {
            setSelected(activeYear);
            refresh();
          }}
        />
      )}
    </>
  );
}

function NewSeason({ onCreated }: { onCreated: (year: number) => void }) {
  // NFL playoffs run in January, so the "2026 season" playoffs are mostly in early 2027.
  const defaultYear = new Date().getMonth() < 6 ? new Date().getFullYear() - 1 : new Date().getFullYear();
  const [year, setYear] = useState(defaultYear);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/admin/seasons', { body: { year, name: `${year} NFL Playoffs` } });
      onCreated(year);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="inline-form">
      <label>
        New season
        <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} min={2000} max={2100} />
      </label>
      <button>Create</button>
      {error && <span className="error">{error}</span>}
    </form>
  );
}

/** Reset tools for when a season gets into a bad state. Everything here is permanent. */
function DangerZone({
  season,
  onChanged,
  onDeleted,
}: {
  season: SeasonView;
  onChanged: () => void;
  onDeleted: (activeYear: number | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const text = await action();
      if (text) setMsg({ ok: true, text });
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const clearResults = () =>
    confirm(`Clear all game results for ${season.name}? Scores go back to zero; brackets are kept.`) &&
    run(async () => {
      await api(`/admin/seasons/${season.year}/results`, { method: 'PUT', body: { results: {}, sbTotalPoints: null } });
      onChanged();
      return 'Results cleared ✓';
    });

  const deleteBrackets = () =>
    confirm(`Delete EVERY bracket in ${season.name}, including other people's? This can't be undone.`) &&
    run(async () => {
      const { deleted } = await api<{ deleted: number }>(`/admin/seasons/${season.year}/brackets`, { method: 'DELETE' });
      onChanged();
      return `Deleted ${deleted} bracket${deleted === 1 ? '' : 's'} ✓`;
    });

  const deleteSeason = () => {
    const typed = prompt(
      `This permanently deletes ${season.name}: its seeds, results and every bracket in it.

Type ${season.year} to confirm.`,
    );
    if (typed?.trim() !== String(season.year)) return;
    run(async () => {
      const { activeYear } = await api<{ activeYear: number | null }>(`/admin/seasons/${season.year}`, { method: 'DELETE' });
      onDeleted(activeYear);
    });
  };

  return (
    <div className="card danger-zone">
      <h3>Reset</h3>
      <p className="muted small">These actions are permanent. User accounts are never affected.</p>
      <fieldset disabled={busy} className="danger-actions">
        <div>
          <button className="danger" onClick={clearResults}>
            Clear results
          </button>
          <span className="muted small">Removes all entered winners and the Super Bowl total. Brackets are kept.</span>
        </div>
        <div>
          <button className="danger" onClick={deleteBrackets}>
            Delete all brackets
          </button>
          <span className="muted small">Removes every bracket in this season, along with their settled status. Seeds and settings are kept.</span>
        </div>
        <div>
          <button className="danger" onClick={deleteSeason}>
            Delete season
          </button>
          <span className="muted small">Removes this season entirely, including its seeds, results and brackets.</span>
        </div>
      </fieldset>
      {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
    </div>
  );
}

function SeasonForm({ season, onSaved }: { season: SeasonView; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: season.name,
    lockAt: toLocalInput(season.lockAt),
    maxBrackets: season.maxBrackets,
    scoring: season.scoring,
    teams: season.teams,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api(`/admin/seasons/${season.year}`, {
        method: 'PUT',
        body: { ...form, lockAt: fromLocalInput(form.lockAt) },
      });
      setMsg({ ok: true, text: 'Saved ✓' });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const [importing, setImporting] = useState(false);
  const importSeeds = async () => {
    setImporting(true);
    setMsg(null);
    try {
      const res = await api<{ teams: SeasonView['teams']; complete: boolean; warnings: string[] }>(
        `/admin/seasons/${season.year}/espn-seeds`,
      );
      setForm({ ...form, teams: res.teams });
      setMsg({
        ok: res.complete,
        text: res.complete
          ? 'Loaded all 14 seeds from ESPN. Review them, then click Save season.'
          : `${res.warnings.join(' ')} Fill in the rest, then click Save season.`,
      });
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setImporting(false);
    }
  };

  const chosen = new Set(Object.values(form.teams).map((t) => t?.abbr));

  return (
    <form onSubmit={save} className="card stack">
      <div className="row">
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </label>
        <label>
          Picks lock at (your local time)
          <input type="datetime-local" value={form.lockAt} onChange={(e) => setForm({ ...form, lockAt: e.target.value })} />
        </label>
        <label>
          Max brackets per person
          <input
            type="number"
            min={1}
            max={25}
            value={form.maxBrackets}
            onChange={(e) => setForm({ ...form, maxBrackets: Number(e.target.value) })}
          />
        </label>
      </div>

      <div>
        <h3>Points per correct pick</h3>
        <div className="row">
          {ROUNDS.map((r) => (
            <label key={r}>
              {ROUND_NAMES[r]}
              <input
                type="number"
                min={0}
                max={100}
                value={form.scoring[r]}
                onChange={(e) => setForm({ ...form, scoring: { ...form.scoring, [r]: Number(e.target.value) } })}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="espn-row">
        <button type="button" onClick={importSeeds} disabled={importing}>
          {importing ? 'Loading…' : 'Import seeds from ESPN'}
        </button>
        <span className="muted small">
          Uses ESPN&rsquo;s {season.year} NFL season standings. Before the regular season ends, these are the current
          projected seeds. Nothing is saved until you click Save season.
        </span>
      </div>

      <div className="seed-grid">
        {CONFERENCES.map((c) => (
          <div key={c}>
            <h3>{c} seeds</h3>
            {SEEDS.map((seed) => {
              const id = teamId(c, seed);
              const current = form.teams[id];
              return (
                <label key={id} className="seed-row">
                  <span className="seed">{seed}</span>
                  <select
                    value={current?.abbr ?? ''}
                    onChange={(e) => {
                      const t = NFL_TEAMS.find((x) => x.abbr === e.target.value);
                      const teams = { ...form.teams };
                      if (t) teams[id] = { name: t.name, abbr: t.abbr };
                      else delete teams[id];
                      setForm({ ...form, teams });
                    }}
                  >
                    <option value="">— select —</option>
                    {NFL_TEAMS.filter((t) => t.conference === c).map((t) => (
                      <option key={t.abbr} value={t.abbr} disabled={chosen.has(t.abbr) && current?.abbr !== t.abbr}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
        ))}
      </div>

      <div className="form-actions">
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save season'}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- results

function Results() {
  const { season, reload } = useSeason();
  const [results, setResults] = useState<Picks>(season?.results ?? {});
  const [total, setTotal] = useState(season?.sbTotalPoints?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [report, setReport] = useState<{ changes: string[]; warnings: string[] } | null>(null);
  // Local copy so the checkbox responds instantly; reverted if saving fails.
  const [autoSync, setAutoSync] = useState(!!season?.autoSync);
  useEffect(() => setAutoSync(!!season?.autoSync), [season?.autoSync]);

  if (!season) return <p className="muted">Create and activate a season first.</p>;
  if (!season.teamsReady) return <p className="muted">Set all 14 seeds before entering results.</p>;

  const sync = async () => {
    setSyncing(true);
    setMsg(null);
    setReport(null);
    try {
      const res = await api<{ season: SeasonView; changes: string[]; warnings: string[] }>(
        `/admin/seasons/${season.year}/espn-sync`,
        { method: 'POST' },
      );
      // ESPN results are saved by the server; show them in the editor too.
      setResults(res.season.results);
      setTotal(res.season.sbTotalPoints?.toString() ?? '');
      setReport({ changes: res.changes, warnings: res.warnings });
      reload();
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setSyncing(false);
    }
  };

  const toggleAutoSync = async (enabled: boolean) => {
    setMsg(null);
    setAutoSync(enabled);
    try {
      await api(`/admin/seasons/${season.year}/auto-sync`, { method: 'PUT', body: { enabled } });
      reload();
    } catch (err) {
      setAutoSync(!enabled);
      setMsg({ ok: false, text: errorMessage(err) });
    }
  };

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/admin/seasons/${season.year}/results`, {
        method: 'PUT',
        body: { results, sbTotalPoints: total === '' ? null : Number(total) },
      });
      setMsg({ ok: true, text: 'Results saved — leaderboard updated ✓' });
      reload();
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="muted">
        Enter the actual winner of each game as it finishes for the <strong>active season</strong> ({season.name}). Scores
        update for everyone as soon as you save.
      </p>
      <div className="card espn-sync">
        <div className="espn-row">
          <button onClick={sync} disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync results from ESPN'}
          </button>
          <label className="toggle">
            <input type="checkbox" checked={autoSync} onChange={(e) => toggleAutoSync(e.target.checked)} />
            Auto-sync every 15 minutes
          </label>
        </div>
        <p className="muted small">
          Fills in finished games (and the Super Bowl total) from ESPN&rsquo;s {season.year} season scoreboard. ESPN
          overrides a different winner entered here; games ESPN hasn&rsquo;t finished are left alone.{' '}
          {season.lastSync ? (
            <span className={season.lastSync.ok ? '' : 'error'}>
              Last sync {formatDateTime(season.lastSync.at)}: {season.lastSync.message}
            </span>
          ) : (
            'Not synced yet.'
          )}
        </p>
        {report && (
          <div className="sync-report">
            {report.changes.length === 0 && report.warnings.length === 0 && <p className="ok">Already up to date ✓</p>}
            {report.changes.length > 0 && (
              <ul>
                {report.changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            {report.warnings.map((w) => (
              <p key={w} className="error small">
                {w}
              </p>
            ))}
          </div>
        )}
      </div>
      <BracketBoard picks={results} teams={season.teams} onPick={(g, t) => setResults(setPick(results, g, t))} />
      <div className="card editor-footer">
        <label className="tiebreaker">
          Super Bowl total points (tiebreaker)
          <input type="number" min={0} max={200} value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
        <div className="grow" />
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
        <button className="primary" onClick={save} disabled={busy}>
          {busy ? 'Saving…' : 'Save results'}
        </button>
      </div>
    </>
  );
}
