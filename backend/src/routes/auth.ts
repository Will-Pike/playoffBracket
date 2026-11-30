import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { clearSessionCookie, issueMagicLink, requireUser, SESSION_COOKIE, startSession, type Env } from '../auth';
import { config } from '../config';
import { sendAccessRequested } from '../email';
import {
  consumeLoginToken,
  createUser,
  deleteSession,
  getUser,
  listAdmins,
  normalizeEmail,
  toPublicUser,
  type User,
} from '../repo';
import { body } from '../validate';

const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
const name = z.string().trim().min(1, 'Required').max(50);

export const authRoutes = new Hono<Env>();

/**
 * New users ask for access. Admins are emailed; once approved, the user gets a magic link.
 * Responses are intentionally the same regardless of account state so this can't be used
 * to discover who has an account.
 */
authRoutes.post('/request-access', async (c) => {
  const input = await body(c, z.object({ firstName: name, lastName: name, email }));
  const existing = await getUser(input.email);

  if (!existing) {
    const bootstrapAdmin = config.adminEmails.has(input.email);
    const user: User = {
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      status: bootstrapAdmin ? 'approved' : 'pending',
      role: bootstrapAdmin ? 'admin' : 'user',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (await createUser(user)) {
      if (bootstrapAdmin) await issueMagicLink(user, 'approved');
      else await notifyAdmins(user);
    }
  } else if (existing.status === 'approved') {
    await issueMagicLink(existing, 'login');
  }

  return c.json({
    ok: true,
    message:
      "Thanks! An admin will review your request and you'll get an email with a sign-in link once approved. " +
      'If you already have access, check your inbox for a sign-in link.',
  });
});

async function notifyAdmins(requester: User) {
  const admins = await listAdmins();
  // Admins listed in ADMIN_EMAILS who haven't signed up yet should still hear about requests.
  const known = new Set(admins.map((a) => a.email));
  for (const e of config.adminEmails) {
    if (!known.has(e)) {
      admins.push({ email: e, firstName: 'there', lastName: '', status: 'approved', role: 'admin', createdAt: '', updatedAt: '' });
    }
  }
  if (admins.length === 0) console.warn(`Access request from ${requester.email} but no admins are configured`);
  await Promise.all(
    admins.map((a) => sendAccessRequested(a, requester).catch((err) => console.error(`Failed to notify ${a.email}`, err))),
  );
}

authRoutes.post('/login', async (c) => {
  const input = await body(c, z.object({ email }));
  const user = await getUser(input.email);
  if (user?.status === 'approved') await issueMagicLink(user, 'login');
  return c.json({ ok: true, message: `If that email has access, a sign-in link is on its way. It expires in ${config.magicLinkMinutes} minutes.` });
});

authRoutes.post('/verify', async (c) => {
  const { token } = await body(c, z.object({ token: z.string().min(10).max(200) }));
  const tokenEmail = await consumeLoginToken(token);
  if (!tokenEmail) throw new HTTPException(400, { message: 'This sign-in link is invalid or has expired. Request a new one.' });
  const user = await getUser(normalizeEmail(tokenEmail));
  if (!user || user.status !== 'approved') throw new HTTPException(403, { message: 'Your account is not active.' });
  await startSession(c, user.email);
  return c.json({ user: toPublicUser(user) });
});

authRoutes.post('/logout', async (c) => {
  const sid = getCookie(c, SESSION_COOKIE);
  if (sid) await deleteSession(sid);
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get('/me', requireUser, (c) => c.json({ user: toPublicUser(c.get('user')) }));
