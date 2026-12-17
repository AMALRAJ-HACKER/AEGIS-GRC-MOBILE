// Incident register and data principal request register (migration 0025).
// Deadlines, references, closing rules and history are enforced in the
// database; this module is a thin client over the tables.

import { supabase } from '@/lib/supabase';
import * as FileSystem from 'expo-file-system/legacy';
import { uploadEvidence } from '@/services/api';

export interface Incident {
  id: string; organization_id: string; reference: string; title: string; description: string | null;
  category: string; severity: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'contained' | 'resolved' | 'closed';
  occurred_at: string | null; detected_at: string; systems_affected: string | null;
  cert_in_reportable: boolean; not_reportable_reason: string | null;
  cert_in_reported_at: string | null; cert_in_reference: string | null;
  personal_data_involved: boolean; principals_affected: number | null; data_categories: string | null;
  dpb_intimated_at: string | null; dpb_report_submitted_at: string | null; principals_notified_at: string | null;
  containment_actions: string | null; root_cause: string | null; lessons_learned: string | null;
  owner_id: string | null; created_by: string | null; closed_at: string | null; created_at: string; updated_at: string;
  owner?: { full_name: string | null } | null;
}

export interface PrivacyRequest {
  id: string; organization_id: string; reference: string;
  request_type: 'access' | 'correction' | 'erasure' | 'grievance' | 'nomination' | 'consent_withdrawal';
  principal_name: string; principal_contact: string; channel: string; details: string | null;
  received_at: string; due_at: string; identity_verified_at: string | null;
  status: 'received' | 'verifying' | 'in_progress' | 'completed' | 'rejected';
  outcome: string | null; processors_notified_at: string | null;
  owner_id: string | null; created_by: string | null; completed_at: string | null; created_at: string; updated_at: string;
  owner?: { full_name: string | null } | null;
}

export interface RegisterEvent {
  id: string; kind: string; note: string | null; created_at: string; actor?: { full_name: string | null } | null;
}

/** Turns database errors into a message a person can act on. */
function friendly(error: any): Error {
  const msg: string = error?.message ?? 'Something went wrong.';
  if (error?.code === 'PGRST205' || error?.code === '42P01') {
    return new Error('The incident and privacy registers are not set up yet. Run migration 0025_incident_and_privacy_registers.sql in Supabase.');
  }
  if (msg.includes('incidents_not_reportable_reason_chk')) return new Error('Give a reason (at least 10 characters) when an incident is not reportable to CERT-In.');
  if (msg.includes('incidents_detected_not_future_chk') || msg.includes('dpr_received_not_future_chk')) return new Error('The date cannot be in the future.');
  if (msg.includes('incidents_occurred_before_detected_chk')) return new Error('The incident cannot have occurred after it was detected.');
  if (msg.includes('dpr_due_after_received_chk')) return new Error('The due date must be after the date the request was received.');
  return new Error(msg);
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

export async function fetchIncidents(orgId: string): Promise<Incident[]> {
  const { data, error } = await supabase
    .from('incidents')
    .select('*, owner:profiles!incidents_owner_id_fkey(full_name)')
    .eq('organization_id', orgId)
    .order('detected_at', { ascending: false });
  if (error) throw friendly(error);
  return (data ?? []) as Incident[];
}

export async function fetchIncident(orgId: string, id: string): Promise<Incident | null> {
  const { data, error } = await supabase
    .from('incidents')
    .select('*, owner:profiles!incidents_owner_id_fkey(full_name)')
    .eq('organization_id', orgId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw friendly(error);
  return data as Incident | null;
}

export type IncidentInput = Partial<Omit<Incident, 'id' | 'organization_id' | 'reference' | 'created_at' | 'updated_at' | 'owner'>>;

export async function createIncident(orgId: string, fields: IncidentInput): Promise<Incident> {
  const { data, error } = await supabase.from('incidents').insert({ ...fields, organization_id: orgId }).select().single();
  if (error) throw friendly(error);
  return data as Incident;
}

export async function updateIncident(id: string, fields: IncidentInput): Promise<Incident> {
  const { data, error } = await supabase.from('incidents').update(fields).eq('id', id).select().single();
  if (error) throw friendly(error);
  return data as Incident;
}

// ---------------------------------------------------------------------------
// Data principal requests
// ---------------------------------------------------------------------------

export async function fetchPrivacyRequests(orgId: string): Promise<PrivacyRequest[]> {
  const { data, error } = await supabase
    .from('data_principal_requests')
    .select('*, owner:profiles!data_principal_requests_owner_id_fkey(full_name)')
    .eq('organization_id', orgId)
    .order('received_at', { ascending: false });
  if (error) throw friendly(error);
  return (data ?? []) as PrivacyRequest[];
}

export async function fetchPrivacyRequest(orgId: string, id: string): Promise<PrivacyRequest | null> {
  const { data, error } = await supabase
    .from('data_principal_requests')
    .select('*, owner:profiles!data_principal_requests_owner_id_fkey(full_name)')
    .eq('organization_id', orgId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw friendly(error);
  return data as PrivacyRequest | null;
}

export type PrivacyRequestInput = Partial<Omit<PrivacyRequest, 'id' | 'organization_id' | 'reference' | 'created_at' | 'updated_at' | 'owner'>>;

export async function createPrivacyRequest(orgId: string, fields: PrivacyRequestInput): Promise<PrivacyRequest> {
  const { data, error } = await supabase.from('data_principal_requests').insert({ ...fields, organization_id: orgId }).select().single();
  if (error) throw friendly(error);
  return data as PrivacyRequest;
}

export async function updatePrivacyRequest(id: string, fields: PrivacyRequestInput): Promise<PrivacyRequest> {
  const { data, error } = await supabase.from('data_principal_requests').update(fields).eq('id', id).select().single();
  if (error) throw friendly(error);
  return data as PrivacyRequest;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export async function fetchRegisterEvents(recordId: string): Promise<RegisterEvent[]> {
  const { data, error } = await supabase
    .from('register_events')
    .select('id, kind, note, created_at, actor:profiles!register_events_actor_id_fkey(full_name)')
    .eq('record_id', recordId)
    .order('created_at', { ascending: true });
  if (error) throw friendly(error);
  return (data ?? []) as unknown as RegisterEvent[];
}

export async function addRegisterNote(orgId: string, register: 'incident' | 'privacy_request', recordId: string, userId: string, note: string) {
  const text = note.trim();
  if (!text) throw new Error('Write a note first.');
  const { error } = await supabase.from('register_events').insert({
    organization_id: orgId, register, record_id: recordId, kind: 'note', note: text.slice(0, 4000), actor_id: userId,
  });
  if (error) throw friendly(error);
}

// ---------------------------------------------------------------------------
// Evidence: save a generated document onto a supported-framework control
// ---------------------------------------------------------------------------

/** The org's assessment id for a control code in a supported framework, or null if not activated. */
export async function findAssessmentId(orgId: string, controlCode: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('compliance_assessments')
    .select('id, framework_controls!inner(control_id, retired_at, frameworks!inner(support_level))')
    .eq('organization_id', orgId)
    .eq('framework_controls.control_id', controlCode)
    .eq('framework_controls.frameworks.support_level', 'core')
    .limit(1);
  if (error) return null;
  const row = (data ?? []).find((r: any) => !r.framework_controls?.retired_at);
  return (row as any)?.id ?? null;
}

/**
 * Uploads text as a .txt evidence file and links it to the control, if that
 * framework is activated. Returns whether it was linked.
 */
export async function saveTextAsEvidence(
  orgId: string, userId: string, opts: { title: string; fileName: string; text: string; controlCode: string; description?: string },
): Promise<{ evidenceId: string; linked: boolean }> {
  const assessmentId = await findAssessmentId(orgId, opts.controlCode);
  const uri = `${FileSystem.cacheDirectory}${Date.now()}-${opts.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  await FileSystem.writeAsStringAsync(uri, opts.text, { encoding: FileSystem.EncodingType.UTF8 });
  const ev = await uploadEvidence(
    orgId, userId,
    { uri, name: opts.fileName, mimeType: 'text/plain', size: opts.text.length },
    { title: opts.title, description: opts.description, assessmentId },
  );
  return { evidenceId: ev.id, linked: !!assessmentId };
}
