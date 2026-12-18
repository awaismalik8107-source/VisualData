/**
 * Clean brace-aware C++ / JS auto-indenter so users can format code in one click
 * without external binaries.
 */
export function formatCode(code: string, language: 'cpp' | 'python' | 'javascript'): string {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  if (language === 'python') {
    return lines.map((l) => l.replace(/\s+$/, '')).join('\n');
  }

  let indent = 0;
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    if (trimmed.startsWith('#')) {
      out.push(trimmed);
      continue;
    }
    const leadingCloses = (trimmed.match(/^\}+/) || [''])[0].length;
    const isCaseLabel = /^(case\b|default\s*:|public\s*:|private\s*:|protected\s*:)/.test(trimmed);
    const effectiveIndent = Math.max(0, indent - leadingCloses - (isCaseLabel ? 1 : 0));
    out.push('    '.repeat(effectiveIndent) + trimmed);

    const opens = (trimmed.match(/\{/g) || []).length;
    const closes = (trimmed.match(/\}/g) || []).length;
    indent = Math.max(0, indent + opens - closes);
  }
  return out.join('\n');
}
