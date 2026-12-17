// Small building blocks shared by the compliance screens (My Work, registers,
// policies, reviews). Plain React Native, design tokens only.

import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, TextInput, View, type TextInputProps } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Badge } from '@/components/ui/Badge';
import { useResponsive } from '@/lib/responsive';
import { colors, fontFamilies, radius, spacing, touchTarget } from '@/lib/design-tokens';

export type Tone = 'success' | 'warning' | 'critical' | 'info' | 'default';
/** Web code uses 'neutral'; the mobile Badge calls it 'default'. */
export const toTone = (t: string): Tone => (t === 'neutral' ? 'default' : (t as Tone));

export function Page({ title, subtitle, back, backLabel = 'Back', right, children, onRefresh, refreshing }: {
  title: string; subtitle?: string; back?: string; backLabel?: string; right?: ReactNode; children: ReactNode;
  onRefresh?: () => void; refreshing?: boolean;
}) {
  const r = useRouter();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.canvas }}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
      contentContainerStyle={{
        paddingTop: topInset + spacing.sm, paddingBottom: bottomInset + 48, paddingHorizontal: hPad,
        gap: spacing.md, width: '100%', maxWidth: maxContent, alignSelf: 'center',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Pressable
          onPress={() => (r.canGoBack() ? r.back() : r.replace((back ?? '/(tabs)') as any))}
          hitSlop={8}
          style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 4 }}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
        >
          <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
          <Text style={{ color: colors.navy, fontFamily: fontFamilies.sansSemiBold, fontSize: 14 }}>{backLabel}</Text>
        </Pressable>
        {right}
      </View>
      <View style={{ gap: 4 }}>
        <Text style={{ fontFamily: fontFamilies.displaySemiBold, fontSize: 24, lineHeight: 30, color: colors.navy }}>{title}</Text>
        {subtitle ? <Text style={{ fontSize: 13, lineHeight: 19, color: colors.inkSecondary }}>{subtitle}</Text> : null}
      </View>
      {children}
    </ScrollView>
  );
}

export function Section({ title, right, children, tone }: { title?: string; right?: ReactNode; children: ReactNode; tone?: 'warning' | 'critical' | 'info' }) {
  const border = tone === 'warning' ? '#F3D9A4' : tone === 'critical' ? '#F5C2BF' : tone === 'info' ? '#BFDCE7' : colors.line;
  const bg = tone === 'warning' ? colors.amberLight : tone === 'critical' ? colors.crimsonLight : tone === 'info' ? colors.accentLight : colors.surface;
  return (
    <View style={{ backgroundColor: bg, borderRadius: radius.card, borderWidth: 1, borderColor: border, padding: spacing.md, gap: spacing.sm }}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 15, color: colors.navy, flex: 1 }}>{title}</Text>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Muted({ children, style }: { children: ReactNode; style?: any }) {
  return <Text style={[{ fontSize: 12, lineHeight: 17, color: colors.inkMuted }, style]}>{children}</Text>;
}

export function Body({ children, style }: { children: ReactNode; style?: any }) {
  return <Text style={[{ fontSize: 14, lineHeight: 20, color: colors.ink }, style]}>{children}</Text>;
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <Text style={{ fontSize: 13, color: colors.crimson }}>{(error as Error)?.message ?? String(error)}</Text>;
}

export function Loading() {
  return <View style={{ paddingVertical: 40, alignItems: 'center' }}><ActivityIndicator color={colors.navy} /></View>;
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 28, gap: 6 }}>
      <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 15, color: colors.navy, textAlign: 'center' }}>{title}</Text>
      {body ? <Muted style={{ textAlign: 'center' }}>{body}</Muted> : null}
    </View>
  );
}

/** A tappable list row with a code / title / meta and a badge. */
export function Row({ code, title, meta, badge, tone, onPress }: {
  code?: string; title: string; meta?: string; badge?: string; tone?: Tone; onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => ({
        minHeight: touchTarget.minSize, backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
        borderRadius: radius.card, borderWidth: 1, borderColor: colors.line, padding: 12,
        flexDirection: 'row', alignItems: 'center', gap: 10,
      })}>
      <View style={{ flex: 1, gap: 2 }}>
        {code ? <Text style={{ fontFamily: fontFamilies.monoSemiBold, fontSize: 12, color: colors.navy }}>{code}</Text> : null}
        <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.ink }} numberOfLines={2}>{title}</Text>
        {meta ? <Muted>{meta}</Muted> : null}
      </View>
      {badge ? <Badge label={badge} tone={tone ?? 'default'} /> : null}
      {onPress ? <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} /> : null}
    </Pressable>
  );
}

export function Field({ label, hint, multiline, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, color: colors.inkSecondary }}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.inkMuted}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'center'}
        {...props}
        style={[{
          minHeight: multiline ? 88 : 44, borderWidth: 1, borderColor: colors.line, borderRadius: radius.control,
          backgroundColor: props.editable === false ? colors.surfaceSubtle : colors.surface,
          paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.ink,
        }, props.style]}
      />
      {hint ? <Muted>{hint}</Muted> : null}
    </View>
  );
}

/** Single-choice chips (used instead of selects). */
export function Chips<T extends string>({ label, value, options, onChange, disabled }: {
  label?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, color: colors.inkSecondary }}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={o.value} disabled={disabled} onPress={() => onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.control, borderWidth: 1,
                borderColor: on ? colors.navy : colors.line, backgroundColor: on ? colors.navy : colors.surface, opacity: disabled ? 0.6 : 1 }}>
              <Text style={{ fontSize: 12, fontFamily: fontFamilies.sansSemiBold, color: on ? colors.white : colors.inkSecondary }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Toggle({ label, value, onChange, disabled, help }: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; help?: string }) {
  return (
    <Pressable disabled={disabled} onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: value }}
      style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', minHeight: 40, opacity: disabled ? 0.6 : 1 }}>
      <View style={{ width: 22, height: 22, marginTop: 1, borderRadius: 5, borderWidth: 1.5, borderColor: value ? colors.navy : colors.lineStrong,
        backgroundColor: value ? colors.navy : colors.surface, alignItems: 'center', justifyContent: 'center' }}>
        {value ? <Text style={{ color: colors.white, fontSize: 13, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Body>{label}</Body>
        {help ? <Muted>{help}</Muted> : null}
      </View>
    </Pressable>
  );
}

export function Stat({ label, value, tone }: { label: string; value: string | number; tone?: 'warning' | 'critical' }) {
  return (
    <View style={{ flex: 1, minWidth: 100, backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.line, padding: 12, gap: 2 }}>
      <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 10, letterSpacing: 0.8, color: colors.inkMuted }}>{label.toUpperCase()}</Text>
      <Text style={{ fontFamily: fontFamilies.monoSemiBold, fontSize: 22, color: tone === 'critical' ? colors.crimson : tone === 'warning' ? colors.amberText : colors.navy }}>{value}</Text>
    </View>
  );
}

/** Date-time as "YYYY-MM-DD HH:mm" in local time (phones have no datetime-local input). */
export function toLocalText(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalText(v: string): string | null {
  const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/** Ticks every `ms` so countdowns stay live. */
export function useNow(ms = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
