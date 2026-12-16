import { GitHubConnection } from '@/components/settings/GitHubConnection';
import { AwsConnection } from '@/components/settings/AwsConnection';
import { hasFetchError } from '@/lib/checkEngine/presentation';
import { stripSensitiveFields } from '@/lib/checkEngine';
import { CheckSummary } from '@/components/ui/CheckSummary';
import { useState, useEffect } from 'react';
import { View, Text, ScrollView, Pressable, Alert, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Screen } from '@/components/ui/Screen';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchMembers, createInvitation, updateOrg, updateProfile } from '@/services/api';
import { getMfaStatus } from '@/lib/mfa';
import { logActivity } from '@/lib/format';
import { fetchCheckResultsForOrg, type StoredCheckResult } from '@/services/checkEngine';
import { supabase, supabaseUrl } from '@/lib/supabase';
import { environmentBadge } from '@/lib/githubEnvironment';
import { colors, fontFamilies, spacing, touchTarget, typography } from '@/lib/design-tokens';
import { Plug, ChevronLeft } from 'lucide-react-native';
import { TabIndicator } from '@/components/motion/TabIndicator';

type Tab = 'general' | 'team' | 'notifications' | 'integrations';
const TABS: { key: Tab; label: string }[] = [
  { key: 'general', label: 'General' }, { key: 'team', label: 'Team' },
  { key: 'notifications', label: 'Notifications' }, { key: 'integrations', label: 'Integrations' },
];
const ROLES = ['org_admin', 'grc_analyst', 'it_security', 'auditor', 'management', 'staff'] as const;
const PREF_KEYS = [
  { key: 'task_assigned', label: 'Task assigned to me' },
  { key: 'task_due_soon', label: 'Task due soon / overdue' },
  { key: 'evidence_expiring', label: 'Evidence expiring soon' },
  { key: 'approval_requests', label: 'Approvals awaiting review' },
  { key: 'risk_changes', label: 'High / critical risk changes' },
];

export default function Settings(){
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const [tab, setTab] = useState<Tab>('general');

  const isAdmin = ['super_admin', 'org_admin'].includes(org?.role ?? '');

  // Dark‑mode theme (persisted across launches)
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    (async () => {
      const stored = await AsyncStorage.getItem('themeMode');
      if (stored && (stored === 'dark' || stored === 'light')) setThemeMode(stored as 'light' | 'dark');
    })();
  }, []);

  // General form
  const [gName, setGName] = useState(''); const [gIndustry, setGIndustry] = useState('');
  const [gCountry, setGCountry] = useState(''); const [gTz, setGTz] = useState('');
  const [seeded, setSeeded] = useState(false);
  if (!seeded && org?.org) { setSeeded(true); setGName(org.org.name ?? ''); setGIndustry(org.org.industry ?? ''); setGCountry(org.org.country ?? ''); setGTz(org.org.timezone ?? ''); }

  // Invite form
  const [inviteEmail, setInviteEmail] = useState(''); const [inviteRole, setInviteRole] = useState<string>('staff');
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const prefs = (org?.profile?.notification_prefs ?? {}) as Record<string, boolean>;
  const [localPrefs, setLocalPrefs] = useState<Record<string, boolean> | null>(null);
  const P = localPrefs ?? { ...Object.fromEntries(PREF_KEYS.map(p => [p.key, true])), ...prefs };

  const { data: members } = useQuery({
    enabled: !!org?.orgId, queryKey: ['members', org?.orgId], queryFn: () => fetchMembers(org!.orgId),
  });

  const [selectedEvidence, setSelectedEvidence] = useState<StoredCheckResult | null>(null);
  const [savingMfaPolicy, setSavingMfaPolicy] = useState(false);

  const requireAdminMfa = Boolean(org?.org?.require_admin_mfa);

  const toggleAdminMfaPolicy = async (next: boolean) => {
    if (!org?.orgId || !isAdmin) return;
    setSavingMfaPolicy(true);
    try {
      if (next) {
        const mfa = await getMfaStatus();
        if (mfa.verifiedTotpFactors.length === 0 || mfa.currentLevel !== 'aal2') {
          Alert.alert(
            'Enroll MFA first',
            'Enable and verify your own authenticator factor in My Profile before requiring MFA for all org admins.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open My Profile', onPress: () => r.push('/profile') },
            ],
          );
          return;
        }
      }
      await updateOrg(org.orgId, { require_admin_mfa: next });
      await qc.invalidateQueries({ queryKey: ['currentOrg'] });
      await qc.invalidateQueries({ queryKey: ['activity'] });
      Alert.alert(
        'Security setting saved',
        next
          ? 'Multi-factor authentication is now required for all organization admins.'
          : 'Admin MFA enforcement has been disabled.',
      );
    } catch (e: any) {
      Alert.alert('Update failed', e?.message ?? 'Could not update MFA setting.');
    } finally {
      setSavingMfaPolicy(false);
    }
  };

  const { data: checkResults } = useQuery({
    enabled: !!org?.orgId && tab === 'integrations',
    queryKey: ['checkResults', org?.orgId],
    queryFn: () => fetchCheckResultsForOrg(org!.orgId),
  });

  const logout = async () => {
    try { await supabase.auth.signOut(); } catch (e:any) { console.warn('[AEGIS] signOut error (continuing to login):', e?.message); }
    r.replace('/(auth)/login');
  };

  const saveGeneral = async () => {
    if (!org?.orgId || !isAdmin) return;
    if (!gName.trim()) { Alert.alert('Name required', 'Organization name cannot be empty.'); return; }
    setSaving(true);
    try {
      await updateOrg(org.orgId, { name: gName.trim(), industry: gIndustry || null, country: gCountry || null, timezone: gTz || null });
      qc.invalidateQueries({ queryKey: ['currentOrg'] });
      qc.invalidateQueries({ queryKey: ['activity'] });
      Alert.alert('Saved', 'Organization settings updated.');
    } catch (e: any) { Alert.alert('Save failed', e?.message ?? 'Try again.'); }
    finally { setSaving(false); }
  };

  const invite = async () => {
    if (!org?.orgId) return;
    const email = inviteEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { Alert.alert('Invalid email', 'Enter a valid business email address.'); return; }
    setSaving(true);
    try {
      const inv = await createInvitation(org.orgId, email, inviteRole, org.userId);
      await logActivity(org.orgId, 'invitation_created', 'system', inv.id ?? org.orgId, { role: inviteRole });
      setInviteToken(inv.token); setInviteEmail('');
      await Clipboard.setStringAsync(String(inv.token));
      qc.invalidateQueries({ queryKey: ['activity'] });
      Alert.alert('Invitation created', `Invite token copied. Share it with ${email} so they can sign up and join as ${inviteRole.replace('_',' ')}.`);
    } catch (e: any) { Alert.alert('Invite failed', e?.message ?? 'Try again.'); }
    finally { setSaving(false); }
  };

  const savePrefs = async () => {
    if (!org?.userId) return;
    setSaving(true);
    try {
      await updateProfile(org.userId, { notification_prefs: P });
      if (org.orgId) {
        await logActivity(org.orgId, 'notification_prefs_updated', 'system', org.userId, { prefs: P });
      }
      setLocalPrefs(P);
      qc.invalidateQueries({ queryKey: ['currentOrg'] });
      qc.invalidateQueries({ queryKey: ['activity'] });
      Alert.alert('Saved', 'Notification preferences updated.');
    } catch (e: any) { Alert.alert('Save failed', e?.message ?? 'Try again.'); }
    finally { setSaving(false); }
  };

  return (
    <Screen maxWidth={760}>
      <KeyboardAvoidingView behavior={Platform.OS==='ios' ? 'padding' : undefined} style={{ flex:1 }}>
        <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}>
          <View style={{ flexDirection:'row', alignItems:'center', gap:10 }}>
            <Pressable onPress={()=> r.back()} style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
              <Text style={{ color: colors.navy, fontFamily: fontFamilies.sansSemiBold, fontSize: 14 }}>Back</Text>
            </Pressable>
            <Text style={{ ...typography.h2, color: colors.navy, flex:1 }}>Settings</Text>
            <Badge
              label={environmentBadge(supabaseUrl).label}
              tone={environmentBadge(supabaseUrl).label === 'PRODUCTION' ? 'critical' : 'info'}
            />
            <Button title="My Profile" variant="secondary" size="sm" onPress={()=> r.push('/profile')} />
          </View>

          <TabIndicator activeKey={tab} onChange={(k) => setTab(k as Tab)} items={TABS} />

          {/* ---------------- General ---------------- */}
          {tab === 'general' && (
            <Card style={{ gap: spacing.md }}>
              {!isAdmin ? <Badge label="View only — org admins can edit" tone="warning" /> : null}
              <Input label="Organization Name" value={gName} onChangeText={setGName} editable={isAdmin} />
              <Input label="Industry" value={gIndustry} onChangeText={setGIndustry} editable={isAdmin} placeholder="Banking, SaaS, Healthcare…" />
              <Input label="Country" value={gCountry} onChangeText={setGCountry} editable={isAdmin} placeholder="India" />
              <Input label="Timezone" value={gTz} onChangeText={setGTz} editable={isAdmin} placeholder="Asia/Kolkata" />
              {isAdmin ? <Button title="Save Organization" loading={saving} onPress={saveGeneral} /> : null}
              <View style={{ height: 1, backgroundColor: colors.border, marginVertical: spacing.xs }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                    Require MFA for Org Admins
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted, lineHeight: 17 }}>
                    Enforces Supabase Auth TOTP (AAL2) for super admins and organization admins before entering the workspace.
                  </Text>
                </View>
                <Switch
                  value={requireAdminMfa}
                  disabled={!isAdmin || savingMfaPolicy}
                  onValueChange={toggleAdminMfaPolicy}
                  trackColor={{ true: colors.navy, false: '#CBD5E1' }}
                />
              </View>
              {/* Dark mode toggle intentionally hidden while app is light-mode only (keep logic above). */}
              {false && (
                <View style={{ flexDirection:'row', alignItems:'center', justifyContent:'space-between', padding:spacing.md }}>
                  <Text style={{ fontSize:12, color: colors.textMuted }}>Dark mode</Text>
                  <Switch
                    value={themeMode === 'dark'}
                    onValueChange={v => {
                      const mode = v ? 'dark' : 'light';
                      setThemeMode(mode);
                      AsyncStorage.setItem('themeMode', mode);
                    }}
                    trackColor={{ true: colors.navy, false: '#CBD5E1' }}
                  />
                </View>
              )}
              </Card>
          )}

          {/* ---------------- Team ---------------- */}
          {tab === 'team' && (
            <View style={{ gap: spacing.md }}>
              <Card style={{ gap:10 }}>
                <Text style={{ fontWeight:'700' }}>Members ({members?.length ?? 0})</Text>
                {(members ?? []).map((m: any) => (
                  <View key={m.id} style={{ flexDirection:'row', alignItems:'center', gap:8, paddingVertical:6, borderBottomWidth:1, borderColor:'#F1F5F9' }}>
                    <View style={{ flex:1 }}>
                      <Text style={{ fontWeight:'600', fontSize:14 }}>{m.profile?.full_name ?? m.profile?.email ?? 'Member'}</Text>
                      <Text style={{ fontSize:12, color: colors.textMuted }}>{m.profile?.email ?? ''}{m.profile?.job_title ? ` · ${m.profile.job_title}` : ''}</Text>
                    </View>
                    <Badge label={m.role.replace('_',' ')} tone={m.role.includes('admin') ? 'info' : 'default'} />
                    <Badge label={m.status} tone={m.status === 'active' ? 'success' : 'warning'} />
                  </View>
                ))}
                {!members?.length ? <Text style={{ color: colors.textMuted, fontSize:13 }}>No members loaded yet.</Text> : null}
              </Card>

              {isAdmin ? (
                <Card style={{ gap:10 }}>
                  <Text style={{ fontWeight:'700' }}>Invite Member</Text>
                  <Input label="Email" value={inviteEmail} onChangeText={setInviteEmail} placeholder="name@company.com" autoCapitalize="none" keyboardType="email-address" />
                  <View style={{ gap:6 }}>
                    <Text style={{ fontSize:13, fontWeight:'600' }}>Role</Text>
                    <View style={{ flexDirection:'row', flexWrap:'wrap', gap:6 }}>
                      {ROLES.map(role => (
                        <Pressable key={role} onPress={()=> setInviteRole(role)}
                          style={{ minHeight: touchTarget.minSize, justifyContent: 'center', paddingHorizontal:12, borderRadius:8, borderWidth:1, borderColor: inviteRole===role? colors.navy: colors.border, backgroundColor: inviteRole===role? colors.navy: colors.white }}>
                          <Text style={{ fontSize:12, fontWeight:'600', color: inviteRole===role? 'white': colors.textMuted }}>{role.replace('_',' ')}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                  <Button title="Create Invitation" loading={saving} onPress={invite} />
                  {inviteToken ? <Text style={{ fontFamily: fontFamilies.mono, fontSize:12, color: colors.textMuted }}>Token (copied): {inviteToken}</Text> : null}
                </Card>
              ) : null}
            </View>
          )}

          {/* ---------------- Notifications ---------------- */}
          {tab === 'notifications' && (
            <Card style={{ gap: 6 }}>
              <Text style={{ fontWeight:'700', marginBottom:6 }}>Notification Preferences</Text>
              {PREF_KEYS.map(p => (
                <View key={p.key} style={{ flexDirection:'row', alignItems:'center', gap:10, paddingVertical:8, borderBottomWidth:1, borderColor:'#F1F5F9' }}>
                  <Text style={{ flex:1, fontSize:14 }}>{p.label}</Text>
                  <Switch value={!!P[p.key]} onValueChange={v => setLocalPrefs({ ...P, [p.key]: v })}
                    trackColor={{ true: colors.navy, false: '#CBD5E1' }} />
                </View>
              ))}
              <Button title="Save Preferences" loading={saving} onPress={savePrefs} style={{ marginTop:10 }} />
            </Card>
          )}

          {/* ---------------- Integrations ---------------- */}
          {tab === 'integrations' && (
            <View style={{ gap:12 }}>
              {org?.orgId && org.userId ? (
                <GitHubConnection
                  key={org.orgId + org.userId}
                  orgId={org.orgId}
                  userId={org.userId}
                  userEmail={org.profile?.email}
                  isPlatformOwnerFlag={org.profile?.is_platform_owner}
                  admin={isAdmin}
                />
              ) : null}

              {org?.orgId ? <AwsConnection key={org.orgId} orgId={org.orgId} admin={isAdmin} /> : null}

              {(checkResults?.length ?? 0) > 0 ? (
                <Card style={{ gap: 8 }}>
                  <Text style={{ fontWeight: '800', fontSize: 14, color: colors.navy }}>Recent Check Results</Text>
                  {(checkResults ?? []).slice(0, 12).map((res) => (
                    <View key={res.id} style={{ gap: 4 }}>
                      <CheckSummary row={res} source={res.evidence?.source} failed={hasFetchError(res.evidence?.raw_payload)} />
                      <Pressable onPress={() => res.evidence?.source === 'aws_live'
                        ? r.push(`/evidence/${res.evidence_id}`)
                        : setSelectedEvidence(selectedEvidence?.id === res.id ? null : res)} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.navy }}>
                          {res.evidence?.source === 'aws_live' ? 'View AWS responses' : selectedEvidence?.id === res.id ? 'Hide raw evidence' : 'View raw evidence'}
                        </Text>
                      </Pressable>
                      {selectedEvidence?.id === res.id && res.evidence ? (
                        <View style={{ backgroundColor: colors.lightBlue2, borderRadius: 8, padding: 8, borderWidth: 1, borderColor: colors.border, gap: 4 }}>
                          <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted }} selectable>
                            SHA-256: {res.evidence.sha256_hash ?? '—'}
                          </Text>
                          <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.text }} selectable>
                            {JSON.stringify(stripSensitiveFields(res.evidence.raw_payload ?? {}), null, 2)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </Card>
              ) : null}

              {[
                { name:'Jira', desc:'Sync remediation tasks with Jira issues' },
                { name:'Slack', desc:'Alerts for approvals, deadlines and evidence' },
                { name:'ServiceNow', desc:'Import incidents and change records' },
              ].map(x => (
                <Card key={x.name} style={{ flexDirection:'row', alignItems:'center', gap:10, opacity:0.75 }}>
                  <Plug size={20} strokeWidth={1.75} color={colors.navy} />
                  <View style={{ flex:1 }}>
                    <Text style={{ fontWeight:'700' }}>{x.name}</Text>
                    <Text style={{ fontSize:12, color: colors.textMuted }}>{x.desc}</Text>
                  </View>
                  <Badge label="Coming soon" tone="default" />
                </Card>
              ))}
            </View>
          )}

          <Card style={{ gap:10, marginTop:10 }}>
            <Text style={{ fontWeight:'700' }}>Session</Text>
            <Button title="Sign Out" variant="secondary" onPress={logout} />
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
