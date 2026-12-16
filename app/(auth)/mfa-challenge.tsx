import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react-native';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AuthBrandHeader } from '@/components/brand/AuthBrandHeader';
import { useCurrentOrg } from '@/hooks/useOrg';
import { useResponsive } from '@/lib/responsive';
import { enrollTotpMfa, getMfaStatus, verifyTotpMfa, type EnrolledTotpResult, type MfaStatus } from '@/lib/mfa';
import { logActivity } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { colors, fontFamilies, spacing, touchTarget, typography } from '@/lib/design-tokens';

export default function MfaChallengeScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad } = useResponsive();

  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [enrolled, setEnrolled] = useState<EnrolledTotpResult | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const mfa = await getMfaStatus();
      setStatus(mfa);
      if (mfa.currentLevel === 'aal2') {
        router.replace('/(tabs)');
        return;
      }
      if (mfa.verifiedTotpFactors.length === 0) {
        const res = await enrollTotpMfa('AEGIS Admin Authenticator');
        setEnrolled(res);
      }
    } catch (e: any) {
      Alert.alert('MFA check failed', e?.message ?? 'Try signing in again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const activeFactorId = status?.verifiedTotpFactors[0]?.id ?? enrolled?.factorId ?? '';
  const needsEnrollment = (status?.verifiedTotpFactors.length ?? 0) === 0;

  const verify = async () => {
    if (!activeFactorId) {
      Alert.alert('No authenticator factor', 'Restart MFA setup to continue.');
      return;
    }
    setSubmitting(true);
    try {
      await verifyTotpMfa(activeFactorId, code);
      if (needsEnrollment && org?.orgId) {
        await logActivity(org.orgId, 'mfa_enrolled', 'system', org.userId, { factor_type: 'totp' });
      }
      setEnrolled(null);
      setCode('');
      await qc.invalidateQueries({ queryKey: ['currentOrg'] });
      router.replace('/(tabs)');
    } catch (e: any) {
      Alert.alert('Verification failed', e?.message ?? 'Check the 6-digit code and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const copySecret = async () => {
    if (!enrolled?.secret) return;
    await Clipboard.setStringAsync(enrolled.secret);
    Alert.alert('Secret copied', 'Paste the setup key into your authenticator app (1Password, Authy, Google Authenticator).');
  };

  const signOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore signOut network errors on redirect
    }
    router.replace('/(auth)/login');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: topInset + spacing.md,
          paddingBottom: bottomInset + spacing.lg,
          paddingHorizontal: hPad,
        }}
      >
        <AuthBrandHeader />
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            width: '100%',
            maxWidth: 440,
            alignSelf: 'center',
            gap: spacing.md,
            paddingVertical: spacing.md,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <ShieldCheck size={24} strokeWidth={1.75} color={colors.accent} />
            <Text style={{ ...typography.h2, color: colors.navy, flex: 1 }}>
              {needsEnrollment ? 'Set up Admin MFA' : 'Two-Factor Verification'}
            </Text>
          </View>
          <Text style={{ ...typography.small, color: colors.inkSecondary }}>
            {org?.org?.name
              ? `${org.org.name} requires multi-factor authentication for organization administrators.`
              : 'Your organization requires multi-factor authentication for administrators.'}
          </Text>

          {needsEnrollment && enrolled ? (
            <Card style={{ gap: spacing.sm }}>
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 13, color: colors.navy }}>
                1. Add this setup key to your authenticator app
              </Text>
              <Text
                selectable
                style={{
                  fontFamily: fontFamilies.mono,
                  fontSize: 13,
                  color: colors.ink,
                  backgroundColor: colors.surfaceSubtle,
                  padding: spacing.sm,
                  borderRadius: 6,
                }}
              >
                {enrolled.secret}
              </Text>
              <Button title="Copy setup key" variant="secondary" size="sm" onPress={copySecret} />
              <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
                2. Enter the 6-digit code generated by your authenticator app below.
              </Text>
            </Card>
          ) : null}

          <Input
            label="6-Digit Authenticator Code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="000000"
            editable={!loading && !submitting}
          />

          <Button
            title={needsEnrollment ? 'Verify & Enable MFA' : 'Verify Session'}
            onPress={verify}
            loading={loading || submitting}
            disabled={loading || code.replace(/\s+/g, '').length < 6}
          />

          <Pressable onPress={signOut} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.inkMuted, textAlign: 'center' }}>
              Sign out
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
