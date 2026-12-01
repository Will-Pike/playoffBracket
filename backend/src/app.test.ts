import { beforeAll, describe, expect, it } from 'vitest';

process.env.DATA_FILE = ''; // in-memory store
process.env.EMAIL_MODE = 'console';
process.env.APP_URL = 'https://bracket.test';
process.env.ADMIN_EMAILS = 'boss@example.com';
process.env.COOKIE_SECURE = 'false';

const { app } = await import('./app');
const { outbox } = await import('./email');

type Json = Record<string, any>;

/** Tiny client that keeps a cookie jar per "browser". */
function browser() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: (await res.json()) as Json };
  };
}

const lastLinkTo = (email: string) => {
  const msg = [...outbox].reverse().find((m) => m.to === email && m.text.includes('/auth/verify?token='));
  return msg && decodeURIComponent(msg.text.match(/token=([^\s]+)/)![1]);
};

const admin = browser();
const friend = browser();
const stranger = browser();

const chalk = {
  'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC3', 'AFC-WC3': 'AFC4',
  'AFC-DIV1': 'AFC1', 'AFC-DIV2': 'AFC2', 'AFC-CONF': 'AFC1',
  'NFC-WC1': 'NFC2', 'NFC-WC2': 'NFC3', 'NFC-WC3': 'NFC4',
  'NFC-DIV1': 'NFC1', 'NFC-DIV2': 'NFC2', 'NFC-CONF': 'NFC1',
  SB: 'AFC1',
};

describe('full flow', () => {
  beforeAll(() => {
    outbox.length = 0;
  });

  it('bootstrap admin is auto-approved and signs in with a magic link', async () => {
    await admin('POST', '/auth/request-access', { firstName: 'Big', lastName: 'Boss', email: 'Boss@Example.com' });
    const token = lastLinkTo('boss@example.com');
    expect(token).toBeTruthy();
    const v = await admin('POST', '/auth/verify', { token });
    expect(v.status).toBe(200);
    expect(v.json.user.isAdmin).toBe(true);
    // Magic links are single use.
    expect((await stranger('POST', '/auth/verify', { token })).status).toBe(400);
  });

  it('new users are pending and admins are notified', async () => {
    await friend('POST', '/auth/request-access', { firstName: 'Pat', lastName: 'Friend', email: 'pat@example.com' });
    expect(outbox.some((m) => m.to === 'boss@example.com' && m.subject.includes('Pat Friend'))).toBe(true);
    expect(lastLinkTo('pat@example.com')).toBeUndefined();

    // Pending users can't get a link by "logging in".
    await friend('POST', '/auth/login', { email: 'pat@example.com' });
    expect(lastLinkTo('pat@example.com')).toBeUndefined();
    expect((await friend('GET', '/auth/me')).status).toBe(401);
  });

  it('non-admins cannot use admin routes', async () => {
    expect((await stranger('GET', '/admin/users')).status).toBe(401);
  });

  it('admin approves; user receives a link and signs in', async () => {
    const users = await admin('GET', '/admin/users');
    expect(users.json.users[0]).toMatchObject({ email: 'pat@example.com', status: 'pending' });
    const r = await admin('PATCH', `/admin/users/${encodeURIComponent('pat@example.com')}`, { status: 'approved' });
    expect(r.status).toBe(200);
    const token = lastLinkTo('pat@example.com');
    expect(token).toBeTruthy();
    expect((await friend('POST', '/auth/verify', { token })).status).toBe(200);
    expect((await friend('GET', '/auth/me')).json.user.email).toBe('pat@example.com');
    expect((await friend('GET', '/admin/users')).status).toBe(403);
  });

  it('admin sets up a season', async () => {
    expect((await admin('POST', '/admin/seasons', { year: 2026, name: '2026 Playoffs' })).status).toBe(201);
    const teams: Json = {};
    for (const c of ['AFC', 'NFC']) for (let s = 1; s <= 7; s++) teams[`${c}${s}`] = { name: `${c} Team ${s}`, abbr: `${c[0]}${s}` };
    const lockAt = new Date(Date.now() + 3_600_000).toISOString();
    const r = await admin('PUT', '/admin/seasons/2026', {
      name: '2026 Playoffs', lockAt, maxBrackets: 2, scoring: { WC: 1, DIV: 2, CONF: 4, SB: 8 }, teams,
    });
    expect(r.status).toBe(200);
    expect(r.json.season.teamsReady).toBe(true);
  });

  let friendBracketId = '';

  it('users create brackets; invalid picks are rejected', async () => {
    const bad = await friend('POST', '/brackets', { name: 'Bad', picks: { 'AFC-WC1': 'AFC3' } });
    expect(bad.status).toBe(400);

    const good = await friend('POST', '/brackets', { name: 'Chalk', picks: chalk, tiebreaker: 45 });
    expect(good.status).toBe(201);
    friendBracketId = good.json.bracket.id;

    const upset = await admin('POST', '/brackets', { name: 'Upsets', picks: { 'AFC-WC1': 'AFC7' } });
    expect(upset.status).toBe(201);

    await friend('POST', '/brackets', { name: 'Second', picks: {} });
    const tooMany = await friend('POST', '/brackets', { name: 'Third', picks: {} });
    expect(tooMany.status).toBe(400);
  });

  it('admins mark entries settled, grouped by user', async () => {
    expect((await friend('GET', '/admin/seasons/2026/settlements')).status).toBe(403);
    const list = await admin('GET', '/admin/seasons/2026/settlements');
    expect(list.status).toBe(200);
    const pat = list.json.groups.find((g: Json) => g.email === 'pat@example.com');
    expect(pat.name).toBe('Pat Friend');
    expect(pat.entries.map((e: Json) => e.name)).toEqual(['Chalk', 'Second']);
    expect(pat.entries.every((e: Json) => !e.settled)).toBe(true);

    // Settle one entry on its own.
    const chalkId = pat.entries[0].bracketId;
    expect((await admin('PUT', '/admin/seasons/2026/settlements', { bracketIds: [chalkId], settled: true })).status).toBe(200);
    let after = (await admin('GET', '/admin/seasons/2026/settlements')).json.groups.find((g: Json) => g.email === 'pat@example.com');
    expect(after.entries.map((e: Json) => e.settled)).toEqual([true, false]);
    expect(after.entries[0].settledBy).toBe('Big Boss');

    // Settled entries can't be deleted by their owner.
    expect((await friend('DELETE', `/brackets/${chalkId}`)).status).toBe(409);

    // Settling all of a user's entries at once.
    const ids = after.entries.map((e: Json) => e.bracketId);
    await admin('PUT', '/admin/seasons/2026/settlements', { bracketIds: ids, settled: true });
    after = (await admin('GET', '/admin/seasons/2026/settlements')).json.groups.find((g: Json) => g.email === 'pat@example.com');
    expect(after.entries.every((e: Json) => e.settled)).toBe(true);

    // ...and undoing one.
    await admin('PUT', '/admin/seasons/2026/settlements', { bracketIds: [ids[1]], settled: false });
    after = (await admin('GET', '/admin/seasons/2026/settlements')).json.groups.find((g: Json) => g.email === 'pat@example.com');
    expect(after.entries.map((e: Json) => e.settled)).toEqual([true, false]);

    expect((await admin('PUT', '/admin/seasons/2026/settlements', { bracketIds: ['nope'], settled: true })).status).toBe(404);
  });

  it('settled status is not exposed to users', async () => {
    const mine = await friend('GET', '/brackets/mine');
    expect(JSON.stringify(mine.json)).not.toMatch(/settled/i);
    expect(JSON.stringify((await friend('GET', '/leaderboard')).json)).not.toMatch(/settled/i);
  });

  it("others' brackets are hidden before the lock", async () => {
    expect((await admin('GET', `/brackets/${friendBracketId}`)).status).toBe(404);
    expect((await friend('GET', `/brackets/${friendBracketId}`)).status).toBe(200);
  });

  it('results score the leaderboard', async () => {
    const r = await admin('PUT', '/admin/seasons/2026/results', {
      results: { 'AFC-WC1': 'AFC2', 'AFC-WC2': 'AFC3' },
      sbTotalPoints: null,
    });
    expect(r.status).toBe(200);
    const lb = await friend('GET', '/leaderboard');
    expect(lb.json.entries[0]).toMatchObject({ name: 'Chalk', points: 2, rank: 1, isMine: true });
    expect(lb.json.entries.find((e: Json) => e.name === 'Upsets').points).toBe(0);
  });

  it('after the lock, edits are refused and brackets become visible', async () => {
    const seasons = await admin('GET', '/admin/seasons');
    const s = seasons.json.seasons[0];
    await admin('PUT', '/admin/seasons/2026', { ...s, lockAt: new Date(Date.now() - 1000).toISOString() });

    expect((await friend('PUT', `/brackets/${friendBracketId}`, { name: 'x', picks: {} })).status).toBe(403);
    expect((await admin('GET', `/brackets/${friendBracketId}`)).status).toBe(200);
  });

  it('leaderboard includes per-game pick statuses after the lock', async () => {
    const lb = await admin('GET', '/leaderboard');
    const chalkRow = lb.json.entries.find((e: Json) => e.name === 'Chalk');
    expect(chalkRow.statuses).toHaveLength(13);
    expect(chalkRow.statuses.slice(0, 3)).toEqual(['correct', 'correct', 'pending']);
    const upsets = lb.json.entries.find((e: Json) => e.name === 'Upsets');
    expect(upsets.statuses[0]).toBe('wrong');
    expect(upsets.statuses[1]).toBe('none');
  });

  it('communications: default templates, audiences and recipients', async () => {
    expect((await friend('GET', '/admin/comms')).status).toBe(403);
    const o = await admin('GET', '/admin/comms');
    expect(o.status).toBe(200);
    expect(o.json.templates.map((t: Json) => t.name)).toEqual(['All users', 'All unsettled users', 'Standings update']);
    const pat = o.json.recipients.find((r: Json) => r.email === 'pat@example.com');
    expect(pat).toMatchObject({ bracketCount: 2, unsettledCount: 1 });
    expect(pat.unsettledBrackets).toBeUndefined(); // server-only detail

    // Defaults are only added once, so a deleted default stays deleted.
    expect((await admin('DELETE', '/admin/comms/templates/all-users')).status).toBe(200);
    expect((await admin('GET', '/admin/comms')).json.templates).toHaveLength(2);
  });

  it('communications: templates can be created and edited', async () => {
    const created = await admin('POST', '/admin/comms/templates', {
      name: 'Kickoff', audience: 'no-brackets', subject: 'Get your picks in', body: 'Hi {firstName}', blocks: ['top3'],
    });
    expect(created.status).toBe(201);
    const id = created.json.template.id;
    const edited = await admin('PUT', `/admin/comms/templates/${id}`, { ...created.json.template, name: 'Kickoff!' });
    expect(edited.json.template.name).toBe('Kickoff!');
    expect((await admin('POST', '/admin/comms/templates', { name: 'x', audience: 'nobody', subject: 's', body: '', blocks: [] })).status).toBe(400);
  });

  it('communications: preview and send with placeholders and content blocks', async () => {
    const msg = {
      subject: 'Hello {firstName}',
      body: 'Not settled: {unsettledBrackets}\n\n<b>bold?</b>',
      blocks: ['top3', 'results', 'unsettled'],
    };
    const p = await admin('POST', '/admin/comms/preview', { ...msg, email: 'pat@example.com' });
    expect(p.status).toBe(200);
    expect(p.json.subject).toBe('Hello Pat');
    expect(p.json.text).toContain('Not settled: Second');
    expect(p.json.text).toContain('1. Chalk (Pat Friend): 2 pts');
    expect(p.json.text).toContain('AFC Team 2 (2) beat AFC Team 7 (7)');
    expect(p.json.text).toContain('Pat Friend: 1 entry');
    expect(p.json.html).toContain('&lt;b&gt;bold?&lt;/b&gt;');

    expect((await admin('POST', '/admin/comms/send', { ...msg, recipients: ['stranger@example.com'] })).status).toBe(400);

    outbox.length = 0;
    const sent = await admin('POST', '/admin/comms/send', { ...msg, recipients: ['pat@example.com', 'boss@example.com'] });
    expect(sent.json).toEqual({ sent: 2, failed: [] });
    expect(outbox.map((m) => m.subject).sort()).toEqual(['Hello Big', 'Hello Pat']);
    expect(outbox.find((m) => m.to === 'boss@example.com')!.text).toContain('Not settled: Upsets');

    const history = (await admin('GET', '/admin/comms')).json.history;
    expect(history[0]).toMatchObject({ subject: 'Hello {firstName}', sentBy: 'Big Boss', recipients: ['pat@example.com', 'boss@example.com'] });
  });

  it('admins can delete all brackets, then the whole season', async () => {
    expect((await friend('DELETE', '/admin/seasons/2026/brackets')).status).toBe(403);
    const d = await admin('DELETE', '/admin/seasons/2026/brackets');
    expect(d.json.deleted).toBe(3);
    expect((await admin('GET', '/leaderboard')).json.entries).toHaveLength(0);

    const del = await admin('DELETE', '/admin/seasons/2026');
    expect(del.status).toBe(200);
    expect(del.json.activeYear).toBeNull();
    expect((await admin('GET', '/season')).json.season).toBeNull();
    expect((await admin('GET', '/admin/seasons')).json.seasons).toHaveLength(0);
    expect((await admin('DELETE', '/admin/seasons/2026')).status).toBe(404);
  });

  it('revoked users lose access immediately', async () => {
    await admin('PATCH', `/admin/users/${encodeURIComponent('pat@example.com')}`, { status: 'rejected' });
    expect((await friend('GET', '/auth/me')).status).toBe(401);
  });

  it('logout ends the session', async () => {
    await admin('POST', '/auth/logout');
    expect((await admin('GET', '/auth/me')).status).toBe(401);
  });
});
