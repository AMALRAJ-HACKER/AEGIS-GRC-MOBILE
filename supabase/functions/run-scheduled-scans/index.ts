// AEGIS GRC — run-scheduled-scans
//
// Scheduled daily compliance check runner using GitHub App short-lived installation tokens.
//   * Never stores personal GitHub tokens or long-lived user credentials in Postgres.
//   * Mints an ephemeral RS256 App JWT from GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY env secrets,
//     exchanges it for a <=1h installation access token, runs deterministic checks, and discards it.
//   * All pass/fail/unknown decisions stay in plain deterministic code; "unknown" is never "pass".
//   * Appends immutable evidence + check_results + activity_logs; triggers "Failed since yesterday" alerts.

import { allowedBackend, appJwt, installationToken, verifiedTarget } from "../_shared/githubApp.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-scheduler-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

type CheckResultState = "pass" | "fail" | "unknown";
type CheckDecision = { result: CheckResultState; reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const unknownDecision = (reason: string): CheckDecision => ({ result: "unknown", reason });

function redactGitHubSecrets(text: string): string {
  return text.replace(/(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/g, "[REDACTED]");
}

const SENSITIVE_KEY_RE = /^(?:token|access_?token|refresh_?token|gh_?token|github_?token|pat|secret|client_?secret|secret_?key|secret_?access_?key|access_?key_?secret|password|passwd|authorization|api_?key|private_?key)$/i;

function stripSensitiveFields(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => stripSensitiveFields(item));
  if (value instanceof Date || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) continue;
    out[k] = stripSensitiveFields(v);
  }
  return out;
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => normalizeForCanonicalJson(item));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = normalizeForCanonicalJson(v);
    }
    return out;
  }
  return String(value);
}

async function sha256CanonicalHex(payload: unknown): Promise<string> {
  const canonical = JSON.stringify(normalizeForCanonicalJson(payload));
  const bytes = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function topLevelErrorReason(payload: Record<string, unknown>): string | null {
  const err = payload.fetchError ?? payload.error;
  if (!err) return null;
  if (typeof err === "string") return err;
  if (isRecord(err)) {
    const status = err.status != null ? `HTTP ${err.status}` : "";
    const msg = typeof err.message === "string" ? err.message : "API fetch error";
    return [status, msg].filter(Boolean).join(": ");
  }
  return "Data could not be fetched.";
}

function sectionErrorReason(section: Record<string, unknown>, label: string): string | null {
  if (section.statusCode != null && Number(section.statusCode) >= 400) {
    return `${label} API returned HTTP ${section.statusCode}.`;
  }
  if (section.error) return `${label} error: ${String(section.error)}`;
  return null;
}

function readGitHubRulesetState(input: Record<string, unknown>) {
  const branchRules = input.branchRules;
  if (isRecord(branchRules)) {
    const err = sectionErrorReason(branchRules, "Branch rulesets");
    if (err) return { readable: false, rules: [] as Record<string, unknown>[], error: err };
    if (Array.isArray(branchRules.rules)) {
      return { readable: true, rules: branchRules.rules.filter(isRecord), error: null };
    }
    return { readable: false, rules: [] as Record<string, unknown>[], error: "Branch rulesets payload is missing rules array." };
  }
  return { readable: false, rules: [] as Record<string, unknown>[], error: "Branch rulesets were not fetched." };
}

function readGitHubClassicProtectionState(input: Record<string, unknown>) {
  const protection = input.branchProtection;
  if (!isRecord(protection)) {
    return { readable: false, section: null as Record<string, unknown> | null, statusCode: null as number | null, error: "Classic branch protection was not fetched." };
  }
  const err = sectionErrorReason(protection, "Branch protection");
  const statusCode = protection.statusCode != null ? Number(protection.statusCode) : null;
  if (err) return { readable: false, section: null, statusCode, error: err };
  return { readable: true, section: protection, statusCode, error: null };
}

const GITHUB_CHECKS: Array<{
  id: string;
  version: number;
  linkedControlIds: string[];
  evaluate: (input: unknown) => CheckDecision;
}> = [
  {
    id: "gh-branch-protection",
    version: 1,
    linkedControlIds: ["CC8.1"],
    evaluate(input) {
      if (!isRecord(input)) return unknownDecision("GitHub payload is missing or invalid.");
      const topErr = topLevelErrorReason(input);
      if (topErr) return unknownDecision(`Unable to inspect branch protection (${topErr}).`);
      const branch = input.defaultBranch ?? input.branch;
      const branchReadable = isRecord(branch) && !sectionErrorReason(branch, "Branch") && typeof branch.protected === "boolean";
      const branchProtected = branchReadable ? (branch.protected as boolean) : null;
      const classic = readGitHubClassicProtectionState(input);
      const ruleset = readGitHubRulesetState(input);

      if (classic.readable && classic.section?.enabled !== false) return { result: "pass", reason: "Classic branch protection policy is configured on default branch." };
      if (ruleset.readable && ruleset.rules.length > 0) return { result: "pass", reason: "Default branch is protected by an active ruleset" };
      if (branchProtected === true) return { result: "pass", reason: "Default branch has branch protection enabled." };

      if (!classic.readable && !ruleset.readable) {
        return unknownDecision(`Unable to confirm protection: neither classic branch protection (${classic.error}) nor rulesets (${ruleset.error}) could be read.`);
      }
      if (!classic.readable && (classic.statusCode === 401 || classic.statusCode === 403)) {
        return unknownDecision(`Classic branch protection could not be read (HTTP ${classic.statusCode}), and no active rulesets cover the default branch.`);
      }
      if (branchProtected === false && (classic.readable || ruleset.readable)) {
        return { result: "fail", reason: "Default branch has neither classic branch protection nor active repository rulesets." };
      }
      if (classic.readable && classic.section?.enabled === false && (!ruleset.readable || ruleset.rules.length === 0)) {
        return { result: "fail", reason: "Default branch protection is explicitly disabled and no active rulesets cover it." };
      }
      return unknownDecision("Default branch protection state is ambiguous.");
    },
  },
  {
    id: "gh-pr-approvals",
    version: 1,
    linkedControlIds: ["CC8.1"],
    evaluate(input) {
      if (!isRecord(input)) return unknownDecision("GitHub payload is missing or invalid.");
      const topErr = topLevelErrorReason(input);
      if (topErr) return unknownDecision(`Unable to inspect PR approval rules (${topErr}).`);
      const branch = input.defaultBranch ?? input.branch;
      const branchProtected = isRecord(branch) && typeof branch.protected === "boolean" ? branch.protected : null;
      const classic = readGitHubClassicProtectionState(input);
      const ruleset = readGitHubRulesetState(input);

      let rulesetHasPrRule = false;
      let rulesetMaxApprovals: number | null = null;
      let rulesetAmbiguous = false;

      if (ruleset.readable) {
        const prRules = ruleset.rules.filter((r) => r.type === "pull_request");
        if (prRules.length > 0) {
          rulesetHasPrRule = true;
          for (const rule of prRules) {
            const params = rule.parameters;
            if (!isRecord(params) || typeof params.required_approving_review_count !== "number" || !Number.isFinite(params.required_approving_review_count) || params.required_approving_review_count < 0) {
              rulesetAmbiguous = true;
              continue;
            }
            rulesetMaxApprovals = Math.max(rulesetMaxApprovals ?? 0, params.required_approving_review_count);
          }
          if (rulesetMaxApprovals !== null && rulesetMaxApprovals >= 1) {
            return { result: "pass", reason: `GitHub ruleset requires ${rulesetMaxApprovals} approving pull request review(s) on the default branch.` };
          }
        }
      }

      let classicExplicitlyZeroOrNull = false;
      let classicAmbiguous = false;

      if (classic.readable && classic.section) {
        if (classic.section.required_pull_request_reviews === null) {
          classicExplicitlyZeroOrNull = true;
        } else if (!isRecord(classic.section.required_pull_request_reviews)) {
          classicAmbiguous = true;
        } else {
          const count = classic.section.required_pull_request_reviews.required_approving_review_count;
          if (typeof count !== "number" || !Number.isFinite(count) || count < 0) {
            classicAmbiguous = true;
          } else if (count >= 1) {
            return { result: "pass", reason: `Default branch requires ${count} approving pull request review(s).` };
          } else {
            classicExplicitlyZeroOrNull = true;
          }
        }
      }

      if (!classic.readable && !ruleset.readable) {
        return unknownDecision(`Unable to inspect PR approval rules: neither branch protection (${classic.error}) nor rulesets (${ruleset.error}) could be read.`);
      }
      if (rulesetAmbiguous || classicAmbiguous) {
        return unknownDecision("Pull request review configuration is missing or has ambiguous required_approving_review_count.");
      }
      if (!classic.readable && (classic.statusCode === 401 || classic.statusCode === 403)) {
        return unknownDecision(`Branch protection could not be read (HTTP ${classic.statusCode}) and no ruleset enforces >= 1 PR approval.`);
      }
      if (classicExplicitlyZeroOrNull && (!ruleset.readable || !rulesetHasPrRule || (rulesetMaxApprovals !== null && rulesetMaxApprovals < 1))) {
        return { result: "fail", reason: "Branch protection policy is readable and requires 0 approving pull request reviews (minimum 1 required)." };
      }
      if (ruleset.readable && rulesetHasPrRule && rulesetMaxApprovals !== null && rulesetMaxApprovals < 1) {
        return { result: "fail", reason: `GitHub ruleset requires ${rulesetMaxApprovals} approving pull request review(s) (minimum 1 required).` };
      }
      if (ruleset.readable && !rulesetHasPrRule) {
        return { result: "fail", reason: "No pull request approval rule found in repository rulesets or classic branch protection." };
      }
      if (branchProtected === false && classic.readable) {
        return { result: "fail", reason: "Default branch has no classic protection and no pull request approval requirement." };
      }
      return unknownDecision("Pull request approval policy could not be definitively determined.");
    },
  },
  {
    id: "gh-org-2fa",
    version: 1,
    linkedControlIds: ["CC6.1", "CC6.2"],
    evaluate(input) {
      if (!isRecord(input)) return unknownDecision("GitHub payload is missing or invalid.");
      const topErr = topLevelErrorReason(input);
      if (topErr) return unknownDecision(`Unable to inspect organization 2FA policy (${topErr}).`);
      const org = input.organization ?? input.org;
      if (!isRecord(org)) return unknownDecision("GitHub organization metadata was not fetched.");
      const err = sectionErrorReason(org, "Organization");
      if (err) return unknownDecision(err);
      if (typeof org.two_factor_requirement_enabled !== "boolean") {
        return unknownDecision("GitHub did not provide an organization 2FA policy.");
      }
      return org.two_factor_requirement_enabled
        ? { result: "pass", reason: "GitHub organization enforces two-factor authentication for all members." }
        : { result: "fail", reason: "GitHub organization two_factor_requirement_enabled is false." };
    },
  },
];

async function safeGetJson(url: string, headers: Record<string, string>) {
  try {
    const res = await fetch(url, { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(10000) });
    const body = await res.json();
    return {
      status: res.status,
      ok: res.ok,
      body,
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch {
    return {
      status: 0,
      ok: false,
      body: null,
      error: "GitHub request failed",
    };
  }
}

async function collectGitHubWithToken(owner: string, repo: string, org: string, token: string, repositoryId: number, accountId: number, personal: boolean) {
  const fetchedAt = new Date().toISOString();
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2026-03-10",
    "User-Agent": "aegis-grc-scheduled-scans",
    Authorization: `Bearer ${token}`,
  };

  const repoRes = await safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, headers);
  if (!repoRes.ok) {
    return { provider: "github", owner, repo, org, fetchedAt, fetchError: { status: repoRes.status || undefined, message: repoRes.error } };
  }
  if (repoRes.body?.id !== repositoryId || repoRes.body?.owner?.id !== accountId ||
      typeof repoRes.body?.default_branch !== "string" || !repoRes.body.default_branch) {
    return { provider: "github", owner, repo, org, fetchedAt, fetchError: { message: "Repository identity or default branch unavailable." } };
  }
  const defaultBranchName = repoRes.body.default_branch;
  const [branchRes, protectionRes, branchRulesRes, orgRes] = await Promise.all([
    safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(defaultBranchName)}`, headers),
    safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(defaultBranchName)}/protection`, headers),
    safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/rules/branches/${encodeURIComponent(defaultBranchName)}`, headers),
    personal ? { ok: false, body: null, status: 0, error: "Personal account has no organization policy." } : safeGetJson(`https://api.github.com/orgs/${encodeURIComponent(org)}`, headers),
  ]);

  const branchProtected = branchRes.ok ? branchRes.body?.protected : undefined;
  return {
    provider: "github",
    owner,
    repo,
    org,
    fetchedAt,
    repoMeta: { full_name: repoRes.body?.full_name ?? `${owner}/${repo}`, default_branch: defaultBranchName, private: repoRes.body?.private ?? null },
    defaultBranch: branchRes.ok
      ? { statusCode: branchRes.status, name: branchRes.body?.name ?? defaultBranchName, protected: branchProtected }
      : { statusCode: branchRes.status, error: branchRes.error ?? "Could not read default branch." },
    branchProtection: protectionRes.ok && isRecord(protectionRes.body) && typeof protectionRes.body.url === "string"
      ? {
          statusCode: protectionRes.status,
          enabled: true,
          required_pull_request_reviews: protectionRes.body?.required_pull_request_reviews,
          enforce_admins: protectionRes.body?.enforce_admins ?? null,
        }
      : { statusCode: protectionRes.status, error: protectionRes.error ?? "Could not read branch protection." },
    branchRules: branchRulesRes.ok && Array.isArray(branchRulesRes.body) && branchRulesRes.body.every((rule: unknown) => isRecord(rule) && typeof rule.type === "string")
      ? { statusCode: branchRulesRes.status, rules: branchRulesRes.body }
      : { statusCode: branchRulesRes.status, error: branchRulesRes.error ?? "Could not read branch rulesets." },
    organization: orgRes.ok && orgRes.body?.id === accountId
      ? { statusCode: orgRes.status, login: orgRes.body?.login ?? org, two_factor_requirement_enabled: orgRes.body?.two_factor_requirement_enabled }
      : { statusCode: orgRes.status, error: orgRes.error ?? "Could not read GitHub organization." },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const schedulerSecret = Deno.env.get("SCHEDULER_SECRET") || "";
    const githubAppId = Deno.env.get("GITHUB_APP_ID") || "";
    const githubAppPrivateKey = Deno.env.get("GITHUB_APP_PRIVATE_KEY") || "";

    if (!supabaseUrl || !allowedBackend(supabaseUrl) || !serviceKey) return json({ error: "Server misconfigured" }, 500);

    const admin = createClient(supabaseUrl, serviceKey);
    const body = await req.json().catch(() => ({}));
    const reqSchedulerSecret = req.headers.get("x-scheduler-secret") ?? "";
    const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();

    const isCronAuth =
      (Boolean(schedulerSecret) && reqSchedulerSecret === schedulerSecret) ||
      bearer === serviceKey;

    let callerUserId: string | null = null;
    let adminOrgFilter: string | null = null;

    if (!isCronAuth) {
      if (!bearer) return json({ error: "Missing authorization token" }, 401);
      const { data: userData, error: userErr } = await admin.auth.getUser(bearer);
      if (userErr || !userData?.user) return json({ error: "Invalid session" }, 401);
      callerUserId = userData.user.id;

      const requestedOrgId = String(body?.organization_id ?? "").trim();
      const scheduleId = String(body?.schedule_id ?? "").trim();

      let targetOrgId = requestedOrgId;
      if (!targetOrgId && scheduleId) {
        const { data: sched } = await admin
          .from("scan_schedules")
          .select("organization_id")
          .eq("id", scheduleId)
          .maybeSingle();
        targetOrgId = sched?.organization_id ?? "";
      }
      if (!targetOrgId) return json({ error: "organization_id or schedule_id is required" }, 400);

      const { data: membership } = await admin
        .from("organization_memberships")
        .select("role")
        .eq("organization_id", targetOrgId)
        .eq("user_id", callerUserId)
        .eq("status", "active")
        .maybeSingle();

      if (!membership || !["super_admin", "org_admin"].includes(membership.role)) {
        return json({ error: "Organization admin access required" }, 403);
      }
      adminOrgFilter = targetOrgId;
    }

    const scheduleId = typeof body?.schedule_id === "string" ? body.schedule_id.trim() : "";
    const manual = !!adminOrgFilter && !!scheduleId;
    let query = admin.from("scan_schedules")
      .select("*,connection:github_connections!inner(organization_id,installation_id,account_login,account_id,account_type)");
    if (adminOrgFilter) query = query.eq("organization_id", adminOrgFilter);
    if (scheduleId) query = query.eq("id", scheduleId);
    if (!manual) query = query.eq("enabled", true);
    if (!adminOrgFilter && !scheduleId && !body?.force) {
      query = query.lte("next_run_at", new Date().toISOString());
    }

    const { data: schedules, error: schedErr } = await query.order("next_run_at").limit(50);
    if (schedErr) throw schedErr;

    const controlCodes = Array.from(new Set(GITHUB_CHECKS.flatMap((c) => c.linkedControlIds)));
    const { data: fcRows } = await admin
      .from("framework_controls")
      .select("id, control_id, frameworks!inner(slug)")
      .eq("frameworks.slug", "soc2")
      .in("control_id", controlCodes);
    const controlIdByCode = new Map<string, string>((fcRows ?? []).map((r: any) => [r.control_id, r.id]));

    const summaries: Array<{
      schedule_id: string;
      organization_id: string;
      target: string;
      status: CheckResultState;
      counts: { pass: number; fail: number; unknown: number };
    }> = [];

    for (const sched of schedules ?? []) {
      if (!verifiedTarget(sched, adminOrgFilter)) continue;
      const owner = String(sched.owner ?? "").trim();
      const repo = String(sched.repo ?? "").trim();
      const orgName = owner;
      const accountRepoId = `${owner}/${repo}`;
      const capturedAt = new Date().toISOString();

      let rawPayload: unknown;
      let tokenError: string | null = null;

      try {
        const jwt = await appJwt({ appId: githubAppId, privateKey: githubAppPrivateKey });
        const token = await installationToken(jwt, sched.installation_id, {
          id: sched.repository_id, organization: sched.connection.account_type === "Organization",
        });
        rawPayload = await collectGitHubWithToken(owner, repo, orgName, token, sched.repository_id,
          sched.connection.account_id, sched.connection.account_type === "User");
      } catch {
        tokenError = "GitHub access could not be verified for this repository.";
      }

      if (tokenError) {
        rawPayload = {
          provider: "github",
          owner,
          repo,
          org: orgName,
          fetchedAt: capturedAt,
          installation_id: sched.installation_id,
          fetchError: { message: tokenError },
        };
      }

      // A disconnect or repository removal during collection invalidates the target.
      const { data: current, error: targetError } = await admin.from("scan_schedules")
        .select("id").eq("id", sched.id).eq("connection_id", sched.connection_id)
        .eq("organization_id", sched.organization_id).eq("repository_id", sched.repository_id).maybeSingle();
      if (targetError) throw targetError;
      if (!current) continue;
      rawPayload = stripSensitiveFields(rawPayload);
      const sha256Hash = await sha256CanonicalHex(rawPayload);
      const actorId = callerUserId ?? sched.created_by ?? null;

      const { data: evidenceRow, error: evErr } = await admin
        .from("evidence")
        .insert({
          organization_id: sched.organization_id,
          title: `${manual ? "Manual" : "Scheduled"} GitHub App scan — ${accountRepoId}`,
          type: "json",
          description: "Read-only GitHub App compliance scan",
          owner_id: actorId,
          file_path: null,
          mime_type: "application/json",
          status: isRecord(rawPayload) && rawPayload.fetchError ? "pending" : "approved",
          version: 1,
          source: "github",
          account_repo_id: accountRepoId,
          raw_payload: rawPayload,
          sha256_hash: sha256Hash,
          captured_at: capturedAt,
        })
        .select()
        .single();
      if (evErr) throw evErr;

      const resultRows = [];
      const decisions: CheckDecision[] = [];
      for (const check of GITHUB_CHECKS) {
        let decision: CheckDecision;
        try {
          decision = check.evaluate(rawPayload);
          if (!["pass", "fail", "unknown"].includes(decision.result)) {
            decision = unknownDecision("Invalid check state coerced to unknown.");
          }
        } catch (e: any) {
          decision = unknownDecision(`Check error: ${redactGitHubSecrets(String(e?.message ?? "unknown error"))}`);
        }

        decisions.push(decision);
        for (const controlCode of check.linkedControlIds) {
          resultRows.push({
            organization_id: sched.organization_id,
            check_id: check.id,
            result: decision.result,
            evidence_id: evidenceRow.id,
            control_id: controlIdByCode.get(controlCode) ?? null,
            control_code: controlCode,
            rule_version: check.version,
            reason: decision.reason,
            evaluated_at: capturedAt,
            evaluated_by: actorId,
          });
        }
      }

      // Inserting into check_results fires trg_check_results_regression_notify for pass -> fail
      const { error: resErr } = await admin.from("check_results").insert(resultRows);
      if (resErr) throw resErr;

      const counts = {
        pass: decisions.filter((r) => r.result === "pass").length,
        fail: decisions.filter((r) => r.result === "fail").length,
        unknown: decisions.filter((r) => r.result === "unknown").length,
      };
      const overallStatus: CheckResultState =
        counts.fail > 0 ? "fail" : counts.pass > 0 && counts.pass === GITHUB_CHECKS.length ? "pass" : "unknown";

      await admin.from("activity_logs").insert({
        organization_id: sched.organization_id,
        actor_id: actorId,
        action: "compliance_check_run",
        resource_type: "evidence",
        resource_id: evidenceRow.id,
        metadata: {
          scheduled: !manual,
          provider: "github_app",
          installation_id: sched.installation_id,
          account_repo_id: accountRepoId,
          sha256_hash: sha256Hash,
          counts,
        },
      });

      const nextRun = new Date();
      nextRun.setUTCDate(nextRun.getUTCDate() + 1);
      nextRun.setUTCHours(6, 0, 0, 0);
      await admin
        .from("scan_schedules")
        .update({
          last_run_at: capturedAt,
          ...(!manual && { next_run_at: nextRun.toISOString() }),
          last_status: overallStatus,
          last_error: tokenError,
          updated_at: capturedAt,
        })
        .eq("id", sched.id);

      summaries.push({
        schedule_id: sched.id,
        organization_id: sched.organization_id,
        target: accountRepoId,
        status: overallStatus,
        counts,
      });
    }

    return json({ processed: summaries.length, summaries });
  } catch {
    return json({ error: "Could not complete GitHub checks." }, 500);
  }
});
