import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { config } from './config';
import {
  createLoginToken,
  createSession,
  getSessionEmail,
  getUser,
  isAdmin,
  saveUser,
  type User,
} from './repo';
import { sendMagicLink } from './email';

export type Env = { Variables: { user: User; sessionId: string } };

export const SESSION_COOKIE = 'sid';

export async function startSession(c: Context, email: string): Promise<void> {
  const session = await createSession(email);
  setCookie(c, SESSION_COOKIE, session.id, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    path: '/',
    expires: session.expires,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: config.cookieSecure });
}

/** Loads the signed-in, approved user or responds 401. */
export const requireUser = createMiddleware<Env>(async (c, next) => {
  const sid = getCookie(c, SESSION_COOKIE);
  const email = sid ? await getSessionEmail(sid) : null;
  const user = email ? await getUser(email) : null;
  if (!sid || !user || user.status !== 'approved') {
    throw new HTTPException(401, { message: 'Not signed in' });
  }
  c.set('user', user);
  c.set('sessionId', sid);
  await next();
});

export const requireAdmin = createMiddleware<Env>(async (c, next) => {
  if (!isAdmin(c.get('user'))) throw new HTTPException(403, { message: 'Admins only' });
  await next();
});

/** Emails a fresh magic link, unless one was sent very recently (prevents inbox flooding). */
export async function issueMagicLink(user: User, reason: 'login' | 'approved', force = false): Promise<boolean> {
  const last = user.lastLinkSentAt ? Date.parse(user.lastLinkSentAt) : 0;
  if (!force && Date.now() - last < config.magicLinkCooldownSeconds * 1000) return false;
  const token = await createLoginToken(user.email);
  await saveUser({ ...user, lastLinkSentAt: new Date().toISOString() });
  await sendMagicLink(user, token, reason);
  return true;
}
