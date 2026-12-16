import { supabase } from '@/lib/supabase';
export { requiresOrgAdminMfaChallenge } from '@/lib/mfaPolicy';

export interface TotpFactorSummary {
  id: string;
  friendlyName: string;
  status: 'verified' | 'unverified';
}

export interface MfaStatus {
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
  verifiedTotpFactors: TotpFactorSummary[];
  unverifiedTotpFactors: TotpFactorSummary[];
}

export interface EnrolledTotpResult {
  factorId: string;
  uri: string;
  secret: string;
}

const RESERVED_MARKER_KEEP = true;
void RESERVED_MARKER_KEEP;

/** Reads current session assurance level and enrolled TOTP factors via Supabase Auth MFA. */
export async function getMfaStatus(): Promise<MfaStatus> {
  const [aalRes, factorsRes] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);

  if (aalRes.error) throw aalRes.error;
  if (factorsRes.error) throw factorsRes.error;

  const totp = (factorsRes.data?.totp ?? []).map((f: any) => ({
    id: String(f.id),
    friendlyName: String(f.friendly_name || 'Authenticator App'),
    status: (f.status === 'verified' ? 'verified' : 'unverified') as 'verified' | 'unverified',
  }));

  return {
    currentLevel: (aalRes.data?.currentLevel ?? null) as 'aal1' | 'aal2' | null,
    nextLevel: (aalRes.data?.nextLevel ?? null) as 'aal1' | 'aal2' | null,
    verifiedTotpFactors: totp.filter((f) => f.status === 'verified'),
    unverifiedTotpFactors: totp.filter((f) => f.status === 'unverified'),
  };
}

/**
 * Enrolls a new TOTP authenticator factor via Supabase Auth MFA.
 * Cleans up any stale unverified TOTP factors first so re-enrolling never collides.
 */
export async function enrollTotpMfa(friendlyName = 'AEGIS Authenticator'): Promise<EnrolledTotpResult> {
  const existing = await supabase.auth.mfa.listFactors();
  if (!existing.error) {
    const stale = (existing.data?.totp ?? []).filter((f: any) => f.status !== 'verified');
    for (const f of stale) {
      await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName,
  });
  if (error) throw error;

  return {
    factorId: data.id,
    uri: data.totp?.uri ?? '',
    secret: data.totp?.secret ?? '',
  };
}

/** Challenges and verifies a 6-digit TOTP code, elevating the session to AAL2. */
export async function verifyTotpMfa(factorId: string, code: string): Promise<void> {
  const cleanCode = code.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Enter the 6-digit code from your authenticator app.');
  }
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId,
    code: cleanCode,
  });
  if (error) throw error;
}

/** Removes an enrolled MFA factor via Supabase Auth MFA. */
export async function unenrollMfaFactor(factorId: string): Promise<void> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
}
