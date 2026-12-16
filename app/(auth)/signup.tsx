import { Text, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { AuthBrandHeader } from '@/components/brand/AuthBrandHeader';
import { useResponsive } from '@/lib/responsive';
import { supabase } from '@/lib/supabase';
import { colors, fontFamilies, spacing, touchTarget, typography } from '@/lib/design-tokens';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Signup(){
  const [fullName,setFullName]=useState('');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [confirm,setConfirm]=useState('');
  const [errors,setErrors]=useState<{fullName?:string;email?:string;password?:string;confirm?:string}>({});
  const [loading,setLoading]=useState(false);
  const router=useRouter();
  const qc = useQueryClient();
  const { topInset, bottomInset, hPad } = useResponsive();

  const validate=()=>{
    const e:{fullName?:string;email?:string;password?:string;confirm?:string}={};
    if(!fullName.trim()) e.fullName='Full name is required';
    if(!EMAIL_RE.test(email.trim())) e.email='Enter a valid work email';
    if(password.length<8) e.password='At least 8 characters';
    if(confirm!==password) e.confirm='Passwords do not match';
    setErrors(e);
    return Object.keys(e).length===0;
  };

  const signup = async()=>{
    if(!validate()) return;
    setLoading(true);

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { full_name: fullName.trim() } },
    });

    if(error){
      setLoading(false);
      const already = (error as any).code==='user_already_exists' || /already (registered|exists)/i.test(error.message);
      if(already){
        Alert.alert('Account already exists', 'An account with this email already exists. Log in instead?', [
          { text:'Log in', onPress:()=> router.replace('/(auth)/login') },
          { text:'Cancel', style:'cancel' },
        ]);
      } else {
        Alert.alert('Sign up failed', error.message);
      }
      return;
    }

    // Email confirmation required -> no session yet -> send user to verify screen
    if(!data.session){
      setLoading(false);
      router.replace({ pathname:'/(auth)/verify', params:{ email: email.trim() } });
      return;
    }

    // Confirmed instantly: create profile only. No organization or role is assigned at sign-up.
    // Roles are granted only via invitation; workspace creators become org_admin through onboarding.
    const user = data.user;
    if(user){
      const { error: pErr } = await supabase.from('profiles')
        .upsert({ id:user.id, email:email.trim(), full_name: fullName.trim() });
      if(pErr) console.warn('[AEGIS] profile create failed:', pErr.message);
    }

    await qc.invalidateQueries({ queryKey: ['currentOrg'] });
    setLoading(false);
    router.replace('/onboarding');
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
          <View style={{ gap: spacing.xs }}>
            <Text style={{ ...typography.h1, color: colors.navy }}>Create account</Text>
            <Text style={{ ...typography.small, color: colors.textMuted }}>
              Create your account, then join with an invitation or set up a new workspace.
            </Text>
          </View>
          <Input label="Full Name" value={fullName} onChangeText={setFullName} error={errors.fullName} placeholder="Your full name" />
          <Input label="Work Email" value={email} onChangeText={setEmail} error={errors.email} autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="you@company.com" />
          <Input label="Password" value={password} onChangeText={setPassword} error={errors.password} secureTextEntry autoComplete="new-password" placeholder="Minimum 8 characters" />
          <Input label="Confirm Password" value={confirm} onChangeText={setConfirm} error={errors.confirm} secureTextEntry autoComplete="new-password" placeholder="Re-enter your password" />
          <Button title="Create Account" onPress={signup} loading={loading} />
          <Pressable onPress={()=> router.replace('/(auth)/login')} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
            <Text style={{ fontFamily: fontFamilies.sans, fontSize: 14, color: colors.textMuted, textAlign:'center' }}>Already have an account? Log in</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
