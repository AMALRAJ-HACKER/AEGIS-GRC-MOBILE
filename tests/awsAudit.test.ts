import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AWS_CHECKS, authFailure, collectAws, evaluateAws, prepareAudit, rawBody,
  type AwsRead, type Observation, type Request,
} from '../supabase/functions/_shared/awsAudit';
import { AWS_ACTIONS, roleAccount, roleTemplate, verifiedSession } from '../supabase/functions/_shared/awsRole';
import { evaluateCheckById, hashPayload } from '../src/lib/checkEngine';

const now = new Date('2026-12-11T12:00:00Z');
const east = 'us-east-1';
const west = 'us-west-2';
const group = { GroupId: 'sg-test', IpPermissions: [] };
const flags = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true };
function report(pass: boolean) {
  const csv = [
    'user,password_enabled,mfa_active,access_key_1_active,access_key_1_last_rotated,access_key_2_active,access_key_2_last_rotated',
    '<root_account>,not_supported,true,false,N/A,false,N/A',
    `"test,user",true,${pass},false,N/A,true,${pass ? '2026-12-01' : '2026-01-01'}T00:00:00+00:00`,
  ].join('\r\n');
  return { Content: new TextEncoder().encode(csv), GeneratedTime: now };
}

function mock({ op, region, token }: Request, pass = true): unknown {
  switch (op) {
    case 'GetAccountSummary': return { SummaryMap: { AccountMFAEnabled: Number(pass), Users: 1 } };
    case 'GenerateCredentialReport': return { State: 'COMPLETE' };
    case 'GetCredentialReport': return report(pass);
    case 'DescribeRegions': return { Regions: [
      { RegionName: east, OptInStatus: 'opt-in-not-required' }, { RegionName: west, OptInStatus: 'opted-in' },
    ] };
    case 'ListBuckets': return token
      ? { Buckets: [{ Name: 'second', BucketRegion: west }] }
      : { Buckets: [{ Name: 'first', BucketRegion: east }], ContinuationToken: 'page2' };
    case 'GetAccountPublicAccessBlock': return { PublicAccessBlockConfiguration: { ...flags, BlockPublicAcls: pass } };
    case 'GetBucketPublicAccessBlock': return { PublicAccessBlockConfiguration: flags };
    case 'GetBucketEncryption': return { ServerSideEncryptionConfiguration: { Rules: [
      { ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
    ] } };
    case 'DescribeTrails': return { trailList: [{ IsMultiRegionTrail: true, HomeRegion: west, TrailARN: 'test-trail' }] };
    case 'GetTrailStatus': return { IsLogging: pass };
    case 'GetEbsEncryptionByDefault': return { EbsEncryptionByDefault: pass || region === east };
    case 'DescribeSecurityGroups':
      if (region === east) return { SecurityGroups: [group] };
      if (!token) return { SecurityGroups: [group], NextToken: 'more' };
      return { SecurityGroups: [{ GroupId: 'sg-test-west', IpPermissions: pass ? [] : [
        { IpProtocol: 'tcp', FromPort: 20, ToPort: 25, Ipv6Ranges: [{ CidrIpv6: '::/0' }] },
      ] }] };
  }
}

const all = (pass: boolean) => collectAws(async request => mock(request, pass));
for (const id of AWS_CHECKS) {
  test(`${id} v2 evaluates complete AWS responses and fails closed on missing or denied data`, async () => {
    for (const pass of [true, false]) {
      const rows = await all(pass);
      const result = evaluateCheckById(id, rows, now);
      assert.equal(result.ruleVersion, 2);
      assert.equal(result.result, pass ? 'pass' : 'fail', result.reason);
      assert.equal(evaluateAws(id, [...rows, ...authFailure()], now).result, 'unknown');
    }
    for (const invalid of [null, [], {}, { iam: { accountSummary: { AccountMFAEnabled: 1 } } }]) {
      assert.equal(evaluateAws(id, invalid, now).result, 'unknown');
    }
  });
}

test('all pages, all enabled regions, both bucket regions and the trail home region are queried', async () => {
  const calls: Request[] = [];
  const rows = await collectAws(async request => {
    calls.push(request);
    if (request.op === 'GenerateCredentialReport' && calls.filter(c => c.op === request.op).length === 1) return { State: 'INPROGRESS' };
    return mock(request);
  }, { pollMs: 0 });
  assert.equal(rows.length, calls.length);
  assert.equal(calls.filter(c => c.op === 'GenerateCredentialReport').length, 2);
  assert.deepEqual(calls.filter(c => c.op === 'GetBucketPublicAccessBlock').map(c => [c.region, c.target]), [[east, 'first'], [west, 'second']]);
  assert.deepEqual(calls.filter(c => c.op === 'GetEbsEncryptionByDefault').map(c => c.region).sort(), [east, west]);
  assert.ok(calls.some(c => c.op === 'DescribeSecurityGroups' && c.region === west && c.token === 'more'));
  assert.ok(calls.some(c => c.op === 'GetTrailStatus' && c.region === west && c.target === 'test-trail'));
  const audit = await prepareAudit(rows, now);
  assert.ok(audit.decisions.every(d => d.result === 'pass'));
  assert.equal(audit.captures.length, calls.length + 1);
  assert.equal(new Set(audit.captures.map(c => c.id)).size, audit.captures.length);
  for (const c of audit.captures) {
    assert.equal(c.sha256_hash, hashPayload(c.raw_payload));
    assert.ok(c.checks.length);
  }
  const failed = await prepareAudit(authFailure(), now);
  assert.ok(failed.decisions.every(d => d.result === 'unknown'));
});

test('timeouts and denied reads override partial successes or failures without leaking exceptions', async () => {
  const read: AwsRead = async req => {
    if (req.op === 'DescribeSecurityGroups' && req.token) throw new Error('private diagnostics');
    if (req.op === 'GetBucketPublicAccessBlock' && req.target === 'second') return new Promise(() => {});
    return mock(req, false);
  };
  const rows = await collectAws(read, { callMs: 10 });
  assert.ok(!JSON.stringify(rows).includes('private diagnostics'));
  assert.equal(evaluateAws('aws-sg-ssh-open', rows, now).result, 'unknown');
  assert.equal(evaluateAws('aws-s3-public-access-block', rows, now).result, 'unknown');
  assert.equal(evaluateAws('aws-root-mfa', rows, now).result, 'fail');
  assert.equal(evaluateAws('aws-ebs-s3-encryption', rows, now).result, 'fail');
  assert.deepEqual(rawBody({ Credentials: {}, AccessKeyId: null, SecretAccessKey: null, SessionToken: null, $metadata: {}, safe: 1 }), { safe: 1 });
});

test('truncation, malformed inputs, stale reports, absent policies and missing region data stay unknown', async () => {
  const rows = await all(true);
  const without = (op: Observation['operation'], region?: string) => rows.filter(r => r.operation !== op || (region && r.region !== region));
  const replace = (op: Observation['operation'], body: Record<string, unknown>) => rows.map(r => r.operation === op ? { ...r, raw_payload: body } : r);
  assert.equal(evaluateAws('aws-ebs-s3-encryption', without('GetEbsEncryptionByDefault', west), now).result, 'unknown');
  assert.equal(evaluateAws('aws-sg-ssh-open', without('DescribeRegions'), now).result, 'unknown');
  assert.equal(evaluateAws('aws-sg-ssh-open', rows.filter(r => r.operation !== 'DescribeSecurityGroups' || r.raw_payload.NextToken || r.region === east), now).result, 'unknown');
  assert.equal(evaluateAws('aws-iam-users-mfa', rows, new Date(now.getTime() + 5 * 3600000)).result, 'unknown');
  assert.equal(evaluateAws('aws-access-keys-age-90d', replace('GetCredentialReport', { Content: btoa('user\nuser'), GeneratedTime: now.toISOString() }), now).result, 'unknown');
  assert.equal(evaluateAws('aws-s3-public-access-block', replace('GetBucketPublicAccessBlock', { PublicAccessBlockConfiguration: { BlockPublicAcls: true } }), now).result, 'unknown');
  assert.equal(evaluateAws('aws-cloudtrail-enabled', without('GetTrailStatus'), now).result, 'unknown');
  assert.equal(evaluateAws('aws-cloudtrail-enabled', replace('DescribeTrails', { trailList: [] }), now).result, 'fail');
  assert.equal(evaluateAws('aws-iam-users-mfa', await collectAws(async req => req.op === 'GenerateCredentialReport' ? { State: 'STARTED' } : mock(req), { pollMs: 0 }), now).result, 'unknown');
});

test('trust and session policy bind one principal and ExternalId, rejecting roles with weak conditions', async () => {
  const principal = 'arn:aws:iam::111111111111:role/AuditService';
  const customer = 'arn:aws:iam::222222222222:role/path/Audit';
  const id = crypto.randomUUID();
  const template = JSON.parse(roleTemplate(principal, id));
  const trust = template.Resources.AuditRole.Properties.AssumeRolePolicyDocument.Statement[0];
  assert.equal(trust.Principal.AWS, principal);
  assert.equal(trust.Condition.StringEquals['sts:ExternalId'], id);
  assert.deepEqual(template.Resources.AuditBoundary.Properties.PolicyDocument.Statement[0].Action, AWS_ACTIONS);
  assert.equal(roleAccount(customer), '222222222222');
  assert.equal(roleAccount('arn:aws:iam::222222222222:root'), undefined);
  assert.equal(roleAccount(customer + '*'), undefined);
  const attempts: Array<string | undefined> = [];
  const accepted = await verifiedSession(customer, id, async input => {
    attempts.push(input.ExternalId);
    assert.equal(input.DurationSeconds, 900);
    assert.deepEqual(JSON.parse(input.Policy).Statement[0].Action, AWS_ACTIONS);
    if (input.ExternalId !== id) throw Object.assign(new Error(), { name: 'AccessDenied' });
    return true;
  });
  assert.equal(accepted, true);
  assert.equal(attempts.length, 3);
  assert.equal(attempts[0], undefined);
  assert.notEqual(attempts[1], id);
  await assert.rejects(verifiedSession(customer, id, async () => true), /Unsafe/);
  await assert.rejects(verifiedSession(customer, id, async () => { throw new Error(); }), /unavailable/);
});
