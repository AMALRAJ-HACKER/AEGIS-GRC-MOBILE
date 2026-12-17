import { getCheckById } from './registry';
import type { CheckResultState } from './types';

export function isAutomatedEvidence(item?: { source?: string; raw_payload?: unknown }): boolean {
  return item?.raw_payload != null || (!!item?.source && item.source !== 'manual');
}

export function hasFetchError(payload: unknown): boolean {
  return !!payload && typeof payload === 'object' && 'fetchError' in payload && payload.fetchError != null;
}

export function checkSource(source?: string | null): string {
  if (source === 'github') return 'Live GitHub API';
  if (source === 'aws_live') return 'Live AWS API';
  if (source === 'aws_snapshot') return 'Pasted snapshot';
  if (source === 'github_security') return 'Live GitHub API';
  if (source === 'domain') return 'Live DNS & HTTPS scan';
  if (source === 'policy') return 'AEGIS policy library';
  return 'Source unavailable';
}

export function checkMetadata(source?: string | null, evaluatedAt?: string | null): string {
  const date = evaluatedAt ? new Date(evaluatedAt) : null;
  const time = date && Number.isFinite(date.getTime()) ? date.toLocaleString() : evaluatedAt ? 'unavailable' : 'never';
  return `${checkSource(source)} · Last checked ${time}`;
}

// Neutral questions keep the rule title from sounding like a positive finding.
const checkQuestions: Record<string, string> = {
  'gh-branch-protection': 'Is the default branch protected?',
  'gh-pr-approvals': 'Does merging a pull request require approval?',
  'gh-org-2fa': 'Must all GitHub organization members use two-factor authentication?',
  'aws-root-mfa': 'Does the AWS root account use multi-factor authentication?',
  'aws-iam-users-mfa': 'Do all AWS console users have multi-factor authentication enabled?',
  'aws-s3-public-access-block': 'Do the S3 account and all buckets block public access?',
  'aws-cloudtrail-enabled': 'Is CloudTrail recording activity across regions?',
  'aws-ebs-s3-encryption': 'Is default encryption enabled for EBS volumes and S3 buckets?',
  'aws-access-keys-age-90d': 'Are all active access keys 90 days old or newer?',
  'aws-sg-ssh-open': 'Is SSH access from the public internet blocked?',
};

export function describeCheck(row: {
  check_id: string;
  check?: { title: string; source: string } | null;
  result: CheckResultState;
  reason: string | null;
  evaluated_at: string;
}, source?: string | null, failed = false) {
  const definition = getCheckById(row.check_id);
  const state = !failed && (row.result === 'pass' || row.result === 'fail') ? row.result : 'unknown';
  return {
    title: checkQuestions[row.check_id] || row.check?.title || definition?.title || row.check_id,
    metadata: checkMetadata(source ?? row.check?.source ?? definition?.source, row.evaluated_at),
    label: state === 'pass' ? 'Passed' : state === 'fail' ? 'Failed' : 'Unknown',
    tone: state === 'pass' ? 'success' : state === 'fail' ? 'critical' : 'warning',
    reason: failed ? 'The data could not be fetched, so this check could not be completed.'
      : row.reason || (state === 'unknown' ? 'There was not enough information to complete this check.' : ''),
  } as const;
}
