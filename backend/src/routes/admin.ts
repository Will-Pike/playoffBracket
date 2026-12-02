import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import {
  CONFERENCES,
  SEEDS,
  teamId,
  validatePicks,
  type Picks,
  type SettlementGroup,
  type SettlementsResponse,
  type TeamId,
} from '@bracket/shared';
import { issueMagicLink, requireAdmin, requireUser, type Env } from '../auth';
import {
  createSeason,
  deleteAllBrackets,
  deleteSeason,
  getActiveYear,
  getSeason,
  getUser,
  listBrackets,
  listSeasons,
  listSettlements,
  setSettled,
  normalizeEmail,
  saveSeason,
  saveUser,
  setActiveYear,
  toPublicUser,
  listUsers,
} from '../repo';
import { fetchEspnSeeds, syncSeasonFromEspn } from '../espn';
import { seasonView } from '../season';
import { commsRoutes } from './comms';
import { body } from '../validate';

export const adminRoutes = new Hono<Env>();
adminRoutes.use(requireUser, requireAdmin);

// ---------------------------------------------------------------- users

adminRoutes.get('/users', async (c) => {
  const order = { pending: 0, approved: 1, rejected: 2 } as const;
  const users = (await listUsers())
    .sort((a, b) => order[a.status] - order[b.status] || a.lastName.localeCompare(b.lastName))
    .map(toPublicUser);
  return c.json({ users });
});

adminRoutes.patch('/users/:email', async (c) => {
  const email = normalizeEmail(decodeURIComponent(c.req.param('email')));
  const input = await body(
    c,
    z.object({
      status: z.enum(['pending', 'approved', 'rejected']).optional(),
      role: z.enum(['user', 'admin']).optional(),
    }),
  );
  if (email === c.get('user').email) throw new HTTPException(400, { message: "You can't change your own access" });
  const user = await getUser(email);
  if (!user) throw new HTTPException(404, { message: 'User not found' });

  const wasApproved = user.status === 'approved';
  const updated = { ...user, ...input };
  await saveUser(updated);
  if (!wasApproved && updated.status === 'approved') {
    await issueMagicLink(updated, 'approved', true);
  }
  return c.json({ user: toPublicUser(updated) });
});

adminRoutes.post('/users/:email/send-link', async (c) => {
  const user = await getUser(normalizeEmail(decodeURIComponent(c.req.param('email'))));
  if (!user || user.status !== 'approved') throw new HTTPException(400, { message: 'User is not approved' });
  await issueMagicLink(user, 'login', true);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- seasons

adminRoutes.get('/seasons', async (c) => {
  const [seasons, activeYear] = await Promise.all([listSeasons(), getActiveYear()]);
  return c.json({ seasons: seasons.map(seasonView), activeYear });
});

adminRoutes.post('/seasons', async (c) => {
  const input = await body(
    c,
    z.object({ year: z.number().int().min(2000).max(2100), name: z.string().trim().min(1).max(60) }),
  );
  const season = await createSeason(input.year, input.name);
  if (!season) throw new HTTPException(409, { message: `Season ${input.year} already exists` });
  if ((await getActiveYear()) === null) await setActiveYear(season.year);
  return c.json({ season: seasonView(season) }, 201);
});

async function loadSeason(yearParam: string) {
  const s = await getSeason(Number(yearParam));
  if (!s) throw new HTTPException(404, { message: 'Season not found' });
  return s;
}

const teamIds = CONFERENCES.flatMap((c) => SEEDS.map((s) => teamId(c, s)));
const teamInfo = z.object({ name: z.string().trim().min(1).max(40), abbr: z.string().trim().max(5).default('') });

adminRoutes.put('/seasons/:year', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const input = await body(
    c,
    z.object({
      name: z.string().trim().min(1).max(60),
      lockAt: z.string().datetime({ offset: true }).nullable(),
      maxBrackets: z.number().int().min(1).max(25),
      scoring: z.object({
        WC: z.number().int().min(0).max(100),
        DIV: z.number().int().min(0).max(100),
        CONF: z.number().int().min(0).max(100),
        SB: z.number().int().min(0).max(100),
      }),
      teams: z.record(z.string(), teamInfo.nullable()),
    }),
  );

  const teams: Partial<Record<TeamId, { name: string; abbr: string }>> = {};
  for (const [id, info] of Object.entries(input.teams)) {
    if (!teamIds.includes(id as TeamId)) throw new HTTPException(400, { message: `Unknown seed ${id}` });
    if (info) teams[id as TeamId] = info;
  }
  const names = Object.values(teams).map((t) => t!.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new HTTPException(400, { message: 'A team is seeded twice' });

  const saved = await saveSeason({
    ...s,
    name: input.name,
    lockAt: input.lockAt ? new Date(input.lockAt).toISOString() : null,
    maxBrackets: input.maxBrackets,
    scoring: input.scoring,
    teams,
  });
  return c.json({ season: seasonView(saved) });
});

adminRoutes.put('/seasons/:year/results', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const input = await body(
    c,
    z.object({ results: z.unknown(), sbTotalPoints: z.number().int().min(0).max(200).nullable() }),
  );
  const r = validatePicks(input.results ?? {});
  if (!r.ok) throw new HTTPException(400, { message: r.error });
  const saved = await saveSeason({ ...s, results: r.picks as Picks, sbTotalPoints: input.sbTotalPoints });
  return c.json({ season: seasonView(saved) });
});

adminRoutes.delete('/seasons/:year/brackets', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const deleted = await deleteAllBrackets(s.year);
  return c.json({ ok: true, deleted });
});

adminRoutes.delete('/seasons/:year', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const activeYear = await deleteSeason(s.year);
  return c.json({ ok: true, activeYear });
});

// ---------------------------------------------------------------- ESPN

const espnError = (err: unknown) =>
  new HTTPException(502, { message: `Couldn't get data from ESPN: ${err instanceof Error ? err.message : String(err)}` });

/** Preview only: the admin reviews the seeds in the form, then saves as usual. */
adminRoutes.get('/seasons/:year/espn-seeds', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  try {
    return c.json(await fetchEspnSeeds(s.year));
  } catch (err) {
    throw espnError(err);
  }
});

adminRoutes.post('/seasons/:year/espn-sync', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  try {
    const { season, outcome } = await syncSeasonFromEspn(s.year);
    return c.json({ season: seasonView(season), changes: outcome.changes, warnings: outcome.warnings });
  } catch (err) {
    throw espnError(err);
  }
});

adminRoutes.put('/seasons/:year/auto-sync', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const { enabled } = await body(c, z.object({ enabled: z.boolean() }));
  const saved = await saveSeason({ ...s, autoSync: enabled });
  return c.json({ season: seasonView(saved) });
});

adminRoutes.post('/seasons/:year/activate', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  await setActiveYear(s.year);
  return c.json({ ok: true, activeYear: s.year });
});

// ---------------------------------------------------------------- settlements

adminRoutes.get('/seasons/:year/settlements', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const [brackets, settled, users] = await Promise.all([listBrackets(s.year), listSettlements(s.year), listUsers()]);
  const names = new Map(users.map((u) => [u.email, { name: `${u.firstName} ${u.lastName}`, last: u.lastName }]));

  const groups = new Map<string, SettlementGroup>();
  for (const b of brackets) {
    let g = groups.get(b.ownerEmail);
    if (!g) {
      g = { email: b.ownerEmail, name: names.get(b.ownerEmail)?.name ?? b.ownerName, entries: [] };
      groups.set(b.ownerEmail, g);
    }
    const st = settled.get(b.id);
    g.entries.push({
      bracketId: b.id,
      name: b.name,
      createdAt: b.createdAt,
      settled: !!st,
      settledAt: st?.settledAt ?? null,
      settledBy: st?.settledBy ?? null,
    });
  }

  const open = (g: SettlementGroup) => (g.entries.some((e) => !e.settled) ? 0 : 1);
  const last = (g: SettlementGroup) => names.get(g.email)?.last ?? g.name;
  const res: SettlementsResponse = {
    year: s.year,
    groups: [...groups.values()].sort((a, b) => open(a) - open(b) || last(a).localeCompare(last(b))),
  };
  return c.json(res);
});

/** Marks one or more entries settled (or not). Several ids at once lets admins settle all of a user's entries together. */
adminRoutes.put('/seasons/:year/settlements', async (c) => {
  const s = await loadSeason(c.req.param('year'));
  const input = await body(
    c,
    z.object({ bracketIds: z.array(z.string().min(1)).min(1).max(200), settled: z.boolean() }),
  );
  const known = new Set((await listBrackets(s.year)).map((b) => b.id));
  const missing = input.bracketIds.filter((id) => !known.has(id));
  if (missing.length) throw new HTTPException(404, { message: 'Bracket not found' });

  const admin = c.get('user');
  for (const id of new Set(input.bracketIds)) {
    await setSettled(s.year, id, input.settled, `${admin.firstName} ${admin.lastName}`);
  }
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- communications

adminRoutes.route('/comms', commsRoutes);
