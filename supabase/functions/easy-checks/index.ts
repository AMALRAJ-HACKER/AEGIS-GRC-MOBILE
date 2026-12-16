// Supabase Edge Function — AEGIS easy-setup checks (domain + GitHub security).
//
// The server collects the data, evaluates the deterministic rules, hashes the
// payload and writes evidence + check_results with the service role. Clients
// can no longer insert these results themselves (migration 0020), so a
// member cannot record a fake "pass".
//
// Actions (POST JSON):
//   { action: "scan", organization_id, source, target, token? }
//       Signed-in user with an operational role. A GitHub token, if given, is
//       used for this request only and never stored or logged.
//   { action: "scheduled" }   header x-scheduler-secret: <SCHEDULER_SECRET>
//       Called daily by pg_cron. Scans every enabled, due row in check_targets.
//       Pass→fail regressions notify admins through the existing
//       trg_notify_check_regression trigger on check_results.
//
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (built in),
//          SCHEDULER_SECRET (same one run-scheduled-scans uses),
//          GITHUB_SCAN_TOKEN (optional: any token, raises scheduled GitHub scans
//          from 60 to 5,000 requests/hour; never needs write access).
// Deploy:  supabase functions deploy easy-checks

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { collectDomainServer, evaluateDomain, normalizeDomain, type DomainCheckId } from "../_shared/domainAudit.ts";
import {
  evaluateGitHubSecurity,
  fetchGitHubSecurityPayload,
  type GitHubSecurityCheckId,
} from "../_shared/githubSecurityAudit.ts";

type Source = "domain" | "github_security";
type Result = "pass" | "fail" | "unknown";

const RUN_ROLES = ["super_admin", "org_admin", "grc_analyst", "it_security"];
const SOURCE_TITLES: Record<Source, string> = { domain: "Domain scan", github_security: "GitHub security scan" };
const MAX_SCHEDULED_PER_RUN = 50;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-scheduler-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ---------------------------------------------------------------------------
// Helpers (canonical hash identical to src/lib/checkEngine/hash.ts)
// ---------------------------------------------------------------------------

const SENSITIVE_KEY_RE = /^(?:token|access_?token|refresh_?token|gh_?token|github_?token|pat|secret|client_?secret|secret_?key|(?:aws_?)?secret_?access_?key|(?:aws_?)?session_?token|access_?key_?secret|password|passwd|authorization|api_?key|private_?key)$/i;

function stripSensitive(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(stripSensitive);
  if (typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!SENSITIVE_KEY_RE.test(k)) out[k] = stripSensitive(v);
  return out;
}

function canonical(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonical(v);
    }
    return out;
  }
  return String(value);
}

async function sha256Hex(payload: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonical(payload))));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const REPO_RE = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/;

export function normalizeTarget(source: string, target: string): string | null {
  if (source === "domain") return normalizeDomain(target);
  if (source === "github_security") {
    const m = String(target ?? "").trim().replace(/\.git$/, "").replace(/^https?:\/\/github\.com\//i, "").replace(/\/$/, "").match(REPO_RE);
    return m ? `${m[1]}/${m[2]}` : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Scan: collect → evaluate → persist
// ---------------------------------------------------------------------------

interface ScanInput {
  organizationId: string;
  actorId: string | null;
  source: Source;
  target: string; // normalized
  token?: string;
  trigger: "manual" | "scheduled";
}

/** A problem with the target (not the server), shown to the user as-is. */
class ScanError extends Error {}

async function collect(source: Source, target: string, token?: string) {
  if (source === "domain") return collectDomainServer(target);
  const [owner, repo] = target.split("/");
  return fetchGitHubSecurityPayload({ owner, repo, token });
}

function evaluate(source: Source, id: string, payload: unknown): { result: Result; reason: string } {
  try {
    const d = source === "domain"
      ? evaluateDomain(id as DomainCheckId, payload)
      : evaluateGitHubSecurity(id as GitHubSecurityCheckId, payload);
    return d && ["pass", "fail", "unknown"].includes(d.result) ? { result: d.result, reason: String(d.reason ?? "") } : { result: "unknown", reason: `Check "${id}" returned an invalid state.` };
  } catch (e) {
    return { result: "unknown", reason: `Check "${id}" threw an error (${(e as Error)?.message ?? "unknown"}).` };
  }
}

async function runScan(admin: SupabaseClient, input: ScanInput) {
  const { data: checks, error: chkErr } = await admin
    .from("controls_checks")
    .select("id, version, linked_control_ids")
    .eq("source", input.source)
    .eq("is_active", true)
    .order("id");
  if (chkErr) throw new Error(`Could not load checks: ${chkErr.message}`);
  if (!checks?.length) throw new Error("These checks are not registered. Apply migration 0019_easy_setup_checks.sql.");

  const payload = stripSensitive(await collect(input.source, input.target, input.token)) as Record<string, unknown>;
  const fetchError = payload?.fetchError as { message?: string } | null | undefined;
  // Nothing could be read (rate limit, repo not found, domain doesn't resolve):
  // report it instead of saving a scan full of "unknown" results.
  if (fetchError?.message) throw new ScanError(fetchError.message);
  const sha256 = await sha256Hex(payload);
  const capturedAt = new Date().toISOString();

  const codes = Array.from(new Set(checks.flatMap((c: any) => (c.linked_control_ids ?? []) as string[])));
  const controlIdByCode: Record<string, string> = {};
  if (codes.length) {
    const { data: ctrls } = await admin
      .from("framework_controls")
      .select("id, control_id, frameworks!inner(slug)")
      .eq("frameworks.slug", "soc2")
      .in("control_id", codes);
    (ctrls ?? []).forEach((c: any) => { controlIdByCode[c.control_id] = c.id; });
  }

  const { data: ev, error: evErr } = await admin.from("evidence").insert({
    organization_id: input.organizationId,
    title: `${SOURCE_TITLES[input.source]} — ${input.target}`,
    type: "json",
    description: `Automated ${input.source} compliance evidence capture (${input.trigger})`,
    owner_id: input.actorId,
    file_path: null,
    mime_type: "application/json",
    status: "approved",
    version: 1,
    source: input.source,
    account_repo_id: input.target,
    raw_payload: payload,
    sha256_hash: sha256,
    captured_at: capturedAt,
  }).select("id").single();
  if (evErr || !ev) throw new Error(`Could not save evidence: ${evErr?.message ?? "unknown error"}`);

  const outcomes = checks.map((c: any) => ({ check_id: c.id as string, version: c.version as number, ...evaluate(input.source, c.id, payload), controls: (c.linked_control_ids ?? []) as string[] }));
  const rows = outcomes.flatMap((o) => o.controls.map((code) => ({
    organization_id: input.organizationId,
    check_id: o.check_id,
    result: o.result,
    evidence_id: ev.id,
    control_id: controlIdByCode[code] ?? null,
    control_code: code,
    rule_version: o.version,
    reason: o.reason,
    evaluated_at: capturedAt,
    evaluated_by: input.actorId,
  })));
  if (rows.length) {
    const { error: resErr } = await admin.from("check_results").insert(rows);
    if (resErr) throw new Error(`Could not save results: ${resErr.message}`);
  }

  const counts = {
    pass: outcomes.filter((o) => o.result === "pass").length,
    fail: outcomes.filter((o) => o.result === "fail").length,
    unknown: outcomes.filter((o) => o.result === "unknown").length,
  };
  await admin.from("activity_logs").insert({
    organization_id: input.organizationId,
    actor_id: input.actorId,
    action: "compliance_check_run",
    resource_type: "evidence",
    resource_id: ev.id,
    metadata: { source: input.source, account_repo_id: input.target, sha256_hash: sha256, trigger: input.trigger, counts },
  });

  return {
    evidence: { id: ev.id, sha256_hash: sha256, captured_at: capturedAt, source: input.source, account_repo_id: input.target, raw_payload: payload },
    outcomes: outcomes.map(({ check_id, result, reason }) => ({ check_id, result, reason })),
    counts,
  };
}

// ---------------------------------------------------------------------------
// HTTP entry
// ---------------------------------------------------------------------------

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server misconfigured" }, 500);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? "scan");

  // ---- Scheduled daily run -------------------------------------------------
  if (action === "scheduled") {
    const expected = Deno.env.get("SCHEDULER_SECRET") ?? "";
    if (!expected || req.headers.get("x-scheduler-secret") !== expected) return json({ error: "Forbidden" }, 403);

    const { data: due, error } = await admin
      .from("check_targets")
      .select("id, organization_id, source, target, created_by")
      .eq("enabled", true)
      .lte("next_run_at", new Date().toISOString())
      .order("next_run_at")
      .limit(MAX_SCHEDULED_PER_RUN);
    if (error) return json({ error: error.message }, 500);

    const ghToken = Deno.env.get("GITHUB_SCAN_TOKEN") || undefined;
    const summary: { target: string; status: string }[] = [];
    for (const t of due ?? []) {
      const next = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      try {
        const target = normalizeTarget(t.source, t.target);
        if (!target) throw new ScanError("Target is not a valid public domain or owner/repo.");
        const res = await runScan(admin, {
          organizationId: t.organization_id,
          actorId: t.created_by,
          source: t.source as Source,
          target,
          token: t.source === "github_security" ? ghToken : undefined,
          trigger: "scheduled",
        });
        const status = res.counts.fail ? "fail" : res.counts.unknown && !res.counts.pass ? "unknown" : "pass";
        await admin.from("check_targets").update({
          last_run_at: new Date().toISOString(), next_run_at: next, last_status: status,
          last_error: null, last_evidence_id: res.evidence.id, updated_at: new Date().toISOString(),
        }).eq("id", t.id);
        summary.push({ target: t.target, status });
      } catch (e) {
        await admin.from("check_targets").update({
          last_run_at: new Date().toISOString(), next_run_at: next, last_status: "error",
          last_error: String((e as Error)?.message ?? e).slice(0, 500), updated_at: new Date().toISOString(),
        }).eq("id", t.id);
        summary.push({ target: t.target, status: "error" });
      }
    }
    return json({ ran: summary.length, summary });
  }

  // ---- Manual scan by a signed-in user ---------------------------------------
  if (action !== "scan") return json({ error: "Unknown action" }, 400);

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json({ error: "Missing authorization token" }, 401);
  const userClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
  if (userErr || !userData?.user) return json({ error: "Invalid session" }, 401);

  const organizationId = String(body?.organization_id ?? "");
  const source = String(body?.source ?? "") as Source;
  if (source !== "domain" && source !== "github_security") return json({ error: "Unsupported source" }, 400);
  const target = normalizeTarget(source, String(body?.target ?? ""));
  if (!target) return json({ error: source === "domain" ? "Enter a public domain name such as example.com." : "Enter a repository as owner/repo." }, 400);

  const { data: membership } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .maybeSingle();
  if (!membership) return json({ error: "You are not a member of this organization." }, 403);
  if (!RUN_ROLES.includes(String(membership.role))) return json({ error: "Your role can view results but not run scans." }, 403);

  const token = typeof body?.token === "string" && body.token.trim() ? body.token.trim() : undefined;
  try {
    const res = await runScan(admin, { organizationId, actorId: userData.user.id, source, target, token, trigger: "manual" });
    return json(res);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, e instanceof ScanError ? 422 : 500);
  }
});
