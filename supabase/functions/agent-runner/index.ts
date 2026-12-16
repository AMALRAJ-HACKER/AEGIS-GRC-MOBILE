// AEGIS GRC — agent-runner
//
// Human-in-the-loop agents for evidence gaps, risk triage, evidence matching and
// pentest finding mapping. Every write is stored as a pending agent_action; the
// client approves or rejects it through the apply_agent_action RPC.
//
// Security:
//   * Requires a valid Supabase JWT.
//   * Verifies the caller is an active member of the requested organization.
//   * Uses the service role only after that check.
//   * Never writes business records directly — only proposals.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "has", "have",
  "not", "but", "you", "your", "our", "all", "any", "can", "will", "must", "should", "may",
  "control", "controls", "risk", "risks", "evidence", "requirement", "requirements", "system",
  "information", "organization", "organisation", "management", "process", "ensure", "using",
]);

const tokenise = (value: unknown): string[] =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));

const overlapScore = (query: string, target: string): number => {
  const q = new Set(tokenise(query));
  const t = new Set(tokenise(target));
  if (!q.size || !t.size) return 0;
  let shared = 0;
  q.forEach((token) => { if (t.has(token)) shared += 1; });
  return shared / Math.sqrt(q.size * t.size);
};

const addDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const severityRank = (severity: string | null | undefined) =>
  ({ critical: 4, high: 3, medium: 2, low: 1, info: 0 } as any)[String(severity ?? "").toLowerCase()] ?? 2;

const inferRiskCategory = (text: string): string => {
  const t = text.toLowerCase();
  if (/(vulnerab|patch|malware|phish|access|password|mfa|encrypt|network|cloud|server|database|application|software|hardware|ddos|breach|hack)/.test(t)) return "Technical";
  if (/(regulat|compliance|iso|soc|gdpr|dpdp|cert-in|rbi|audit|policy|legal|privacy|licen)/.test(t)) return "Compliance";
  if (/(budget|cost|revenue|fraud|financial|cash|payment|invoice|tax)/.test(t)) return "Financial";
  if (/(compet|market|reputation|brand|strategy|merger|acquisition|customer|partner)/.test(t)) return "Strategic";
  if (/(process|staff|people|vendor|third.party|supplier|continuity|supply|operations|outsourc)/.test(t)) return "Operational";
  return "Other";
};

const inferRiskScores = (risk: any): { likelihood: number; impact: number } => {
  const text = `${risk.title ?? ""} ${risk.description ?? ""} ${risk.category ?? ""}`.toLowerCase();
  const base = severityRank(risk.severity);
  let likelihood = Math.max(2, Math.min(5, base));
  let impact = Math.max(2, Math.min(5, base));
  if (/(critical|severe|outage|ransomware|breach|data loss|regulatory|fine)/.test(text)) {
    likelihood = Math.max(likelihood, 4);
    impact = 5;
  } else if (/(likely|frequent|recurring|known|active|exploit)/.test(text)) {
    likelihood = Math.max(likelihood, 4);
  } else if (/(rare|unlikely|theoretical|low)/.test(text)) {
    likelihood = Math.min(likelihood, 2);
  }
  return { likelihood, impact };
};

const controlOf = (assessment: any) => {
  const raw = assessment.framework_controls;
  const fc = Array.isArray(raw) ? raw[0] : raw;
  return {
    assessmentId: assessment.id,
    status: assessment.status,
    ownerId: assessment.owner_id ?? null,
    controlCode: fc?.control_id ?? "Control",
    title: fc?.title ?? "Untitled control",
    description: fc?.description ?? "",
    guidance: fc?.implementation_guidance ?? "",
    framework: fc?.frameworks?.name ?? "Framework",
  };
};

const matchControls = (text: string, assessments: any[], limit = 3) =>
  assessments
    .map((assessment) => {
      const control = controlOf(assessment);
      const haystack = [control.controlCode, control.title, control.description, control.guidance, control.framework].join(" ");
      const lexical = overlapScore(text, haystack);
      const codeHit = control.controlCode && text.toLowerCase().includes(String(control.controlCode).toLowerCase()) ? 0.25 : 0;
      return { ...control, score: Math.min(0.99, lexical + codeHit) };
    })
    .filter((row) => row.score >= 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

const evidenceReason = (linked: any[]): string | null => {
  if (!linked.length) return "The control has no linked evidence.";
  const now = Date.now();
  if (linked.every((e) => e.expiry_date && new Date(e.expiry_date).getTime() < now)) {
    return "Every linked evidence item is expired.";
  }
  if (linked.some((e) => String(e.status) === "pending")) {
    return "At least one linked evidence item is still pending review.";
  }
  if (linked.some((e) => e.expiry_date && new Date(e.expiry_date).getTime() < now + 30 * 86400000)) {
    return "Linked evidence expires within 30 days.";
  }
  return null;
};

async function callOpenAI(key: string, model: string, prompt: string): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "You are AEGIS GRC. Return only valid JSON. Never invent compliance facts." },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const data = await res.json();
  return String(data?.choices?.[0]?.message?.content ?? "");
}

async function callGemini(key: string, model: string, prompt: string): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `You are AEGIS GRC. Return only valid JSON. Never invent compliance facts.\n\n${prompt}` }] }],
        generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
      }),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const data = await res.json();
  return String(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "");
}

function extractJson(text: string): any {
  const cleaned = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { /* ignore */ }
    }
    const objStart = cleaned.indexOf("{");
    const objEnd = cleaned.lastIndexOf("}");
    if (objStart >= 0 && objEnd > objStart) {
      try { return JSON.parse(cleaned.slice(objStart, objEnd + 1)); } catch { /* ignore */ }
    }
  }
  return null;
}

async function riskSuggestionsWithLLM(risks: any[]): Promise<{ map: Map<string, any>; model: string | null }> {
  const openaiKey = Deno.env.get("OPENAI_API_KEY") || "";
  const geminiKey = Deno.env.get("GEMINI_API_KEY") || "";
  const genericKey = Deno.env.get("AI_PROVIDER_API_KEY") || "";
  let provider = (Deno.env.get("AI_PROVIDER") || "").toLowerCase();
  let key = genericKey || openaiKey || geminiKey;
  if (!provider) {
    if (geminiKey) provider = "gemini";
    else if (openaiKey) provider = "openai";
    else if (/^AIza/.test(genericKey)) provider = "gemini";
    else provider = "openai";
  }
  if (!key) key = provider === "gemini" ? geminiKey : openaiKey;
  if (!key || !risks.length) return { map: new Map(), model: null };

  const model = Deno.env.get("AI_MODEL") || (provider === "gemini" ? "gemini-1.5-flash" : "gpt-4o-mini");
  const prompt = [
    "Triage these GRC risks. Return a JSON array with one object per risk.",
    "Each object: risk_id, category (Operational|Technical|Compliance|Strategic|Financial|Other),",
    "likelihood (1-5), impact (1-5), mitigation_plan (one concrete paragraph), rationale (one sentence), confidence (0-1).",
    "Use only the supplied risk text. Do not invent facts.",
    JSON.stringify(risks.map((r) => ({
      risk_id: r.id,
      title: r.title,
      description: r.description,
      category: r.category,
      severity: r.severity,
      likelihood: r.likelihood,
      impact: r.impact,
    }))),
  ].join("\n");

  try {
    const raw = provider === "gemini"
      ? await callGemini(key, model, prompt)
      : await callOpenAI(key, model, prompt);
    const parsed = extractJson(raw);
    const list = Array.isArray(parsed) ? parsed : parsed?.risks ?? parsed?.results ?? [];
    const map = new Map<string, any>();
    for (const item of list) {
      if (item?.risk_id) map.set(String(item.risk_id), item);
    }
    return { map, model };
  } catch (error) {
    console.warn("[AEGIS] LLM risk triage unavailable:", (error as any)?.message ?? error);
    return { map: new Map(), model: null };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "Server misconfigured" }, 500);

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Missing authorization token" }, 401);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return json({ error: "Invalid session" }, 401);

    const body = await req.json().catch(() => ({}));
    const agentType = String(body?.agent_type ?? "");
    const organizationId = String(body?.organization_id ?? "");
    const input = body?.input ?? {};
    if (!["evidence", "risk", "pentest"].includes(agentType)) {
      return json({ error: "Unknown agent_type" }, 400);
    }
    if (!organizationId) return json({ error: "organization_id is required" }, 400);

    const { data: membership } = await admin
      .from("organization_memberships")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .maybeSingle();
    if (!membership) return json({ error: "Not a member of this organization" }, 403);

    const { data: run, error: runError } = await admin
      .from("agent_runs")
      .insert({
        organization_id: organizationId,
        agent_type: agentType,
        status: "running",
        trigger: "manual",
        input,
        created_by: userData.user.id,
      })
      .select()
      .single();
    if (runError) throw runError;

    const addActions = async (actions: any[]) => {
      if (!actions.length) return [];
      const { data, error } = await admin.from("agent_actions").insert(actions).select();
      if (error) throw error;
      return data ?? [];
    };

    const finish = async (summary: string, model: string | null = null) => {
      await admin.from("agent_runs").update({
        status: "completed",
        summary,
        model,
        completed_at: new Date().toISOString(),
      }).eq("id", run.id);
    };

    let summary = "";
    let actionCount = 0;
    let model: string | null = null;

    if (agentType === "evidence" && input?.evidence_id) {
      // Evidence → control matching
      const [{ data: evidence }, { data: extract }, { data: assessments, error: aErr }] = await Promise.all([
        admin.from("evidence").select("*").eq("organization_id", organizationId).eq("id", input.evidence_id).single(),
        admin.from("evidence_extracts").select("content").eq("evidence_id", input.evidence_id).maybeSingle(),
        admin.from("compliance_assessments")
          .select("id,status,owner_id,framework_controls(control_id,title,description,implementation_guidance,framework_id,frameworks(name))")
          .eq("organization_id", organizationId),
      ]);
      if (aErr) throw aErr;
      if (!evidence) throw new Error("Evidence not found");

      const text = [evidence.title, evidence.description, extract?.content].filter(Boolean).join(" ");
      const matches = matchControls(text, assessments ?? []);
      const actions = matches.map((match) => ({
        run_id: run.id,
        organization_id: organizationId,
        action_type: "link_evidence",
        title: `Link “${evidence.title}” to ${match.controlCode} ${match.title}`,
        rationale: `Evidence text overlaps the control requirement (${(match.score * 100).toFixed(0)}% lexical confidence).`,
        confidence: Math.min(0.95, 0.45 + match.score),
        payload: {
          evidence_id: input.evidence_id,
          control_assessment_id: match.assessmentId,
          source_agent: "evidence-match",
        },
      }));
      await addActions(actions);
      actionCount = actions.length;
      summary = actions.length
        ? `Matched this evidence to ${actions.length} control${actions.length === 1 ? "" : "s"}.`
        : "No confident control match found. Add a description or extract the document text and try again.";

    } else if (agentType === "evidence") {
      // Evidence gap scan
      const [{ data: assessments, error: aErr }, { data: evidenceRows, error: eErr }] = await Promise.all([
        admin.from("compliance_assessments")
          .select("id,status,owner_id,framework_controls(control_id,title,description,implementation_guidance,framework_id,frameworks(name))")
          .eq("organization_id", organizationId),
        admin.from("evidence")
          .select("id,title,status,expiry_date")
          .eq("organization_id", organizationId),
      ]);
      if (aErr) throw aErr;
      if (eErr) throw eErr;

      const evidenceIds = (evidenceRows ?? []).map((e) => e.id);
      let links: any[] = [];
      if (evidenceIds.length) {
        const { data: linkRows, error: lErr } = await admin
          .from("evidence_control_links")
          .select("evidence_id,control_assessment_id")
          .in("evidence_id", evidenceIds);
        if (lErr) throw lErr;
        links = linkRows ?? [];
      }
      const evidenceById = new Map((evidenceRows ?? []).map((e) => [e.id, e]));
      const byAssessment = new Map<string, any[]>();
      for (const link of links) {
        const item = evidenceById.get(link.evidence_id);
        if (!item) continue;
        const list = byAssessment.get(link.control_assessment_id) ?? [];
        list.push(item);
        byAssessment.set(link.control_assessment_id, list);
      }

      const targets = input?.assessment_ids?.length
        ? (assessments ?? []).filter((a) => input.assessment_ids.includes(a.id))
        : (assessments ?? []);

      const actions: any[] = [];
      for (const assessment of targets) {
        if (String(assessment.status) === "not_applicable") continue;
        const control = controlOf(assessment);
        const reason = evidenceReason(byAssessment.get(assessment.id) ?? []);
        if (!reason) continue;
        const implemented = String(assessment.status) === "implemented";
        actions.push({
          run_id: run.id,
          organization_id: organizationId,
          action_type: "create_task",
          title: `Collect evidence: ${control.controlCode} ${control.title}`,
          rationale: `${reason} AEGIS proposes an evidence request for the control owner.`,
          confidence: implemented ? 0.92 : 0.78,
          payload: {
            title: `Provide evidence — ${control.controlCode} ${control.title}`,
            description: `${reason}\n\nFramework: ${control.framework}\nControl: ${control.controlCode} — ${control.title}\n\nUpload the policy, screenshot, log, report or certificate that proves implementation.`,
            priority: implemented ? "high" : "medium",
            due_date: addDays(implemented ? 7 : 14),
            assigned_to: assessment.owner_id ?? userData.user.id,
            linked_control_id: assessment.id,
            source_agent: "evidence",
          },
        });
        if (actions.length >= 25) break;
      }
      await addActions(actions);
      actionCount = actions.length;
      summary = actions.length
        ? `Found ${actions.length} control${actions.length === 1 ? "" : "s"} needing evidence and prepared evidence-request tasks.`
        : "No evidence gaps found. Every applicable control has current, linked evidence.";

    } else if (agentType === "risk") {
      let query = admin.from("risks")
        .select("*")
        .eq("organization_id", organizationId)
        .is("archived_at", null)
        .neq("status", "closed")
        .order("inherent_score", { ascending: false });
      if (input?.risk_ids?.length) query = query.in("id", input.risk_ids);
      const { data: risks, error: rErr } = await query;
      if (rErr) throw rErr;

      const llm = await riskSuggestionsWithLLM(risks ?? []);
      model = llm.model;

      const actions: any[] = [];
      for (const risk of risks ?? []) {
        const suggestion = llm.map.get(String(risk.id));
        const category = suggestion?.category || inferRiskCategory(`${risk.title ?? ""} ${risk.description ?? ""}`);
        const inferred = inferRiskScores(risk);
        const likelihood = Number(suggestion?.likelihood) || inferred.likelihood;
        const impact = Number(suggestion?.impact) || inferred.impact;
        const mitigation = suggestion?.mitigation_plan || [
          `Assign a named owner and review “${risk.title ?? "this risk"}” with the control owner.`,
          category === "Technical"
            ? "Validate the technical root cause, apply the vendor patch or configuration hardening, and attach scan or test evidence."
            : "Document the treatment decision, define a dated remediation plan, and attach evidence of implementation.",
          "Track the residual score after treatment and schedule a follow-up review.",
        ].join(" ");
        const missing = !risk.category || !risk.mitigation_plan || !risk.residual_score;
        if (!missing && category === risk.category && !suggestion) continue;
        actions.push({
          run_id: run.id,
          organization_id: organizationId,
          action_type: "update_risk",
          title: `Triage risk: ${risk.title}`,
          rationale: suggestion?.rationale || `Suggested category “${category}” and ${likelihood}×${impact} score from the risk wording. Review before applying.`,
          confidence: Number(suggestion?.confidence) || 0.72,
          payload: {
            risk_id: risk.id,
            category,
            likelihood,
            impact,
            mitigation_plan: mitigation,
            source_agent: "risk",
          },
        });
        if (actions.length >= 25) break;
      }
      await addActions(actions);
      actionCount = actions.length;
      summary = actions.length
        ? `Triaged ${actions.length} risk${actions.length === 1 ? "" : "s"} with suggested category, score and treatment plan.`
        : "No risks needed triage. Categories, scores and treatment plans look complete.";

    } else {
      // Pentest finding mapping
      const findingIds = Array.isArray(input?.finding_ids) ? input.finding_ids : [];
      if (!findingIds.length) throw new Error("finding_ids is required");
      const [{ data: findings, error: fErr }, { data: assessments, error: aErr }] = await Promise.all([
        admin.from("pentest_findings").select("*").eq("organization_id", organizationId).in("id", findingIds),
        admin.from("compliance_assessments")
          .select("id,status,owner_id,framework_controls(control_id,title,description,implementation_guidance,framework_id,frameworks(name))")
          .eq("organization_id", organizationId),
      ]);
      if (fErr) throw fErr;
      if (aErr) throw aErr;

      const actions: any[] = [];
      for (const finding of findings ?? []) {
        const text = `${finding.title ?? ""} ${finding.description ?? ""} ${finding.affected_asset ?? ""} ${finding.cve ?? ""}`;
        const matches = matchControls(text, assessments ?? []);
        const rank = severityRank(finding.severity);
        const likelihood = Math.max(2, Math.min(5, rank + 1));
        const impact = Math.max(2, Math.min(5, rank + 1));
        const confidence = matches.length ? Math.min(0.95, 0.45 + matches[0].score) : 0.4;
        actions.push({
          run_id: run.id,
          organization_id: organizationId,
          action_type: "triage_pentest_finding",
          title: `Triage pentest finding: ${finding.title}`,
          rationale: matches.length
            ? `Mapped to ${matches.length} control${matches.length === 1 ? "" : "s"} by matching the finding wording to control requirements. A risk and remediation task will be created on approval.`
            : "No confident control match. Approval will still create a risk and remediation task for manual mapping.",
          confidence,
          payload: {
            finding_id: finding.id,
            control_assessment_ids: matches.map((m) => m.assessmentId),
            confidence,
            risk: {
              title: `Pentest: ${finding.title}`,
              description: [
                finding.description,
                finding.affected_asset ? `Affected asset: ${finding.affected_asset}` : "",
                finding.cve ? `CVE: ${finding.cve}` : "",
                finding.cvss != null ? `CVSS: ${finding.cvss}` : "",
              ].filter(Boolean).join("\n"),
              category: "Technical",
              likelihood,
              impact,
              mitigation_plan: `Remediate “${finding.title}”, verify the fix with a retest, and attach the retest evidence.`,
              target_date: addDays(finding.severity === "critical" ? 3 : finding.severity === "high" ? 7 : 14),
            },
            task: {
              title: `Remediate: ${finding.title}`,
              description: `Fix the finding, attach evidence, and request a retest.${finding.affected_asset ? ` Asset: ${finding.affected_asset}.` : ""}`,
              priority: finding.severity === "critical" ? "critical" : finding.severity === "high" ? "high" : "medium",
              due_date: addDays(finding.severity === "critical" ? 3 : finding.severity === "high" ? 7 : 14),
              assigned_to: userData.user.id,
              linked_control_id: matches[0]?.assessmentId ?? null,
            },
            source_agent: "pentest",
          },
        });
      }
      await addActions(actions);
      actionCount = actions.length;
      summary = actions.length
        ? `Mapped ${actions.length} pentest finding${actions.length === 1 ? "" : "s"} to controls and prepared risk + task proposals.`
        : "No findings were available to map.";
    }

    await finish(summary, model);
    return json({
      run_id: run.id,
      summary,
      action_count: actionCount,
      model,
      provider: model ? (model.includes("gemini") ? "gemini" : "openai") : "deterministic",
    });
  } catch (error) {
    console.error("[AEGIS] agent-runner failed:", error);
    return json({ error: (error as any)?.message ?? "Agent failed" }, 500);
  }
});
