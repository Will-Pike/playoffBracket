import {
  CONTENT_BLOCKS,
  GAMES,
  ROUND_NAMES,
  ROUNDS,
  resolveBracket,
  seedOf,
  type CommsMessage,
  type CommsRecipient,
  type CommsTemplate,
  type ContentBlock,
  type LeaderboardEntry,
  type Placeholder,
  type Season,
  type TeamId,
} from '@bracket/shared';
import { randomUUID } from 'node:crypto';
import { config, getAppUrl } from './config';
import { button, esc, layout, sendEmail, type Email } from './email';
import { buildLeaderboard } from './leaderboard';
import {
  claimTemplateSeeding,
  getActiveSeason,
  listBrackets,
  listSettlements,
  listTemplates,
  listUsers,
  saveTemplate,
} from './repo';

/** A recipient plus the server-only details used to fill in placeholders. */
export interface Recipient extends CommsRecipient {
  unsettledBrackets: string[];
}

/** Everything needed to render content blocks; loaded once per preview or send. */
export interface CommsContext {
  season: Season | null;
  recipients: Recipient[];
  leaderboard: LeaderboardEntry[];
}

export async function loadContext(): Promise<CommsContext> {
  const [season, users] = await Promise.all([getActiveSeason(), listUsers()]);
  const [brackets, settled] = season
    ? await Promise.all([listBrackets(season.year), listSettlements(season.year)])
    : [[], new Map()];

  const recipients: Recipient[] = users
    .filter((u) => u.status === 'approved')
    .map((u) => {
      const mine = brackets.filter((b) => b.ownerEmail === u.email);
      const open = mine.filter((b) => !settled.has(b.id));
      return {
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        bracketCount: mine.length,
        unsettledCount: open.length,
        unsettledBrackets: open.map((b) => b.name),
      };
    })
    .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));

  return { season, recipients, leaderboard: season ? buildLeaderboard(season, brackets, null) : [] };
}

export const publicRecipient = ({ unsettledBrackets, ...r }: Recipient): CommsRecipient => r;

// ---------------------------------------------------------------- default templates

const DEFAULT_TEMPLATES: Array<Omit<CommsTemplate, 'updatedAt'>> = [
  {
    id: 'all-users',
    name: 'All users',
    audience: 'all',
    subject: `${config.appName} update`,
    body: 'Hi {firstName},\n\n',
    blocks: [],
  },
  {
    id: 'all-unsettled',
    name: 'All unsettled users',
    audience: 'unsettled',
    subject: 'A quick reminder about your bracket entries',
    body:
      'Hi {firstName},\n\n' +
      'Just a friendly reminder: our records show these entries as not settled yet: {unsettledBrackets}.\n\n' +
      "If you've already taken care of this, thank you! We'll update our records soon, and you can ignore this message.",
    blocks: [],
  },
  {
    id: 'standings',
    name: 'Standings update',
    audience: 'all',
    subject: 'Leaderboard update',
    body: "Hi {firstName},\n\nHere's where things stand.",
    blocks: ['top10', 'results'],
  },
];

/** Templates, adding the defaults the very first time (after that admins may edit or delete them freely). */
export async function templatesWithDefaults(): Promise<CommsTemplate[]> {
  if (await claimTemplateSeeding()) {
    for (const t of DEFAULT_TEMPLATES) await saveTemplate(t);
  }
  const order = (t: CommsTemplate) => {
    const i = DEFAULT_TEMPLATES.findIndex((d) => d.id === t.id);
    return i === -1 ? DEFAULT_TEMPLATES.length : i;
  };
  return (await listTemplates()).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- rendering

interface Rendered {
  html: string;
  text: string;
}

const h3 = (title: string) => `<h3 style="font-size:15px;color:#13294b;margin:24px 0 8px">${esc(title)}</h3>`;
const TH = 'text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#667085;padding:6px 8px;border-bottom:1px solid #dde2ea';
const TD = 'padding:6px 8px;border-bottom:1px solid #eef1f6;font-size:14px';
const muted = (s: string) => `<p style="color:#667085;font-size:14px">${esc(s)}</p>`;

function leaderboardBlock(title: string, entries: LeaderboardEntry[]): Rendered {
  if (entries.length === 0) {
    return { html: h3(title) + muted('No brackets yet.'), text: `${title.toUpperCase()}\nNo brackets yet.` };
  }
  const rows = entries
    .map(
      (e) =>
        `<tr><td style="${TD}">${e.rank}</td><td style="${TD}">${esc(e.name)}</td><td style="${TD}">${esc(e.ownerName)}</td>` +
        `<td style="${TD};text-align:right;font-weight:700">${e.points}</td><td style="${TD};text-align:right;color:#667085">${e.maxPossible}</td></tr>`,
    )
    .join('');
  const html =
    h3(title) +
    `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${TH}">#</th><th style="${TH}">Bracket</th>` +
    `<th style="${TH}">Player</th><th style="${TH};text-align:right">Pts</th><th style="${TH};text-align:right">Max</th></tr></thead>` +
    `<tbody>${rows}</tbody></table>`;
  const text = [
    title.toUpperCase(),
    ...entries.map((e) => `${e.rank}. ${e.name} (${e.ownerName}): ${e.points} pts, max ${e.maxPossible}`),
  ].join('\n');
  return { html, text };
}

function resultsBlock(season: Season | null): Rendered {
  const title = 'Playoff results so far';
  const decided = season ? GAMES.filter((g) => season.results[g.id]) : [];
  if (!season || decided.length === 0) {
    return { html: h3(title) + muted('No games have been decided yet.'), text: `${title.toUpperCase()}\nNo games have been decided yet.` };
  }
  const { matchups } = resolveBracket(season.results);
  const team = (id: TeamId | null) => (id ? `${season.teams[id]?.name ?? id} (${seedOf(id)})` : 'TBD');

  const html: string[] = [h3(title)];
  const text: string[] = [title.toUpperCase()];
  for (const round of ROUNDS) {
    const games = decided.filter((g) => g.round === round);
    if (!games.length) continue;
    const lines = games.map((g) => {
      const m = matchups[g.id];
      const winner = season.results[g.id]!;
      const loser = m.top === winner ? m.bottom : m.top;
      return { winner: team(winner), loser: team(loser) };
    });
    html.push(
      `<p style="margin:12px 0 4px;font-weight:700;font-size:13px">${esc(ROUND_NAMES[round])}</p>` +
        lines.map((l) => `<div style="font-size:14px;padding:2px 0"><strong>${esc(l.winner)}</strong> beat ${esc(l.loser)}</div>`).join(''),
    );
    text.push(`${ROUND_NAMES[round]}:`, ...lines.map((l) => `  ${l.winner} beat ${l.loser}`));
  }
  if (season.sbTotalPoints !== null) {
    html.push(`<p style="font-size:14px;margin-top:8px">Super Bowl total points: <strong>${season.sbTotalPoints}</strong></p>`);
    text.push(`Super Bowl total points: ${season.sbTotalPoints}`);
  }
  return { html: html.join(''), text: text.join('\n') };
}

function unsettledBlock(ctx: CommsContext): Rendered {
  const title = 'Entries not settled yet';
  const people = ctx.recipients.filter((r) => r.unsettledCount > 0);
  if (people.length === 0) {
    return { html: h3(title) + muted('Everyone is settled. Thank you!'), text: `${title.toUpperCase()}\nEveryone is settled. Thank you!` };
  }
  const label = (r: Recipient) => `${r.firstName} ${r.lastName}: ${r.unsettledCount} ${r.unsettledCount === 1 ? 'entry' : 'entries'}`;
  return {
    html: h3(title) + `<ul style="margin:0;padding-left:20px;font-size:14px">${people.map((r) => `<li>${esc(label(r))}</li>`).join('')}</ul>`,
    text: [title.toUpperCase(), ...people.map((r) => `- ${label(r)}`)].join('\n'),
  };
}

/** The shared (not per-recipient) part of a message: its content blocks. */
export function renderBlocks(blocks: ContentBlock[], ctx: CommsContext): Rendered {
  const parts = CONTENT_BLOCKS.filter((b) => blocks.includes(b)).map((b): Rendered => {
    switch (b) {
      case 'top3':
        return leaderboardBlock('Top 3', ctx.leaderboard.filter((e) => e.rank <= 3));
      case 'top10':
        return leaderboardBlock('Top 10', ctx.leaderboard.filter((e) => e.rank <= 10));
      case 'leaderboard':
        return leaderboardBlock('Leaderboard', ctx.leaderboard);
      case 'results':
        return resultsBlock(ctx.season);
      case 'unsettled':
        return unsettledBlock(ctx);
    }
  });
  return { html: parts.map((p) => p.html).join(''), text: parts.map((p) => p.text).join('\n\n') };
}

export function fillPlaceholders(template: string, r: Recipient): string {
  const values: Record<Placeholder, string> = {
    firstName: r.firstName,
    lastName: r.lastName,
    bracketCount: String(r.bracketCount),
    unsettledCount: String(r.unsettledCount),
    unsettledBrackets: r.unsettledBrackets.join(', ') || 'none',
  };
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in values ? values[key as Placeholder] : m));
}

/** Plain text body -> HTML paragraphs (blank line = new paragraph, single newline = line break). */
function paragraphs(text: string): string {
  return text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p style="font-size:15px;line-height:1.5">${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export async function renderEmail(msg: CommsMessage, r: Recipient, blocks: Rendered): Promise<Email> {
  const url = await getAppUrl();
  const body = fillPlaceholders(msg.body, r);
  return {
    to: r.email,
    subject: fillPlaceholders(msg.subject, r),
    text: [body.trim(), blocks.text, `${config.appName}: ${url}`].filter(Boolean).join('\n\n'),
    html: layout(paragraphs(body) + blocks.html + button(url, `Open ${config.appName}`), 600),
  };
}

/** Sends one email per recipient, a few at a time. Returns the addresses that failed. */
export async function sendToAll(msg: CommsMessage, recipients: Recipient[], ctx: CommsContext): Promise<string[]> {
  const blocks = renderBlocks(msg.blocks, ctx);
  const failed: string[] = [];
  const queue = [...recipients];
  const worker = async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      try {
        await sendEmail(await renderEmail(msg, r, blocks));
      } catch (err) {
        console.error(`Failed to email ${r.email}`, err);
        failed.push(r.email);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return failed;
}

export const newId = () => randomUUID();
