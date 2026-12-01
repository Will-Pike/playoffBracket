import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { AUDIENCES, CONTENT_BLOCKS, type CommsOverview } from '@bracket/shared';
import type { Env } from '../auth';
import {
  loadContext,
  newId,
  publicRecipient,
  renderBlocks,
  renderEmail,
  sendToAll,
  templatesWithDefaults,
} from '../comms';
import { deleteTemplate, getTemplate, listCommunications, logCommunication, normalizeEmail, saveTemplate } from '../repo';
import { body } from '../validate';

/** Mounted under /admin, so every route here already requires a signed-in admin. */
export const commsRoutes = new Hono<Env>();

const message = z.object({
  subject: z.string().trim().min(1, 'Add a subject').max(150),
  body: z.string().max(10_000),
  blocks: z.array(z.enum(CONTENT_BLOCKS)).max(CONTENT_BLOCKS.length).transform((b) => [...new Set(b)]),
});

const template = message.extend({
  name: z.string().trim().min(1, 'Give the template a name').max(60),
  audience: z.enum(AUDIENCES),
});

commsRoutes.get('/', async (c) => {
  const [templates, ctx, history] = await Promise.all([templatesWithDefaults(), loadContext(), listCommunications()]);
  const res: CommsOverview = {
    seasonName: ctx.season?.name ?? null,
    templates,
    recipients: ctx.recipients.map(publicRecipient),
    history,
  };
  return c.json(res);
});

commsRoutes.post('/templates', async (c) => {
  const input = await body(c, template);
  return c.json({ template: await saveTemplate({ id: newId(), ...input }) }, 201);
});

commsRoutes.put('/templates/:id', async (c) => {
  const existing = await getTemplate(c.req.param('id'));
  if (!existing) throw new HTTPException(404, { message: 'Template not found' });
  const input = await body(c, template);
  return c.json({ template: await saveTemplate({ id: existing.id, ...input }) });
});

commsRoutes.delete('/templates/:id', async (c) => {
  if (!(await deleteTemplate(c.req.param('id')))) throw new HTTPException(404, { message: 'Template not found' });
  return c.json({ ok: true });
});

/** Renders the message as one recipient would get it (the admin themself if none is given). */
commsRoutes.post('/preview', async (c) => {
  const input = await body(c, message.extend({ email: z.string().optional() }));
  const ctx = await loadContext();
  const email = normalizeEmail(input.email || c.get('user').email);
  const r = ctx.recipients.find((x) => x.email === email);
  if (!r) throw new HTTPException(400, { message: 'Pick an approved user to preview as' });
  const rendered = await renderEmail(input, r, renderBlocks(input.blocks, ctx));
  return c.json(rendered);
});

commsRoutes.post('/send', async (c) => {
  const input = await body(
    c,
    message.extend({ recipients: z.array(z.string()).min(1, 'Choose at least one recipient').max(1000) }),
  );
  const ctx = await loadContext();
  const byEmail = new Map(ctx.recipients.map((r) => [r.email, r]));
  const emails = [...new Set(input.recipients.map(normalizeEmail))];
  const unknown = emails.filter((e) => !byEmail.has(e));
  if (unknown.length) throw new HTTPException(400, { message: `Not an approved user: ${unknown.join(', ')}` });

  const recipients = emails.map((e) => byEmail.get(e)!);
  const failed = await sendToAll(input, recipients, ctx);
  const admin = c.get('user');
  await logCommunication({
    id: newId(),
    sentAt: new Date().toISOString(),
    sentBy: `${admin.firstName} ${admin.lastName}`,
    subject: input.subject,
    blocks: input.blocks,
    recipients: emails,
    failed,
  });
  return c.json({ sent: emails.length - failed.length, failed });
});
