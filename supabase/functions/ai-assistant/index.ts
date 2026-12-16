
// Supabase Edge Function - AEGIS AI Assistant
// Secure backend proxy for AI provider. Never expose key to client.
// Deploy: supabase functions deploy ai-assistant
// Secrets:
//   - AI_PROVIDER_API_KEY (OpenAI or Gemini key)  OR  GEMINI_API_KEY / OPENAI_API_KEY
//   - AI_PROVIDER (optional): "openai" | "gemini" (auto-detected if key starts with "AIza")
//   - AI_MODEL (optional): override model (e.g. gemini-1.5-flash, gpt-4o-mini)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(body: unknown, status = 200, cors: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function callOpenAI(apiKey: string, model: string, prompt: string): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: "You are AEGIS GRC, an expert Governance, Risk, and Compliance assistant. Be clear, practical, and cite relevant frameworks when helpful. Distinguish facts from recommendations and do not provide legal certification claims." },
        { role: "user", content: prompt },
      ],
      temperature: 0.3,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.error || `OpenAI request failed (${res.status})`;
    throw new Error(String(msg));
  }
  const answer = data?.choices?.[0]?.message?.content;
  if (!answer) throw new Error("OpenAI returned no answer.");
  return String(answer);
}

async function callGemini(apiKey: string, model: string, prompt: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: "You are AEGIS GRC, an expert Governance, Risk, and Compliance assistant. Be clear, practical, and cite relevant frameworks when helpful. Distinguish facts from recommendations and do not provide legal certification claims." }],
      },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3 },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.error?.status || `Gemini request failed (${res.status})`;
    throw new Error(String(msg));
  }
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const answer = parts.map((p: any) => p?.text ?? "").filter(Boolean).join("\n").trim();
  if (!answer) {
    const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason;
    throw new Error(reason ? `Gemini returned no answer (${reason}).` : "Gemini returned no answer.");
  }
  return answer;
}

serve(async (req) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const body = await req.json().catch(() => ({}));
    const query = String(body?.query ?? "").trim();
    const requestedOrgId = typeof body?.organization_id === "string" ? body.organization_id.trim() : "";
    const context = String(body?.context ?? "general");

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !anonKey) {
      return json({ error: "Server misconfigured: missing Supabase environment." }, 500, cors);
    }

    const authHeader = (req.headers.get("Authorization") ?? "").trim();
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = bearerMatch ? bearerMatch[1].trim() : "";
    if (!token) return json({ error: "Missing authorization token" }, 401, cors);

    // Always query using the caller's JWT under RLS — never use the service-role key.
    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData?.user) return json({ error: "Invalid session" }, 401, cors);

    const { data: memberships, error: memError } = await supabase
      .from("organization_memberships")
      .select("organization_id, role")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .order("created_at", { ascending: true });

    if (memError) {
      return json({ error: "Failed to verify organization membership" }, 500, cors);
    }
    const activeMemberships = (memberships ?? []).filter((m: any) => Boolean(m?.organization_id));
    if (activeMemberships.length === 0) {
      return json({ error: "No active organization membership" }, 403, cors);
    }

    // Derive organization_id strictly from the caller's verified active membership row.
    const resolvedMembership = requestedOrgId
      ? activeMemberships.find((m: any) => m.organization_id === requestedOrgId)
      : activeMemberships[0];
    if (!resolvedMembership) {
      return json({ error: "Not a member of this organization" }, 403, cors);
    }
    const organization_id: string = resolvedMembership.organization_id;

    // Gather authorized org data using caller's JWT (RLS enforced)
    const [rRes, aRes, tRes, eRes, fRes] = await Promise.all([
      supabase
        .from("risks")
        .select("id,title,severity,inherent_score,residual_score,status,due_date")
        .eq("organization_id", organization_id)
        .neq("status", "closed")
        .order("inherent_score", { ascending: false })
        .limit(10),
      supabase
        .from("compliance_assessments")
        .select("status, framework_id")
        .eq("organization_id", organization_id),
      supabase
        .from("tasks")
        .select("id,title,status,priority,due_date,assigned_to")
        .eq("organization_id", organization_id)
        .order("due_date", { ascending: true })
        .limit(50),
      supabase
        .from("evidence")
        .select("id,title,status,expiry_date")
        .eq("organization_id", organization_id)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("frameworks")
        .select("id,name"),
    ]);
    const risks: any[] = rRes.data ?? [];
    const assessments: any[] = aRes.data ?? [];
    const tasks: any[] = tRes.data ?? [];
    const evidence: any[] = eRes.data ?? [];
    const frameworks: any[] = fRes.data ?? [];

    const now = Date.now();
    const isOpenTask = (t: any) => !["done", "approved"].includes(String(t?.status || "").toLowerCase());
    const pendingTasks = tasks.filter(isOpenTask);
    const overdueTasks = pendingTasks.filter((t: any) => t?.due_date && new Date(t.due_date).getTime() < now);
    const pendingList = pendingTasks.slice(0, 20).map((t: any) => ({
      title: t.title,
      status: t.status,
      priority: t.priority ?? null,
      due_date: t.due_date ?? null,
      overdue: !!(t?.due_date && new Date(t.due_date).getTime() < now),
    }));

    const nonCompliantCount = assessments.filter((a) => a.status === "non_compliant").length;
    const needsReviewCount = assessments.filter((a) => a.status === "needs_review").length;
    const notStartedCount = assessments.filter((a) => a.status === "not_started").length;
    const implementedCount = assessments.filter((a) => a.status === "implemented").length;

    const byFramework: Record<string, any> = {};
    for (const a of assessments) {
      const fid = a.framework_id || "unknown";
      byFramework[fid] = byFramework[fid] || { framework_id: fid, total: 0, implemented: 0, in_progress: 0, not_started: 0, needs_review: 0, non_compliant: 0, not_applicable: 0 };
      byFramework[fid].total += 1;
      const s = String(a.status || "");
      if (byFramework[fid][s] !== undefined) byFramework[fid][s] += 1;
    }
    const fwName = (id: string) => frameworks.find((f: any) => f.id === id)?.name || id;
    const frameworkSummary = Object.values(byFramework).map((f: any) => {
      const applicable = Math.max(0, f.total - f.not_applicable);
      const score = applicable ? Math.round((f.implemented / applicable) * 100) : 0;
      return { framework: fwName(f.framework_id), score, ...f, applicable };
    }).sort((a: any, b: any) => a.score - b.score).slice(0, 8);

    const evidenceSummary = {
      total: evidence.length,
      pending_review: evidence.filter((e: any) => String(e?.status || "").toLowerCase() === "pending").length,
      expired: evidence.filter((e: any) => e?.expiry_date && new Date(e.expiry_date).getTime() < now).length,
      expiring_30d: evidence.filter((e: any) => e?.expiry_date && new Date(e.expiry_date).getTime() >= now && new Date(e.expiry_date).getTime() <= now + 30 * 24 * 60 * 60 * 1000).length,
      items_needing_attention: evidence
        .filter((e: any) => String(e?.status || "").toLowerCase() === "pending" || (e?.expiry_date && new Date(e.expiry_date).getTime() <= now + 30 * 24 * 60 * 60 * 1000))
        .slice(0, 10)
        .map((e: any) => ({ title: e.title, status: e.status, expiry_date: e.expiry_date ?? null })),
    };

    const openaiKey = Deno.env.get("OPENAI_API_KEY") || "";
    const geminiKey = Deno.env.get("GEMINI_API_KEY") || "";
    const genericKey = Deno.env.get("AI_PROVIDER_API_KEY") || "";

    let provider = (Deno.env.get("AI_PROVIDER") || "").toLowerCase();
    let apiKey = genericKey || openaiKey || geminiKey;

    // Auto-detect provider if not specified
    if (!provider) {
      if (geminiKey) provider = "gemini";
      else if (openaiKey) provider = "openai";
      else if (/^AIza/.test(genericKey)) provider = "gemini";
      else provider = "openai";
    }
    if (!apiKey) {
      apiKey = provider === "gemini" ? geminiKey : openaiKey;
    }

    if (!apiKey) {
      return json({ error: "AI service unavailable. Please try again later." }, 503, cors);
    }

    const defaultModel = provider === "gemini" ? "gemini-1.5-flash" : "gpt-4o-mini";
    const model = Deno.env.get("AI_MODEL") || defaultModel;

    const prompt = [
      `You are AEGIS GRC AI assistant helping with governance, risk, and compliance.`,
      `Context: ${context}`,
      ``,
      `WORKSPACE DATA (authorized org app data — use this to answer questions accurately):`,
      JSON.stringify({
        tasks: {
          total: tasks.length,
          pending_count: pendingTasks.length,
          overdue_count: overdueTasks.length,
          pending_tasks: pendingList,
        },
        risks: {
          open_count: risks.length,
          top_open: risks.slice(0, 8).map((r: any) => ({ title: r.title, severity: r.severity, inherent_score: r.inherent_score, residual_score: r.residual_score, status: r.status, due_date: r.due_date })),
        },
        controls_assessments: {
          total: assessments.length,
          implemented: implementedCount,
          non_compliant: nonCompliantCount,
          needs_review: needsReviewCount,
          not_started: notStartedCount,
        },
        frameworks: frameworkSummary,
        evidence: evidenceSummary,
      }, null, 2),
      ``,
      `User question: ${query || "(empty)"}`,
      ``,
      `Instructions: Answer using the workspace data above whenever relevant (e.g. if asked for pending tasks, list them with status/priority/due/overdue). Be specific and grounded in the provided data. If data is empty or unavailable, say so clearly. Cite applicable frameworks/standards when helpful (ISO 27001, SOC 2, NIST CSF, DPDP, CERT-In, RBI). Distinguish facts from recommendations. Do not claim legal/compliance certification.`,
    ].join("\n");

    let answer: string;
    try {
      answer = provider === "gemini"
        ? await callGemini(apiKey, model, prompt)
        : await callOpenAI(apiKey, model, prompt);
    } catch (err) {
      // If the selected provider fails and another key/provider is available, try a fallback.
      const fallbackProvider = provider === "gemini" ? "openai" : "gemini";
      const fallbackKey = fallbackProvider === "gemini" ? (geminiKey || (/^AIza/.test(genericKey) ? genericKey : "")) : (openaiKey || (!/^AIza/.test(genericKey) ? genericKey : ""));
      if (fallbackKey) {
        try {
          const fallbackModel = Deno.env.get("AI_MODEL") || (fallbackProvider === "gemini" ? "gemini-1.5-flash" : "gpt-4o-mini");
          answer = fallbackProvider === "gemini"
            ? await callGemini(fallbackKey, fallbackModel, prompt)
            : await callOpenAI(fallbackKey, fallbackModel, prompt);
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }

    return json({
      answer,
      sources: ["Org DB", provider === "gemini" ? "Gemini" : "OpenAI", "ISO 27001", "SOC 2", "NIST CSF", "DPDP Act 2023", "CERT-In Directions"],
      is_demo: false,
      provider,
      model,
    }, 200, cors);
  } catch {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    return json({ error: "AI service unavailable. Please try again later." }, 503, cors);
  }
});
