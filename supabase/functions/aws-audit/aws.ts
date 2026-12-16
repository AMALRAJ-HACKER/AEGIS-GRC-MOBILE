import { AssumeRoleCommand, AssumeRoleWithWebIdentityCommand, STSClient } from 'npm:@aws-sdk/client-sts@3.888.0';
import { IAMClient, GetAccountSummaryCommand, GenerateCredentialReportCommand, GetCredentialReportCommand } from 'npm:@aws-sdk/client-iam@3.888.0';
import { S3Client, ListBucketsCommand, GetPublicAccessBlockCommand, GetBucketEncryptionCommand } from 'npm:@aws-sdk/client-s3@3.888.0';
import { S3ControlClient, GetPublicAccessBlockCommand as AccountBlockCommand } from 'npm:@aws-sdk/client-s3-control@3.888.0';
import { CloudTrailClient, DescribeTrailsCommand, GetTrailStatusCommand } from 'npm:@aws-sdk/client-cloudtrail@3.888.0';
import { EC2Client, DescribeRegionsCommand, DescribeSecurityGroupsCommand, GetEbsEncryptionByDefaultCommand } from 'npm:@aws-sdk/client-ec2@3.888.0';
import { verifiedSession, roleAccount } from '../_shared/awsRole.ts';
import type { AwsRead } from '../_shared/awsAudit.ts';

const base = { region: 'us-east-1', maxAttempts: 1 };
function memoryOnly(c?: { AccessKeyId?: string; SecretAccessKey?: string; SessionToken?: string; Expiration?: Date }) {
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration || c.Expiration.getTime() <= Date.now()) {
    throw new Error('Temporary session unavailable');
  }
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken };
}

// A server-only OIDC workload identity bootstraps the vendor principal. Never
// use a customer's Supabase JWT, a caller-supplied endpoint or static AWS keys.
async function workload(principal: string, abortSignal: AbortSignal) {
  const endpoint = new URL(Deno.env.get('AEGIS_OIDC_TOKEN_URL') ?? '');
  const id = Deno.env.get('AEGIS_OIDC_CLIENT_ID');
  const secret = Deno.env.get('AEGIS_OIDC_CLIENT_SECRET');
  const audience = Deno.env.get('AEGIS_OIDC_AUDIENCE');
  if (endpoint.protocol !== 'https:' || !id || !secret || !audience) throw new Error('Workload identity unavailable');
  const response = await fetch(endpoint, {
    method: 'POST', signal: abortSignal, redirect: 'error',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret, audience }),
  });
  if (!response.ok) throw new Error('Workload identity unavailable');
  const { access_token } = await response.json();
  if (typeof access_token !== 'string' || access_token.split('.').length !== 3) throw new Error('Expected workload JWT');
  const sts = new STSClient(base);
  try {
    const result = await sts.send(new AssumeRoleWithWebIdentityCommand({
      RoleArn: principal, WebIdentityToken: access_token, RoleSessionName: 'aegis-workload', DurationSeconds: 900,
    }), { abortSignal });
    return memoryOnly(result.Credentials);
  } finally {
    sts.destroy();
  }
}

export async function assumeCustomer(principal: string, arn: string, externalId: string) {
  if (!roleAccount(arn) || roleAccount(arn) === roleAccount(principal)) throw new Error('Expected a cross-account role');
  const abortSignal = AbortSignal.timeout(20000);
  const sts = new STSClient({ ...base, credentials: await workload(principal, abortSignal) });
  try {
    const result = await verifiedSession(arn, externalId,
      input => sts.send(new AssumeRoleCommand(input), { abortSignal }));
    return memoryOnly(result.Credentials);
  } finally {
    sts.destroy();
  }
}

export function awsReader(credentials: ReturnType<typeof memoryOnly>, account: string) {
  // Clients and credentials are per invocation. Never share them across tenants.
  const config = { ...base, credentials };
  const iam = new IAMClient(config);
  const control = new S3ControlClient(config);
  const services = new Map<string, { s3: S3Client; ec2: EC2Client; trail: CloudTrailClient }>();
  const read: AwsRead = async ({ op, region, target, token }, abortSignal) => {
    const local = { ...config, region };
    if (!services.has(region)) services.set(region, {
      s3: new S3Client(local), ec2: new EC2Client(local), trail: new CloudTrailClient(local),
    });
    const { s3, ec2, trail } = services.get(region)!;
    const opts = { abortSignal };
    const bucket = { Bucket: target, ExpectedBucketOwner: account };
    switch (op) {
      case 'GetAccountSummary': return iam.send(new GetAccountSummaryCommand({}), opts);
      case 'GenerateCredentialReport': return iam.send(new GenerateCredentialReportCommand({}), opts);
      case 'GetCredentialReport': return iam.send(new GetCredentialReportCommand({}), opts);
      case 'ListBuckets': return s3.send(new ListBucketsCommand({ MaxBuckets: 500, ContinuationToken: token }), opts);
      case 'GetAccountPublicAccessBlock': return control.send(new AccountBlockCommand({ AccountId: account }), opts);
      case 'GetBucketPublicAccessBlock': return s3.send(new GetPublicAccessBlockCommand(bucket), opts);
      case 'GetBucketEncryption': return s3.send(new GetBucketEncryptionCommand(bucket), opts);
      case 'DescribeTrails': return trail.send(new DescribeTrailsCommand({ includeShadowTrails: true }), opts);
      case 'GetTrailStatus': return trail.send(new GetTrailStatusCommand({ Name: target }), opts);
      case 'DescribeRegions': return ec2.send(new DescribeRegionsCommand({ AllRegions: false }), opts);
      case 'DescribeSecurityGroups': return ec2.send(new DescribeSecurityGroupsCommand({ MaxResults: 500, NextToken: token }), opts);
      case 'GetEbsEncryptionByDefault': return ec2.send(new GetEbsEncryptionByDefaultCommand({}), opts);
    }
  };
  return {
    read,
    close() {
      iam.destroy();
      control.destroy();
      for (const { s3, ec2, trail } of services.values()) {
        s3.destroy(); ec2.destroy(); trail.destroy();
      }
    },
  };
}
