#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const tokensSource = readFileSync(resolve(process.cwd(), 'src/lib/design-tokens.ts'), 'utf8');

function extractHex(name) {
  const match = tokensSource.match(new RegExp(`${name}:\\s*'(#(?:[0-9A-Fa-f]{6}))'`));
  if (!match) throw new Error(`Missing token ${name}`);
  return match[1];
}

function srgbToLinear(c) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const p = {
  navy: extractHex('navy'),
  navyDark: extractHex('navyDark'),
  navyLight: extractHex('navyLight'),
  accent: extractHex('accent'),
  accentDark: extractHex('accentDark'),
  accentLight: extractHex('accentLight'),
  emerald: extractHex('emerald'),
  emeraldLight: extractHex('emeraldLight'),
  amber: extractHex('amber'),
  amberText: extractHex('amberText'),
  amberLight: extractHex('amberLight'),
  crimson: extractHex('crimson'),
  crimsonLight: extractHex('crimsonLight'),
  canvas: extractHex('canvas'),
  surface: extractHex('surface'),
  surfaceSubtle: extractHex('surfaceSubtle'),
  ink: extractHex('ink'),
  inkSecondary: extractHex('inkSecondary'),
  inkMuted: extractHex('inkMuted'),
};

const checks = [
  { pair: 'ink (#111827) on canvas (#F6F5F1)', fg: p.ink, bg: p.canvas, min: 4.5 },
  { pair: 'ink (#111827) on surface (#FFFFFF)', fg: p.ink, bg: p.surface, min: 4.5 },
  { pair: 'navy (#0F2D52) on canvas (#F6F5F1)', fg: p.navy, bg: p.canvas, min: 4.5 },
  { pair: 'navy (#0F2D52) on surface (#FFFFFF)', fg: p.navy, bg: p.surface, min: 4.5 },
  { pair: 'navy (#0F2D52) on navyLight (#EAEFF5)', fg: p.navy, bg: p.navyLight, min: 4.5 },
  { pair: 'inkSecondary (#475569) on canvas (#F6F5F1)', fg: p.inkSecondary, bg: p.canvas, min: 4.5 },
  { pair: 'inkSecondary (#475569) on surface (#FFFFFF)', fg: p.inkSecondary, bg: p.surface, min: 4.5 },
  { pair: 'inkMuted on canvas (#F6F5F1)', fg: p.inkMuted, bg: p.canvas, min: 4.5 },
  { pair: 'inkMuted on surface (#FFFFFF)', fg: p.inkMuted, bg: p.surface, min: 4.5 },
  { pair: 'inkMuted on surfaceSubtle (#EFECE5)', fg: p.inkMuted, bg: p.surfaceSubtle, min: 4.5 },
  { pair: 'accent (#0C5E7B) on surface (#FFFFFF)', fg: p.accent, bg: p.surface, min: 4.5 },
  { pair: 'accent (#0C5E7B) on canvas (#F6F5F1)', fg: p.accent, bg: p.canvas, min: 4.5 },
  { pair: 'accentDark (#094860) on accentLight (#E7F1F5)', fg: p.accentDark, bg: p.accentLight, min: 4.5 },
  { pair: 'white (#FFFFFF) on accent (#0C5E7B)', fg: p.surface, bg: p.accent, min: 4.5 },
  { pair: 'white (#FFFFFF) on navy (#0F2D52)', fg: p.surface, bg: p.navy, min: 4.5 },
  { pair: 'emerald (#0F7B55) on emeraldLight (#ECFDF5)', fg: p.emerald, bg: p.emeraldLight, min: 4.5 },
  { pair: 'amberText (#854D0A) on amberLight (#FFFBEB)', fg: p.amberText, bg: p.amberLight, min: 4.5 },
  { pair: 'crimson (#C4322B) on crimsonLight (#FEF2F2)', fg: p.crimson, bg: p.crimsonLight, min: 4.5 },
  { pair: 'crimson (#C4322B) on surface (#FFFFFF)', fg: p.crimson, bg: p.surface, min: 4.5 },
  { pair: 'amber (#B4690E) large/UI graphic on surface', fg: p.amber, bg: p.surface, min: 3.0 },
];

console.log('PAIR                                                | FG      | BG      | RATIO  | MIN  | STATUS');
console.log('----------------------------------------------------+---------+---------+--------+------+-------');

let failed = false;
for (const row of checks) {
  const ratio = contrastRatio(row.fg, row.bg);
  const ok = ratio >= row.min;
  if (!ok) failed = true;
  console.log(
    `${row.pair.padEnd(51)} | ${row.fg} | ${row.bg} | ${ratio.toFixed(2).padStart(6)} | ${row.min.toFixed(1).padStart(4)} | ${ok ? 'PASS' : 'FAIL'}`,
  );
}

if (failed) {
  process.exitCode = 1;
}
