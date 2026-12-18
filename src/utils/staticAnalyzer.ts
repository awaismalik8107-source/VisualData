export interface StaticClassInfo {
  name: string;
  kind: 'class' | 'struct';
  baseClasses: string[];
  line: number;
  attributes: Array<{ name: string; type: string; access: 'public' | 'private' | 'protected' }>;
  constructors: string[];
  hasDestructor: boolean;
}

export interface StaticFunctionInfo {
  name: string;
  returnType: string;
  params: string;
  line: number;
}

export interface StaticAnalysisResult {
  classes: StaticClassInfo[];
  functions: StaticFunctionInfo[];
  summary: {
    pointers: number;
    references: number;
    arrays: number;
    loops: number;
    conditionals: number;
    newOps: number;
    deleteOps: number;
  };
  logicalHints: Array<{ line: number; message: string }>;
}

/**
 * Fast client-side C++ static analyzer that runs continuously while typing.
 * Identifies classes, structs, inheritance, constructors/destructors, functions,
 * pointers, references, loops, dynamic allocations, and possible logical issues.
 */
export function analyzeCppStatic(source: string): StaticAnalysisResult {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const classes: StaticClassInfo[] = [];
  const functions: StaticFunctionInfo[] = [];
  const logicalHints: Array<{ line: number; message: string }> = [];

  let pointers = 0;
  let references = 0;
  let arrays = 0;
  let loops = 0;
  let conditionals = 0;
  let newOps = 0;
  let deleteOps = 0;

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const lineNo = i + 1;
    const clean = raw.replace(/\/\/.*$/, '').trim();

    if (!clean) {
      i++;
      continue;
    }

    // Count language constructs
    if (/\b(for|while|do)\b/.test(clean)) loops++;
    if (/\b(if|switch)\b/.test(clean)) conditionals++;
    if (/\bnew\b/.test(clean)) newOps++;
    if (/\bdelete\b/.test(clean)) deleteOps++;
    if (/[A-Za-z0-9_>]\s*\*\s*[A-Za-z_]/.test(clean)) pointers++;
    if (/[A-Za-z0-9_>]\s*&\s*[A-Za-z_]/.test(clean)) references++;
    if (/\bvector\s*<|\[[^\]]*\]/.test(clean)) arrays++;

    // Detect possible assignment inside `if (x = y)`
    if (/^if\s*\([^=<>!]*[^=<>!]=\s*[^=]/.test(clean) && !/==|!=|<=|>=/.test(clean)) {
      logicalHints.push({
        line: lineNo,
        message: 'Possible logical issue: single `=` assignment inside `if` condition (did you mean `==`?).',
      });
    }

    // Detect class or struct declaration
    const classMatch = clean.match(
      /^(class|struct)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([^{;]+))?\s*\{?/
    );
    if (classMatch && !clean.endsWith(';')) {
      const kind = classMatch[1] as 'class' | 'struct';
      const name = classMatch[2];
      const baseClasses = (classMatch[3] || '')
        .split(',')
        .map((b) => b.replace(/\b(public|private|protected|virtual)\b/g, '').trim())
        .filter(Boolean);

      const attributes: StaticClassInfo['attributes'] = [];
      const constructors: string[] = [];
      let hasDestructor = false;
      let access: 'public' | 'private' | 'protected' = kind === 'struct' ? 'public' : 'private';

      let depth = 0;
      let started = false;
      let j = i;
      while (j < lines.length) {
        const l = lines[j].replace(/\/\/.*$/, '').trim();
        const opens = (l.match(/\{/g) || []).length;
        const closes = (l.match(/\}/g) || []).length;
        if (opens > 0) started = true;

        if (started && depth === 1) {
          if (/^public\s*:/.test(l)) access = 'public';
          else if (/^private\s*:/.test(l)) access = 'private';
          else if (/^protected\s*:/.test(l)) access = 'protected';
          else if (new RegExp(`^~${name}\\s*\\(`).test(l)) hasDestructor = true;
          else if (new RegExp(`^${name}\\s*\\([^)]*\\)`).test(l)) {
            const sig = l.match(new RegExp(`(${name}\\s*\\([^)]*\\))`));
            if (sig) constructors.push(sig[1]);
          } else if (l.endsWith(';') && !l.includes('(') && !/^(using|typedef|friend)\b/.test(l)) {
            const attrMatch = l.slice(0, -1).match(/^(.+?)\s+([*&]*[A-Za-z_][A-Za-z0-9_]*)(?:\s*=.*)?$/);
            if (attrMatch) {
              const rawName = attrMatch[2];
              const ptrs = (rawName.match(/^[*&]+/) || [''])[0];
              attributes.push({
                type: `${attrMatch[1].trim()}${ptrs}`,
                name: rawName.replace(/^[*&]+/, ''),
                access,
              });
            }
          }
        }

        depth += opens - closes;
        if (started && depth <= 0) {
          i = j;
          break;
        }
        j++;
      }

      classes.push({ name, kind, baseClasses, line: lineNo, attributes, constructors, hasDestructor });
      i++;
      continue;
    }

    // Detect top-level function definitions
    const fnMatch = clean.match(
      /^([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*(const)?\s*\{?$/
    );
    if (fnMatch && !/^(if|for|while|switch|catch|return|else|class|struct)$/.test(fnMatch[2])) {
      functions.push({
        returnType: fnMatch[1].trim(),
        name: fnMatch[2].trim(),
        params: fnMatch[3].trim(),
        line: lineNo,
      });
    }

    i++;
  }

  if (newOps > 0 && deleteOps === 0) {
    logicalHints.push({
      line: 1,
      message: `Static hint: ${newOps} heap allocation(s) with \`new\` and no \`delete\` detected (possible memory leak).`,
    });
  }

  return {
    classes,
    functions,
    summary: { pointers, references, arrays, loops, conditionals, newOps, deleteOps },
    logicalHints,
  };
}
