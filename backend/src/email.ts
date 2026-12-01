import { config, getAppUrl } from './config';
import type { User } from './repo';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** In console mode, sent emails are kept here (handy for tests and local dev). */
export const outbox: Email[] = [];

let ses: import('@aws-sdk/client-sesv2').SESv2Client | undefined;

export async function sendEmail(email: Email): Promise<void> {
  if (config.emailMode === 'console') {
    outbox.push(email);
    console.log(`\n📧  To: ${email.to}\n    Subject: ${email.subject}\n${email.text.replace(/^/gm, '    ')}\n`);
    return;
  }
  const { SESv2Client, SendEmailCommand } = await import('@aws-sdk/client-sesv2');
  ses ??= new SESv2Client({});
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: config.emailFrom,
      Destination: { ToAddresses: [email.to] },
      Content: {
        Simple: {
          Subject: { Data: email.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: email.text, Charset: 'UTF-8' },
            Html: { Data: email.html, Charset: 'UTF-8' },
          },
        },
      },
    }),
  );
}

// ---------------------------------------------------------------- templates

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function layout(bodyHtml: string, maxWidth = 480): string {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f5f9;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1b2333">
<div style="max-width:${maxWidth}px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<div style="font-weight:700;font-size:18px;color:#13294b;margin-bottom:16px">🏈 ${esc(config.appName)}</div>
${bodyHtml}
</div></body></html>`;
}

export const button = (url: string, label: string) =>
  `<p style="margin:24px 0"><a href="${esc(url)}" style="background:#13294b;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${esc(label)}</a></p>`;

export async function sendMagicLink(user: User, token: string, reason: 'login' | 'approved'): Promise<void> {
  const url = `${await getAppUrl()}/auth/verify?token=${encodeURIComponent(token)}`;
  const intro =
    reason === 'approved'
      ? `You've been approved for ${config.appName}! Use the link below to sign in.`
      : `Use the link below to sign in to ${config.appName}.`;
  const expiry = `This link expires in ${config.magicLinkMinutes} minutes and can only be used once. If you didn't request it, you can ignore this email.`;
  await sendEmail({
    to: user.email,
    subject: reason === 'approved' ? `You're in! Sign in to ${config.appName}` : `Your ${config.appName} sign-in link`,
    text: `Hi ${user.firstName},\n\n${intro}\n\n${url}\n\n${expiry}`,
    html: layout(
      `<p>Hi ${esc(user.firstName)},</p><p>${esc(intro)}</p>${button(url, 'Sign in')}<p style="color:#667;font-size:13px">${esc(expiry)}</p>`,
    ),
  });
}

export async function sendAccessRequested(admin: User, requester: User): Promise<void> {
  const url = `${await getAppUrl()}/admin`;
  const who = `${requester.firstName} ${requester.lastName} (${requester.email})`;
  await sendEmail({
    to: admin.email,
    subject: `Access request: ${requester.firstName} ${requester.lastName}`,
    text: `Hi ${admin.firstName},\n\n${who} has requested access to ${config.appName}.\n\nApprove or reject them here: ${url}`,
    html: layout(
      `<p>Hi ${esc(admin.firstName)},</p><p><strong>${esc(who)}</strong> has requested access to ${esc(config.appName)}.</p>${button(url, 'Review request')}`,
    ),
  });
}
