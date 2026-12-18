import type { FunctionFocusConfig, GeneratedArgInput } from '../../shared/types.js';
import { extractClassesAndFunctions, generateTestInputsForFunction, type ParsedClassMeta } from '../../shared/functionAnalysis.js';

function cleanBaseType(t: string): string {
  return t.replace(/\bconst\b/g, '').replace(/[*&[\]]/g, '').replace(/^std::/, '').trim();
}

function parseNumberList(val: string): string[] {
  return val
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function emitNodeConstruct(cls: ParsedClassMeta | undefined, typeName: string, valExpr: string): string {
  if (!cls) return `new ${typeName}(${valExpr})`;
  const oneArgCtor = cls.constructors.find((c) => c.params.length === 1);
  if (oneArgCtor) return `new ${typeName}(${valExpr})`;
  const twoArgCtor = cls.constructors.find((c) => c.params.length === 2);
  if (twoArgCtor) return `new ${typeName}(${valExpr}, nullptr)`;
  const threeArgCtor = cls.constructors.find((c) => c.params.length === 3);
  if (threeArgCtor) return `new ${typeName}(${valExpr}, nullptr, nullptr)`;
  // Default constructor + field assignment
  const dataField = cls.fields.find((f) => /^(data|val|value|key)$/i.test(f.name))?.name || 'val';
  return `[&]() { ${typeName}* _n = new ${typeName}(); _n->${dataField} = ${valExpr}; return _n; }()`;
}

function buildArgSetup(
  arg: GeneratedArgInput,
  varName: string,
  classMap: Map<string, ParsedClassMeta>
): { setupLines: string[]; callExpr: string } {
  const setupLines: string[] = [];
  const rawType = arg.paramType.replace(/\bconst\b/g, '').trim();
  const base = cleanBaseType(rawType);
  const isPtr = rawType.includes('*');
  const cls = classMap.get(base);

  if (arg.kind === 'linked-list') {
    const vals = parseNumberList(arg.value);
    const nextField = cls?.fields.find((f) => f.name.toLowerCase() === 'next')?.name || 'next';
    const prevField = cls?.fields.find((f) => f.name.toLowerCase() === 'prev')?.name;
    setupLines.push(`    ${base}* ${varName} = nullptr;`);
    if (vals.length > 0) {
      setupLines.push(`    {`);
      setupLines.push(`        ${base}* _tail = nullptr;`);
      vals.forEach((v, idx) => {
        setupLines.push(`        ${base}* _n${idx} = ${emitNodeConstruct(cls, base, v)};`);
        setupLines.push(`        if (!${varName}) { ${varName} = _tail = _n${idx}; } else { _tail->${nextField} = _n${idx}; ${prevField ? `_n${idx}->${prevField} = _tail; ` : ''}_tail = _n${idx}; }`);
      });
      setupLines.push(`    }`);
    }
    return { setupLines, callExpr: varName };
  }

  if (arg.kind === 'tree') {
    const vals = parseNumberList(arg.value);
    const dataField = cls?.fields.find((f) => /^(data|val|value|key)$/i.test(f.name))?.name || 'val';
    const leftField = cls?.fields.find((f) => f.name.toLowerCase() === 'left')?.name || 'left';
    const rightField = cls?.fields.find((f) => f.name.toLowerCase() === 'right')?.name || 'right';
    setupLines.push(`    ${base}* ${varName} = nullptr;`);
    if (vals.length > 0) {
      setupLines.push(`    auto _ct_tree_ins_${varName} = [&](auto& self, ${base}* node, int v) -> ${base}* {`);
      setupLines.push(`        if (!node) return ${emitNodeConstruct(cls, base, 'v')};`);
      setupLines.push(`        if (v < node->${dataField}) node->${leftField} = self(self, node->${leftField}, v);`);
      setupLines.push(`        else node->${rightField} = self(self, node->${rightField}, v);`);
      setupLines.push(`        return node;`);
      setupLines.push(`    };`);
      for (const v of vals) {
        setupLines.push(`    ${varName} = _ct_tree_ins_${varName}(_ct_tree_ins_${varName}, ${varName}, ${v});`);
      }
    }
    return { setupLines, callExpr: varName };
  }

  if (arg.kind === 'matrix') {
    const rows = arg.value
      .split(';')
      .map((r) => parseNumberList(r))
      .filter((r) => r.length > 0);
    const init = rows.map((r) => `{${r.join(', ')}}`).join(', ');
    setupLines.push(`    std::vector<std::vector<int>> ${varName} = {${init}};`);
    return { setupLines, callExpr: varName };
  }

  if (arg.kind === 'array') {
    const vals = parseNumberList(arg.value);
    if (/vector\s*</.test(rawType)) {
      const vecType = rawType.replace(/&$/, '').trim();
      setupLines.push(`    ${vecType} ${varName} = {${vals.join(', ')}};`);
      return { setupLines, callExpr: varName };
    }
    // Raw C array / pointer
    const elemType = base || 'int';
    const safeVals = vals.length > 0 ? vals.join(', ') : '0';
    setupLines.push(`    ${elemType} ${varName}[] = {${safeVals}};`);
    return { setupLines, callExpr: varName };
  }

  if (arg.kind === 'stack' || arg.kind === 'queue') {
    const vals = parseNumberList(arg.value);
    const cType = rawType.replace(/&$/, '').trim();
    setupLines.push(`    ${cType} ${varName};`);
    for (const v of vals) {
      setupLines.push(`    ${varName}.push(${v});`);
    }
    return { setupLines, callExpr: varName };
  }

  if (arg.kind === 'string') {
    const escaped = arg.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    setupLines.push(`    std::string ${varName} = "${escaped}";`);
    return { setupLines, callExpr: varName };
  }

  if (arg.kind === 'object') {
    const ctorArgs = arg.value.trim();
    if (isPtr) {
      setupLines.push(`    ${base}* ${varName} = new ${base}(${ctorArgs});`);
    } else {
      setupLines.push(`    ${base} ${varName}${ctorArgs ? `(${ctorArgs})` : ''};`);
    }
    return { setupLines, callExpr: varName };
  }

  // Primitive / raw expression
  const cleanDeclType = rawType.replace(/&$/, '').trim() || 'int';
  const valExpr = arg.value.trim() || '0';
  setupLines.push(`    ${cleanDeclType} ${varName} = ${valExpr};`);
  return { setupLines, callExpr: varName };
}

/**
 * Wraps the user's C++ source with a temporary main() harness targeting a single
 * function or class member function without modifying the user's original source.
 * Renames any existing `int main(` on the same line so user line numbers stay exact.
 */
export function buildFunctionFocusHarness(
  userSource: string,
  focus: FunctionFocusConfig
): { code: string; error?: string } {
  const { classes, functions } = extractClassesAndFunctions(userSource);
  const classMap = new Map(classes.map((c) => [c.name, c]));

  const targetFn =
    functions.find((f) => f.id === focus.functionId) ||
    functions.find((f) => f.name === focus.functionName && f.className === focus.className);

  if (!targetFn) {
    return {
      code: userSource,
      error: `Function "${focus.functionName}" could not be found in current source code.`,
    };
  }

  // Rename user's main() to __ct_user_main() in-place on the same line (preserving all line numbers!)
  const renamedSource = userSource.replace(
    /\bint\s+main\s*\(/,
    'int __ct_user_main('
  );

  const repeatCount = Math.min(Math.max(focus.repeatCount ?? 1, 1), 10);
  const repeatMode = focus.repeatMode ?? 'persistent';

  const baseArgs =
    focus.args && focus.args.length === targetFn.params.length
      ? focus.args
      : generateTestInputsForFunction(targetFn, classes, focus.preset || 'normal');

  const getCallArgs = (callIdx: number): GeneratedArgInput[] => {
    if (focus.perCallArgs && focus.perCallArgs[callIdx] && focus.perCallArgs[callIdx].length === targetFn.params.length) {
      return focus.perCallArgs[callIdx];
    }
    if (callIdx === 0) return baseArgs;
    // Automatically vary primitive scalar inputs across repeated calls (e.g. 10, 20, 30)
    return baseArgs.map((arg) => {
      if (arg.kind === 'primitive' && /^-?\d+$/.test(arg.value.trim())) {
        const baseNum = Number(arg.value.trim());
        const step = baseNum === 0 ? 10 : Math.max(5, Math.abs(baseNum));
        return { ...arg, value: String(baseNum + callIdx * step) };
      }
      return arg;
    });
  };

  const emitReceiver = (varName: string, indent: string): string[] => {
    if (!targetFn.className) return [];
    const cls = classMap.get(targetFn.className);
    if (cls && !cls.hasDefaultCtor && cls.constructors.length > 0) {
      const ctorArgs = cls.constructors[0].params
        .map((p, idx) => {
          const b = cleanBaseType(p.type);
          if (b === 'string') return '"demo"';
          if (b === 'bool') return 'true';
          if (b === 'double' || b === 'float') return '1.5';
          return String((idx + 1) * 10);
        })
        .join(', ');
      return [`${indent}${targetFn.className} ${varName}(${ctorArgs});`];
    }
    return [`${indent}${targetFn.className} ${varName};`];
  };

  const harnessLines: string[] = [];
  harnessLines.push('');
  harnessLines.push('// --- CodeTrace Temporary Function Focus Harness ---');
  harnessLines.push('int main() {');

  if (repeatMode === 'persistent') {
    const receiverName = targetFn.className ? '_ct_instance' : '';
    harnessLines.push(...emitReceiver(receiverName, '    '));

    // Initialize reference/structure params ONCE so state persists across all calls
    const persistentVarNames = new Map<number, string>();
    const firstArgs = getCallArgs(0);
    firstArgs.forEach((arg, idx) => {
      const isStructOrRef =
        arg.kind === 'linked-list' ||
        arg.kind === 'tree' ||
        arg.kind === 'array' ||
        arg.kind === 'matrix' ||
        arg.kind === 'stack' ||
        arg.kind === 'queue' ||
        arg.paramType.includes('&');
      if (isStructOrRef) {
        const varName = `_ct_in_${arg.paramName.replace(/[^A-Za-z0-9_]/g, '') || idx}`;
        const { setupLines } = buildArgSetup(arg, varName, classMap);
        harnessLines.push(...setupLines);
        persistentVarNames.set(idx, varName);
      }
    });

    for (let c = 0; c < repeatCount; c++) {
      const callArgs = getCallArgs(c);
      const callExprs: string[] = [];
      callArgs.forEach((arg, idx) => {
        if (persistentVarNames.has(idx)) {
          callExprs.push(persistentVarNames.get(idx)!);
        } else {
          const varName = `_ct_c${c}_${arg.paramName.replace(/[^A-Za-z0-9_]/g, '') || idx}`;
          const { setupLines, callExpr } = buildArgSetup(arg, varName, classMap);
          harnessLines.push(...setupLines);
          callExprs.push(callExpr);
        }
      });

      const invocation = receiverName
        ? `${receiverName}.${targetFn.name}(${callExprs.join(', ')})`
        : `${targetFn.name}(${callExprs.join(', ')})`;

      if (targetFn.returnType === 'void') {
        harnessLines.push(`    ${invocation};`);
      } else {
        harnessLines.push(`    auto _ct_res_${c} = ${invocation};`);
      }
    }
  } else {
    // Independent Test Mode: fresh receiver & fresh inputs for every call
    for (let c = 0; c < repeatCount; c++) {
      harnessLines.push(`    {`);
      const receiverName = targetFn.className ? `_ct_inst_${c}` : '';
      harnessLines.push(...emitReceiver(receiverName, '        '));
      const callArgs = getCallArgs(c);
      const callExprs: string[] = [];
      callArgs.forEach((arg, idx) => {
        const varName = `_ct_i${c}_${arg.paramName.replace(/[^A-Za-z0-9_]/g, '') || idx}`;
        const { setupLines, callExpr } = buildArgSetup(arg, varName, classMap);
        harnessLines.push(...setupLines.map((l) => '    ' + l));
        callExprs.push(callExpr);
      });
      const invocation = receiverName
        ? `${receiverName}.${targetFn.name}(${callExprs.join(', ')})`
        : `${targetFn.name}(${callExprs.join(', ')})`;
      if (targetFn.returnType === 'void') {
        harnessLines.push(`        ${invocation};`);
      } else {
        harnessLines.push(`        auto _ct_res_${c} = ${invocation};`);
      }
      harnessLines.push(`    }`);
    }
  }

  harnessLines.push('    return 0;');
  harnessLines.push('}');

  return {
    code: `${renamedSource}\n${harnessLines.join('\n')}`,
  };
}
