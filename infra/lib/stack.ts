import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as eventTargets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface BracketConfig {
  stackName: string;
  region: string;
  appName: string;
  /** e.g. "Playoff Bracket <brackets@example.com>" — the domain must be verified in SES. */
  emailFrom: string;
  /** Always-admin emails. They are auto-approved the first time they request access. */
  adminEmails: string[];
  /** Optional custom domain, e.g. "bracket.example.com". */
  domainName?: string;
  /** Route 53 hosted zone for the custom domain (creates DNS records + certificate automatically). */
  hostedZoneId?: string;
  hostedZoneName?: string;
  /** Existing us-east-1 ACM certificate for the custom domain (if not using Route 53). */
  certificateArn?: string;
}

/**
 * Everything runs on pay-per-use services, so a friends-sized league costs ~nothing:
 *
 *   Browser ──► CloudFront ─┬─ /*      ──► S3 (React app)
 *                           └─ /api/*  ──► Lambda Function URL (Hono API) ──► DynamoDB
 *                                                                        └──► SES (email)
 */
export class BracketStack extends cdk.Stack {
  constructor(scope: Construct, id: string, cfg: BracketConfig, props?: cdk.StackProps) {
    super(scope, id, props);

    // ------------------------------------------------------------ data
    const table = new dynamodb.Table(this, 'Table', {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      // Keep everyone's brackets even if the stack is deleted.
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ------------------------------------------------------------ API
    const appUrlParamName = `/${this.stackName}/app-url`;
    const customUrl = cfg.domainName ? `https://${cfg.domainName}` : undefined;

    const api = new NodejsFunction(this, 'Api', {
      entry: path.join(repoRoot, 'backend/src/lambda.ts'),
      handler: 'handler',
      projectRoot: repoRoot,
      depsLockFilePath: path.join(repoRoot, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      // Room to send a communication to the whole group (CloudFront waits up to 30s for the origin).
      timeout: cdk.Duration.seconds(28),
      bundling: {
        format: OutputFormat.CJS,
        minify: true,
        sourceMap: true,
        externalModules: [], // bundle the AWS SDK too, so versions match what we tested
      },
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        TABLE_NAME: table.tableName,
        EMAIL_MODE: 'ses',
        EMAIL_FROM: cfg.emailFrom,
        ADMIN_EMAILS: cfg.adminEmails.join(','),
        APP_NAME: cfg.appName,
        // The CloudFront URL isn't known until after the function exists, so it's read from SSM at runtime.
        ...(customUrl ? { APP_URL: customUrl } : { APP_URL_PARAM: appUrlParamName }),
      },
      logGroup: new logs.LogGroup(this, 'ApiLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });
    table.grantReadWriteData(api);

    api.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail', 'ses:SendRawEmail'],
        resources: ['*'],
        conditions: { StringLike: { 'ses:FromAddress': extractAddress(cfg.emailFrom) } },
      }),
    );
    api.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        // Built from the literal name to avoid a dependency cycle (param -> distribution -> function).
        resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: appUrlParamName.slice(1) })],
      }),
    );

    const apiUrl = api.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });

    // ESPN auto-sync. Runs every 15 minutes but does nothing (one DynamoDB read) unless an admin
    // has switched auto-sync on for the active season, so it costs effectively nothing.
    new events.Rule(this, 'EspnSyncSchedule', {
      description: 'Pull playoff results from ESPN when auto-sync is enabled',
      schedule: events.Schedule.rate(cdk.Duration.minutes(15)),
      targets: [new eventTargets.LambdaFunction(api, { retryAttempts: 0 })],
    });

    // ------------------------------------------------------------ static site
    const site = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Single-page app: any path without a file extension serves index.html.
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var req = event.request;
  if (req.uri.indexOf('.') === -1) req.uri = '/index.html';
  return req;
}`),
    });

    // ------------------------------------------------------------ custom domain (optional)
    let certificate: acm.ICertificate | undefined;
    let zone: route53.IHostedZone | undefined;
    if (cfg.domainName) {
      if (cfg.hostedZoneId && cfg.hostedZoneName) {
        zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
          hostedZoneId: cfg.hostedZoneId,
          zoneName: cfg.hostedZoneName,
        });
      }
      if (cfg.certificateArn) {
        certificate = acm.Certificate.fromCertificateArn(this, 'Cert', cfg.certificateArn);
      } else if (zone) {
        if (this.region !== 'us-east-1') {
          throw new Error('CloudFront certificates must be in us-east-1. Deploy to us-east-1 or provide certificateArn.');
        }
        certificate = new acm.Certificate(this, 'Cert', {
          domainName: cfg.domainName,
          validation: acm.CertificateValidation.fromDns(zone),
        });
      } else {
        throw new Error('domainName requires either certificateArn or hostedZoneId + hostedZoneName');
      }
    }

    const distribution = new cloudfront.Distribution(this, 'Cdn', {
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      domainNames: cfg.domainName ? [cfg.domainName] : undefined,
      certificate,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(site),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [{ function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.FunctionUrlOrigin(apiUrl),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
    });

    if (zone && cfg.domainName) {
      const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
      new route53.ARecord(this, 'AliasA', { zone, recordName: cfg.domainName, target });
      new route53.AaaaRecord(this, 'AliasAAAA', { zone, recordName: cfg.domainName, target });
    }

    const appUrl = customUrl ?? `https://${distribution.distributionDomainName}`;
    new ssm.StringParameter(this, 'AppUrlParam', { parameterName: appUrlParamName, stringValue: appUrl });

    new s3deploy.BucketDeployment(this, 'DeploySite', {
      sources: [s3deploy.Source.asset(path.join(repoRoot, 'frontend/dist'))],
      destinationBucket: site,
      distribution,
      distributionPaths: ['/*'],
    });

    new cdk.CfnOutput(this, 'Url', { value: appUrl });
    new cdk.CfnOutput(this, 'CloudFrontDomain', { value: distribution.distributionDomainName });
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
  }
}

/** "Name <a@b.com>" -> "a@b.com" */
function extractAddress(from: string): string {
  return (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
}
