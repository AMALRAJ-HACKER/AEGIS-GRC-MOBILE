import { useState, useRef, useEffect, type ComponentRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Keyboard,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Check,
  Copy,
  FolderCheck,
  Globe,
  Plus,
  Sparkles,
  type LucideIcon,
} from 'lucide-react-native';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { Skeleton } from '@/components/ui/Skeleton';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { AI_UNAVAILABLE } from '@/lib/taskMessages';
import { askAI, createTask } from '@/services/api';
import { colors, elevation, fontFamilies, radius, spacing, touchTarget, typography } from '@/lib/design-tokens';

type AIContext = 'general' | 'frameworks' | 'risks' | 'evidence';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: string[];
  canCreateTask?: boolean;
  createdAt: Date;
}

const CONTEXTS: Array<{ key: AIContext; label: string; Icon: LucideIcon }> = [
  { key: 'general', label: 'General', Icon: Globe },
  { key: 'frameworks', label: 'Frameworks', Icon: BarChart3 },
  { key: 'risks', label: 'Risks', Icon: AlertTriangle },
  { key: 'evidence', label: 'Evidence', Icon: FolderCheck },
];

const PROMPTS_BY_CONTEXT: Record<AIContext, string[]> = {
  general: [
    'What are our most critical compliance gaps?',
    'Summarize our organizational compliance posture',
    'Draft an Incident Response policy outline',
    'How do we prepare for an upcoming external audit?',
  ],
  frameworks: [
    'What evidence do I need for ISO 27001 A.5.15 Access Control?',
    'Explain the DPDP consent and data principal rights in plain language',
    'What are the core differences between NIST CSF and ISO 27001?',
    'What controls should we prioritize for SOC 2 Type II readiness?',
  ],
  risks: [
    'How do I calculate residual risk after implementing safeguards?',
    'What are recommended mitigation steps for vendor supply-chain risks?',
    'Draft a risk treatment plan for unencrypted data backups',
    'Suggest high-impact controls for ransomware exposure',
  ],
  evidence: [
    'What constitutes valid audit evidence for MFA implementation?',
    'How often should access review evidence be collected and signed off?',
    'What evidence artifacts are required for disaster recovery testing?',
    'Draft an evidence checklist for annual penetration testing',
  ],
};

export default function AI() {
  const r = useRouter();
  const params = useLocalSearchParams<{ context?: string }>();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [context, setContext] = useState<AIContext>(
    (params.context as AIContext) && ['general', 'frameworks', 'risks', 'evidence'].includes(params.context as any)
      ? (params.context as AIContext)
      : 'general',
  );

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const [messages, setMessages] = useState<Msg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: "Hello! I am your AEGIS AI Compliance Assistant. Ask me anything about compliance frameworks (ISO 27001, SOC 2, NIST, DPDP), risk scoring, evidence requirements, or policy language. I analyze your workspace data with strict role permissions.",
      sources: ['AEGIS GRC Intelligence'],
      createdAt: new Date(),
    },
  ]);

  const send = async (textOverride?: string) => {
    const q = (textOverride ?? input).trim();
    if (!q || loading) return;

    const userMsg: Msg = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: q,
      createdAt: new Date(),
    };

    setInput('');
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);

    try {
      const res = await askAI(org?.orgId ?? '', q, context);
      const assistantMsg: Msg = {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        sources: res.sources,
        canCreateTask: true,
        createdAt: new Date(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `error-${Date.now()}`,
          role: 'assistant',
          text: AI_UNAVAILABLE,
          createdAt: new Date(),
        },
      ]);
    } finally {
      setLoading(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    }
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await Clipboard.setStringAsync(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      Alert.alert('Copy failed', 'Could not copy to clipboard.');
    }
  };

  const exportAsTask = async (message: Msg) => {
    if (!message.canCreateTask || !org?.orgId || !org?.userId || exportingId) return;
    const { text, id } = message;
    setExportingId(id);
    try {
      const title = text.slice(0, 60).replace(/\n/g, ' ').trim() + (text.length > 60 ? '…' : '');
      await createTask(org.orgId, org.userId, {
        title: `AI Action: ${title}`,
        description: text,
        priority: 'medium',
      });

      Alert.alert(
        'Task Created',
        'An actionable task has been created from this AI suggestion.',
        [
          { text: 'View Tasks', onPress: () => r.push('/(tabs)/tasks' as any) },
          { text: 'Done', style: 'cancel' },
        ],
      );
    } catch (e: any) {
      Alert.alert('Export Failed', e?.message ?? 'Could not create task from AI suggestion.');
    } finally {
      setExportingId(null);
    }
  };

  const resetChat = () => {
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        text: "Started a fresh conversation. How can I help with your compliance objectives today?",
        sources: ['AEGIS GRC Intelligence'],
        createdAt: new Date(),
      },
    ]);
  };

  const currentPrompts = PROMPTS_BY_CONTEXT[context] ?? PROMPTS_BY_CONTEXT.general;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <View
        style={{
          paddingTop: topInset + spacing.sm,
          paddingBottom: spacing.md,
          paddingHorizontal: hPad,
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.line,
          gap: spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: radius.control,
                backgroundColor: colors.navyLight,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Sparkles size={18} strokeWidth={1.75} color={colors.navy} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ ...typography.h2, color: colors.navy }} numberOfLines={1}>
                AI Assistant
              </Text>
              <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }} numberOfLines={1}>
                Workspace compliance guidance & gap analysis
              </Text>
            </View>
          </View>

          <Pressable
            onPress={resetChat}
            accessibilityRole="button"
            accessibilityLabel="New chat conversation"
            style={({ pressed }) => ({
              minHeight: touchTarget.minSize,
              paddingHorizontal: spacing.md,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.xs,
            })}
          >
            <Plus size={15} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 13, color: colors.navy }}>New chat</Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs }}>
          {CONTEXTS.map((c) => {
            const active = context === c.key;
            const Icon = c.Icon;
            return (
              <Pressable
                key={c.key}
                onPress={() => setContext(c.key)}
                style={{
                  minHeight: touchTarget.minSize,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.xs,
                  paddingHorizontal: spacing.md,
                  borderRadius: radius.control,
                  borderWidth: 1,
                  borderColor: active ? colors.accent : colors.line,
                  backgroundColor: active ? colors.accentLight : colors.surface,
                }}
              >
                <Icon size={15} strokeWidth={1.75} color={active ? colors.accentDark : colors.inkMuted} />
                <Text
                  style={{
                    fontFamily: active ? fontFamilies.sansSemiBold : fontFamilies.sansMedium,
                    fontSize: 13,
                    color: active ? colors.accentDark : colors.inkSecondary,
                  }}
                >
                  {c.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
          Advisory responses are grounded in workspace scope and require compliance sign-off.
        </Text>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingTop: spacing.md,
            paddingBottom: spacing.xl,
            paddingHorizontal: hPad,
            gap: spacing.md,
            width: '100%',
            maxWidth: maxContent ?? 760,
            alignSelf: 'center',
          }}
        >
          <View style={{ gap: spacing.xs }}>
            <Text style={{ ...typography.eyebrow, color: colors.inkMuted }}>
              SUGGESTED PROMPTS ({context.toUpperCase()})
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs }}>
              {currentPrompts.map((p) => (
                <Pressable
                  key={p}
                  onPress={() => send(p)}
                  style={({ pressed }) => ({
                    minHeight: touchTarget.minSize,
                    justifyContent: 'center',
                    backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
                    borderWidth: 1,
                    borderColor: colors.line,
                    paddingHorizontal: spacing.md,
                    borderRadius: radius.control,
                  })}
                >
                  <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 13, color: colors.navy }}>
                    {p}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {messages.map((m) => {
            const isUser = m.role === 'user';
            return (
              <View
                key={m.id}
                style={{
                  alignSelf: isUser ? 'flex-end' : 'flex-start',
                  maxWidth: '88%',
                  gap: spacing.xs,
                }}
              >
                {!isUser ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                    <Sparkles size={14} strokeWidth={1.75} color={colors.accent} />
                    <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: colors.navy }}>
                      AEGIS AI
                    </Text>
                  </View>
                ) : null}

                <View
                  style={{
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.md,
                    borderRadius: radius.card,
                    backgroundColor: isUser ? colors.navy : colors.surface,
                    borderWidth: 1,
                    borderColor: isUser ? colors.navy : colors.line,
                    gap: spacing.xs,
                    ...elevation.card,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: fontFamilies.sans,
                      fontSize: 14,
                      lineHeight: 22,
                      color: isUser ? colors.white : colors.ink,
                    }}
                  >
                    {m.text}
                  </Text>

                  {m.sources?.length ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs }}>
                      {m.sources.map((s) => (
                        <View
                          key={s}
                          style={{
                            paddingHorizontal: spacing.sm,
                            paddingVertical: 2,
                            borderRadius: radius.sm,
                            backgroundColor: isUser ? colors.navyDark : colors.surfaceSubtle,
                          }}
                        >
                          <Text
                            style={{
                              fontFamily: fontFamilies.mono,
                              fontSize: 12,
                              color: isUser ? colors.white : colors.inkSecondary,
                            }}
                          >
                            Source: {s}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                </View>

                {m.canCreateTask ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                    <Pressable
                      onPress={() => handleCopy(m.text, m.id)}
                      style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}
                    >
                      <MorphIcon
                        active={copiedId === m.id}
                        icon={Copy}
                        activeIcon={Check}
                        size={15}
                        color={colors.accent}
                        activeColor={colors.emerald}
                      />
                      <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: copiedId === m.id ? colors.emerald : colors.accent }}>
                        {copiedId === m.id ? 'Copied' : 'Copy'}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => exportAsTask(m)}
                      disabled={!!exportingId}
                      style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}
                    >
                      <ArrowUpRight size={15} strokeWidth={1.75} color={colors.accent} />
                      <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.accent }}>
                        {exportingId === m.id ? 'Creating task…' : 'Create task'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })}

          {loading ? (
            <View
              style={{
                padding: spacing.md,
                borderRadius: radius.card,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.line,
                width: '78%',
                gap: spacing.xs,
              }}
            >
              <Skeleton width="65%" height={14} />
              <Skeleton width="90%" height={14} />
              <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted, marginTop: 2 }}>
                Reviewing workspace posture…
              </Text>
            </View>
          ) : null}
        </ScrollView>

        <View
          style={{
            paddingHorizontal: hPad,
            paddingTop: spacing.sm,
            paddingBottom: keyboardVisible ? Math.max(bottomInset, 8) : Math.max(bottomInset + 12, 16),
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderTopColor: colors.line,
            width: '100%',
            maxWidth: maxContent ?? 760,
            alignSelf: 'center',
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: spacing.sm,
              padding: spacing.xs,
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.canvas,
            }}
          >
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={`Ask about ${context}…`}
              placeholderTextColor={colors.inkMuted}
              multiline
              maxLength={1000}
              textAlignVertical="top"
              editable={!loading}
              style={{
                flex: 1,
                minHeight: touchTarget.minSize,
                maxHeight: 120,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.sm,
                fontFamily: fontFamilies.sans,
                fontSize: 15,
                lineHeight: 21,
                color: colors.ink,
              }}
            />

            <Pressable
              onPress={() => send()}
              disabled={loading || !input.trim()}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              style={{
                width: touchTarget.minSize,
                height: touchTarget.minSize,
                borderRadius: radius.control,
                backgroundColor: loading || !input.trim() ? colors.surfaceSubtle : colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ArrowUp size={18} strokeWidth={1.75} color={loading || !input.trim() ? colors.inkMuted : colors.white} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
