// AEGIS GRC — github-webhook
//
// Receives GitHub App webhook deliveries (no Supabase JWT).
// Verifies X-Hub-Signature-256 using constant-time HMAC-SHA256 against GITHUB_APP_WEBHOOK_SECRET.

import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { processGitHubWebhook, type WebhookStore } from '../_shared/githubConnect.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
    const webhookSecret = (Deno.env.get('GITHUB_APP_WEBHOOK_SECRET') ?? '').trim();
    if (!supabaseUrl || !serviceKey) {
      return Response.json({ error: 'Server misconfigured' }, { status: 500 });
    }

    const rawBody = await req.text();
    const signature = req.headers.get('X-Hub-Signature-256') ?? req.headers.get('x-hub-signature-256');
    const eventName = (req.headers.get('X-GitHub-Event') ?? req.headers.get('x-github-event') ?? '').trim();

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const store: WebhookStore = {
      async updateConnectionByInstallation(installationId, patch) {
        const nowIso = new Date().toISOString();
        const { data, error } = await admin
          .from('github_connections')
          .update({ ...patch, updated_at: nowIso })
          .eq('installation_id', installationId)
          .select('id, organization_id')
          .maybeSingle();
        if (error) throw error;
        return data ?? null;
      },
      async disableSchedulesForInstallation(installationId) {
        await admin
          .from('scan_schedules')
          .update({ enabled: false, updated_at: new Date().toISOString() })
          .eq('installation_id', installationId);
      },
      async recordWebhookAudit(entry) {
        await admin.from('activity_logs').insert({
          organization_id: entry.organization_id,
          actor_id: null,
          action: entry.action,
          resource_type: 'integration',
          resource_id: entry.resource_id,
          metadata: entry.metadata,
        });
      },
    };

    const result = await processGitHubWebhook(eventName, rawBody, signature, webhookSecret, store);
    return Response.json(result.body, {
      status: result.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
});
