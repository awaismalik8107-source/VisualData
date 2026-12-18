import type {
  DetectedFunctionInfo,
  FunctionParamInfo,
  GeneratedArgInput,
  InputPreset,
} from './types.js';

export interface ParsedClassMeta {
  name: string;
  kind: 'class' | 'struct';
  fields: Array<{ name: string; type: string; access: 'public' | 'private' | 'protected' }>;
  constructors: Array<{ params: FunctionParamInfo[] }>;
  hasDefaultCtor: boolean;
}

const CONTROL_WORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'switch',
  'catch',
  'do',
  'return',
  'sizeof',
  'class',
  'struct',
  'enum',
  'namespace',
  'using',
  'typedef',
]);

function splitCommas(s: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '<') angle++;
    else if (c === '>' && angle > 0) angle--;
    else if (c === '(') paren++;
    else if (c === ')' && paren > 0) paren--;
    else if (c === '[') bracket++;
    else if (c === ']' && bracket > 0) bracket--;
    if (c === ',' && angle === 0 && paren === 0 && bracket === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function parseParamList(rawParams: string): FunctionParamInfo[] {
  const trimmed = rawParams.trim();
  if (!trimmed || trimmed === 'void') return [];
  const parts = splitCommas(trimmed);
  const out: FunctionParamInfo[] = [];

  parts.forEach((part, idx) => {
    const noDefault = part.split('=')[0].trim();
    if (!noDefault) return;
    const isArray = /\[\s*\]\s*$/.test(noDefault);
    const cleaned = noDefault.replace(/\[[^\]]*\]\s*$/, '').trim();
    const m = cleaned.match(/^(.*?)([A-Za-z_][A-Za-z0-9_]*)$/);
    let type = cleaned;
    let name = `arg${idx + 1}`;
    if (m && m[1].trim()) {
      type = m[1].trim() + (isArray ? '[]' : '');
      name = m[2].trim();
    } else if (isArray) {
      type = cleaned + '[]';
    }
    out.push({
      name,
      type,
      raw: noDefault,
      isReference: type.includes('&'),
      isPointer: type.includes('*'),
      isConst: /\bconst\b/.test(type),
    });
  });

  return out;
}

function findBlockEndLine(lines: string[], startIdx: number): number {
  let depth = 0;
  let started = false;
  for (let k = startIdx; k < lines.length; k++) {
    const t = lines[k].replace(/\/\/.*$/, '');
    const opens = (t.match(/\{/g) || []).length;
    const closes = (t.match(/\}/g) || []).length;
    if (opens > 0) started = true;
    depth += opens - closes;
    if (started && depth <= 0) return k + 1;
  }
  return startIdx + 1;
}

export function extractClassesAndFunctions(source: string): {
  classes: ParsedClassMeta[];
  functions: DetectedFunctionInfo[];
} {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const classes: ParsedClassMeta[] = [];
  const rawFunctions: Omit<DetectedFunctionInfo, 'isOverloaded'>[] = [];

  let i = 0;
  let braceDepth = 0;

  while (i < lines.length) {
    const clean = lines[i].replace(/\/\/.*$/, '').trim();
    const lineNo = i + 1;

    if (!clean || clean.startsWith('#')) {
      i++;
      continue;
    }

    // Parse class / struct block
    const clsMatch = braceDepth === 0 ? clean.match(/^(class|struct)\s+([A-Za-z_][A-Za-z0-9_]*)\b/) : null;
    if (clsMatch && !clean.endsWith(';')) {
      const kind = clsMatch[1] as 'class' | 'struct';
      const className = clsMatch[2];
      const fields: ParsedClassMeta['fields'] = [];
      const constructors: ParsedClassMeta['constructors'] = [];
      let access: 'public' | 'private' | 'protected' = kind === 'struct' ? 'public' : 'private';

      let depth = 0;
      let started = false;
      let j = i;
      while (j < lines.length) {
        const l = lines[j].replace(/\/\/.*$/, '').trim();
        const lNo = j + 1;
        const opens = (l.match(/\{/g) || []).length;
        const closes = (l.match(/\}/g) || []).length;
        if (opens > 0) started = true;

        if (started && depth === 1) {
          if (/^public\s*:/.test(l)) access = 'public';
          else if (/^private\s*:/.test(l)) access = 'private';
          else if (/^protected\s*:/.test(l)) access = 'protected';
          else {
            // Constructor?
            const ctorMatch = l.match(new RegExp(`^${className}\\s*\\(([^)]*)\\)`));
            if (ctorMatch && !l.startsWith('~')) {
              constructors.push({ params: parseParamList(ctorMatch[1]) });
            } else if (!l.startsWith('~')) {
              // Member function?
              const mfn = l.match(
                /^(?:virtual\s+|static\s+|inline\s+)?([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*(const)?\s*(\{)?\s*$/
              );
              if (mfn && !CONTROL_WORDS.has(mfn[2]) && mfn[2] !== className && access === 'public') {
                const hasBody = Boolean(mfn[5]) || (lines[j + 1]?.trim().startsWith('{') ?? false);
                if (hasBody) {
                  const returnType = mfn[1].trim();
                  const name = mfn[2].trim();
                  const params = parseParamList(mfn[3]);
                  const sig = `${returnType} ${className}::${name}(${params.map((p) => `${p.type} ${p.name}`).join(', ')})`;
                  rawFunctions.push({
                    id: `${className}::${name}@${lNo}`,
                    name,
                    className,
                    returnType,
                    params,
                    signature: sig,
                    line: lNo,
                    endLine: findBlockEndLine(lines, j),
                  });
                }
              } else if (l.endsWith(';') && !l.includes('(') && !/^(using|typedef|friend|static)\b/.test(l)) {
                const fm = l.slice(0, -1).match(/^(.+?)\s+([*&]*[A-Za-z_][A-Za-z0-9_]*)(?:\s*=.*)?$/);
                if (fm) {
                  const ptrs = (fm[2].match(/^[*&]+/) || [''])[0];
                  fields.push({
                    type: `${fm[1].trim()}${ptrs}`,
                    name: fm[2].replace(/^[*&]+/, ''),
                    access,
                  });
                }
              }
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

      classes.push({
        name: className,
        kind,
        fields,
        constructors,
        hasDefaultCtor: constructors.length === 0 || constructors.some((c) => c.params.length === 0),
      });
      i++;
      continue;
    }

    // Top-level free function or out-of-line member function
    if (braceDepth === 0) {
      const fnMatch = clean.match(
        /^(?:inline\s+|static\s+)?([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+(?:([A-Za-z_][A-Za-z0-9_]*)::)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;]*)\)\s*(const)?\s*(\{)?\s*$/
      );
      if (fnMatch && !CONTROL_WORDS.has(fnMatch[3]) && !clean.startsWith('using ') && !clean.startsWith('typedef ')) {
        const hasBody = Boolean(fnMatch[6]) || (lines[i + 1]?.trim().startsWith('{') ?? false);
        const name = fnMatch[3].trim();
        if (hasBody && name !== 'main') {
          const returnType = fnMatch[1].trim();
          const className = fnMatch[2]?.trim();
          const params = parseParamList(fnMatch[4]);
          const sig = `${returnType} ${className ? `${className}::` : ''}${name}(${params.map((p) => `${p.type} ${p.name}`).join(', ')})`;
          rawFunctions.push({
            id: `${className ? `${className}::` : ''}${name}@${lineNo}`,
            name,
            className,
            returnType,
            params,
            signature: sig,
            line: lineNo,
            endLine: findBlockEndLine(lines, i),
          });
        }
      }
    }

    braceDepth += (clean.match(/\{/g) || []).length - (clean.match(/\}/g) || []).length;
    if (braceDepth < 0) braceDepth = 0;
    i++;
  }

  // Mark overloaded functions
  const nameCounts = new Map<string, number>();
  for (const f of rawFunctions) {
    const key = `${f.className || ''}::${f.name}`;
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }

  const functions: DetectedFunctionInfo[] = rawFunctions.map((f) => ({
    ...f,
    isOverloaded: (nameCounts.get(`${f.className || ''}::${f.name}`) || 0) > 1,
  }));

  return { classes, functions };
}

function baseTypeName(typeStr: string): string {
  return typeStr
    .replace(/\bconst\b/g, '')
    .replace(/[*&[\]]/g, '')
    .replace(/^std::/, '')
    .trim();
}

/**
 * Automatically generates internally consistent test inputs for any detected C++ function.
 */
export function generateTestInputsForFunction(
  fn: DetectedFunctionInfo,
  classes: ParsedClassMeta[],
  preset: InputPreset = 'normal'
): GeneratedArgInput[] {
  const classMap = new Map(classes.map((c) => [c.name, c]));
  const args: GeneratedArgInput[] = [];
  let lastArrayLen: number | null = null;

  for (let idx = 0; idx < fn.params.length; idx++) {
    const p = fn.params[idx];
    const cleanType = p.type.replace(/\bconst\b/g, '').trim();
    const base = baseTypeName(cleanType);
    const lowerName = p.name.toLowerCase();

    // 1. Paired array size parameter (e.g., `int n`, `int size`, `int len` right after array/vector)
    if (
      lastArrayLen !== null &&
      /^(int|size_t|long|unsigned|short)$/.test(base) &&
      /^(n|len|length|size|sz|count|high|right|end)$/.test(lowerName)
    ) {
      const val = lowerName === 'high' || lowerName === 'right' || lowerName === 'end'
        ? Math.max(0, lastArrayLen - 1)
        : lastArrayLen;
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'primitive',
        value: String(val),
        label: `Test Input (matched length)`,
        isTestInput: true,
      });
      continue;
    }

    // 2. Linked List Node pointer (`Node*`, `Node*&`, `ListNode*`)
    const cls = classMap.get(base);
    const hasNext = cls?.fields.some((f) => f.name.toLowerCase() === 'next');
    const hasLeftRight =
      cls?.fields.some((f) => f.name.toLowerCase() === 'left') &&
      cls?.fields.some((f) => f.name.toLowerCase() === 'right');

    if (p.isPointer && cls && hasLeftRight) {
      const val =
        preset === 'empty'
          ? ''
          : preset === 'single'
            ? '50'
            : preset === 'edge'
              ? '10, 20, 30'
              : '50, 30, 70, 20, 40';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'tree',
        value: val,
        label: `Test Input (BST nodes)`,
        isTestInput: true,
      });
      continue;
    }

    if (p.isPointer && cls && hasNext) {
      const val =
        preset === 'empty'
          ? ''
          : preset === 'single'
            ? '10'
            : preset === 'edge'
              ? '10, 10, 20'
              : '10, 20, 30';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'linked-list',
        value: val,
        label: `Test Input (linked list)`,
        isTestInput: true,
      });
      continue;
    }

    // 3. 2D Matrix / Graph Adjacency List (`vector<vector<int>>`)
    if (/vector\s*<\s*vector\s*</.test(cleanType)) {
      const val =
        preset === 'empty'
          ? ''
          : preset === 'single'
            ? '1'
            : '1, 2, 3; 4, 5, 6; 7, 8, 9';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'matrix',
        value: val,
        label: `Test Input (2D matrix)`,
        isTestInput: true,
      });
      continue;
    }

    // 4. 1D Array or `std::vector<T>`
    if (/vector\s*</.test(cleanType) || cleanType.endsWith('[]') || (p.isPointer && /^(int|double|float)$/.test(base))) {
      const arrVals =
        preset === 'empty'
          ? []
          : preset === 'single'
            ? [42]
            : preset === 'edge'
              ? [5, 5, 1, 9, 1]
              : [10, 20, 30, 40, 50];
      lastArrayLen = arrVals.length;
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'array',
        value: arrVals.join(', '),
        label: `Test Input (${arrVals.length} items)`,
        isTestInput: true,
      });
      continue;
    }

    // 5. Stack / Queue
    if (/^(std::)?stack\s*</.test(cleanType)) {
      const val = preset === 'empty' ? '' : preset === 'single' ? '10' : '10, 20, 30';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'stack',
        value: val,
        label: 'Test Input (stack)',
        isTestInput: true,
      });
      continue;
    }
    if (/^(std::)?(queue|priority_queue)\s*</.test(cleanType)) {
      const val = preset === 'empty' ? '' : preset === 'single' ? '10' : '10, 20, 30';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'queue',
        value: val,
        label: 'Test Input (queue)',
        isTestInput: true,
      });
      continue;
    }

    // 6. String & Char
    if (base === 'string') {
      const val = preset === 'empty' ? '' : preset === 'single' ? 'a' : 'codetrace';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'string',
        value: val,
        label: 'Test Input (string)',
        isTestInput: true,
      });
      continue;
    }
    if (base === 'char') {
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'primitive',
        value: "'a'",
        label: 'Test Input (char)',
        isTestInput: true,
      });
      continue;
    }

    // 7. Bool
    if (base === 'bool') {
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'primitive',
        value: preset === 'edge' ? 'false' : 'true',
        label: 'Test Input (bool)',
        isTestInput: true,
      });
      continue;
    }

    // 8. Floating point
    if (/^(double|float)$/.test(base)) {
      const val = preset === 'edge' ? '0.0' : idx === 0 ? '3.5' : '2.25';
      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'primitive',
        value: val,
        label: `Test Input (${base})`,
        isTestInput: true,
      });
      continue;
    }

    // 9. Integer primitives (context-aware values: e.g. `low=0`, `value=5`, `key=25`, `n=5`)
    if (/^(int|long|long long|short|unsigned|size_t)$/.test(base)) {
      let val = '5';
      if (/^(low|lo|left|start|idx)$/.test(lowerName)) val = '0';
      else if (/^(target|key|search)$/.test(lowerName)) val = '25';
      else if (/^(val|value|data|x|num|item)$/.test(lowerName)) val = preset === 'edge' ? '0' : '5';
      else if (preset === 'edge') val = '0';
      else if (preset === 'single') val = '1';
      else if (idx > 0) val = String((idx + 1) * 5);

      args.push({
        paramName: p.name,
        paramType: p.type,
        kind: 'primitive',
        value: val,
        label: `Test Input (${base})`,
        isTestInput: true,
      });
      continue;
    }

    // 10. Custom Class / Struct
    if (cls) {
      const ctor = cls.constructors[0];
      if (ctor && ctor.params.length > 0) {
        const subVals = ctor.params.map((cp, ci) => {
          const cb = baseTypeName(cp.type);
          if (cb === 'string') return '"item"';
          if (cb === 'bool') return 'true';
          if (cb === 'double' || cb === 'float') return '1.5';
          return String((ci + 1) * 10);
        });
        args.push({
          paramName: p.name,
          paramType: p.type,
          kind: 'object',
          value: subVals.join(', '),
          label: `Test Input (${cls.name})`,
          isTestInput: true,
        });
      } else if (cls.hasDefaultCtor) {
        args.push({
          paramName: p.name,
          paramType: p.type,
          kind: 'object',
          value: '',
          label: `Test Input (${cls.name})`,
          isTestInput: true,
        });
      } else {
        args.push({
          paramName: p.name,
          paramType: p.type,
          kind: 'raw',
          value: '',
          label: `Manual Input Required`,
          isTestInput: true,
          limitation: `Cannot auto-construct ${cls.name}; please supply constructor arguments.`,
        });
      }
      continue;
    }

    args.push({
      paramName: p.name,
      paramType: p.type,
      kind: 'raw',
      value: '0',
      label: `Test Input (${p.type})`,
      isTestInput: true,
    });
  }

  return args;
}
