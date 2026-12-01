# 🏈 Playoff Bracket

An invite-only NFL playoff bracket game for friends.

- **Passwordless login.** New people request access with their name and email, and admins get an email about it. Once an admin approves them, they get a magic sign-in link. After that they just enter their email to get a new link whenever their 30-day session runs out.
- **Bracket rules are enforced.** You can only pick winners of matchups that can actually happen. This includes NFL re-seeding: the #1 seed hosts the lowest remaining seed in the Divisional round. Changing an early pick automatically clears any later picks that depended on it. The server checks every bracket too.
- **Several brackets per person.** The admin sets the limit for each season.
- **Lock deadline.** After it passes, brackets can't be edited and everyone can see everyone else's picks.
- **Scoring and leaderboard.** Points per correct pick are set per round (default 1/2/4/8). The leaderboard shows the exact max possible score for each bracket, and closest Super Bowl total points breaks ties.
- **Admin area.** Approve/reject/revoke users, make admins, set seeds and the lock time, and enter results as games finish.
- **Settlements.** Admins record which bracket entries are settled (this happens outside the app). Entries are grouped by person, and each one can be settled on its own or all of a person's at once. Only admins see this. A settled entry can't be deleted by its owner.
- **Communications.** Admins email users from templates they can edit (*All users*, *All unsettled users*, *Standings update* to start). Each template has an audience, which can be adjusted by hand down to individual people. The subject and body can use per-person placeholders like `{firstName}` and `{unsettledBrackets}`. Live content can be added: top 3, top 10, the full leaderboard, playoff results so far, and the unsettled users list. Every send is logged.

## Architecture (AWS, pay-per-use)

```
Browser ──► CloudFront ─┬─ /*      ──► S3            (React app)
                        └─ /api/*  ──► Lambda URL    (Hono API, Node 22, arm64)
                                         ├─► DynamoDB (on-demand, single table)
                                         └─► SES      (magic links, admin alerts)
```

Everything is serverless and billed per request. For a group of friends this costs **well under $1/month**, and most of it is covered by the AWS free tier. There is no API Gateway, NAT, or database server running when nobody is using the app.

```
shared/    Bracket rules, scoring, and types, used by both the frontend and the API
backend/   Hono API (runs on Lambda in AWS and on Node locally)
frontend/  React + Vite app
infra/     AWS CDK stack
```

## Local development

Requires Node 22+.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Locally:
- Data goes in `backend/.data/dev-db.json`. Delete it to start fresh.
- **Emails are printed in the terminal** instead of sent, so copy the sign-in link from there.
- `admin@example.com` is an admin. Choose **Request access** with that email and you'll be signed in as admin right away. Change this in `backend/.env` (see `backend/.env.example`).

```bash
npm test          # bracket-rule tests + full API flow tests
npm run typecheck
```

> On Windows, run tests from a terminal whose path starts with an uppercase `C:\`. A lowercase `c:\` working directory makes vitest load twice and fail with `Cannot read properties of undefined (reading 'config')`.

## Deploying to AWS

### One-time setup

1. **AWS CLI credentials** for your account (`aws configure` or SSO).
2. **Verify your domain in SES** (SES console → *Identities* → *Create identity* → Domain). Use the same region you deploy to. Add the DKIM DNS records it gives you.
3. **Request SES production access** (SES console → *Account dashboard*). Until AWS approves it, SES is in the *sandbox* and can only send to addresses you've individually verified. That's fine for testing, but your friends won't get emails until it's approved, which usually takes about a day.
4. **Bootstrap CDK** once per account/region:
   ```bash
   npx -w infra cdk bootstrap
   ```
5. **Create your config:**
   ```bash
   cp infra/config.example.json infra/config.json
   ```
   | Field | Meaning |
   |---|---|
   | `region` | AWS region, e.g. `us-east-1` (must match your SES identity) |
   | `emailFrom` | Sender, e.g. `Playoff Bracket <brackets@yourdomain.com>`. Must be on your verified SES domain |
   | `adminEmails` | Your email (plus any co-admins). These are auto-approved as admins |
   | `domainName` | *Optional.* e.g. `bracket.yourdomain.com`. Leave empty to use the `*.cloudfront.net` URL |
   | `hostedZoneId` / `hostedZoneName` | *Optional.* If your domain's DNS is in Route 53, the stack creates the HTTPS certificate and DNS record for you (deploy to `us-east-1`) |
   | `certificateArn` | *Optional.* Alternative to Route 53: an ACM certificate in `us-east-1` for `domainName`. Then point a CNAME at the CloudFront domain yourself |

### Deploy

```bash
npm run deploy
```

This builds the frontend, bundles the API, and deploys the stack. The site URL is printed at the end as `PlayoffBracket.Url`. Re-run the same command to ship changes.

### First run

1. Open the URL, choose **Request access**, and enter your admin email. You'll get a sign-in link right away.
2. **Admin → Season & seeds:** create the season, pick the 14 seeded teams, and set the lock time (usually kickoff of the first Wild Card game).
3. Friends request access, you get an email for each, and you approve them in **Admin → Users**.
4. As games finish, enter winners in **Admin → Results**. The leaderboard updates immediately.
5. Record settled entries in **Admin → Settlements**, and email everyone from **Admin → Communications**.

## Notes

- **Sign-in tokens** are random 256-bit values, single use, and expire after 15 minutes. Tokens and session IDs are stored only as SHA-256 hashes. Sessions use an `HttpOnly; Secure; SameSite=Lax` cookie. Revoking a user takes effect on their next request.
- **The magic link opens a page with a "Sign in" button** instead of signing in on page load. Some email security scanners "click" links in advance, which would use up a single-use token before your friend ever sees it.
- **The DynamoDB table is retained** if you delete the stack, so brackets aren't lost by accident.
