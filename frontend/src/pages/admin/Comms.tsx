import { useEffect, useRef, useState } from 'react';
import {
  AUDIENCE_LABELS,
  AUDIENCES,
  CONTENT_BLOCK_LABELS,
  CONTENT_BLOCKS,
  inAudience,
  PLACEHOLDERS,
  type Audience,
  type CommsOverview,
  type CommsRecipient,
  type CommsTemplate,
  type ContentBlock,
} from '@bracket/shared';
import { api, errorMessage } from '../../api';
import { formatDateTime, useLoad, useUser } from '../../hooks';

interface Draft {
  name: string;
  audience: Audience;
  subject: string;
  body: string;
  blocks: ContentBlock[];
}

interface Preview {
  to: string;
  subject: string;
  html: string;
}

const EMPTY: Draft = { name: 'New template', audience: 'all', subject: '', body: 'Hi {firstName},\n\n', blocks: [] };

const toDraft = (t: CommsTemplate): Draft => ({
  name: t.name,
  audience: t.audience,
  subject: t.subject,
  body: t.body,
  blocks: t.blocks,
});

const sameDraft = (a: Draft, b: Draft) =>
  a.name === b.name &&
  a.audience === b.audience &&
  a.subject === b.subject &&
  a.body === b.body &&
  [...a.blocks].sort().join() === [...b.blocks].sort().join();

const PLACEHOLDER_HINTS: Record<(typeof PLACEHOLDERS)[number], string> = {
  firstName: 'First name',
  lastName: 'Last name',
  bracketCount: 'Number of brackets they have',
  unsettledCount: 'Number of their entries not settled yet',
  unsettledBrackets: 'Names of their entries not settled yet',
};

const recipientsFor = (audience: Audience, all: CommsRecipient[]) =>
  new Set(all.filter((r) => inAudience(audience, r)).map((r) => r.email));

export function Comms() {
  const me = useUser();
  const { data, error, reload } = useLoad(() => api<CommsOverview>('/admin/comms'), []);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewAs, setPreviewAs] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const loaded = useRef(false);

  const template = data?.templates.find((t) => t.id === templateId) ?? null;
  const dirty = template ? !sameDraft(draft, toDraft(template)) : !sameDraft(draft, EMPTY);

  const loadTemplate = (t: CommsTemplate | null, recipients = data?.recipients ?? []) => {
    const d = t ? toDraft(t) : EMPTY;
    setTemplateId(t?.id ?? null);
    setDraft(d);
    setSelected(recipientsFor(d.audience, recipients));
    setPreview(null);
  };

  // Open the first template once the data arrives.
  useEffect(() => {
    if (data && !loaded.current) {
      loaded.current = true;
      loadTemplate(data.templates[0] ?? null, data.recipients);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <div className="loading">Loading…</div>;

  const recipients = data.recipients;
  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setPreview(null);
  };

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ ok: true, text });
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const pickTemplate = (id: string) => {
    if (dirty && !confirm('Discard your unsaved changes to this template?')) return;
    loadTemplate(data.templates.find((t) => t.id === id) ?? null);
    setMsg(null);
  };

  const setAudience = (audience: Audience) => {
    update({ audience });
    // "Hand-picked" keeps the current selection to adjust by hand; the others select their matches.
    if (audience !== 'custom') setSelected(recipientsFor(audience, recipients));
  };

  const toggle = (email: string) => {
    const next = new Set(selected);
    if (next.has(email)) next.delete(email);
    else next.add(email);
    setSelected(next);
  };

  const insertPlaceholder = (p: string) => {
    const el = bodyRef.current;
    const token = `{${p}}`;
    const start = el?.selectionStart ?? draft.body.length;
    const end = el?.selectionEnd ?? draft.body.length;
    update({ body: draft.body.slice(0, start) + token + draft.body.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const saveTemplate = () =>
    run(async () => {
      const { template: saved } = await api<{ template: CommsTemplate }>(`/admin/comms/templates/${templateId}`, {
        method: 'PUT',
        body: draft,
      });
      reload();
      setDraft(toDraft(saved));
      return 'Template saved ✓';
    });

  const saveAsNew = () => {
    const name = prompt('Name for the new template', template ? `${draft.name} (copy)` : draft.name);
    if (!name?.trim()) return;
    run(async () => {
      const { template: saved } = await api<{ template: CommsTemplate }>('/admin/comms/templates', {
        body: { ...draft, name: name.trim() },
      });
      reload();
      setTemplateId(saved.id);
      setDraft(toDraft(saved));
      return 'Template created ✓';
    });
  };

  const deleteTemplate = () => {
    if (!template || !confirm(`Delete the "${template.name}" template?`)) return;
    run(async () => {
      await api(`/admin/comms/templates/${template.id}`, { method: 'DELETE' });
      reload();
      loadTemplate(null);
      return 'Template deleted';
    });
  };

  const message = { subject: draft.subject, body: draft.body, blocks: draft.blocks };

  const showPreview = (email = previewAs) =>
    run(async () => {
      const to = email || [...selected][0] || me.email;
      const r = await api<Preview>('/admin/comms/preview', { body: { ...message, email: to } });
      setPreview(r);
      setPreviewAs(r.to);
    });

  const send = () => {
    const to = [...selected];
    if (!to.length) return setMsg({ ok: false, text: 'Choose at least one recipient' });
    if (!draft.subject.trim()) return setMsg({ ok: false, text: 'Add a subject' });
    if (!confirm(`Send "${draft.subject}" to ${to.length} ${to.length === 1 ? 'person' : 'people'}?`)) return;
    run(async () => {
      const r = await api<{ sent: number; failed: string[] }>('/admin/comms/send', { body: { ...message, recipients: to } });
      reload();
      if (r.failed.length) throw new Error(`Sent ${r.sent}, but these failed: ${r.failed.join(', ')}`);
      return `Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'} ✓`;
    });
  };

  const q = search.trim().toLowerCase();
  const visible = recipients.filter((r) => !q || `${r.firstName} ${r.lastName} ${r.email}`.toLowerCase().includes(q));
  const matchesAudience = draft.audience !== 'custom' && sameSet(selected, recipientsFor(draft.audience, recipients));

  return (
    <>
      <p className="muted">
        Email users from here. Start from a template, choose who gets it, and add live content like the leaderboard.
        {data.seasonName ? <> Content and entry counts come from <strong>{data.seasonName}</strong>.</> : ' No season is active yet, so content blocks will be empty.'}
      </p>

      <div className="card template-bar">
        <label>
          Template
          <select value={templateId ?? ''} onChange={(e) => pickTemplate(e.target.value)}>
            {data.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            <option value="">+ New template</option>
          </select>
        </label>
        <label>
          Template name
          <input value={draft.name} onChange={(e) => update({ name: e.target.value })} maxLength={60} />
        </label>
        <div className="grow" />
        <fieldset disabled={busy}>
          {dirty && <span className="muted small unsaved">Unsaved changes</span>}
          {template && (
            <button className="small" onClick={saveTemplate} disabled={!dirty}>
              Save template
            </button>
          )}
          <button className="small" onClick={saveAsNew}>
            {template ? 'Save as new' : 'Save template'}
          </button>
          {template && (
            <button className="small danger" onClick={deleteTemplate}>
              Delete
            </button>
          )}
        </fieldset>
      </div>

      <div className="comms-grid">
        <div className="card stack">
          <h3>Message</h3>
          <label>
            Subject
            <input value={draft.subject} onChange={(e) => update({ subject: e.target.value })} maxLength={150} />
          </label>
          <label>
            Body
            <textarea
              ref={bodyRef}
              rows={9}
              value={draft.body}
              onChange={(e) => update({ body: e.target.value })}
              maxLength={10000}
            />
          </label>
          <div className="placeholders">
            <span className="muted small">Insert:</span>
            {PLACEHOLDERS.map((p) => (
              <button key={p} type="button" className="small chip" title={PLACEHOLDER_HINTS[p]} onClick={() => insertPlaceholder(p)}>
                {`{${p}}`}
              </button>
            ))}
          </div>
          <p className="muted small">
            Placeholders are filled in for each person, in the subject too. Leave a blank line between paragraphs.
          </p>

          <div>
            <h3>Include</h3>
            <div className="check-grid">
              {CONTENT_BLOCKS.map((b) => (
                <label key={b} className="check">
                  <input
                    type="checkbox"
                    checked={draft.blocks.includes(b)}
                    onChange={(e) =>
                      update({ blocks: e.target.checked ? [...draft.blocks, b] : draft.blocks.filter((x) => x !== b) })
                    }
                  />
                  {CONTENT_BLOCK_LABELS[b]}
                </label>
              ))}
            </div>
            {draft.blocks.includes('unsettled') && (
              <p className="notice small callout">
                The unsettled users list names everyone with an entry that isn't settled yet. Everyone who gets this
                email will see that list.
              </p>
            )}
          </div>
        </div>

        <div className="card stack">
          <div className="recipients-head">
            <h3>
              Recipients <span className="pill">{selected.size}</span>
            </h3>
            <label>
              Audience
              <select value={draft.audience} onChange={(e) => setAudience(e.target.value as Audience)}>
                {AUDIENCES.map((a) => (
                  <option key={a} value={a}>
                    {AUDIENCE_LABELS[a]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {draft.audience !== 'custom' && !matchesAudience && (
            <p className="muted small">
              You've changed the selection by hand.{' '}
              <button className="link" onClick={() => setSelected(recipientsFor(draft.audience, recipients))}>
                Reset to {AUDIENCE_LABELS[draft.audience].toLowerCase()}
              </button>
            </p>
          )}
          <div className="recipient-tools">
            <input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="small" onClick={() => setSelected(new Set([...selected, ...visible.map((r) => r.email)]))}>
              Select all
            </button>
            <button
              className="small"
              onClick={() => setSelected(new Set([...selected].filter((e) => !visible.some((r) => r.email === e))))}
            >
              Clear
            </button>
          </div>
          <div className="recipient-list">
            {visible.map((r) => (
              <label key={r.email} className="recipient">
                <input type="checkbox" checked={selected.has(r.email)} onChange={() => toggle(r.email)} />
                <span className="grow">
                  {r.firstName} {r.lastName}
                  <span className="muted small"> {r.email}</span>
                </span>
                <span className="muted small nowrap">
                  {r.bracketCount === 0
                    ? 'no brackets'
                    : r.unsettledCount
                      ? `${r.unsettledCount} of ${r.bracketCount} not settled`
                      : `${r.bracketCount} settled`}
                </span>
              </label>
            ))}
            {visible.length === 0 && <p className="muted small center">Nobody matches.</p>}
          </div>
        </div>
      </div>

      <div className="card editor-footer comms-footer">
        <label>
          Preview as
          <select
            value={previewAs}
            onChange={(e) => {
              setPreviewAs(e.target.value);
              if (preview) showPreview(e.target.value);
            }}
          >
            <option value="">{selected.size ? 'First recipient' : 'Me'}</option>
            {recipients.map((r) => (
              <option key={r.email} value={r.email}>
                {r.firstName} {r.lastName}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => showPreview()} disabled={busy}>
          Preview
        </button>
        <div className="grow" />
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
        <button className="primary" onClick={send} disabled={busy || selected.size === 0}>
          {busy ? 'Working…' : `Send to ${selected.size} ${selected.size === 1 ? 'person' : 'people'}`}
        </button>
      </div>

      {preview && (
        <div className="card preview-card">
          <div className="preview-head">
            <div>
              <div className="muted small">To: {preview.to}</div>
              <strong>{preview.subject}</strong>
            </div>
            <button className="small" onClick={() => setPreview(null)}>
              Close
            </button>
          </div>
          <iframe title="Email preview" className="preview-frame" sandbox="" srcDoc={preview.html} />
        </div>
      )}

      <History history={data.history} />
    </>
  );
}

function History({ history }: { history: CommsOverview['history'] }) {
  if (!history.length) return null;
  return (
    <div className="card table-card">
      <table>
        <thead>
          <tr>
            <th>Sent</th>
            <th>Subject</th>
            <th>By</th>
            <th className="num">Recipients</th>
          </tr>
        </thead>
        <tbody>
          {history.map((h) => (
            <tr key={h.id}>
              <td className="muted small nowrap">{formatDateTime(h.sentAt)}</td>
              <td>
                {h.subject}
                {h.blocks.length > 0 && (
                  <div className="muted small">Included: {h.blocks.map((b) => CONTENT_BLOCK_LABELS[b]).join(', ')}</div>
                )}
              </td>
              <td>{h.sentBy}</td>
              <td className="num" title={h.recipients.join('\n')}>
                {h.recipients.length - h.failed.length}
                {h.failed.length > 0 && <span className="pill warn">{h.failed.length} failed</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function sameSet(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every((x) => b.has(x));
}
