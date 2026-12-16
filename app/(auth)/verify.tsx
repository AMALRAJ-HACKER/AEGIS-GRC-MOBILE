import { Text, Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { AuthBrandHeader } from '@/components/brand/AuthBrandHeader';
import { confirmStagingEmail } from '@/lib/stagingAuth';
import { useResponsive } from '@/lib/responsive';
import { supabase } from '@/lib/supabase';
import { colors, spacing, typography } from '@/lib/design-tokens';

export default function Verify(){
  const { email } = useLocalSearchParams<{ email?: string }>();
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [sending,setSending]=useState(false);
  const [sent,setSent]=useState(false);
  const router = useRouter();
  const qc = useQueryClient();
  const { topInset, bottomInset, hPad } = useResponsive();

  const verifyCode = async()=>{
    if(!email) return;
    setVerifying(true);
    try {
      const result = await confirmStagingEmail(email, code, (input) => supabase.auth.verifyOtp(input));
      if(result === 'verified'){
        await qc.invalidateQueries({ queryKey: ['currentOrg'] });
        router.replace('/onboarding');
        return;
      }
      if(result === 'invalid'){
        Alert.alert('Invalid code', 'Enter the 6 to 10 digit code from your email.');
      } else if(result === 'rejected'){
        Alert.alert('Verification failed', 'That code is expired or incorrect. Resend a new email and try again.');
      } else {
        Alert.alert('Verification unavailable', 'Could not reach Supabase Auth. Try again.');
      }
    } finally {
      setVerifying(false);
    }
  };

  const resend = async()=>{
    if(!email) return;
    setSending(true);
    const { error } = await supabase.auth.resend({ type:'signup', email });
    setSending(false);
    if(error) Alert.alert('Could not resend', error.message);
    else setSent(true);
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
            gap: spacing.md,
            width: '100%',
            maxWidth: 440,
            alignSelf: 'center',
            paddingVertical: spacing.md,
          }}
        >
          <Text style={{ ...typography.h2, color: colors.navy }}>Verify your email</Text>
          <Text style={{ fontSize:15, color: colors.textMuted, lineHeight:22 }}>We sent a confirmation link to</Text>
          <Text style={{ fontSize:15, fontWeight:'800', color: colors.navy, marginTop:-10 }}>{email ?? 'your inbox'}</Text>
          <Text style={{ fontSize:15, color: colors.textMuted, lineHeight:22 }}>
            Open the confirmation link or enter the verification code from your email below, then continue to workspace setup.
          </Text>
          <Input
            label="Verification Code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            placeholder="6 to 10 digit code"
          />
          <Button title="Verify code" loading={verifying} disabled={!email || !code.trim()} onPress={verifyCode} />
          {sent ? (
            <Text style={{ color: colors.success, fontWeight:'700', fontSize:13 }}>Confirmation email sent again — check your inbox.</Text>
          ) : null}
          <Button title="Resend confirmation email" variant="secondary" loading={sending} disabled={!email} onPress={resend} />
          <Button title="Back to login" variant="ghost" onPress={()=> router.replace('/(auth)/login')} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
