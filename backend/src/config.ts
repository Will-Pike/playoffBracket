const env = process.env;

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export const config = {
  appName: env.APP_NAME || 'Playoff Bracket',

  /** DynamoDB table. If unset, a local JSON-file store is used (dev only). */
  tableName: env.TABLE_NAME,
  /** Local dev data file. Empty string = in-memory only. */
  dataFile: env.DATA_FILE ?? '.data/dev-db.json',

  /** "ses" in AWS, "console" locally (emails printed to the terminal). */
  emailMode: (env.EMAIL_MODE === 'ses' ? 'ses' : 'console') as 'ses' | 'console',
  emailFrom: env.EMAIL_FROM || 'Playoff Bracket <no-reply@example.com>',

  /** These emails are always admins and are auto-approved when they request access. */
  adminEmails: new Set(list(env.ADMIN_EMAILS)),

  /** Public URL of the site, used to build magic links. Either set directly or read from SSM. */
  appUrl: env.APP_URL,
  appUrlParam: env.APP_URL_PARAM,

  cookieSecure: env.COOKIE_SECURE !== 'false',
  sessionDays: Number(env.SESSION_DAYS || 30),
  magicLinkMinutes: 15,
  /** Minimum gap between magic links sent to the same address. */
  magicLinkCooldownSeconds: 60,
};

let cachedAppUrl: string | undefined;

export async function getAppUrl(): Promise<string> {
  if (cachedAppUrl) return cachedAppUrl;
  if (config.appUrl) {
    cachedAppUrl = config.appUrl;
  } else if (config.appUrlParam) {
    const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
    const res = await new SSMClient({}).send(new GetParameterCommand({ Name: config.appUrlParam }));
    cachedAppUrl = res.Parameter?.Value;
  }
  if (!cachedAppUrl) throw new Error('APP_URL is not configured');
  cachedAppUrl = cachedAppUrl.replace(/\/+$/, '');
  return cachedAppUrl;
}
