// AEGIS GRC — run-compliance-checks
//
// Deterministic compliance check engine Edge Function.
//   * No LLM is ever involved in pass/fail/unknown decisions.
//   * "unknown" is returned whenever data cannot be fetched or is ambiguous.
//   * GitHub scans mint a short-lived (1h) read-only installation token scoped to the
//     chosen repository using the org's verified GitHub App connection. Client-supplied tokens
//     are rejected and tokens are never stored, logged, or returned.
//   * Evidence is strictly append-only (INSERT only) with canonical SHA-256 hash.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  collectGitHubPayloadForOrgConnection,
  inspectGitHubAppConfig,
  parseRateLimitHint,
} from "../_shared/githubConnect.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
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

const unknown = (reason: string): CheckDecision => ({ result: "unknown", reason });

function redactGitHubSecrets(text: string): string {
  return text.replace(/(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/g, "[REDACTED]");
}

const SENSITIVE_KEY_RE = /^(?:token|access_?token|refresh_?token|gh_?token|github_?token|pat|secret|client_?secret|secret_?key|(?:aws_?)?secret_?access_?key|(?:aws_?)?session_?token|access_?key_?secret|password|passwd|authorization|api_?key|private_?key)$/i;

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
  if (payload.fetchError != null && !err) return 'Data could not be fetched.';
  if (!err) return null;
  if (typeof err === "string") return err;
  if (isRecord(err)) {
    const status = err.status != null ? `HTTP ${err.status}` : "";
    const msg = typeof err.message === "string" && err.message.trim() ? err.message : "API fetch error";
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
  const rulesets = input.rulesets;
  if (isRecord(rulesets)) {
    const err = sectionErrorReason(rulesets, "Rulesets");
    if (err) return { readable: false, rules: [] as Record<string, unknown>[], error: err };
    if (Array.isArray(rulesets.rules)) {
      return { readable: true, rules: rulesets.rules.filter(isRecord), error: null };
    }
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

const CHECKS: Array<{
  id: string;
  version: number;
  source: "github";
  linkedControlIds: string[];
  evaluate: (input: unknown) => CheckDecision;
}> = [
  {
    id: "gh-branch-protection",
    version: 1,
    source: "github",
    linkedControlIds: ["CC8.1"],
    evaluate(input) {
      if (!isRecord(input)) return unknown("GitHub payload is missing or invalid.");
      const topErr = topLevelErrorReason(input);
      if (topErr) return unknown(`Unable to inspect branch protection (${topErr}).`);
      const branch = input.defaultBranch ?? input.branch;
      const branchReadable = isRecord(branch) && !sectionErrorReason(branch, "Branch") && typeof branch.protected === "boolean";
      const branchProtected = branchReadable ? (branch.protected as boolean) : null;
      const classic = readGitHubClassicProtectionState(input);
      const ruleset = readGitHubRulesetState(input);

      if (classic.readable && classic.section?.enabled !== false) return { result: "pass", reason: "Classic branch protection policy is configured on default branch." };
      if (ruleset.readable && ruleset.rules.length > 0) return { result: "pass", reason: "Default branch is protected by an active ruleset" };
      if (branchProtected === true) return { result: "pass", reason: "Default branch has branch protection enabled." };

      if (!classic.readable && !ruleset.readable) {
        return unknown(`Unable to confirm protection: neither classic branch protection (${classic.error}) nor rulesets (${ruleset.error}) could be read.`);
      }
      if (!classic.readable && (classic.statusCode === 401 || classic.statusCode === 403)) {
        return unknown(`Classic branch protection could not be read (HTTP ${classic.statusCode}), and no active rulesets cover the default branch.`);
      }
      if (branchProtected === false && (classic.readable || ruleset.readable)) {
        return { result: "fail", reason: "Default branch has neither classic branch protection nor active repository rulesets." };
      }
      if (classic.readable && classic.section?.enabled === false && (!ruleset.readable || ruleset.rules.length === 0)) {
        return { result: "fail", reason: "Default branch protection is explicitly disabled and no active rulesets cover it." };
      }
      return unknown("Default branch protection state is ambiguous.");
    },
  },
  {
    id: "gh-pr-approvals",
    version: 1,
    source: "github",
    linkedControlIds: ["CC8.1"],
    evaluate(input) {
      if (!isRecord(input)) return unknown("GitHub payload is missing or invalid.");
      const topErr = topLevelErrorReason(input);
      if (topErr) return unknown(`Unable to inspect PR approval rules (${topErr}).`);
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
        return unknown(`Unable to inspect PR approval rules: neither branch protection (${classic.error}) nor rulesets (${ruleset.error}) could be read.`);
      }
      if (rulesetAmbiguous || classicAmbiguous) {
        return unknown("Pull request review configuration is missing or has ambiguous required_approving_review_count.");
      }
      if (!classic.readable && (classic.statusCode === 401 || classic.statusCode === 403)) {
        return unknown(`Branch protection could not be read (HTTP ${classic.statusCode}) and no ruleset enforces >= 1 PR approval.`);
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
      return unknown("Pull request approval policy could not be definitively determined.");
    },
  },
  {
    id: "gh-org-2fa",
    version: 1,
    source: "github",
    linkedControlIds: ["CC6.1", "CC6.2"],
    evaluate(input) {
      if (!isRecord(input)) return unknown("GitHub payload is missing or invalid.");
      const topErr = topLevelErrorReason(input);
      if (topErr) return unknown(`Unable to inspect organization 2FA policy (${topErr}).`);
      const org = input.organization ?? input.org;
      if (!isRecord(org)) return unknown("GitHub organization metadata was not fetched.");
      const err = sectionErrorReason(org, "Organization");
      if (err) return unknown(err);
      if (typeof org.two_factor_requirement_enabled !== "boolean") {
        return unknown("Organization 2FA requirement is unreadable (often requires org-admin read scope).");
      }
      return org.two_factor_requirement_enabled
        ? { result: "pass", reason: "GitHub organization enforces two-factor authentication for all members." }
        : { result: "fail", reason: "GitHub organization does not enforce two-factor authentication." };
    },
  },
];

async function safeGetJson(url: string, headers: Record<string, string>) {
  try {
    const res = await fetch(url, { method: "GET", headers });
    const body = await res.json().catch(() => ({}));
    const rawMsg = String(body?.message || `HTTP ${res.status}`);
    const rateHint = !res.ok && (res.status === 429 || res.status === 403)
      ? parseRateLimitHint(res.headers, rawMsg)
      : null;
    return {
      status: res.status,
      ok: res.ok,
      body,
      error: res.ok ? undefined : redactGitHubSecrets(rateHint ?? rawMsg),
    };
  } catch (error: any) {
    return {
      status: 0,
      ok: false,
      body: null,
      error: redactGitHubSecrets(String(error?.message ?? "Network request failed")),
    };
  }
}

async function collectGitHub(owner: string, repo: string, org: string, token?: string) {
  const fetchedAt = new Date().toISOString();
  if (!owner || !repo) {
    return { provider: "github", owner, repo, org, fetchedAt, fetchError: { message: "GitHub owner and repository are required." } };
  }
  const trimmedToken = token?.trim() ?? "";
  if (!trimmedToken) {
    return {
      provider: "github",
      owner,
      repo,
      org,
      fetchedAt,
      fetchError: { status: 401, message: "A read-only GitHub token is required for GitHub checks (anonymous GitHub requests are disabled)." },
    };
  }
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "aegis-grc-compliance-checks",
    Authorization: `Bearer ${trimmedToken}`,
  };

  const repoRes = await safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, headers);
  if (!repoRes.ok) {
    return { provider: "github", owner, repo, org, fetchedAt, fetchError: { status: repoRes.status || undefined, message: repoRes.error } };
  }
  const defaultBranchName = String(repoRes.body?.default_branch || "main");
  const [branchRes, protectionRes, branchRulesRes, orgRes] = await Promise.all([
    safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(defaultBranchName)}`, headers),
    safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(defaultBranchName)}/protection`, headers),
    safeGetJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/rules/branches/${encodeURIComponent(defaultBranchName)}`, headers),
    safeGetJson(`https://api.github.com/orgs/${encodeURIComponent(org)}`, headers),
  ]);

  const branchProtected = branchRes.ok ? branchRes.body?.protected : undefined;
  // Never coerce a 404 on /protection into a 200; preserve the actual HTTP status.
  const branchProtection = protectionRes.ok
    ? {
        statusCode: protectionRes.status,
        enabled: true,
        required_pull_request_reviews: protectionRes.body?.required_pull_request_reviews ?? null,
        enforce_admins: protectionRes.body?.enforce_admins ?? null,
      }
    : {
        statusCode: protectionRes.status,
        error: protectionRes.error ?? "Could not read branch protection.",
      };

  const branchRules = branchRulesRes.ok && Array.isArray(branchRulesRes.body)
    ? { statusCode: branchRulesRes.status, rules: branchRulesRes.body }
    : { statusCode: branchRulesRes.status, error: branchRulesRes.error ?? "Could not read branch rulesets." };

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
    branchProtection,
    branchRules,
    organization: orgRes.ok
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
    if (!supabaseUrl || !serviceKey) return json({ error: "Server misconfigured" }, 500);

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Missing authorization token" }, 401);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return json({ error: "Invalid session" }, 401);

    const body = await req.json().catch(() => ({}));
    const organizationId = String(body?.organization_id ?? "");
    const source = String(body?.source ?? "");
    if (!organizationId) return json({ error: "organization_id is required" }, 400);
    if (source !== "github" || "aws_snapshot" in body) {
      return json({ error: "Use aws-audit for role-based AWS checks." }, 400);
    }
    if (isRecord(body?.github) && typeof body.github.token === "string" && body.github.token.trim().length > 0) {
      return json({ error: "Client GitHub tokens are not accepted; use the connected GitHub App." }, 400);
    }

    const { data: membership } = await admin
      .from("organization_memberships")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .maybeSingle();
    if (!membership) return json({ error: "Not a member of this organization" }, 403);

    const { data: conn, error: connErr } = await admin
      .from("github_connections")
      .select("id, installation_id, account_login, account_type, status")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (connErr) throw connErr;

    const owner = String(body?.github?.owner ?? conn?.account_login ?? "").trim();
    const rawRepo = String(body?.github?.repo ?? "").trim();
    const repo = rawRepo.includes("/") ? rawRepo.split("/").pop()!.trim() : rawRepo;
    const org = String(body?.github?.org ?? owner).trim();
    const repositoryId = typeof body?.github?.repository_id === "number" ? body.github.repository_id : undefined;
    if (!owner || !repo) {
      return json({ error: "GitHub owner and repository are required." }, 400);
    }

    const { configured, config } = inspectGitHubAppConfig((name) => Deno.env.get(name), supabaseUrl);
    const { rawPayload: collectedPayload } = await collectGitHubPayloadForOrgConnection({
      connection: conn ?? null,
      appConfig: {
        configured,
        appId: config.appId,
        privateKey: config.privateKey,
      },
      owner,
      repo,
      org,
      repositoryId,
      collectWithToken: (o, r, g, installToken) => collectGitHub(o, r, g, installToken),
      markConnectionRemoved: async (connectionId) => {
        const nowIso = new Date().toISOString();
        await admin
          .from("github_connections")
          .update({ status: "removed", updated_at: nowIso })
          .eq("id", connectionId);
        await admin
          .from("scan_schedules")
          .update({ enabled: false, updated_at: nowIso })
          .eq("organization_id", organizationId);
      },
      markConnectionVerified: async (connectionId) => {
        const nowIso = new Date().toISOString();
        await admin
          .from("github_connections")
          .update({ last_verified_at: nowIso, updated_at: nowIso })
          .eq("id", connectionId);
      },
    });

    const accountRepoId = `${owner}/${repo}`;
    const rawPayload = stripSensitiveFields(collectedPayload);
    const capturedAt = new Date().toISOString();
    const sha256Hash = await sha256CanonicalHex(rawPayload);

    const { data: evidenceRow, error: evErr } = await admin
      .from("evidence")
      .insert({
        organization_id: organizationId,
        title: `GitHub scan — ${accountRepoId}`,
        type: "json",
        description: `Automated ${source} compliance evidence capture`,
        owner_id: userData.user.id,
        file_path: null,
        mime_type: "application/json",
        status: isRecord(rawPayload) && rawPayload.fetchError != null ? "pending" : "approved",
        version: 1,
        source,
        account_repo_id: accountRepoId,
        raw_payload: rawPayload,
        sha256_hash: sha256Hash,
        captured_at: capturedAt,
      })
      .select()
      .single();
    if (evErr) throw evErr;

    const checks = CHECKS.filter((c) => c.source === source);
    const controlCodes = Array.from(new Set(checks.flatMap((c) => c.linkedControlIds)));
    const { data: fcRows } = await admin
      .from("framework_controls")
      .select("id, control_id, frameworks!inner(slug)")
      .eq("frameworks.slug", "soc2")
      .in("control_id", controlCodes);
    const controlIdByCode = new Map<string, string>((fcRows ?? []).map((r: any) => [r.control_id, r.id]));

    const resultRows: any[] = [];
    for (const check of checks) {
      let decision: CheckDecision;
      try {
        decision = check.evaluate(rawPayload);
        if (!["pass", "fail", "unknown"].includes(decision.result)) {
          decision = unknown("Invalid check state coerced to unknown.");
        }
      } catch (e: any) {
        decision = unknown(`Check error: ${redactGitHubSecrets(String(e?.message ?? "unknown error"))}`);
      }

      for (const controlCode of check.linkedControlIds) {
        resultRows.push({
          organization_id: organizationId,
          check_id: check.id,
          result: decision.result,
          evidence_id: evidenceRow.id,
          control_id: controlIdByCode.get(controlCode) ?? null,
          control_code: controlCode,
          rule_version: check.version,
          reason: decision.reason,
          evaluated_at: capturedAt,
          evaluated_by: userData.user.id,
        });
      }
    }

    const { data: insertedResults, error: resErr } = await admin
      .from("check_results")
      .insert(resultRows)
      .select();
    if (resErr) throw resErr;

    await admin.from("activity_logs").insert({
      organization_id: organizationId,
      actor_id: userData.user.id,
      action: "compliance_check_run",
      resource_type: "evidence",
      resource_id: evidenceRow.id,
      metadata: {
        source,
        account_repo_id: accountRepoId,
        sha256_hash: sha256Hash,
        counts: {
          pass: resultRows.filter((r) => r.result === "pass").length,
          fail: resultRows.filter((r) => r.result === "fail").length,
          unknown: resultRows.filter((r) => r.result === "unknown").length,
        },
      },
    });

    return json({
      evidence: {
        id: evidenceRow.id,
        organization_id: organizationId,
        source,
        account_repo_id: accountRepoId,
        raw_payload: rawPayload,
        sha256_hash: sha256Hash,
        captured_at: capturedAt,
      },
      results: insertedResults ?? resultRows,
    });
  } catch {
    return json({ error: "Compliance check scan failed." }, 500);
  }
});
