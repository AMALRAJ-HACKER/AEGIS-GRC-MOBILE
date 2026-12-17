// Renders the policy Markdown subset (headings, lists, pipe tables, bold,
// [[placeholders]]) as native text. Mirrors lib/policies/markdown.ts.

import { Fragment, memo, type ReactElement } from 'react';
import { Text, View } from 'react-native';
import { colors, fontFamilies } from '@/lib/design-tokens';

function Inline({ text, style }: { text: string; style?: any }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\]|`[^`]+`)/g).filter(Boolean);
  return (
    <Text style={[{ fontSize: 14, lineHeight: 21, color: colors.ink }, style]}>
      {parts.map((p, i) => {
        if (p.startsWith('**') && p.endsWith('**')) return <Text key={i} style={{ fontFamily: fontFamilies.sansSemiBold }}>{p.slice(2, -2)}</Text>;
        if (p.startsWith('[[')) return <Text key={i} style={{ backgroundColor: '#FDE68A', color: '#78350F' }}>{p}</Text>;
        if (p.startsWith('`')) return <Text key={i} style={{ fontFamily: fontFamilies.mono, fontSize: 13 }}>{p.slice(1, -1)}</Text>;
        return <Fragment key={i}>{p.replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1$2')}</Fragment>;
      })}
    </Text>
  );
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export const PolicyText = memo(function PolicyText({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const out: ReactElement[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { i++; continue; }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const size = [0, 22, 18, 15, 14][h[1].length];
      out.push(<Inline key={i} text={h[2]} style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: size, lineHeight: size + 7, color: colors.navy, marginTop: h[1].length === 1 ? 0 : 8 }} />);
      i++; continue;
    }
    if (t.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const c = cells(lines[i]);
        if (!c.every((x) => /^:?-{2,}:?$/.test(x) || x === '')) rows.push(c);
        i++;
      }
      out.push(
        <View key={`t${i}`} style={{ borderWidth: 1, borderColor: colors.line, borderRadius: 8, overflow: 'hidden' }}>
          {rows.filter((r) => r.some(Boolean)).map((r, k) => (
            <View key={k} style={{ flexDirection: 'row', borderTopWidth: k ? 1 : 0, borderTopColor: colors.line }}>
              {r.map((c, j) => (
                <View key={j} style={{ flex: j === 0 ? 2 : 3, padding: 8, backgroundColor: j === 0 ? colors.surfaceSubtle : colors.surface }}>
                  <Inline text={c} style={{ fontSize: 13, lineHeight: 18, fontFamily: j === 0 ? fontFamilies.sansSemiBold : undefined }} />
                </View>
              ))}
            </View>
          ))}
        </View>,
      );
      continue;
    }
    const li = t.match(/^(-|\*|\d+\.)\s+(.*)$/);
    if (li) {
      const items: { mark: string; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].trim().match(/^(-|\*|\d+\.)\s+(.*)$/);
        if (!m) break;
        items.push({ mark: /\d/.test(m[1]) ? m[1] : '•', text: m[2] });
        i++;
      }
      out.push(
        <View key={`l${i}`} style={{ gap: 4 }}>
          {items.map((it, k) => (
            <View key={k} style={{ flexDirection: 'row', gap: 8, paddingLeft: 4 }}>
              <Text style={{ fontSize: 14, lineHeight: 21, color: colors.inkSecondary, minWidth: 16 }}>{it.mark}</Text>
              <View style={{ flex: 1 }}><Inline text={it.text} /></View>
            </View>
          ))}
        </View>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\||-\s|\*\s|\d+\.\s)/.test(lines[i].trim())) { para.push(lines[i].trim()); i++; }
    out.push(<Inline key={`p${i}`} text={para.join(' ')} />);
  }
  return <View style={{ gap: 10 }}>{out}</View>;
});
