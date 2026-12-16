// The same allowlist bounds both the customer's role and each individual session.
export const AWS_ACTIONS = [
  'iam:GetAccountSummary', 'iam:GenerateCredentialReport', 'iam:GetCredentialReport',
  's3:ListAllMyBuckets', 's3:GetAccountPublicAccessBlock', 's3:GetBucketPublicAccessBlock',
  's3:GetEncryptionConfiguration', 'cloudtrail:DescribeTrails', 'cloudtrail:GetTrailStatus',
  'ec2:DescribeRegions', 'ec2:DescribeSecurityGroups', 'ec2:GetEbsEncryptionByDefault',
] as const;

export const sessionPolicy = {
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Action: AWS_ACTIONS, Resource: '*' }],
};

export function roleAccount(arn: string) {
  return /^arn:aws:iam::(\d{12}):role\/(?:[\w+=,.@-]+\/)*[\w+=,.@-]{1,64}$/.exec(arn)?.[1];
}

export function roleTemplate(principal: string, externalId: string) {
  if (!roleAccount(principal) || !/^[a-f0-9-]{36}$/.test(externalId)) throw new Error('Invalid setup');
  return JSON.stringify({
    AWSTemplateFormatVersion: '2010-09-09',
    Description: 'Read-only AWS security checks for one AEGIS organization',
    Resources: {
      AuditBoundary: {
        Type: 'AWS::IAM::ManagedPolicy',
        Properties: { PolicyDocument: sessionPolicy },
      },
      AuditRole: {
        Type: 'AWS::IAM::Role',
        Properties: {
          ManagedPolicyArns: ['arn:aws:iam::aws:policy/SecurityAudit'],
          PermissionsBoundary: { Ref: 'AuditBoundary' },
          AssumeRolePolicyDocument: {
            Version: '2012-10-17',
            Statement: [{
              Effect: 'Allow', Principal: { AWS: principal }, Action: 'sts:AssumeRole',
              Condition: { StringEquals: { 'sts:ExternalId': externalId } },
            }],
          },
        },
      },
    },
    Outputs: { RoleArn: { Value: { 'Fn::GetAtt': ['AuditRole', 'Arn'] } } },
  }, null, 2);
}

export function assumeInput(arn: string, externalId?: string) {
  return {
    RoleArn: arn, RoleSessionName: 'aegis-audit', DurationSeconds: 900,
    ExternalId: externalId, Policy: JSON.stringify(sessionPolicy),
  };
}

// Never use a session for a role that also accepts an absent or arbitrary ID.
export async function verifiedSession<T>(
  arn: string, externalId: string,
  assume: (input: ReturnType<typeof assumeInput>) => Promise<T>,
) {
  if (!roleAccount(arn) || !externalId) throw new Error('Invalid setup');
  for (const testId of [undefined, crypto.randomUUID()]) {
    try {
      await assume(assumeInput(arn, testId));
    } catch (error) {
      if (error instanceof Error && error.name === 'AccessDenied') continue;
      throw new Error('Role verification unavailable');
    }
    throw new Error('Unsafe role trust');
  }
  return assume(assumeInput(arn, externalId));
}
