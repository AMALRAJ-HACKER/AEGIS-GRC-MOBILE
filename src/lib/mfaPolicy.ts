const ADMIN_ROLES = new Set(['super_admin', 'org_admin']);

/**
 * Pure policy predicate: determines whether an authenticated admin must satisfy
 * Supabase Auth MFA (AAL2) before accessing the organization workspace.
 */
export function requiresOrgAdminMfaChallenge(params: {
  requireAdminMfa: boolean | null | undefined;
  role: string | null | undefined;
  currentLevel: string | null | undefined;
}): boolean {
  if (!params.requireAdminMfa) return false;
  if (!params.role || !ADMIN_ROLES.has(params.role)) return false;
  return params.currentLevel !== 'aal2';
}
