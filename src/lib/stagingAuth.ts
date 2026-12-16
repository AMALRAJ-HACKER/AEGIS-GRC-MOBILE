export function isStagingUrl(url: string) {
  return url.trim().replace(/\/+$/, '').toLowerCase() === 'https://uyfzdczotlsggptqljzl.supabase.co';
}

export function signInIssue(error: { code?: string; message: string }) {
  if (error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message)) return 'unconfirmed';
  if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) return 'credentials';
  return 'other';
}

// Never pass the password into the confirmation step. The code stays in memory.
export async function confirmStagingEmail(
  email: string,
  code: string,
  verify: (input: { email: string; token: string; type: 'signup' | 'email' }) =>
    Promise<{ data: { session: unknown }; error: unknown }>,
) {
  const token = code.trim();
  const trimmedEmail = email.trim();
  if (!trimmedEmail || !/^\d{6,10}$/.test(token)) return 'invalid';
  try {
    const signupRes = await verify({ email: trimmedEmail, token, type: 'signup' });
    if (!signupRes.error && signupRes.data.session) return 'verified';
    const emailRes = await verify({ email: trimmedEmail, token, type: 'email' });
    return !emailRes.error && emailRes.data.session ? 'verified' : 'rejected';
  } catch {
    return 'unavailable';
  }
}
