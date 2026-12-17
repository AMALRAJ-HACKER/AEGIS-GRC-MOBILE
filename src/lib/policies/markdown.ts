// Minimal, safe Markdown to HTML for policy documents: headings, paragraphs,
// bullet and numbered lists, simple pipe tables, **bold**, *italic*, `code`
// and plain URLs. Everything is escaped first; no raw HTML passes through.

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[\[([^\]]+)\]\]/g, '<mark>[[$1]]</mark>')
    .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" rel="noopener noreferrer" target="_blank">$1</a>');
}

export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^\s*\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) rows.push(cells);
        else if (!cells.every((c) => c === '')) { /* separator row */ }
        i++;
      }
      const body = rows.filter((r) => r.some((c) => c !== ''));
      out.push(`<table>${body.map((r) => `<tr>${r.map((c, k) => (k === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join('')}</tr>`).join('')}</table>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*]\s+/, '')); i++; }
      out.push(`<ul>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+\.\s+/, '')); i++; }
      out.push(`<ol>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ol>`);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*[-*]\s+|\s*\d+\.\s+|\s*\|)/.test(lines[i])) { para.push(lines[i].trim()); i++; }
    out.push(`<p>${para.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}

export const POLICY_CSS = `
  .policy-doc { font: 14px/1.65 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; }
  .policy-doc h1 { font-size: 24px; margin: 0 0 12px; } .policy-doc h2 { font-size: 17px; margin: 24px 0 8px; }
  .policy-doc h3 { font-size: 15px; margin: 18px 0 6px; } .policy-doc p { margin: 8px 0; }
  .policy-doc ul, .policy-doc ol { margin: 6px 0 10px; padding-left: 22px; } .policy-doc li { margin: 3px 0; }
  .policy-doc table { border-collapse: collapse; margin: 10px 0; width: 100%; }
  .policy-doc th, .policy-doc td { border: 1px solid #e2e8f0; padding: 6px 10px; text-align: left; vertical-align: top; }
  .policy-doc th { background: #f8fafc; width: 28%; font-weight: 600; }
  .policy-doc mark { background: #fef3c7; color: #92400e; padding: 0 3px; border-radius: 3px; }
  .policy-doc code { background: #f1f5f9; padding: 0 4px; border-radius: 3px; font-size: 12px; }
  .policy-doc a { color: #1d4ed8; }
`;
