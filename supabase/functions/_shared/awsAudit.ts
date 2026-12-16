export const ROOT = 'aws-root-mfa';
export const USERS = 'aws-iam-users-mfa';
export const KEYS = 'aws-access-keys-age-90d';
export const PUBLIC = 'aws-s3-public-access-block';
export const TRAILS = 'aws-cloudtrail-enabled';
export const ENCRYPT = 'aws-ebs-s3-encryption';
export const SSH = 'aws-sg-ssh-open';
export const AWS_CHECKS = [ROOT, USERS, KEYS, PUBLIC, TRAILS, ENCRYPT, SSH] as const;
type CheckId = typeof AWS_CHECKS[number];
const applies: Record<string, readonly CheckId[]> = {
  AssumeRole: AWS_CHECKS, GetAccountSummary: [ROOT, USERS, KEYS],
  GenerateCredentialReport: [USERS, KEYS], GetCredentialReport: [USERS, KEYS],
  ListBuckets: [PUBLIC, ENCRYPT], GetAccountPublicAccessBlock: [PUBLIC],
  GetBucketPublicAccessBlock: [PUBLIC], GetBucketEncryption: [ENCRYPT],
  DescribeTrails: [TRAILS], GetTrailStatus: [TRAILS],
  DescribeRegions: [SSH, ENCRYPT], DescribeSecurityGroups: [SSH], GetEbsEncryptionByDefault: [ENCRYPT],
};
export type Operation = 'GetAccountSummary' | 'GenerateCredentialReport' | 'GetCredentialReport'
  | 'ListBuckets' | 'GetAccountPublicAccessBlock' | 'GetBucketPublicAccessBlock' | 'GetBucketEncryption'
  | 'DescribeTrails' | 'GetTrailStatus' | 'DescribeRegions' | 'DescribeSecurityGroups' | 'GetEbsEncryptionByDefault';
export interface Request {
  op: Operation;
  region: string;
  target?: string;
  token?: string;
}
export type AwsRead = (request: Request, signal: AbortSignal) => Promise<unknown>;
type Data = Record<string, unknown>;
export interface Observation {
  operation: Operation | 'AssumeRole';
  region: string;
  target?: string;
  captured_at: string;
  raw_payload: Data;
}
const home = 'us-east-1';
const record = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const validRegion = (v: unknown): v is string => typeof v === 'string' && /^[a-z]{2}-[a-z0-9-]+-\d+$/.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
export const appliesTo = (o: Observation) => applies[o.operation];

export function authFailure(): Observation[] {
  return [{ operation: 'AssumeRole', region: home, captured_at: new Date().toISOString(),
    raw_payload: { fetchError: 'Could not verify or assume the AWS role.' } }];
}

// SDK service bodies only. Omit transport metadata, tokens and credentials even on errors.
export function rawBody(value: unknown): Data {
  if (!record(value)) return { fetchError: 'Missing AWS response.' };
  return JSON.parse(JSON.stringify(value, (key, field) => {
    // NextToken and ContinuationToken are service cursors for paginated reads.
    const name = key.replace(/[_-]/g, '');
    if (/^(?:\$metadata|credentials|authorization|externalid|password|token|accesstoken|refreshtoken|secret|clientsecret|privatekey|apikey|(?:aws)?(?:accesskeyid|secretaccesskey|sessiontoken))$/i.test(name)) return undefined;
    if (field instanceof Uint8Array) {
      let binary = '';
      for (let i = 0; i < field.length; i += 8192) binary += String.fromCharCode(...field.subarray(i, i + 8192));
      return btoa(binary);
    }
    return field;
  }));
}

async function pool<T>(items: T[], run: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (next < items.length) await run(items[next++]);
  }));
}

export async function collectAws(read: AwsRead, options: {
  deadlineMs?: number; callMs?: number; pollMs?: number;
} = {}): Promise<Observation[]> {
  const deadline = Date.now() + (options.deadlineMs ?? 85000);
  const rows: Observation[] = [];
  async function call(op: Operation, region = home, target?: string, token?: string) {
    const controller = new AbortController();
    const ms = Math.min(options.callMs ?? 6500, deadline - Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    let body: Data;
    try {
      if (ms <= 0) throw new Error();
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error()); }, ms);
      });
      body = rawBody(await Promise.race([read({ op, region, target, token }, controller.signal), timeout]));
    } catch {
      body = { fetchError: ms <= 0 || controller.signal.aborted ? 'AWS request timed out.' : 'AWS request failed or access was denied.' };
    } finally {
      clearTimeout(timer);
    }
    rows.push({ operation: op, region, target, captured_at: new Date().toISOString(), raw_payload: body });
    return body;
  }
  async function pages(op: 'ListBuckets' | 'DescribeSecurityGroups', region: string) {
    const seen = new Set<string>();
    const entries: unknown[] = [];
    let token: string | undefined;
    do {
      const page = await call(op, region, undefined, token);
      const list = page[op === 'ListBuckets' ? 'Buckets' : 'SecurityGroups'];
      if (!Array.isArray(list)) break;
      entries.push(...list);
      const cursor = page[op === 'ListBuckets' ? 'ContinuationToken' : 'NextToken'];
      if (!text(cursor) || seen.has(cursor)) break;
      seen.add(cursor);
      token = cursor;
    } while (token);
    return entries;
  }
  async function report() {
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await call('GenerateCredentialReport');
      if (response.State === 'COMPLETE') return call('GetCredentialReport');
      if (!['STARTED', 'INPROGRESS'].includes(String(response.State)) || Date.now() >= deadline) break;
      await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 1500));
    }
  }
  async function buckets() {
    await pool(await pages('ListBuckets', home), async bucket => {
      if (!record(bucket) || !text(bucket.Name) || !validRegion(bucket.BucketRegion)) return;
      await call('GetBucketPublicAccessBlock', bucket.BucketRegion, bucket.Name);
      await call('GetBucketEncryption', bucket.BucketRegion, bucket.Name);
    });
  }
  async function regions() {
    const { Regions } = await call('DescribeRegions');
    if (!Array.isArray(Regions)) return;
    await pool(Regions, async entry => {
      if (!record(entry) || !validRegion(entry.RegionName)) return;
      await pages('DescribeSecurityGroups', entry.RegionName);
      await call('GetEbsEncryptionByDefault', entry.RegionName);
    });
  }
  async function trails() {
    const { trailList } = await call('DescribeTrails');
    if (!Array.isArray(trailList)) return;
    await pool(trailList, async trail => {
      if (record(trail) && validRegion(trail.HomeRegion) && text(trail.TrailARN)) {
        await call('GetTrailStatus', trail.HomeRegion, trail.TrailARN);
      }
    });
  }
  await Promise.all([call('GetAccountSummary'), report(), call('GetAccountPublicAccessBlock'), buckets(), regions(), trails()]);
  return rows;
}

function requireData(condition: unknown): asserts condition {
  if (!condition) throw new Error('Incomplete AWS data');
}
function objects(value: unknown): Data[] {
  requireData(Array.isArray(value) && value.every(record));
  return value;
}
function boolean(value: unknown): boolean {
  requireData(typeof value === 'boolean');
  return value;
}

// IAM names can contain commas. Reject truncated rows and malformed quotes.
function csvLine(line: string) {
  const cells: string[] = [];
  const field = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/gy;
  while (true) {
    const part = field.exec(line);
    requireData(part);
    cells.push(part[1] == null ? part[2] : part[1].replace(/""/g, '"'));
    if (field.lastIndex === line.length) {
      if (line.endsWith(',')) cells.push('');
      return cells;
    }
  }
}

function credentialRows(report: Data, count: unknown, now: number) {
  requireData(text(report.Content) && text(report.GeneratedTime));
  const generated = Date.parse(report.GeneratedTime);
  requireData(now >= generated && now - generated <= 4 * 3600000);
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(report.Content), c => c.charCodeAt(0)));
  const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
  const fields = csvLine(header);
  requireData(new Set(fields).size === fields.length && fields.includes('user'));
  const users = lines.map(line => {
    const cells = csvLine(line);
    requireData(cells.length === fields.length);
    return Object.fromEntries(fields.map((name, i) => [name, cells[i]])) as Record<string, string>;
  });
  requireData(users.length - 1 === count && users.some(u => u.user === '<root_account>'));
  requireData(users.every(u => text(u.user)) && new Set(users.map(u => u.user)).size === users.length);
  return users;
}

function blocksPublicAccess(data: Data) {
  const config = data.PublicAccessBlockConfiguration;
  requireData(record(config));
  return ['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets']
    .map(key => boolean(config[key])).every(Boolean);
}

function publicSsh(rule: Data) {
  const protocol = rule.IpProtocol;
  requireData(text(protocol) && (/^(-1|tcp|udp|icmp|icmpv6)$/.test(protocol) || /^\d{1,3}$/.test(protocol) && +protocol <= 255));
  const v4 = objects(rule.IpRanges ?? []).map(range => {
    requireData(text(range.CidrIp) && /^(?:\d{1,3}\.){3}\d{1,3}\/(?:[0-9]|[12]\d|3[0-2])$/.test(range.CidrIp));
    requireData(range.CidrIp.split('/')[0].split('.').every(octet => +octet <= 255));
    return range.CidrIp.endsWith('/0');
  });
  const v6 = objects(rule.Ipv6Ranges ?? []).map(range => {
    requireData(text(range.CidrIpv6) && /^[a-f0-9:]*:[a-f0-9:]+\/(?:[0-9]|[1-9]\d|1[01]\d|12[0-8])$/i.test(range.CidrIpv6));
    return range.CidrIpv6.endsWith('/0');
  });
  const pairs = objects(rule.UserIdGroupPairs ?? []);
  requireData(pairs.every(pair => text(pair.GroupId)));
  // Prefix lists need separate resolution. Do not infer a safe CIDR from an ID.
  requireData(!objects(rule.PrefixListIds ?? []).length && v4.length + v6.length + pairs.length > 0);
  const world = v4.includes(true) || v6.includes(true);
  if (protocol === '-1') return world;
  if (protocol !== 'tcp' && protocol !== '6') return false;
  const { FromPort, ToPort } = rule;
  requireData(typeof FromPort === 'number' && typeof ToPort === 'number' && Number.isInteger(FromPort)
    && Number.isInteger(ToPort) && FromPort >= 0 && FromPort <= ToPort && ToPort <= 65535);
  return world && FromPort <= 22 && ToPort >= 22;
}

type Decision = { result: 'unknown' | 'pass' | 'fail'; reason: string };
function decide(ok: boolean, yes: string, no: string): Decision {
  return ok ? { result: 'pass', reason: yes } : { result: 'fail', reason: no };
}

// Re-evaluate from the service responses. Validate *all* dependencies before
// returning a verdict, so a known failure cannot mask incomplete coverage.
export function evaluateAws(id: CheckId, input: unknown, now = new Date()): Decision {
  try {
    requireData(Array.isArray(input));
    const rows = (input as Observation[]).filter(row => appliesTo(row).includes(id));
    const error = rows.find(row => row.raw_payload.fetchError != null);
    if (error) return { result: 'unknown', reason: `${error.operation} failed in ${error.region}. Check access and retry.` };
    function one(op: Operation, region = home, target?: string) {
      const matches = rows.filter(r => r.operation === op && r.region === region && r.target === target);
      requireData(matches.length === 1);
      return matches[0].raw_payload;
    }
    function list(op: 'ListBuckets' | 'DescribeSecurityGroups', region: string) {
      const pages = rows.filter(r => r.operation === op && r.region === region);
      requireData(pages.length);
      return pages.flatMap((r, i) => {
        const cursor = r.raw_payload[op === 'ListBuckets' ? 'ContinuationToken' : 'NextToken'];
        requireData(i === pages.length - 1 ? cursor == null : text(cursor));
        return objects(r.raw_payload[op === 'ListBuckets' ? 'Buckets' : 'SecurityGroups']);
      });
    }
    if (id === ROOT || id === USERS || id === KEYS) {
      const summary = one('GetAccountSummary').SummaryMap;
      requireData(record(summary));
      if (id === ROOT) {
        requireData(summary.AccountMFAEnabled === 0 || summary.AccountMFAEnabled === 1);
        return decide(summary.AccountMFAEnabled === 1, 'Root MFA is enabled.', 'Root MFA is disabled.');
      }
      const states = rows.filter(row => row.operation === 'GenerateCredentialReport').map(row => row.raw_payload.State);
      requireData(states.at(-1) === 'COMPLETE');
      const users = credentialRows(one('GetCredentialReport'), summary.Users, now.getTime());
      if (id === USERS) {
        const consoleUsers = users.filter(u => u.user !== '<root_account>').filter(user => {
          requireData(['true', 'false'].includes(user.password_enabled));
          return user.password_enabled === 'true';
        });
        requireData(consoleUsers.length > 0);
        const enabled = consoleUsers.map(u => {
          requireData(['true', 'false'].includes(u.mfa_active));
          return u.mfa_active === 'true';
        });
        return decide(enabled.every(Boolean), 'All IAM console users have MFA.', 'At least one IAM console user lacks MFA.');
      }
      const ages = users.flatMap(user => [1, 2].flatMap(n => {
        const active = user[`access_key_${n}_active`];
        requireData(['true', 'false'].includes(active));
        if (active === 'false') return [];
        const rotated = user[`access_key_${n}_last_rotated`];
        requireData(/^\d{4}-\d\d-\d\dT/.test(rotated));
        const age = now.getTime() - Date.parse(rotated);
        requireData(Number.isFinite(age) && age >= 0);
        return [age];
      }));
      requireData(ages.length > 0);
      return decide(ages.every(age => age <= 90 * 86400000), 'All active keys are at most 90 days old.', 'An active key is older than 90 days.');
    }
    if (id === TRAILS) {
      const active = objects(one('DescribeTrails').trailList).map(trail => {
        requireData(validRegion(trail.HomeRegion) && text(trail.TrailARN));
        const logging = boolean(one('GetTrailStatus', trail.HomeRegion, trail.TrailARN).IsLogging);
        return boolean(trail.IsMultiRegionTrail) && logging;
      });
      return decide(active.some(Boolean), 'A multi-region trail is logging.', 'No multi-region trail is logging.');
    }
    const regions = () => {
      const enabled = objects(one('DescribeRegions').Regions).map(entry => {
        requireData(validRegion(entry.RegionName) && ['opt-in-not-required', 'opted-in'].includes(String(entry.OptInStatus)));
        return entry.RegionName;
      });
      requireData(enabled.length && new Set(enabled).size === enabled.length);
      return enabled;
    };
    if (id === SSH) {
      const groups = regions().flatMap(r => list('DescribeSecurityGroups', r));
      requireData(groups.length);
      const open = groups.flatMap(group => {
        requireData(text(group.GroupId));
        return objects(group.IpPermissions).map(publicSsh);
      });
      return decide(!open.some(Boolean), 'No group allows public SSH.', 'A group allows SSH from the public internet.');
    }
    const buckets = list('ListBuckets', home);
    requireData(buckets.length);
    const flags = buckets.map(bucket => {
      requireData(text(bucket.Name) && validRegion(bucket.BucketRegion));
      if (id === PUBLIC) return blocksPublicAccess(one('GetBucketPublicAccessBlock', bucket.BucketRegion, bucket.Name));
      const config = one('GetBucketEncryption', bucket.BucketRegion, bucket.Name).ServerSideEncryptionConfiguration;
      requireData(record(config));
      const rules = objects(config.Rules);
      requireData(rules.length);
      return rules.map(rule => {
        const encryption = rule.ApplyServerSideEncryptionByDefault;
        requireData(record(encryption) && ['AES256', 'aws:kms', 'aws:kms:dsse'].includes(String(encryption.SSEAlgorithm)));
        return true;
      }).every(Boolean);
    });
    if (id === PUBLIC) {
      flags.push(blocksPublicAccess(one('GetAccountPublicAccessBlock')));
      return decide(flags.every(Boolean), 'All four public access blocks are on for the account and every bucket.',
        'At least one account or bucket public access block is off.');
    }
    requireData(id === ENCRYPT);
    flags.push(...regions().map(region => boolean(one('GetEbsEncryptionByDefault', region).EbsEncryptionByDefault)));
    return decide(flags.every(Boolean), 'All regions enable default EBS encryption and all buckets use encryption.',
      'Default EBS encryption is off in at least one region.');
  } catch {
    return { result: 'unknown', reason: 'AWS returned incomplete, stale or unrecognized data, or there were no applicable resources.' };
  }
}

async function digest(body: Data) {
  const sorted = JSON.stringify(body, (_, value) => record(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sorted));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export async function prepareAudit(rows: Observation[], now = new Date()) {
  const decisions = AWS_CHECKS.map(id => ({ id, ...evaluateAws(id, rows, now) }));
  const responses = await Promise.all(rows.map(async row => ({
    id: crypto.randomUUID(), title: ['AWS', row.operation, row.region, row.target].filter(Boolean).join(' · '),
    checks: appliesTo(row), captured_at: row.captured_at,
    raw_payload: row.raw_payload, sha256_hash: await digest(row.raw_payload),
  })));
  const index = {
    responses: responses.map(({ raw_payload: _body, ...entry }) => entry),
    ...(rows.some(row => row.operation === 'AssumeRole') ? { fetchError: 'AWS role verification failed.' } : {}),
  };
  const scan = {
    id: crypto.randomUUID(), title: 'AWS account checks', captured_at: now.toISOString(),
    checks: AWS_CHECKS, raw_payload: index, sha256_hash: await digest(index),
  };
  return { scanId: scan.id, captures: [scan, ...responses], decisions };
}
