import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import { BracketStack, type BracketConfig } from '../lib/stack';

const dir = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(dir, '../config.json');
if (!existsSync(configPath)) {
  throw new Error('Missing infra/config.json — copy infra/config.example.json and fill it in.');
}
const cfg = JSON.parse(readFileSync(configPath, 'utf8')) as BracketConfig;
if (!existsSync(path.join(dir, '../../frontend/dist/index.html'))) {
  throw new Error('Frontend not built — run `npm run build` from the repo root first (or use `npm run deploy`).');
}

const app = new cdk.App();
new BracketStack(app, cfg.stackName || 'PlayoffBracket', cfg, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: cfg.region || process.env.CDK_DEFAULT_REGION },
  description: 'Playoff bracket app (CloudFront + S3 + Lambda + DynamoDB + SES)',
});
