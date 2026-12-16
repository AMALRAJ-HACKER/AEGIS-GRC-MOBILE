import { evaluateAws } from '../../../supabase/functions/_shared/awsAudit';
import {
  evaluateGitHubBranchProtection,
  evaluateGitHubOrg2FA,
  evaluateGitHubPrApprovals,
} from './checks';
import type { ControlCheckDefinition } from './types';

/**
 * controls_checks registry:
 * Each deterministic check has a stable id, integer rule version, provider source,
 * and the SOC 2 control IDs it evaluates.
 */
export const CONTROLS_CHECKS: readonly ControlCheckDefinition[] = [
  {
    id: 'gh-branch-protection',
    version: 1,
    source: 'github',
    title: 'Default branch protection enabled',
    description: 'Verifies the repository default branch enforces branch protection rules.',
    linkedControlIds: ['CC8.1'],
    evaluate: (input) => evaluateGitHubBranchProtection(input),
  },
  {
    id: 'gh-pr-approvals',
    version: 1,
    source: 'github',
    title: 'Pull request approval required (>= 1)',
    description: 'Verifies at least one approving review is required before merging to the default branch.',
    linkedControlIds: ['CC8.1'],
    evaluate: (input) => evaluateGitHubPrApprovals(input),
  },
  {
    id: 'gh-org-2fa',
    version: 1,
    source: 'github',
    title: 'GitHub organization 2FA enforced',
    description: 'Verifies two-factor authentication is mandatory for all organization members.',
    linkedControlIds: ['CC6.1', 'CC6.2'],
    evaluate: (input) => evaluateGitHubOrg2FA(input),
  },
  {
    id: 'aws-root-mfa',
    version: 2,
    source: 'aws_live',
    title: 'AWS root account MFA enabled',
    description: 'Verifies the AWS root account has MFA enabled in IAM account summary.',
    linkedControlIds: ['CC6.1'],
    evaluate: (input, now) => evaluateAws('aws-root-mfa', input, now),
  },
  {
    id: 'aws-iam-users-mfa',
    version: 2,
    source: 'aws_live',
    title: 'IAM console users have MFA enabled',
    description: 'Verifies every IAM user with console access has an active MFA device.',
    linkedControlIds: ['CC6.1', 'CC6.2'],
    evaluate: (input, now) => evaluateAws('aws-iam-users-mfa', input, now),
  },
  {
    id: 'aws-s3-public-access-block',
    version: 2,
    source: 'aws_live',
    title: 'S3 account and bucket public access blocks enabled',
    description: 'Verifies BlockPublicAcls, IgnorePublicAcls, BlockPublicPolicy, and RestrictPublicBuckets are true.',
    linkedControlIds: ['CC6.6', 'CC6.7'],
    evaluate: (input, now) => evaluateAws('aws-s3-public-access-block', input, now),
  },
  {
    id: 'aws-cloudtrail-enabled',
    version: 2,
    source: 'aws_live',
    title: 'Multi-region CloudTrail actively logging',
    description: 'Verifies at least one multi-region CloudTrail trail is actively recording events.',
    linkedControlIds: ['CC7.2'],
    evaluate: (input, now) => evaluateAws('aws-cloudtrail-enabled', input, now),
  },
  {
    id: 'aws-ebs-s3-encryption',
    version: 2,
    source: 'aws_live',
    title: 'Default EBS and S3 encryption enabled',
    description: 'Verifies default EBS volume encryption and S3 bucket default encryption are enabled.',
    linkedControlIds: ['CC6.7'],
    evaluate: (input, now) => evaluateAws('aws-ebs-s3-encryption', input, now),
  },
  {
    id: 'aws-access-keys-age-90d',
    version: 2,
    source: 'aws_live',
    title: 'Active IAM access keys rotated within 90 days',
    description: 'Verifies no active IAM access key is older than 90 days.',
    linkedControlIds: ['CC6.1', 'CC6.3'],
    evaluate: (input, now) => evaluateAws('aws-access-keys-age-90d', input, now),
  },
  {
    id: 'aws-sg-ssh-open',
    version: 2,
    source: 'aws_live',
    title: 'No public SSH in any enabled region',
    description: 'Verifies security groups do not expose TCP port 22 to the public internet.',
    linkedControlIds: ['CC6.6', 'CC7.1'],
    evaluate: (input, now) => evaluateAws('aws-sg-ssh-open', input, now),
  },
] as const;

const BY_ID = new Map<string, ControlCheckDefinition>(
  CONTROLS_CHECKS.map((check) => [check.id, check]),
);

export function getCheckById(checkId: string): ControlCheckDefinition | undefined {
  return BY_ID.get(checkId);
}

export function getChecksBySource(source: string): ControlCheckDefinition[] {
  return CONTROLS_CHECKS.filter((check) => check.source === source);
}

export function getChecksForControl(controlCode: string): ControlCheckDefinition[] {
  return CONTROLS_CHECKS.filter((check) => check.linkedControlIds.includes(controlCode));
}
