/** Local development server. Emails are printed to this terminal instead of being sent. */
process.env.APP_URL ??= 'http://localhost:5173';
process.env.COOKIE_SECURE ??= 'false';
process.env.ADMIN_EMAILS ??= 'admin@example.com';

const { serve } = await import('@hono/node-server');
const { app } = await import('./app');
const { config } = await import('./config');

const port = Number(process.env.PORT || 8787);
serve({ fetch: app.fetch, port }, () => {
  console.log(`API listening on http://localhost:${port}`);
  console.log(`Admins (auto-approved on request): ${[...config.adminEmails].join(', ')}`);
  console.log(`Data file: ${config.tableName ? `DynamoDB ${config.tableName}` : config.dataFile}`);
});
export {};
