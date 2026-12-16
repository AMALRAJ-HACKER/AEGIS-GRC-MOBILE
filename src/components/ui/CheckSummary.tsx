import { Text, View } from 'react-native';
import { describeCheck } from '@/lib/checkEngine/presentation';
import { useTheme } from '@/theme/ThemeProvider';
import { Badge } from './Badge';

export function CheckSummary({ row, source, failed }: {
  row: Parameters<typeof describeCheck>[0] & { control_code?: string; rule_version?: number };
  source?: string | null;
  failed?: boolean;
}) {
  const { colors } = useTheme();
  const result = describeCheck(row, source, failed);
  return (
    <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 10, gap: 5 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 13, fontWeight: '700', color: colors.heading }}>
          {result.title}
        </Text>
        <Badge label={result.label} tone={result.tone} />
      </View>
      {row.control_code ? (
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          {row.control_code}{row.rule_version ? ` · ${row.check_id} (v${row.rule_version})` : ''}
        </Text>
      ) : null}
      {result.reason ? <Text style={{ fontSize: 13, lineHeight: 19, color: colors.text }}>{result.reason}</Text> : null}
      <Text style={{ fontSize: 12, color: colors.textMuted }}>
        {result.metadata}
      </Text>
    </View>
  );
}
