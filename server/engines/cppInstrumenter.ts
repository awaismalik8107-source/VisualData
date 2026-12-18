export interface StructFieldInfo {
  name: string;
  type: string;
}

export interface StructInfo {
  name: string;
  fields: StructFieldInfo[];
  endLine: number;
}

export interface InstrumentResult {
  code: string;
  structs: StructInfo[];
  functions: string[];
  platformWarnings: string[];
}

interface RawLine {
  lineNo: number;
  text: string;
  trimmed: string;
  stripped: string; // comments & string literals blanked for syntax analysis
}

const CONTROL_KEYWORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'switch',
  'catch',
  'do',
  'try',
  'return',
  'sizeof',
  'alignof',
  'decltype',
  'static_assert',
  'namespace',
  'struct',
  'class',
  'enum',
  'union',
  'typedef',
  'using',
]);

const NON_TYPE_STARTERS = new Set([
  'return',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'default',
  'break',
  'continue',
  'goto',
  'try',
  'catch',
  'throw',
  'delete',
  'new',
  'cout',
  'cin',
  'cerr',
  'std::cout',
  'std::cin',
  'std::cerr',
  'printf',
  'scanf',
  'public',
  'private',
  'protected',
  'struct',
  'class',
  'enum',
  'namespace',
  'using',
  'typedef',
  'template',
]);

/**
 * Strips comments and string/char contents while preserving string length and quotes
 * so brace/paren/keyword scanning never misfires on comments or strings.
 */
function stripCommentsAndStrings(source: string): string[] {
  const out: string[] = [];
  let inBlockComment = false;
  const lines = source.replace(/\r\n/g, '\n').split('\n');

  for (const line of lines) {
    let buf = '';
    let i = 0;
    let inString: '"' | "'" | null = null;
    while (i < line.length) {
      const ch = line[i];
      const next = i + 1 < line.length ? line[i + 1] : '';
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          buf += '  ';
          i += 2;
        } else {
          buf += ' ';
          i++;
        }
        continue;
      }
      if (inString) {
        if (ch === '\\' && i + 1 < line.length) {
          buf += '  ';
          i += 2;
          continue;
        }
        if (ch === inString) {
          inString = null;
          buf += ch;
        } else {
          buf += ' ';
        }
        i++;
        continue;
      }
      if (ch === '/' && next === '/') {
        buf += ' '.repeat(line.length - i);
        break;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        buf += '  ';
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        buf += ch;
        i++;
        continue;
      }
      buf += ch;
      i++;
    }
    out.push(buf);
  }
  return out;
}

function escapeCppString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').slice(0, 96);
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let angle = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '<') angle++;
    else if (c === '>' && angle > 0) angle--;
    else if (c === '(') paren++;
    else if (c === ')' && paren > 0) paren--;
    else if (c === '{') brace++;
    else if (c === '}' && brace > 0) brace--;
    else if (c === '[') bracket++;
    else if (c === ']' && bracket > 0) bracket--;

    if (c === ',' && angle === 0 && paren === 0 && brace === 0 && bracket === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseParams(paramStr: string): Array<{ name: string; type: string }> {
  const trimmed = paramStr.trim();
  if (!trimmed || trimmed === 'void') return [];
  const parts = splitTopLevelCommas(trimmed);
  const result: Array<{ name: string; type: string }> = [];
  for (const part of parts) {
    // Strip default value (= ...)
    const eqIdx = part.indexOf('=');
    const decl = (eqIdx >= 0 ? part.slice(0, eqIdx) : part).trim();
    if (!decl) continue;
    // Skip function pointer params
    if (decl.includes('(*')) continue;
    // Remove array brackets at end e.g. int arr[]
    const cleaned = decl.replace(/\[[^\]]*\]\s*$/, '').trim();
    const m = cleaned.match(/^(.*?)([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!m) continue;
    const type = m[1].trim();
    const name = m[2].trim();
    if (!type || CONTROL_KEYWORDS.has(name)) continue;
    result.push({ name, type });
  }
  return result;
}

function parseStructFields(bodyLines: RawLine[], isClass: boolean, includePrivate = false): StructFieldInfo[] {
  const fields: StructFieldInfo[] = [];
  let isPublic = !isClass || includePrivate;
  let innerDepth = 0;

  for (const line of bodyLines) {
    const s = line.stripped.trim();
    if (!s) continue;

    if (innerDepth === 0) {
      if (/^public\s*:/.test(s)) {
        isPublic = true;
        continue;
      }
      if (/^(private|protected)\s*:/.test(s)) {
        isPublic = includePrivate;
        continue;
      }
    }

    const opens = (s.match(/\{/g) || []).length;
    const closes = (s.match(/\}/g) || []).length;

    if (innerDepth === 0 && isPublic && s.endsWith(';') && !s.includes('(') && !s.startsWith('static ') && !s.startsWith('using ') && !s.startsWith('typedef ')) {
      const noSemi = s.slice(0, -1).trim();
      const decls = parseVarDeclNames(noSemi);
      for (const d of decls) {
        fields.push(d);
      }
    }

    innerDepth += opens - closes;
    if (innerDepth < 0) innerDepth = 0;
  }

  return fields;
}

/**
 * Parses C++ variable declaration statement (without trailing ';') into [{name, type}].
 * Handles: `int a = 5, b = 10`, `Node* head = nullptr`, `vector<int> arr = {1,2,3}`, `int dp[10][10]`, `auto x = ...`.
 */
function parseVarDeclNames(stmtStripped: string): Array<{ name: string; type: string }> {
  const trimmed = stmtStripped.trim();
  if (!trimmed) return [];
  const firstToken = trimmed.split(/[\s<*(]/)[0];
  if (NON_TYPE_STARTERS.has(firstToken)) return [];
  // Must not look like a plain assignment or function call on an existing variable
  if (/^[A-Za-z_][A-Za-z0-9_]*\s*(=|\+=|-=|\*=|\/=|%=|\+\+|--|\.|->|\[|\()/.test(trimmed)) {
    return [];
  }

  // Find where the type ends and the declarator list begins.
  // Walk tokens skipping qualifiers (const, static, unsigned, long, short, struct, typename) and template args <...>.
  let i = 0;
  const len = trimmed.length;
  const qualifiers = new Set(['const', 'constexpr', 'static', 'unsigned', 'signed', 'long', 'short', 'struct', 'class', 'volatile', 'mutable']);

  const skipSpaces = () => {
    while (i < len && /\s/.test(trimmed[i])) i++;
  };

  const readIdent = (): string => {
    const start = i;
    while (i < len && /[A-Za-z0-9_:]/.test(trimmed[i])) i++;
    return trimmed.slice(start, i);
  };

  let typeEnd = 0;
  let sawBaseType = false;

  while (i < len) {
    skipSpaces();
    const pos = i;
    const tok = readIdent();
    if (!tok) break;
    if (qualifiers.has(tok)) {
      typeEnd = i;
      continue;
    }
    if (!sawBaseType) {
      sawBaseType = true;
      // Consume optional template arguments <...>
      skipSpaces();
      if (i < len && trimmed[i] === '<') {
        let depth = 0;
        while (i < len) {
          if (trimmed[i] === '<') depth++;
          else if (trimmed[i] === '>') {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
          i++;
        }
      }
      // Consume optional ::nested
      while (i + 1 < len && trimmed[i] === ':' && trimmed[i + 1] === ':') {
        i += 2;
        readIdent();
      }
      // Consume trailing const
      const save = i;
      skipSpaces();
      const maybeConst = readIdent();
      if (maybeConst !== 'const') i = save;
      typeEnd = i;
      break;
    } else {
      i = pos;
      break;
    }
  }

  if (!sawBaseType || typeEnd === 0 || typeEnd >= len) return [];
  const baseType = trimmed.slice(0, typeEnd).trim();
  const rest = trimmed.slice(typeEnd).trim();
  if (!rest) return [];

  // Must start with pointer/ref or identifier (not operator)
  if (!/^[*&A-Za-z_]/.test(rest)) return [];

  const parts = splitTopLevelCommas(rest);
  const vars: Array<{ name: string; type: string }> = [];

  for (const part of parts) {
    let p = part.trim();
    let ptrPrefix = '';
    while (p.startsWith('*') || p.startsWith('&')) {
      ptrPrefix += p[0];
      p = p.slice(1).trim();
    }
    const nameMatch = p.match(/^([A-Za-z_][A-Za-z0-9_]*)/);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    if (CONTROL_KEYWORDS.has(name)) continue;
    // Reject if immediately followed by '(' that looks like a function prototype, unless it's constructor init like `vector<int> v(10, 0)`
    // We allow constructor init inside function bodies.
    vars.push({ name, type: `${baseType}${ptrPrefix}` });
  }

  return vars;
}

function buildStructSerializer(info: StructInfo): string {
  const lines: string[] = [];
  lines.push(`namespace ct {`);
  lines.push(`template <> struct Serializer<${info.name}, void> {`);
  lines.push(`  static std::string serialize(const ${info.name}& obj) {`);
  lines.push(`    std::ostringstream os;`);
  lines.push(`    os << "{\\"kind\\":\\"struct\\",\\"type\\":\\"${escapeCppString(info.name)}\\",\\"address\\":\\"" << hex_addr(&obj) << "\\",\\"fields\\":{";`);
  info.fields.forEach((f, idx) => {
    const sep = idx > 0 ? ',' : '';
    lines.push(`    os << "${sep}\\"${escapeCppString(f.name)}\\":" << to_traced_json(obj.${f.name});`);
  });
  lines.push(`    os << "}}";`);
  lines.push(`    return os.str();`);
  lines.push(`  }`);
  lines.push(`};`);
  lines.push(`}`);
  return lines.join('\n');
}

interface LineSegment {
  kind: 'code' | 'literal' | 'comment';
  text: string;
}

/**
 * Token-aware C++ line segmenter: cleanly separates executable code from
 * string literals, char literals, raw string literals, escaped quotes, and comments.
 * Prevents rewriting keywords (`new`, `delete`, `return`, etc.) inside strings or comments.
 */
function segmentCppLine(lineText: string): LineSegment[] {
  const segs: LineSegment[] = [];
  let buf = '';
  let i = 0;
  const n = lineText.length;

  const flushCode = () => {
    if (buf.length > 0) {
      segs.push({ kind: 'code', text: buf });
      buf = '';
    }
  };

  while (i < n) {
    const ch = lineText[i];
    const next = i + 1 < n ? lineText[i + 1] : '';

    // Single-line comment //
    if (ch === '/' && next === '/') {
      flushCode();
      segs.push({ kind: 'comment', text: lineText.slice(i) });
      break;
    }

    // Inline block comment /* ... */
    if (ch === '/' && next === '*') {
      flushCode();
      const end = lineText.indexOf('*/', i + 2);
      if (end === -1) {
        segs.push({ kind: 'comment', text: lineText.slice(i) });
        break;
      }
      segs.push({ kind: 'comment', text: lineText.slice(i, end + 2) });
      i = end + 2;
      continue;
    }

    // Raw string literal R"delim(...)delim"
    if (ch === 'R' && next === '"') {
      const openParen = lineText.indexOf('(', i + 2);
      if (openParen !== -1) {
        const delim = lineText.slice(i + 2, openParen);
        const closeSeq = `)${delim}"`;
        const closeIdx = lineText.indexOf(closeSeq, openParen + 1);
        flushCode();
        if (closeIdx === -1) {
          segs.push({ kind: 'literal', text: lineText.slice(i) });
          break;
        }
        segs.push({ kind: 'literal', text: lineText.slice(i, closeIdx + closeSeq.length) });
        i = closeIdx + closeSeq.length;
        continue;
      }
    }

    // String or char literal ("..." or '...') with backslash escapes
    if (ch === '"' || ch === "'") {
      flushCode();
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (lineText[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (lineText[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      segs.push({ kind: 'literal', text: lineText.slice(i, j) });
      i = j;
      continue;
    }

    buf += ch;
    i++;
  }

  flushCode();
  return segs;
}

function rewriteCodeSegmentMemoryOps(codeText: string, lineNo: number): string {
  let out = codeText;

  // delete[] expr;
  out = out.replace(/\bdelete\s*\[\s*\]\s*([^;]+);/g, (_m, expr) => {
    return `CT_DELETE_ARR(${lineNo}, (${expr.trim()}));`;
  });

  // delete expr;
  out = out.replace(/\bdelete\s+([^;]+);/g, (_m, expr) => {
    return `CT_DELETE(${lineNo}, (${expr.trim()}));`;
  });

  // new Type[size]
  out = out.replace(
    /\bnew\s+([A-Za-z_][A-Za-z0-9_:<>\s]*?)\s*\[\s*([^\]]+)\s*\]/g,
    (_m, typeName, countExpr) => {
      const cleanType = typeName.trim();
      return `CT_NEW_ARR("${escapeCppString(cleanType)}", ${lineNo}, (${countExpr.trim()}), new ${cleanType}[${countExpr}])`;
    }
  );

  // new Type(args) or new Type{args}
  out = out.replace(
    /\bnew\s+([A-Za-z_][A-Za-z0-9_:<>]*)\s*(\([^;]*\)|\{[^;]*\})/g,
    (_m, typeName, args) => {
      return `CT_NEW("${escapeCppString(typeName)}", ${lineNo}, new ${typeName}${args})`;
    }
  );

  // bare `new Type` (not already wrapped by CT_NEW)
  out = out.replace(
    /(?<!CT_NEW\([^)]*,\s*\d+,\s*)\bnew\s+([A-Za-z_][A-Za-z0-9_:<>]*)(?=\s*[;,)])/g,
    (_m, typeName) => {
      return `CT_NEW("${escapeCppString(typeName)}", ${lineNo}, new ${typeName})`;
    }
  );

  return out;
}

function rewriteMemoryOps(lineText: string, lineNo: number): string {
  const segments = segmentCppLine(lineText);
  return segments
    .map((seg) => (seg.kind === 'code' ? rewriteCodeSegmentMemoryOps(seg.text, lineNo) : seg.text))
    .join('');
}

function classifyStep(strippedTrimmed: string): { kind: string; detail: string } {
  if (/\bswap\s*\(/.test(strippedTrimmed)) {
    return { kind: 'swap', detail: `Swapped elements: ${strippedTrimmed}` };
  }
  if (/^(if|else\s+if|while)\b/.test(strippedTrimmed)) {
    return { kind: 'compare', detail: `Evaluated condition: ${strippedTrimmed}` };
  }
  if (/^for\b/.test(strippedTrimmed)) {
    return { kind: 'compare', detail: `Loop iteration: ${strippedTrimmed}` };
  }
  if (/\b(cout|printf|puts)\b/.test(strippedTrimmed)) {
    return { kind: 'output', detail: `Output: ${strippedTrimmed}` };
  }
  if (/(\.push|\.pop|\.insert|\.erase|\.emplace|\+\+|--|\+=|-=|\*=|\/=|=(?!=))/.test(strippedTrimmed)) {
    return { kind: 'assign', detail: `Updated state: ${strippedTrimmed}` };
  }
  if (/(<=|>=|==|!=|<|>)/.test(strippedTrimmed)) {
    return { kind: 'compare', detail: `Comparison: ${strippedTrimmed}` };
  }
  return { kind: 'step', detail: strippedTrimmed };
}

interface FunctionContext {
  name: string;
  returnType: string;
  braceDepthAtBody: number;
  isVoid: boolean;
  isRefReturn: boolean;
}

export function instrumentCpp(source: string): InstrumentResult {
  const normalized = source.replace(/\r\n/g, '\n');
  const rawSplit = normalized.split('\n');
  const strippedLines = stripCommentsAndStrings(normalized);

  const lines: RawLine[] = rawSplit.map((text, idx) => ({
    lineNo: idx + 1,
    text,
    trimmed: text.trim(),
    stripped: strippedLines[idx] ?? '',
  }));

  // Pass 1: locate top-level structs/classes to emit serializers right after them
  // Also record ALL fields (public + private) per class so member functions trace `this->field`.
  const structs: StructInfo[] = [];
  const serializerAfterLine = new Map<number, string>();
  const classAllFields = new Map<string, StructFieldInfo[]>();
  const platformWarnings: string[] = [];

  for (const l of lines) {
    if (/\bsystem\s*\(\s*"cls"\s*\)/i.test(l.text)) {
      platformWarnings.push(
        `Line ${l.lineNo}: system("cls") is Windows-specific and has no effect on Linux sandboxes.`
      );
    }
  }
  {
    let depth = 0;
    let i = 0;
    while (i < lines.length) {
      const s = lines[i].stripped.trim();
      const m = depth === 0 ? s.match(/^(struct|class)\s+([A-Za-z_][A-Za-z0-9_]*)\b/) : null;
      if (m && !s.endsWith(';')) {
        const isClass = m[1] === 'class';
        const structName = m[2];
        let braceDepth = 0;
        let started = false;
        const bodyLines: RawLine[] = [];
        let j = i;
        while (j < lines.length) {
          const sj = lines[j].stripped;
          const opens = (sj.match(/\{/g) || []).length;
          const closes = (sj.match(/\}/g) || []).length;
          if (opens > 0) started = true;
          if (started && j > i) {
            bodyLines.push(lines[j]);
          }
          braceDepth += opens - closes;
          if (started && braceDepth <= 0) {
            // Remove closing brace line from bodyLines
            if (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].lineNo === lines[j].lineNo) {
              bodyLines.pop();
            }
            const fields = parseStructFields(bodyLines, isClass, false);
            const allFields = parseStructFields(bodyLines, isClass, true);
            if (allFields.length > 0) {
              classAllFields.set(structName, allFields);
            }
            if (fields.length > 0) {
              const info: StructInfo = { name: structName, fields, endLine: lines[j].lineNo };
              structs.push(info);
              serializerAfterLine.set(lines[j].lineNo, buildStructSerializer(info));
            }
            i = j;
            break;
          }
          j++;
        }
      } else {
        depth += (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length;
        if (depth < 0) depth = 0;
      }
      i++;
    }
  }

  // Pass 2: emit instrumented C++ source
  const out: string[] = [];
  out.push('#include "codetrace_runtime.hpp"');

  const functions: string[] = [];
  let braceDepth = 0;
  let inStructDepth = -1;
  let currentStructName = '';
  let activeFunc: FunctionContext | null = null;
  let pendingFuncHeader: {
    name: string;
    returnType: string;
    params: Array<{ name: string; type: string }>;
    startLine: number;
  } | null = null;
  let pendingForVars: Array<{ name: string; type: string }> = [];
  let pendingLoopStep: { lineNo: number; kind: string; detail: string } | null = null;
  let pendingMultiLineDecl: { vars: Array<{ name: string; type: string }>; targetDepth: number; lineNo: number } | null = null;
  const uninitVars = new Map<string, string>();

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const sTrim = line.stripped.trim();

    // Handle #include <bits/stdc++.h> compatibility for MSVC
    if (/^#\s*include\s*<bits\/stdc\+\+\.h>/.test(line.trimmed)) {
      out.push('// [CodeTrace] Replaced <bits/stdc++.h> with standard headers via codetrace_runtime.hpp');
      continue;
    }

    // Pass preprocessor directives unchanged
    if (line.trimmed.startsWith('#')) {
      out.push(line.text);
      continue;
    }

    // Track top-level struct/class blocks
    const structStartMatch =
      braceDepth === 0 ? sTrim.match(/^(struct|class|enum|union)\s+([A-Za-z_][A-Za-z0-9_]*)\b/) : null;
    if (structStartMatch && !sTrim.endsWith(';')) {
      inStructDepth = 0;
      currentStructName = structStartMatch[2];
    }

    const opens = (line.stripped.match(/\{/g) || []).length;
    const closes = (line.stripped.match(/\}/g) || []).length;

    // Detect member function inside a struct/class (depth 1, excluding constructors/destructors)
    if (inStructDepth !== -1 && braceDepth === 1 && !activeFunc) {
      const mfnMatch = sTrim.match(
        /^(?:virtual\s+|static\s+|inline\s+)?([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*(const)?\s*\{\s*$/
      );
      if (
        mfnMatch &&
        !CONTROL_KEYWORDS.has(mfnMatch[2]) &&
        mfnMatch[2] !== currentStructName &&
        !sTrim.startsWith('~')
      ) {
        const returnType = mfnMatch[1].trim();
        const fnName = `${currentStructName}::${mfnMatch[2].trim()}`;
        const params = parseParams(mfnMatch[3] || '');
        functions.push(fnName);
        activeFunc = {
          name: fnName,
          returnType,
          braceDepthAtBody: 2,
          isVoid: returnType === 'void',
          isRefReturn: returnType.endsWith('&'),
        };
        out.push(line.text);
        out.push(`    CT_FUNC("${escapeCppString(fnName)}", ${line.lineNo});`);
        for (const p of params) {
          out.push(`    CT_PARAM(${p.name}, "${escapeCppString(p.type)}");`);
        }
        const memberFields = classAllFields.get(currentStructName) || [];
        for (const mf of memberFields) {
          if (!params.some((p) => p.name === mf.name)) {
            out.push(`    CT_MEMBER(${mf.name}, "${escapeCppString(mf.type)}");`);
          }
        }
        braceDepth += opens - closes;
        continue;
      }
    }

    // Detect compact single-line function definition: `int main() { int x = 5; return 0; }`
    if (braceDepth === 0 && inStructDepth === -1 && !pendingFuncHeader) {
      const compactFn = sTrim.match(
        /^([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*(const)?\s*\{(.+)\}\s*$/
      );
      if (compactFn && !CONTROL_KEYWORDS.has(compactFn[2]) && !sTrim.startsWith('using ') && !sTrim.startsWith('typedef ')) {
        const returnType = compactFn[1].trim();
        const fnName = compactFn[2].trim();
        const params = parseParams(compactFn[3] || '');
        const openIdx = line.text.indexOf('{');
        const closeIdx = line.text.lastIndexOf('}');
        if (openIdx !== -1 && closeIdx > openIdx) {
          const headerPart = line.text.slice(0, openIdx + 1);
          const innerBody = rewriteMemoryOps(line.text.slice(openIdx + 1, closeIdx), line.lineNo);
          functions.push(fnName);
          const paramHooks = params.map((p) => `CT_PARAM(${p.name}, "${escapeCppString(p.type)}");`).join(' ');
          // Inject CT_STEP before `return` if present, or after body
          const instrumentedBody = /\breturn\b/.test(innerBody)
            ? innerBody.replace(/\breturn\b/, `CT_STEP(${line.lineNo}, "step", "Executed ${escapeCppString(fnName)}()"); return`)
            : `${innerBody} CT_STEP(${line.lineNo}, "step", "Executed ${escapeCppString(fnName)}()");`;
          out.push(`${headerPart} CT_FUNC("${escapeCppString(fnName)}", ${line.lineNo}); ${paramHooks} ${instrumentedBody} }`);
          continue;
        }
      }
    }

    // Detect top-level function definition
    if (braceDepth === 0 && inStructDepth === -1 && !pendingFuncHeader) {
      const fnMatch = sTrim.match(/^([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*(const)?\s*(\{)?\s*$/);
      if (fnMatch && !CONTROL_KEYWORDS.has(fnMatch[2]) && !sTrim.startsWith('using ') && !sTrim.startsWith('typedef ')) {
        const returnType = fnMatch[1].trim();
        const fnName = fnMatch[2].trim();
        const params = parseParams(fnMatch[3] || '');
        const hasOpenBrace = Boolean(fnMatch[5]);

        if (hasOpenBrace) {
          functions.push(fnName);
          activeFunc = {
            name: fnName,
            returnType,
            braceDepthAtBody: 1,
            isVoid: returnType === 'void',
            isRefReturn: returnType.endsWith('&'),
          };
          out.push(line.text);
          out.push(`  CT_FUNC("${escapeCppString(fnName)}", ${line.lineNo});`);
          for (const p of params) {
            out.push(`  CT_PARAM(${p.name}, "${escapeCppString(p.type)}");`);
          }
          braceDepth += opens - closes;
          if (braceDepth <= 0) {
            braceDepth = 0;
            activeFunc = null;
          }
          continue;
        } else {
          // Opening brace might be on next line
          const nextNonEmpty = lines.slice(idx + 1).find((l) => l.stripped.trim().length > 0);
          if (nextNonEmpty && nextNonEmpty.stripped.trim().startsWith('{')) {
            pendingFuncHeader = { name: fnName, returnType, params, startLine: line.lineNo };
            out.push(line.text);
            continue;
          }
        }
      }
    }

    // Handle opening brace on its own line for pending function
    if (pendingFuncHeader !== null && sTrim.startsWith('{')) {
      const fn: {
        name: string;
        returnType: string;
        params: Array<{ name: string; type: string }>;
        startLine: number;
      } = pendingFuncHeader;
      pendingFuncHeader = null;
      functions.push(fn.name);
      activeFunc = {
        name: fn.name,
        returnType: fn.returnType,
        braceDepthAtBody: braceDepth + 1,
        isVoid: fn.returnType === 'void',
        isRefReturn: fn.returnType.endsWith('&'),
      };
      out.push(line.text);
      out.push(`  CT_FUNC("${escapeCppString(fn.name)}", ${fn.startLine});`);
      for (const p of fn.params) {
        out.push(`  CT_PARAM(${p.name}, "${escapeCppString(p.type)}");`);
      }
      braceDepth += opens - closes;
      continue;
    }

    // Inside struct definition (outside member function bodies): emit verbatim, and append serializer after closing line
    if (inStructDepth !== -1 && !activeFunc) {
      out.push(line.text);
      braceDepth += opens - closes;
      if (braceDepth <= 0) {
        braceDepth = 0;
        inStructDepth = -1;
        currentStructName = '';
      }
      const ser = serializerAfterLine.get(line.lineNo);
      if (ser) out.push(ser);
      continue;
    }

    // Inside a function body: instrument statements!
    if (activeFunc && braceDepth >= activeFunc.braceDepthAtBody) {
      let transformed = rewriteMemoryOps(line.text, line.lineNo);

      // Check for `for (...)` header to capture loop variable declaration
      const forMatch = sTrim.match(/^for\s*\(([^;]*);/);
      if (forMatch) {
        const initPart = forMatch[1].trim();
        const forVars = parseVarDeclNames(initPart);
        const stepInfo = classifyStep(sTrim);
        if (sTrim.endsWith('{')) {
          out.push(transformed);
          for (const v of forVars) {
            out.push(`  CT_VAR(${v.name}, "${escapeCppString(v.type)}");`);
          }
          out.push(`  CT_STEP(${line.lineNo}, "${stepInfo.kind}", "${escapeCppString(stepInfo.detail)}");`);
          braceDepth += opens - closes;
          continue;
        } else if (!sTrim.endsWith(';')) {
          pendingForVars = forVars;
          pendingLoopStep = { lineNo: line.lineNo, ...stepInfo };
          out.push(transformed);
          braceDepth += opens - closes;
          continue;
        }
      }

      // Check for `while (...) {` or `if (...) {` or `else if (...) {`
      if (/^(while|if|else\s+if)\s*\(.*\)\s*\{$/.test(sTrim)) {
        const stepInfo = classifyStep(sTrim);
        out.push(transformed);
        out.push(`  CT_STEP(${line.lineNo}, "${stepInfo.kind}", "${escapeCppString(stepInfo.detail)}");`);
        braceDepth += opens - closes;
        continue;
      }

      // Opening brace after `for`/`while`/`if` on previous line
      if (pendingLoopStep && sTrim === '{') {
        out.push(transformed);
        for (const v of pendingForVars) {
          out.push(`  CT_VAR(${v.name}, "${escapeCppString(v.type)}");`);
        }
        out.push(
          `  CT_STEP(${pendingLoopStep.lineNo}, "${pendingLoopStep.kind}", "${escapeCppString(pendingLoopStep.detail)}");`
        );
        pendingForVars = [];
        pendingLoopStep = null;
        braceDepth += opens - closes;
        continue;
      }

      // Clear pending loop step if it was a braceless single-line loop/if
      if (pendingLoopStep && sTrim.length > 0 && sTrim !== '{') {
        pendingForVars = [];
        pendingLoopStep = null;
      }

      // Handle `return` statements
      const retMatch = sTrim.match(/^return(?:\s+(.*))?;$/);
      if (retMatch && opens === closes) {
        const origRetMatch = transformed.match(/^(\s*)return(?:\s+(.*))?;\s*$/);
        if (origRetMatch) {
          const indent = origRetMatch[1] || '';
          const expr = (origRetMatch[2] || '').trim();
          if (!expr) {
            out.push(`${indent}CT_RET_VOID(${line.lineNo});`);
          } else if (activeFunc.isVoid || activeFunc.isRefReturn) {
            out.push(`${indent}{ CT_STEP(${line.lineNo}, "return", "Returning from ${escapeCppString(activeFunc.name)}()"); return ${expr}; }`);
          } else {
            out.push(`${indent}CT_RET(${line.lineNo}, ${expr});`);
          }
          continue;
        }
      }

      // Normal complete statement ending with `;` (including braced initializers like `vector<int> a = {1, 2, 3};`)
      const isSimpleStmt =
        sTrim.endsWith(';') &&
        opens === closes &&
        !/^(case\b|default\s*:|break\s*;|continue\s*;|else\b|if\b|for\b|while\b|switch\b|do\b|try\b|catch\b)/.test(sTrim);

      if (isSimpleStmt) {
        // Check if previous non-empty line was a braceless `if/else/for/while` — if so, don't inject extra statements that could break the single-statement body!
        const prevNonEmpty = (() => {
          for (let p = idx - 1; p >= 0; p--) {
            const pt = lines[p].stripped.trim();
            if (pt) return pt;
          }
          return '';
        })();
        const prevIsBracelessCtrl =
          /^(if|else\s+if|for|while)\s*\(.*\)\s*$/.test(prevNonEmpty) || /^else\s*$/.test(prevNonEmpty);

        const stepInfo = classifyStep(sTrim);
        if (prevIsBracelessCtrl) {
          // Wrap in a single compound block so unbraced loops/ifs trace every iteration safely
          out.push(`{ ${transformed} CT_STEP(${line.lineNo}, "${stepInfo.kind}", "${escapeCppString(stepInfo.detail)}"); }`);
        } else {
          out.push(transformed);
          const decls = parseVarDeclNames(sTrim.slice(0, -1));
          const isPrimitiveType = (t: string) => /^(?:unsigned\s+|signed\s+|long\s+|short\s+)*(int|long|short|double|float|char|bool)$/.test(t.trim());
          const hasAnyInit = /[=({]/.test(sTrim);
          for (const d of decls) {
            if (!hasAnyInit && isPrimitiveType(d.type)) {
              uninitVars.set(d.name, d.type);
              out.push(`  CT_UNINIT(${d.name}, "${escapeCppString(d.type)}");`);
            } else {
              uninitVars.delete(d.name);
              out.push(`  CT_VAR(${d.name}, "${escapeCppString(d.type)}");`);
            }
          }
          // If a previously uninitialized variable is now assigned or read via cin, promote it to live CT_VAR
          for (const [uName, uType] of Array.from(uninitVars.entries())) {
            const assignedRe = new RegExp(`\\b${uName}\\s*(?:=|\\+=|-=|\\*=|\\/=|\\+\\+|--)|>>\\s*${uName}\\b`);
            if (assignedRe.test(sTrim)) {
              uninitVars.delete(uName);
              out.push(`  CT_VAR(${uName}, "${escapeCppString(uType)}");`);
            }
          }
          out.push(`  CT_STEP(${line.lineNo}, "${stepInfo.kind}", "${escapeCppString(stepInfo.detail)}");`);
        }
        continue;
      }

      // Track multi-line braced variable declarations like `vector<vector<int>> adj = {\n ...\n};`
      if (pendingMultiLineDecl) {
        out.push(transformed);
        braceDepth += opens - closes;
        if (braceDepth <= pendingMultiLineDecl.targetDepth && sTrim.endsWith(';')) {
          for (const d of pendingMultiLineDecl.vars) {
            out.push(`  CT_VAR(${d.name}, "${escapeCppString(d.type)}");`);
          }
          out.push(`  CT_STEP(${pendingMultiLineDecl.lineNo}, "assign", "Initialized variable");`);
          pendingMultiLineDecl = null;
        }
        if (braceDepth < activeFunc.braceDepthAtBody) activeFunc = null;
        if (braceDepth < 0) braceDepth = 0;
        continue;
      }

      if (opens > closes && /=/.test(sTrim) && !/^(if|for|while|else|switch|return)\b/.test(sTrim)) {
        const decls = parseVarDeclNames(sTrim.replace(/\{.*$/, '').trim());
        if (decls.length > 0) {
          pendingMultiLineDecl = { vars: decls, targetDepth: braceDepth, lineNo: line.lineNo };
          out.push(transformed);
          braceDepth += opens - closes;
          continue;
        }
      }

      out.push(transformed);
      braceDepth += opens - closes;
      if (braceDepth < activeFunc.braceDepthAtBody) {
        activeFunc = null;
      }
      if (braceDepth < 0) braceDepth = 0;
      continue;
    }

    // Outside functions (globals, using namespace std, etc.)
    out.push(line.text);
    braceDepth += opens - closes;
    if (braceDepth < 0) braceDepth = 0;
  }

  return {
    code: out.join('\n'),
    structs,
    functions,
    platformWarnings,
  };
}
