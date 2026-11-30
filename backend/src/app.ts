import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './auth';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { bracketRoutes } from './routes/brackets';

export const app = new Hono<Env>().basePath('/api');

app.use(secureHeaders());
app.use(async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

app.get('/health', (c) => c.json({ ok: true }));
app.route('/auth', authRoutes);
app.route('/admin', adminRoutes);
app.route('/', bracketRoutes);

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Something went wrong' }, 500);
});
