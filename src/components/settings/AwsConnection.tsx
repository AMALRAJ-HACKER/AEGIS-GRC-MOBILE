import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AWS_ACTIONS, roleAccount } from '../../../supabase/functions/_shared/awsRole';
import { supabase } from '@/lib/supabase';
import { colors, fontFamilies } from '@/lib/design-tokens';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

type Action = 'connect' | 'disconnect' | 'scan';
type Setup = { configured: boolean; template: string; roleArn: string | null };

async function invoke(orgId: string, action: Action | 'setup', role?: string) {
  const { data, error } = await supabase.functions.invoke('aws-audit', {
    body: { action, organization_id: orgId, ...(action === 'connect' ? { role_arn: role } : {}) },
  });
  if (error || !data || data.error) throw new Error('AWS integration unavailable.');
  return data;
}

const muted = { fontSize: 13, lineHeight: 19, color: colors.textMuted };
const heading = { fontSize: 14, fontWeight: '700', color: colors.navy } as const;
const code = { fontFamily: fontFamilies.mono, fontSize: 12, color: colors.text, lineHeight: 18 };

export function AwsConnection({ orgId, admin }: { orgId: string; admin: boolean }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [scanId, setScanId] = useState('');
  const setup = useQuery<Setup>({
    queryKey: ['awsConnection', orgId],
    enabled: admin,
    queryFn: () => invoke(orgId, 'setup'),
    retry: false, gcTime: 0,
  });
  const saved = setup.data?.roleArn;
  const arn = (draft ?? saved ?? '').trim();
  const run = async (action: Action) => {
    if (busy) return;
    setBusy(action);
    setMessage('');
    setScanId('');
    try {
      const response = await invoke(orgId, action, arn);
      if (action === 'scan') {
        const results = response.results;
        if (!Array.isArray(results) || results.length !== 7 || !response.scanId) throw new Error();
        const passed = results.filter(row => row.result === 'pass').length;
        const failed = results.filter(row => row.result === 'fail').length;
        setMessage(`${passed} passed · ${failed} failed · ${results.length - passed - failed} unknown`);
        setScanId(response.scanId);
        for (const key of ['checkResults', 'evidence', 'activity']) void qc.invalidateQueries({ queryKey: [key] });
      } else if (action === 'connect' && !response.verified) {
        setMessage('Could not verify trust. Check the role ARN, the trusted principal and the ExternalId condition. No changes saved.');
      } else {
        await setup.refetch();
        setDraft(null);
        setExpanded(false);
        setTemplateOpen(false);
        setMessage(action === 'connect' ? 'Role verified and saved. Run checks to verify service access.' : 'Disconnected. Delete the stack in AWS to revoke access.');
      }
    } catch {
      setMessage('Could not confirm the AWS request. Check setup and refresh before retrying.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ ...heading, flex: 1, fontSize: 16 }}>AWS account</Text>
        <Badge label="Read-only" tone="info" />
      </View>
      <Text style={muted}>Check IAM, S3, CloudTrail and EC2 through a 15-minute role session. AWS access keys are never requested.</Text>
      {!admin ? <Text style={muted}>An organization admin can connect an account and run checks.</Text>
        : setup.isLoading ? <Text style={muted}>Loading AWS setup…</Text>
        : setup.isError || !setup.data?.configured ? (
          <>
            <Text style={muted}>AWS setup is unavailable. Ask the operator to configure the AWS audit function and its trusted principal.</Text>
            <Button title="Retry setup" variant="secondary" onPress={() => void setup.refetch()} />
          </>
        ) : (
          <>
            {saved ? (
              <>
                <Text selectable style={code}>{saved}</Text>
                <Button title="Run AWS checks" loading={busy === 'scan'} disabled={!!busy || arn !== saved} onPress={() => run('scan')} />
                <Button title={expanded ? 'Close setup' : 'Manage connection'} variant="secondary" disabled={!!busy}
                  onPress={() => { setExpanded(!expanded); setDraft(null); }} />
              </>
            ) : null}
            {!saved || expanded ? (
              <>
                <Text style={heading}>1. Review permissions</Text>
                <Text style={muted}>The role trusts the AEGIS principal for sts:AssumeRole with your organization’s ExternalId. A permissions boundary limits SecurityAudit to these actions on all resources.</Text>
                <Text selectable style={code}>{AWS_ACTIONS.join('\n')}</Text>
                <Text style={muted}>Scans save service responses, including IAM credential status and network settings, as permanent evidence visible to workspace members.</Text>
                <Text style={heading}>2. Create the role in AWS</Text>
                <Text style={muted}>Save the template as a JSON file. In CloudFormation, create a stack, upload the file and acknowledge the IAM resources. Copy RoleArn from Outputs.</Text>
                <Button title="Copy CloudFormation template" variant="secondary" onPress={async () => {
                  try {
                    if (!await Clipboard.setStringAsync(setup.data!.template)) throw new Error();
                    Alert.alert('Template copied');
                  } catch { setTemplateOpen(true); }
                }} />
                <Button title={templateOpen ? 'Hide template' : 'Show template'} variant="secondary" onPress={() => setTemplateOpen(!templateOpen)} />
                {templateOpen ? <Text selectable style={code}>{setup.data.template}</Text> : null}
                <Text style={heading}>3. Verify the connection</Text>
                <Input label="Role ARN" value={draft ?? saved ?? ''} autoCapitalize="none" autoCorrect={false}
                  placeholder="arn:aws:iam::…:role/…" editable={!busy} onChangeText={setDraft} />
                {arn && !roleAccount(arn) ? <Text style={{ color: colors.crimson }}>Enter the IAM role ARN from the stack output.</Text> : null}
                <Button title="Test and save role" loading={busy === 'connect'} disabled={!!busy || !roleAccount(arn)} onPress={() => run('connect')} />
                {saved ? <Button title="Disconnect AWS" variant="secondary" disabled={!!busy} onPress={() => Alert.alert(
                  'Disconnect AWS?', 'This removes the connection and its ExternalId. Existing evidence stays in the library.',
                  [{ text: 'Cancel', style: 'cancel' }, { text: 'Disconnect', style: 'destructive', onPress: () => run('disconnect') }],
                )} /> : null}
              </>
            ) : null}
            {message ? <Text accessibilityLiveRegion="polite" style={muted}>{message}</Text> : null}
            {scanId ? <Button title="View scan evidence" variant="secondary" onPress={() => router.push(`/evidence/${scanId}`)} /> : null}
          </>
        )}
    </Card>
  );
}
