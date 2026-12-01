import { Fragment, useState } from 'react';
import type { SettlementGroup, SettlementsResponse } from '@bracket/shared';
import { api, errorMessage } from '../../api';
import { formatDateTime, useLoad, useSeason } from '../../hooks';

type Filter = 'all' | 'unsettled' | 'settled';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Admin-only record of which bracket entries have been settled (outside the app). */
export function Settlements() {
  const { season } = useSeason();
  const { data, error, reload } = useLoad(
    () => (season ? api<SettlementsResponse>(`/admin/seasons/${season.year}/settlements`) : Promise.resolve(null)),
    [season?.year],
  );
  const [filter, setFilter] = useState<Filter>('unsettled');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (season === null) return <p className="muted">Create and activate a season first.</p>;
  if (error) return <p className="error">{error}</p>;
  if (!season || !data) return <div className="loading">Loading…</div>;

  const mark = async (key: string, bracketIds: string[], settled: boolean, text: string) => {
    setBusy(key);
    setMsg(null);
    try {
      await api(`/admin/seasons/${data.year}/settlements`, { method: 'PUT', body: { bracketIds, settled } });
      setMsg({ ok: true, text });
      reload();
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const all = data.groups.flatMap((g) => g.entries);
  const settledCount = all.filter((e) => e.settled).length;
  const openPeople = data.groups.filter((g) => g.entries.some((e) => !e.settled)).length;

  const q = search.trim().toLowerCase();
  const groups = data.groups.filter((g) => {
    if (q && !`${g.name} ${g.email}`.toLowerCase().includes(q)) return false;
    const open = g.entries.some((e) => !e.settled);
    return filter === 'all' || (filter === 'unsettled' ? open : !open);
  });

  return (
    <>
      <p className="muted">
        Record which bracket entries are settled for <strong>{season.name}</strong>. Only admins can see this page.
        Entries are grouped by person, so you can settle them one at a time or all at once.
      </p>

      <div className="settle-summary">
        <div className="card stat">
          <div className="big-num">
            {settledCount}
            <span className="muted"> / {all.length}</span>
          </div>
          <div className="muted small">entries settled</div>
        </div>
        <div className="card stat">
          <div className="big-num">{all.length - settledCount}</div>
          <div className="muted small">entries not settled yet</div>
        </div>
        <div className="card stat">
          <div className="big-num">{openPeople}</div>
          <div className="muted small">{openPeople === 1 ? 'person' : 'people'} with unsettled entries</div>
        </div>
      </div>

      <div className="card filter-bar">
        <div className="tabs compact">
          {(['unsettled', 'settled', 'all'] as const).map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
              {f === 'unsettled' ? 'Not settled' : f === 'settled' ? 'Fully settled' : 'Everyone'}
            </button>
          ))}
        </div>
        <input placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
      </div>

      <div className="card table-card">
        <table className="settle-table">
          <thead>
            <tr>
              <th>Entry</th>
              <th className="col-created">Created</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Group key={g.email} group={g} busy={busy} mark={mark} />
            ))}
            {groups.length === 0 && (
              <tr>
                <td colSpan={4} className="muted center">
                  {data.groups.length === 0
                    ? 'No brackets yet this season.'
                    : filter === 'unsettled' && !q
                      ? 'Every entry is settled. 🎉'
                      : 'Nobody matches.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Group({
  group: g,
  busy,
  mark,
}: {
  group: SettlementGroup;
  busy: string | null;
  mark: (key: string, ids: string[], settled: boolean, text: string) => void;
}) {
  const open = g.entries.filter((e) => !e.settled);
  const done = g.entries.length - open.length;
  return (
    <Fragment>
      <tr className="group-row">
        <td colSpan={4}>
          <div className="group-head">
            <span>
              <strong>{g.name}</strong> <span className="muted small">{g.email}</span>
            </span>
            <span className={`pill ${open.length ? 'warn' : 'ok'}`}>
              {done} of {plural(g.entries.length, 'entry', 'entries')} settled
            </span>
            <span className="grow" />
            {open.length > 1 && (
              <button
                className="small primary"
                disabled={busy !== null}
                onClick={() =>
                  mark(
                    g.email,
                    open.map((e) => e.bracketId),
                    true,
                    `Settled ${plural(open.length, 'entry', 'entries')} for ${g.name}`,
                  )
                }
              >
                Settle all ({open.length})
              </button>
            )}
          </div>
        </td>
      </tr>
      {g.entries.map((e) => (
        <tr key={e.bracketId} className="entry-row">
          <td>{e.name}</td>
          <td className="muted small col-created">{formatDateTime(e.createdAt)}</td>
          <td>
            {e.settled ? (
              <span className="status approved" title={e.settledAt ? `${formatDateTime(e.settledAt)} by ${e.settledBy}` : ''}>
                Settled
              </span>
            ) : (
              <span className="status pending as-is">Not settled</span>
            )}
            {e.settled && e.settledAt && (
              <div className="muted small">
                {formatDateTime(e.settledAt)} · {e.settledBy}
              </div>
            )}
          </td>
          <td className="actions">
            {e.settled ? (
              <button
                className="small"
                disabled={busy !== null}
                onClick={() =>
                  confirm(`Mark "${e.name}" (${g.name}) as not settled?`) &&
                  mark(e.bracketId, [e.bracketId], false, `"${e.name}" marked as not settled`)
                }
              >
                Undo
              </button>
            ) : (
              <button
                className="small primary"
                disabled={busy !== null}
                onClick={() => mark(e.bracketId, [e.bracketId], true, `"${e.name}" settled`)}
              >
                Mark settled
              </button>
            )}
          </td>
        </tr>
      ))}
    </Fragment>
  );
}
