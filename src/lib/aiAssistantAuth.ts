/**
 * Pure request-auth and tenant-context resolver for the ai-assistant Edge Function.
 * Enforces:
 *   - 401 when Bearer JWT is missing or invalid
 *   - 403 when user has no active organization membership or specifies an org they do not belong to
 *   - organization_id is always derived from the DB active membership row (never trusted from request body)
 *   - All subsequent queries run through the caller's JWT-scoped Supabase client (RLS enforced)
 */

export interface AssistantMembershipRow {
  organization_id: string;
  role: string;
}

export interface AssistantAuthClient {
  auth: {
    getUser: (token: string) => Promise<{
      data: { user: { id: string } | null };
      error: { message?: string } | null;
    }>;
  };
  from: (table: string) => {
    select: (columns: string) => any;
  };
}

export type AssistantResolution =
  | { ok: true; userId: string; organizationId: string; role: string }
  | { ok: false; status: 401 | 403 | 500; error: string };

export function extractBearerToken(authorizationHeader: string | null | undefined): string {
  const raw = String(authorizationHeader ?? '').trim();
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

export async function resolveAssistantTenantContext(
  userClient: AssistantAuthClient,
  token: string,
  requestedOrgId?: unknown,
): Promise<AssistantResolution> {
  if (!token) {
    return { ok: false, status: 401, error: 'Missing authorization token' };
  }

  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData?.user?.id) {
    return { ok: false, status: 401, error: 'Invalid session' };
  }

  const userId = userData.user.id;
  const { data: memberships, error: memError } = await userClient
    .from('organization_memberships')
    .select('organization_id, role')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });

  if (memError) {
    return { ok: false, status: 500, error: 'Failed to resolve organization membership' };
  }

  const activeMemberships = Array.isArray(memberships)
    ? (memberships as AssistantMembershipRow[]).filter((m) => Boolean(m?.organization_id))
    : [];

  if (activeMemberships.length === 0) {
    return { ok: false, status: 403, error: 'No active organization membership' };
  }

  const requested = typeof requestedOrgId === 'string' ? requestedOrgId.trim() : '';
  if (requested) {
    const matched = activeMemberships.find((m) => m.organization_id === requested);
    if (!matched) {
      return { ok: false, status: 403, error: 'Not a member of this organization' };
    }
    return {
      ok: true,
      userId,
      organizationId: matched.organization_id,
      role: matched.role,
    };
  }

  return {
    ok: true,
    userId,
    organizationId: activeMemberships[0].organization_id,
    role: activeMemberships[0].role,
  };
}
