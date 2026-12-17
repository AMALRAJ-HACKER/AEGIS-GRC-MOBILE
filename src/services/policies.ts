// Policy library (migration 0027). The database enforces the workflow:
// drafts are editable, submitted versions are locked, only the approval
// action approves (never by the author while someone else can), approved
// versions are immutable and become evidence on the mapped controls.

import { supabase } from '@/lib/supabase';
import { isSchemaBehind } from '@/services/api';
import { renderTemplate, type Answers } from '@/lib/policies/engine';
import type { PolicyTemplate } from '@/lib/policies/templates';

export interface PolicyVersion {
  id: string; policy_id: string; version: number; content: string; content_sha256: string | null;
  change_summary: string | null; status: 'draft' | 'submitted' | 'approved' | 'rejected' | 'superseded';
  authored_by: string | null; submitted_at: string | null; approved_by: string | null; approved_at: string | null;
  self_approved: boolean; review_note: string | null; evidence_id: string | null; created_at: string; updated_at: string;
}

export interface Policy {
  id: string; organization_id: string; template_key: string; title: string; control_codes: string[];
  status: 'draft' | 'in_review' | 'approved' | 'retired'; current_version: number | null; owner_id: string | null;
  approved_at: string | null; review_due: string | null; created_at: string; updated_at: string;
  versions?: PolicyVersion[];
}

function friendly(error: any): Error {
  if (isSchemaBehind(error) || error?.code === 'PGRST202') {
    return new Error('The policy library is not set up yet. Run migration 0027_policies.sql in Supabase.');
  }
  return new Error(error?.message ?? 'Something went wrong.');
}

export async function fetchPolicyProfile(orgId: string): Promise<{ answers: Answers; updatedAt: string | null }> {
  const { data, error } = await supabase.from('policy_profiles').select('answers, updated_at').eq('organization_id', orgId).maybeSingle();
  if (error) throw friendly(error);
  return { answers: (data?.answers ?? {}) as Answers, updatedAt: data?.updated_at ?? null };
}

export async function savePolicyProfile(orgId: string, userId: string, answers: Answers) {
  const { error } = await supabase.from('policy_profiles').upsert(
    { organization_id: orgId, answers, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: 'organization_id' },
  );
  if (error) throw friendly(error);
}

const VERSION_COLS = 'id, policy_id, version, content, content_sha256, change_summary, status, authored_by, submitted_at, approved_by, approved_at, self_approved, review_note, evidence_id, created_at, updated_at';

export async function fetchPolicies(orgId: string): Promise<Policy[]> {
  const { data, error } = await supabase
    .from('policies')
    .select(`*, versions:policy_versions(id, version, status, submitted_at, approved_at, updated_at, authored_by)`)
    .eq('organization_id', orgId);
  if (error) throw friendly(error);
  return (data ?? []).map((p: any) => ({ ...p, versions: [...(p.versions ?? [])].sort((a: any, b: any) => b.version - a.version) }));
}

export async function fetchPolicy(orgId: string, templateKey: string): Promise<Policy | null> {
  const { data, error } = await supabase
    .from('policies')
    .select(`*, versions:policy_versions(${VERSION_COLS})`)
    .eq('organization_id', orgId)
    .eq('template_key', templateKey)
    .maybeSingle();
  if (error) throw friendly(error);
  if (!data) return null;
  return { ...(data as any), versions: [...((data as any).versions ?? [])].sort((a: any, b: any) => b.version - a.version) };
}

export async function createPolicyFromTemplate(orgId: string, template: PolicyTemplate, answers: Answers): Promise<Policy> {
  const { data: policy, error } = await supabase
    .from('policies')
    .insert({ organization_id: orgId, template_key: template.key, title: template.title, control_codes: template.satisfies })
    .select()
    .single();
  if (error) throw friendly(error);
  const { error: vErr } = await supabase.from('policy_versions').insert({
    policy_id: policy.id, organization_id: orgId, version: 1, content: renderTemplate(template.body, answers), answers,
    change_summary: 'First version, from the AEGIS template.',
  });
  if (vErr) throw friendly(vErr);
  return policy as Policy;
}

export async function saveDraft(versionId: string, fields: { content?: string; change_summary?: string | null; answers?: Answers }) {
  const { error } = await supabase.from('policy_versions').update(fields).eq('id', versionId);
  if (error) throw friendly(error);
}

export async function submitVersion(versionId: string) {
  const { error } = await supabase.from('policy_versions').update({ status: 'submitted' }).eq('id', versionId);
  if (error) throw friendly(error);
}

export async function withdrawVersion(versionId: string) {
  const { error } = await supabase.from('policy_versions').update({ status: 'draft', submitted_at: null }).eq('id', versionId);
  if (error) throw friendly(error);
}

export async function startRevision(policy: Policy, from: PolicyVersion) {
  const next = Math.max(...(policy.versions ?? []).map((v) => v.version), 0) + 1;
  const { error } = await supabase.from('policy_versions').insert({
    policy_id: policy.id, organization_id: policy.organization_id, version: next, content: from.content,
    change_summary: null,
  });
  if (error) throw friendly(error);
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Stores a copy of the text in the evidence bucket, then approves. The
 * database fingerprints the text it holds, so the stored file is a
 * convenience copy; the approved text is the record.
 */
export async function approveVersion(orgId: string, policy: Policy, version: PolicyVersion, note?: string) {
  const path = `${orgId}/policies/${slug(policy.title)}-v${version.version}-${Date.now()}.md`;
  const { error: upErr } = await supabase.storage.from('evidence').upload(
    path, new TextEncoder().encode(version.content), { contentType: 'text/markdown', upsert: false },
  );
  if (upErr) throw new Error(`Could not store the policy file: ${upErr.message}`);
  const { data, error } = await supabase.rpc('approve_policy_version', { p_version: version.id, p_file_path: path, p_note: note?.trim() || null });
  if (error) {
    await supabase.storage.from('evidence').remove([path]);
    throw friendly(error);
  }
  return data as PolicyVersion;
}

export async function rejectVersion(versionId: string, note: string) {
  const { data, error } = await supabase.rpc('reject_policy_version', { p_version: versionId, p_note: note.trim() });
  if (error) throw friendly(error);
  return data as PolicyVersion;
}

export type PolicyState =
  | { kind: 'not_started' }
  | { kind: 'draft' | 'changes_requested' | 'awaiting_approval'; version: number; approvedVersion: number | null }
  | { kind: 'approved'; version: number; reviewOverdue: boolean; reviewDue: string | null };

export function policyState(p: Policy | undefined | null, today = new Date()): PolicyState {
  if (!p) return { kind: 'not_started' };
  const latest = p.versions?.[0];
  const approved = p.current_version ?? null;
  if (latest && latest.status !== 'approved' && latest.status !== 'superseded') {
    const kind = latest.status === 'submitted' ? 'awaiting_approval' : latest.status === 'rejected' ? 'changes_requested' : 'draft';
    return { kind, version: latest.version, approvedVersion: approved };
  }
  if (approved) {
    const overdue = !!p.review_due && new Date(`${p.review_due}T23:59:59`) < today;
    return { kind: 'approved', version: approved, reviewOverdue: overdue, reviewDue: p.review_due };
  }
  return { kind: 'not_started' };
}
