import { Text, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { AuthBrandHeader } from '@/components/brand/AuthBrandHeader';
import { useResponsive } from '@/lib/responsive';
import { supabase } from '@/lib/supabase';
import { colors, fontFamilies, spacing, touchTarget, typography } from '@/lib/design-tokens';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Reset(){
  const [email,setEmail]=useState('');
  const [error,setError]=useState<string|undefined>();
  const [loading,setLoading]=useState(false);
  const router = useRouter();
  const { topInset, bottomInset, hPad } = useResponsive();

  const send = async()=>{
    if(!EMAIL_RE.test(email.trim())){ setError('Enter a valid email address'); return; }
    setError(undefined);
    setLoading(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim());
    setLoading(false);
    if(err) Alert.alert('Could not send reset link', err.message);
    else Alert.alert('Check your email', 'We sent you a password reset link.', [{ text:'Back to login', onPress:()=> router.replace('/(auth)/login') }]);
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
          <Text style={{ ...typography.h2, color: colors.navy }}>Reset password</Text>
          <Input label="Work Email" value={email} onChangeText={setEmail} error={error} autoCapitalize="none" keyboardType="email-address" placeholder="you@company.com" />
          <Button title="Send reset link" loading={loading} onPress={send} />
          <Pressable onPress={()=> router.replace('/(auth)/login')} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy, textAlign:'center' }}>Back to login</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
