import { EXAMPLE_LIBRARY } from '../../src/data/examples.js';
import { executeCpp } from '../engines/cppEngine.js';
import { executePython } from '../engines/pythonEngine.js';

async function main() {
  let passed = 0;
  let failed = 0;

  for (const ex of EXAMPLE_LIBRARY) {
    const res =
      ex.language === 'cpp'
        ? await executeCpp({ code: ex.code, language: 'cpp', stdin: ex.stdin, maxSteps: 1500, timeoutMs: 10000 })
        : await executePython({ code: ex.code, language: 'python', stdin: ex.stdin, maxSteps: 1500, timeoutMs: 10000 });

    const ok = res.ok && res.steps.length > 0 && !res.runtimeError;
    if (ok) passed++;
    else failed++;

    console.log(
      `${ok ? 'PASS' : 'FAIL'} | ${ex.id.padEnd(16)} | steps=${String(res.steps.length).padStart(4)} | structs=[${res.detectedStructures.map((d) => d.kind).join(',')}] | leaks=${res.memoryLeaks.length} | out=${JSON.stringify(res.stdout.trim().slice(0, 42))}`
    );
    if (!ok) {
      console.log('   diagnostics:', res.diagnostics);
      console.log('   runtimeError:', res.runtimeError);
    }
  }

  console.log(`\nVerified Examples: ${passed}/${EXAMPLE_LIBRARY.length} passed (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main();
