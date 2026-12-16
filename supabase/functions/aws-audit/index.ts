import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { authFailure, collectAws, prepareAudit } from '../_shared/awsAudit.ts';
import { roleAccount, roleTemplate } from '../_shared/awsRole.ts';
import { assumeCustomer, awsReader } from './aws.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: cors });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405);
  try {
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!token) return json({ error: 'Sign in required.' }, 401);
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user) return json({ error: 'Invalid session.' }, 401);
    const body = await req.json();
    const { action, organization_id: org } = body ?? {};
    if (typeof org !== 'string' || !['setup', 'connect', 'scan', 'disconnect'].includes(action)
      || Object.keys(body).some(k => !['action', 'organization_id'].includes(k) && !(action === 'connect' && k === 'role_arn'))) {
      return json({ error: 'Invalid request.' }, 400);
    }
    const { data: member } = await db.from('organization_memberships').select('role')
      .eq('organization_id', org).eq('user_id', user.id).eq('status', 'active').maybeSingle();
    if (!member || !['org_admin', 'super_admin'].includes(member.role)) return json({ error: 'Admin required.' }, 403);

    const connections = () => db.from('aws_connections');
    if (action === 'disconnect') {
      const { error } = await connections().delete().eq('organization_id', org);
      if (error) throw error;
      return json({ disconnected: true });
    }
    const principal = Deno.env.get('AEGIS_AWS_PRINCIPAL_ARN') ?? '';
    if (action === 'setup') {
      const ready = ['AEGIS_OIDC_TOKEN_URL', 'AEGIS_OIDC_CLIENT_ID', 'AEGIS_OIDC_CLIENT_SECRET', 'AEGIS_OIDC_AUDIENCE']
        .every(key => !!Deno.env.get(key));
      if (!roleAccount(principal) || !ready) return json({ configured: false });
      const { error } = await connections().upsert({ organization_id: org },
        { onConflict: 'organization_id', ignoreDuplicates: true });
      if (error) throw error;
    }
    const { data: config, error: configError } = await connections().select('external_id, role_arn')
      .eq('organization_id', org).maybeSingle();
    if (configError) throw configError;
    if (!config) return json({ error: 'Open AWS setup first.' }, 409);
    const external = config.external_id;
    if (action === 'setup') {
      return json({ configured: true, roleArn: config.role_arn, template: roleTemplate(principal, external) });
    }

    const arn = action === 'connect' ? body.role_arn : config.role_arn;
    const account = typeof arn === 'string' && roleAccount(arn);
    if (!account) return json({ error: 'A valid IAM role ARN is required.' }, 400);
    const session = await assumeCustomer(principal, arn, external).catch(() => null);
    if (action === 'connect') {
      if (!session) return json({ verified: false });
      const { error } = await connections().update({ role_arn: arn })
        .eq('organization_id', org).eq('external_id', external).select('organization_id').single();
      if (error) throw error;
      return json({ verified: true });
    }

    const client = session && awsReader(session, account);
    let audit;
    try {
      audit = await prepareAudit(client ? await collectAws(client.read) : authFailure());
    } finally {
      client?.close();
    }
    const { error: writeError } = await db.rpc('record_aws_audit', {
      p_org: org, p_actor: user.id, p_role: arn, p_external: external, p_scan: audit.scanId,
      p_captures: audit.captures, p_decisions: audit.decisions,
    });
    if (writeError) throw writeError;
    return json({ scanId: audit.scanId, results: audit.decisions });
  } catch {
    return json({ error: 'Unable to complete the AWS request.' }, 500);
  }
});
