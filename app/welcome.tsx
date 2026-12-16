import { useRef, type ComponentRef } from 'react';
import {
  Animated,
  Pressable,
  ScrollView,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useResponsive } from '@/lib/responsive';
import { elevation, fontFamilies, radius, spacing, touchTarget } from '@/lib/design-tokens';
import { FadeIn } from '@/components/motion/FadeIn';
import { AegisMark } from '@/components/brand/AegisMark';
import { HairlineGrid } from '@/components/brand/HairlineGrid';
import { useTheme } from '@/theme/ThemeProvider';
import {
  ActivityIcon,
  ArrowRightIcon,
  CheckIcon,
  FileTextIcon,
  LayersIcon,
  LockIcon,
  PlusIcon,
} from '@/components/icons/ActionIcons';

const CONTENT_MAX = 1120;

const NAV = [
  { key: 'platform', label: 'Platform' },
  { key: 'capabilities', label: 'Capabilities' },
  { key: 'industries', label: 'Industries' },
  { key: 'solutions', label: 'Solutions' },
] as const;

type NavKey = (typeof NAV)[number]['key'];

const FRAMEWORK_CHIPS = [
  'ISO/IEC 27001:2022',
  'SOC 2',
  'NIST CSF 2.0',
  'GDPR',
  'DPDPA 2023',
  'CERT-In',
  'RBI',
  'UGC',
];

const PREVIEW_FRAMEWORKS = [
  { name: 'GDPR', meta: 'Data protection' },
  { name: 'NIS2', meta: 'Supply chain security' },
  { name: 'DORA', meta: 'ICT risk management' },
  { name: 'ISO 27001', meta: 'Access control' },
  { name: 'SOC 2', meta: 'Availability' },
];

function Cta({
  label,
  onPress,
  variant = 'primary',
  compact = false,
  stretch = false,
  showArrow = true,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  compact?: boolean;
  stretch?: boolean;
  showArrow?: boolean;
  accessibilityHint?: string;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;

  const press = (to: number) => {
    if (reduced) return;
    Animated.spring(scale, {
      toValue: to,
      friction: 8,
      tension: 240,
      useNativeDriver: true,
    }).start();
  };

  const bg = variant === 'primary' ? colors.primary : colors.surface;
  const fg = variant === 'primary' ? colors.onPrimary : colors.heading;

  return (
    <Animated.View style={[{ transform: [{ scale }] }, stretch ? { width: '100%' } : null]}>
      <Pressable
        onPress={onPress}
        onPressIn={() => press(0.97)}
        onPressOut={() => press(1)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={accessibilityHint}
        style={({ pressed }) => [
          {
            backgroundColor: bg,
            borderWidth: variant === 'secondary' ? 1 : 0,
            borderColor: colors.border,
            borderRadius: radius.md,
            paddingVertical: compact ? 9 : 14,
            paddingHorizontal: compact ? 14 : 22,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 8,
            opacity: pressed ? 0.88 : 1,
          },
        ]}
      >
        <Text style={{ color: fg, fontWeight: '700', fontSize: compact ? 13 : 15 }}>{label}</Text>
        {showArrow && !compact ? <ArrowRightIcon color={fg} size={16} /> : null}
      </Pressable>
    </Animated.View>
  );
}

function PreviewCard({ onAdd }: { onAdd: () => void }) {
  const { colors, isDark } = useTheme();
  const accent = isDark ? colors.teal : colors.water800;

  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        padding: spacing.md,
        ...elevation.card,
      }}
    >
      <Text style={{ color: colors.heading, fontSize: 17, fontWeight: '700', fontFamily: fontFamilies.displaySemiBold }}>
        Frameworks and controls
      </Text>
      <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 4, marginBottom: 12 }}>
        Explore examples of what you can track in your workspace.
      </Text>
      {PREVIEW_FRAMEWORKS.map((item) => (
        <View
          key={item.name}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border }}
        >
          <LayersIcon color={accent} size={17} />
          <Text style={{ flex: 1, color: colors.heading, fontSize: 14, fontWeight: '700' }}>{item.name}</Text>
          <Text style={{ flexShrink: 1, color: colors.textMuted, fontSize: 13 }}>{item.meta}</Text>
        </View>
      ))}

      <Pressable
        onPress={onAdd}
        accessibilityRole="button"
        accessibilityLabel="Add Framework"
        accessibilityHint="Create an account to add frameworks to your workspace"
        style={({ pressed }) => ({
          marginTop: 10,
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: isDark ? '#155E63' : colors.water300,
          backgroundColor: isDark ? '#0D1B22' : colors.water100,
          borderRadius: 10,
          paddingVertical: 9,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 6,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <PlusIcon color={accent} size={14} />
        <Text style={{ color: accent, fontSize: 12, fontWeight: '800' }}>Add Framework</Text>
      </Pressable>
    </View>
  );
}

function FeatureCard({
  icon,
  title,
  body,
  width,
  delay,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  width: string | number;
  delay: number;
}) {
  const { colors, isDark } = useTheme();
  return (
    <FadeIn delay={delay} style={{ width }}>
      <View
        style={{
          flex: 1,
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.border,
          padding: 20,
          gap: 10,
        }}
      >
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: 13,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: isDark ? '#0F2E2E' : colors.water100,
            borderWidth: 1,
            borderColor: isDark ? '#155E63' : colors.water200,
          }}
        >
          {icon}
        </View>
        <Text style={{ color: colors.heading, fontSize: 16, fontWeight: '800', marginTop: 2 }}>{title}</Text>
        <Text style={{ color: colors.textMuted, fontSize: 13.5, lineHeight: 21 }}>{body}</Text>
      </View>
    </FadeIn>
  );
}

export default function Welcome() {
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const { isTablet, hPad, topInset, bottomInset, width } = useResponsive();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Record<string, number>>({});

  const accent = isDark ? colors.teal : colors.water800;
  const accentBg = isDark ? '#0F2E2E' : colors.water100;
  const accentBorder = isDark ? '#155E63' : colors.water200;

  const scrollTo = (key: NavKey | 'top') => {
    if (key === 'top' || key === 'platform') {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const y = offsets.current[key];
    if (typeof y === 'number') scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
  };

  const recordOffset = (key: NavKey) => (e: LayoutChangeEvent) => {
    offsets.current[key] = e.nativeEvent.layout.y;
  };

  const signIn = () => router.push('/(auth)/login');
  const getStarted = () => router.push('/(auth)/signup');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Top navigation */}
      <View
        style={{
          backgroundColor: colors.bg,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          paddingTop: topInset,
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: CONTENT_MAX,
            alignSelf: 'center',
            paddingHorizontal: hPad,
            minHeight: 62,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <Pressable
            onPress={() => scrollTo('top')}
            accessibilityRole="button"
            accessibilityLabel="AEGIS GRC home"
            hitSlop={8}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: width < 360 ? 6 : 9,
              minHeight: touchTarget.minSize,
              flexShrink: 0,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <AegisMark size={width < 360 ? 22 : 26} />
            <Text
              numberOfLines={1}
              style={{
                color: colors.heading,
                fontSize: width < 360 ? 14 : 16,
                fontWeight: '700',
                letterSpacing: 0.4,
                fontFamily: fontFamilies.displaySemiBold,
              }}
            >
              AEGIS <Text style={{ color: accent }}>GRC</Text>
            </Text>
          </Pressable>

          {isTablet ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
              {NAV.map((item) => (
                <Pressable
                  key={item.key}
                  onPress={() => scrollTo(item.key)}
                  accessibilityRole="link"
                  accessibilityLabel={item.label}
                  hitSlop={8}
                  style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                >
                  <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '600' }}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 360 ? 6 : 8 }}>
            <Pressable
              onPress={signIn}
              accessibilityRole="button"
              accessibilityLabel="Sign in"
              hitSlop={8}
              style={({ pressed }) => ({
                opacity: pressed ? 0.6 : 1,
                paddingHorizontal: 6,
                minHeight: touchTarget.minSize,
                justifyContent: 'center',
              })}
            >
              <Text style={{ color: colors.heading, fontSize: 13, fontWeight: '700' }}>Sign in</Text>
            </Pressable>
            <Cta label="Get started" onPress={getStarted} compact showArrow={false} />
          </View>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomInset + 40 }}
      >
        {/* Hero */}
        <View style={{ overflow: 'hidden', backgroundColor: colors.bg }}>
          <HairlineGrid />

          <View
            style={{
              width: '100%',
              maxWidth: CONTENT_MAX,
              alignSelf: 'center',
              paddingHorizontal: hPad,
              paddingTop: isTablet ? 64 : 38,
              paddingBottom: isTablet ? 54 : 34,
            }}
          >
            <View
              style={{
                flexDirection: isTablet ? 'row' : 'column',
                alignItems: 'center',
                gap: isTablet ? 52 : 30,
              }}
            >
              <View style={{ flex: isTablet ? 1 : undefined, width: '100%' }}>
                <FadeIn>
                  <View
                    style={{
                      alignSelf: 'flex-start',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                      paddingVertical: 6,
                      paddingHorizontal: 11,
                      borderRadius: 999,
                      backgroundColor: accentBg,
                      borderWidth: 1,
                      borderColor: accentBorder,
                    }}
                  >
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: accent }} />
                    <Text
                      style={{
                        color: accent,
                        fontSize: 12,
                        fontWeight: '700',
                        letterSpacing: 1.3,
                        fontFamily: fontFamilies.mono,
                      }}
                    >
                      DETERMINISTIC GRC
                    </Text>
                  </View>
                </FadeIn>

                <FadeIn delay={70}>
                  <Text
                    accessibilityRole="header"
                    style={{
                      color: colors.heading,
                      fontSize: isTablet ? 46 : 34,
                      lineHeight: isTablet ? 52 : 40,
                      fontWeight: '900',
                      letterSpacing: isTablet ? -1.2 : -0.7,
                      marginTop: 18,
                    }}
                  >
                    Compliance you can trust in front of an{' '}
                    <Text style={{ color: accent }}>auditor.</Text>
                  </Text>
                  <Text
                    style={{
                      color: colors.textMuted,
                      fontSize: isTablet ? 18 : 14,
                      lineHeight: isTablet ? 22 : 18,
                      marginTop: 6,
                      maxWidth: 560,
                    }}
                  >
                    Verbatim citations from source regulations — grounded in law, not generated.
                  </Text>
                  <Text
                    style={{
                      color: colors.textMuted,
                      fontSize: isTablet ? 16 : 14,
                      lineHeight: isTablet ? 22 : 18,
                      marginTop: 4,
                      maxWidth: 560,
                    }}
                  >
                    where compliance meets intelligence
                  </Text>
                </FadeIn>

                <FadeIn delay={130}>
                  <Text
                    style={{
                      color: colors.textMuted,
                      fontSize: isTablet ? 16 : 15,
                      lineHeight: isTablet ? 25 : 23,
                      marginTop: 16,
                      maxWidth: 560,
                    }}
                  >
                    Every obligation and control traces back to a verbatim citation from the source
                    regulation — grounded in law, not generated from a model&apos;s memory. AEGIS GRC
                    keeps every claim defensible.
                  </Text>
                </FadeIn>

                <FadeIn delay={190}>
                  <View
                    style={{
                      flexDirection: isTablet ? 'row' : 'column',
                      alignItems: isTablet ? 'center' : 'stretch',
                      gap: 12,
                      marginTop: 26,
                    }}
                  >
                    <Cta
                      label="Start free"
                      onPress={getStarted}
                      stretch={!isTablet}
                      accessibilityHint="Create your AEGIS GRC account"
                    />
                    <Cta
                      label="Sign in"
                      variant="secondary"
                      onPress={signIn}
                      stretch={!isTablet}
                      showArrow={false}
                      accessibilityHint="Sign in to your workspace"
                    />
                  </View>
                </FadeIn>

                <FadeIn delay={250}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 22 }}>
                    {['No credit card required', 'Audit-ready in minutes'].map((item) => (
                      <View key={item} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <CheckIcon color={accent} size={14} />
                        <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>{item}</Text>
                      </View>
                    ))}
                  </View>
                </FadeIn>

                <FadeIn delay={300}>
                  <Pressable
                    onPress={() => scrollTo('solutions')}
                    accessibilityRole="link"
                    accessibilityLabel="See how it works"
                    style={({ pressed }) => ({
                      alignSelf: 'flex-start',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                      marginTop: 20,
                      paddingVertical: 4,
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <Text style={{ color: accent, fontSize: 13, fontWeight: '800' }}>See how it works</Text>
                    <ArrowRightIcon color={accent} size={14} />
                  </Pressable>
                </FadeIn>
              </View>

              <View style={{ flex: isTablet ? 1 : undefined, width: '100%' }}>
                <FadeIn delay={160} distance={16} duration={420}>
                  <PreviewCard onAdd={getStarted} />
                </FadeIn>
              </View>
            </View>
          </View>
        </View>

        {/* Framework coverage */}
        <View
          onLayout={recordOffset('industries')}
          style={{ backgroundColor: colors.surfaceAlt, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: CONTENT_MAX,
              alignSelf: 'center',
              paddingHorizontal: hPad,
              paddingVertical: isTablet ? 46 : 34,
            }}
          >
            <FadeIn>
              <Text
                style={{
                  color: accent,
                  fontSize: 12,
                  fontWeight: '700',
                  letterSpacing: 1.4,
                  textTransform: 'uppercase',
                  fontFamily: fontFamilies.mono,
                }}
              >
                Built for the frameworks that matter
              </Text>
              <Text
                style={{
                  color: colors.heading,
                  fontSize: isTablet ? 30 : 24,
                  lineHeight: isTablet ? 36 : 30,
                  fontWeight: '900',
                  letterSpacing: -0.5,
                  marginTop: 10,
                  maxWidth: 720,
                }}
              >
                One register. Every standard your auditors ask for.
              </Text>
            </FadeIn>

            <FadeIn delay={90}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 20 }}>
                {FRAMEWORK_CHIPS.map((name) => (
                  <View
                    key={name}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                      paddingVertical: 8,
                      paddingHorizontal: 12,
                      borderRadius: 999,
                      backgroundColor: colors.surface,
                      borderWidth: 1,
                      borderColor: colors.border,
                    }}
                  >
                    <CheckIcon color={accent} size={13} />
                    <Text style={{ color: colors.heading, fontSize: 12.5, fontWeight: '700' }}>{name}</Text>
                  </View>
                ))}
              </View>
            </FadeIn>
          </View>
        </View>

        {/* Capabilities */}
        <View onLayout={recordOffset('capabilities')}>
          <View
            style={{
              width: '100%',
              maxWidth: CONTENT_MAX,
              alignSelf: 'center',
              paddingHorizontal: hPad,
              paddingTop: isTablet ? 64 : 42,
              paddingBottom: isTablet ? 12 : 8,
            }}
          >
            <FadeIn>
              <Text
                style={{
                  color: accent,
                  fontSize: 12,
                  fontWeight: '700',
                  letterSpacing: 1.4,
                  textTransform: 'uppercase',
                  fontFamily: fontFamilies.mono,
                }}
              >
                Capabilities
              </Text>
              <Text
                style={{
                  color: colors.heading,
                  fontSize: isTablet ? 32 : 25,
                  lineHeight: isTablet ? 38 : 31,
                  fontWeight: '900',
                  letterSpacing: -0.6,
                  marginTop: 10,
                  maxWidth: 740,
                }}
              >
                Defensible by design — not assembled after the fact.
              </Text>
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: isTablet ? 15 : 14,
                  lineHeight: 23,
                  marginTop: 12,
                  maxWidth: 680,
                }}
              >
                The work of compliance stays in one connected system, so every control, task and piece
                of evidence tells the same story when the auditor asks.
              </Text>
            </FadeIn>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 24 }}>
              <FeatureCard
                width={isTablet ? '48.5%' : '100%'}
                delay={60}
                icon={<FileTextIcon color={accent} size={21} />}
                title="Verbatim citations"
                body="Every obligation links to the exact clause in the source regulation, so each control can be defended with the law itself."
              />
              <FeatureCard
                width={isTablet ? '48.5%' : '100%'}
                delay={120}
                icon={<LayersIcon color={accent} size={21} />}
                title="Cross-framework mapping"
                body="Map one control to ISO 27001, SOC 2, NIST CSF and more. Reuse evidence across frameworks."
              />
              <FeatureCard
                width={isTablet ? '48.5%' : '100%'}
                delay={180}
                icon={<LockIcon color={accent} size={21} />}
                title="Living evidence"
                body="Collect, link and reuse evidence across audits. Keep track of document versions and access permissions."
              />
              <FeatureCard
                width={isTablet ? '48.5%' : '100%'}
                delay={240}
                icon={<ActivityIcon color={accent} size={21} />}
                title="Audit-ready trails"
                body="An immutable activity log records who changed what, when and why — exportable as CSV or PDF when the audit lands."
              />
            </View>
          </View>
        </View>

        {/* How it works */}
        <View onLayout={recordOffset('solutions')}>
          <View
            style={{
              width: '100%',
              maxWidth: CONTENT_MAX,
              alignSelf: 'center',
              paddingHorizontal: hPad,
              paddingTop: isTablet ? 64 : 42,
              paddingBottom: isTablet ? 24 : 12,
            }}
          >
            <FadeIn>
              <Text
                style={{
                  color: accent,
                  fontSize: 12,
                  fontWeight: '700',
                  letterSpacing: 1.4,
                  textTransform: 'uppercase',
                  fontFamily: fontFamilies.mono,
                }}
              >
                How it works
              </Text>
              <Text
                style={{
                  color: colors.heading,
                  fontSize: isTablet ? 32 : 25,
                  lineHeight: isTablet ? 38 : 31,
                  fontWeight: '900',
                  letterSpacing: -0.6,
                  marginTop: 10,
                }}
              >
                From empty workspace to audit-ready.
              </Text>
            </FadeIn>

            <View
              style={{
                flexDirection: isTablet ? 'row' : 'column',
                gap: 16,
                marginTop: 24,
                alignItems: 'stretch',
              }}
            >
              {[
                {
                  n: '01',
                  title: 'Activate your frameworks',
                  body: 'Browse the catalogue and add the standards you need. Controls are seeded instantly as “Not Started”.',
                },
                {
                  n: '02',
                  title: 'Assign controls and evidence',
                  body: 'Owners, due dates, safeguards and mitigation plans live beside the control they belong to.',
                },
                {
                  n: '03',
                  title: 'Prove it with confidence',
                  body: 'Export audit-ready reports with citations, evidence links and a complete activity trail.',
                },
              ].map((step, i) => (
                <FadeIn key={step.n} delay={80 + i * 70} style={{ flex: isTablet ? 1 : undefined, width: isTablet ? undefined : '100%' }}>
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: colors.surface,
                      borderRadius: radius.lg,
                      borderWidth: 1,
                      borderColor: colors.border,
                      padding: 20,
                      gap: 8,
                    }}
                  >
                    <View
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: accentBg,
                        borderWidth: 1,
                        borderColor: accentBorder,
                      }}
                    >
                      <Text style={{ color: accent, fontSize: 12, fontWeight: '900' }}>{step.n}</Text>
                    </View>
                    <Text style={{ color: colors.heading, fontSize: 15.5, fontWeight: '800', marginTop: 4 }}>
                      {step.title}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 13.5, lineHeight: 21 }}>{step.body}</Text>
                  </View>
                </FadeIn>
              ))}
            </View>
          </View>
        </View>

        {/* Closing CTA */}
        <View
          style={{
            width: '100%',
            maxWidth: CONTENT_MAX,
            alignSelf: 'center',
            paddingHorizontal: hPad,
            paddingTop: isTablet ? 44 : 30,
          }}
        >
          <FadeIn delay={60}>
            <View
              style={{
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: accentBorder,
                backgroundColor: colors.surface,
                padding: isTablet ? 36 : 24,
                overflow: 'hidden',
              }}
            >
              <HairlineGrid />
              <Text
                style={{
                  color: accent,
                  fontSize: 12,
                  fontWeight: '700',
                  letterSpacing: 1.4,
                  textTransform: 'uppercase',
                  fontFamily: fontFamilies.mono,
                }}
              >
                Ready when you are
              </Text>
              <Text
                style={{
                  color: colors.heading,
                  fontSize: isTablet ? 30 : 24,
                  lineHeight: isTablet ? 36 : 30,
                  fontWeight: '900',
                  letterSpacing: -0.5,
                  marginTop: 10,
                  maxWidth: 620,
                }}
              >
                Make your next audit the boring one.
              </Text>
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: isTablet ? 15 : 14,
                  lineHeight: 23,
                  marginTop: 10,
                  maxWidth: 560,
                }}
              >
                Set up your workspace in minutes. Invite your team when you&apos;re ready — every role
                is added by invitation, never self-selected.
              </Text>

              <View
                style={{
                  flexDirection: isTablet ? 'row' : 'column',
                  gap: 12,
                  marginTop: 22,
                  alignItems: isTablet ? 'center' : 'stretch',
                }}
              >
                <Cta
                  label="Start free"
                  onPress={getStarted}
                  stretch={!isTablet}
                  accessibilityHint="Create your AEGIS GRC account"
                />
                <Cta
                  label="Sign in"
                  variant="secondary"
                  onPress={signIn}
                  stretch={!isTablet}
                  showArrow={false}
                  accessibilityHint="Sign in to your workspace"
                />
              </View>
            </View>
          </FadeIn>
        </View>

        {/* Footer */}
        <View
          style={{
            width: '100%',
            maxWidth: CONTENT_MAX,
            alignSelf: 'center',
            paddingHorizontal: hPad,
            paddingTop: 28,
          }}
        >
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingTop: 18,
              flexDirection: isTablet ? 'row' : 'column',
              alignItems: isTablet ? 'center' : 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <AegisMark size={18} />
              <Text style={{ color: colors.heading, fontSize: 13, fontWeight: '700', fontFamily: fontFamilies.displaySemiBold }}>AEGIS GRC</Text>
            </View>
            <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18 }}>
              © 2026 AEGIS GRC · Governance, risk and compliance, grounded in law.
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
