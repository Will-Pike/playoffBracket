import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { validatePicks, type Bracket, type LeaderboardResponse, type Picks, type Season } from '@bracket/shared';
import { requireUser, type Env } from '../auth';
import { buildLeaderboard } from '../leaderboard';
import { deleteBracket, getActiveSeason, getBracket, isSettled, listBrackets, saveBracket } from '../repo';
import { isLocked, seasonView, teamsReady } from '../season';
import { body } from '../validate';

const picksSchema = z.unknown().transform((v, ctx): Picks => {
  const r = validatePicks(v ?? {});
  if (!r.ok) {
    ctx.addIssue({ code: 'custom', message: r.error });
    return z.NEVER;
  }
  return r.picks;
});

const bracketInput = z.object({
  name: z.string().trim().min(1, 'Give your bracket a name').max(40),
  picks: picksSchema,
  tiebreaker: z.number().int().min(0).max(200).nullable().default(null),
});

export const bracketRoutes = new Hono<Env>();

async function activeSeason(): Promise<Season> {
  const s = await getActiveSeason();
  if (!s) throw new HTTPException(404, { message: 'No season has been set up yet' });
  return s;
}

function assertEditable(s: Season) {
  if (isLocked(s)) throw new HTTPException(403, { message: 'Brackets are locked for this season' });
}

async function ownBracket(s: Season, id: string, email: string): Promise<Bracket> {
  const b = await getBracket(s.year, id);
  if (!b || b.ownerEmail !== email) throw new HTTPException(404, { message: 'Bracket not found' });
  return b;
}

bracketRoutes.get('/season', requireUser, async (c) => {
  const s = await getActiveSeason();
  return c.json({ season: s ? seasonView(s) : null });
});

bracketRoutes.get('/brackets/mine', requireUser, async (c) => {
  const s = await activeSeason();
  const email = c.get('user').email;
  return c.json({ brackets: (await listBrackets(s.year)).filter((b) => b.ownerEmail === email) });
});

bracketRoutes.post('/brackets', requireUser, async (c) => {
  const s = await activeSeason();
  assertEditable(s);
  if (!teamsReady(s)) throw new HTTPException(400, { message: 'Playoff teams have not been set yet' });
  const user = c.get('user');
  const input = await body(c, bracketInput);

  const mine = (await listBrackets(s.year)).filter((b) => b.ownerEmail === user.email);
  if (mine.length >= s.maxBrackets) {
    throw new HTTPException(400, { message: `You can have at most ${s.maxBrackets} brackets this season` });
  }

  const t = new Date().toISOString();
  const bracket: Bracket = {
    id: randomUUID(),
    year: s.year,
    ownerEmail: user.email,
    ownerName: `${user.firstName} ${user.lastName}`,
    ...input,
    createdAt: t,
    updatedAt: t,
  };
  await saveBracket(bracket);
  return c.json({ bracket }, 201);
});

bracketRoutes.get('/brackets/:id', requireUser, async (c) => {
  const s = await activeSeason();
  const b = await getBracket(s.year, c.req.param('id'));
  // Other people's picks stay hidden until the lock so nobody can copy them.
  if (!b || (b.ownerEmail !== c.get('user').email && !isLocked(s))) {
    throw new HTTPException(404, { message: 'Bracket not found' });
  }
  return c.json({ bracket: b });
});

bracketRoutes.put('/brackets/:id', requireUser, async (c) => {
  const s = await activeSeason();
  assertEditable(s);
  const b = await ownBracket(s, c.req.param('id'), c.get('user').email);
  const input = await body(c, bracketInput);
  const updated: Bracket = { ...b, ...input, updatedAt: new Date().toISOString() };
  await saveBracket(updated);
  return c.json({ bracket: updated });
});

bracketRoutes.delete('/brackets/:id', requireUser, async (c) => {
  const s = await activeSeason();
  assertEditable(s);
  const b = await ownBracket(s, c.req.param('id'), c.get('user').email);
  // A settled entry is only removed by an admin, so the settled record can't silently disappear.
  if (await isSettled(s.year, b.id)) {
    throw new HTTPException(409, { message: "This bracket is marked as settled, so it can't be deleted. Ask an admin if you need it removed." });
  }
  await deleteBracket(s.year, b.id);
  return c.json({ ok: true });
});

bracketRoutes.get('/leaderboard', requireUser, async (c) => {
  const s = await activeSeason();
  const entries = buildLeaderboard(s, await listBrackets(s.year), c.get('user').email);
  const res: LeaderboardResponse = { locked: isLocked(s), entries };
  return c.json(res);
});
