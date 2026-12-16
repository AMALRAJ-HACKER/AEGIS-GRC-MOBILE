import { Text, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { AuthBrandHeader } from '@/components/brand/AuthBrandHeader';
import { useResponsive } from '@/lib/responsive';
import { environmentBadge } from '@/lib/githubEnvironment';
import { isStagingUrl, signInIssue } from '@/lib/stagingAuth';
import { supabase, supabaseUrl } from '@/lib/supabase';
import { colors, fontFamilies, spacing, touchTarget, typography } from '@/lib/design-tokens';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Login(){
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [errors,setErrors]=useState<{email?:string; password?:string}>({});
  const [loading,setLoading]=useState(false);
  const router = useRouter();
  const qc = useQueryClient();
  const { topInset, bottomInset, hPad } = useResponsive();
  const envBadge = environmentBadge(supabaseUrl);
  const onStaging = isStagingUrl(supabaseUrl);

  const login = async()=>{
    const e:{email?:string;password?:string} = {};
    if(!EMAIL_RE.test(email.trim())) e.email='Enter a valid email address';
    if(!password) e.password='Enter your password';
    setErrors(e);
    if(Object.keys(e).length) return;

    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if(!error){
        await qc.invalidateQueries({ queryKey: ['currentOrg'] });
        router.replace('/(tabs)');
        return;
      }

      const issue = signInIssue(error);
      if(issue === 'unconfirmed'){
        Alert.alert('Email not confirmed', 'Check your inbox for the confirmation link or code, then confirm below.', [
          { text:'Enter code / Verify', onPress:()=> router.replace({ pathname:'/(auth)/verify', params:{ email: email.trim() } }) },
          { text:'Resend email', onPress: async()=>{
              const { error: resendErr } = await supabase.auth.resend({ type:'signup', email: email.trim() });
              Alert.alert(resendErr ? 'Could not resend' : 'Sent', resendErr ? resendErr.message : 'Confirmation email sent again.');
            } },
          { text:'Cancel', style:'cancel' },
        ]);
        return;
      }
      if(issue === 'credentials'){
        if(onStaging){
          Alert.alert(
            'No matching account on STAGING',
            'You are connected to STAGING (uyfzdczotlsggptqljzl). Production accounts do not carry over — check your staging password or create an account on staging.',
            [
              { text:'Create staging account', onPress:()=> router.replace('/(auth)/signup') },
              { text:'OK', style:'cancel' },
            ],
          );
        } else {
          Alert.alert('Sign in failed', 'Incorrect email or password. Please try again.');
        }
        return;
      }
      Alert.alert('Sign in failed', error.message);
    } catch (err: any) {
      Alert.alert('Sign in failed', err?.message ?? 'Unable to reach the authentication server. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex:1, backgroundColor: colors.bg }} behavior={Platform.OS==='ios'?'padding':undefined}>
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
          <View style={{ gap: spacing.xs }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
              <Text style={{ ...typography.h1, color: colors.navy }}>Sign in</Text>
              <Badge label={envBadge.label} tone={envBadge.label === 'PRODUCTION' ? 'critical' : 'info'} />
            </View>
            <Text style={{ ...typography.small, color: colors.inkSecondary }}>
              Access your workspace posture and audit tasks.
            </Text>
          </View>
          <Input
            label="Work Email"
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            placeholder="you@company.com"
          />
          <Input
            label="Password"
            value={password}
            onChangeText={setPassword}
            error={errors.password}
            secureTextEntry
            autoComplete="password"
            placeholder="Your password"
          />
          <Button title="Sign in" onPress={login} loading={loading} />
          <Pressable onPress={()=> router.push('/(auth)/reset-password')} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.accent, textAlign:'center' }}>Forgot password?</Text>
          </Pressable>
          <Pressable onPress={()=> router.replace('/(auth)/signup')} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
            <Text style={{ fontFamily: fontFamilies.sans, fontSize: 14, color: colors.inkSecondary, textAlign:'center' }}>
              New workspace member? Create account
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
