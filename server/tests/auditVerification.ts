import { executeCpp } from '../engines/cppEngine.js';
import { extractClassesAndFunctions, generateTestInputsForFunction } from '../../shared/functionAnalysis.js';

async function main() {
  let passed = 0;
  const total = 6;

  // 1. Compact single-line main()
  const compactRes = await executeCpp({
    code: `#include <iostream>\nusing namespace std;\nint main() { int x = 5; cout << x; return 0; }`,
    language: 'cpp',
  });
  const ok1 = compactRes.ok && compactRes.steps.length > 0 && compactRes.stdout.trim() === '5';
  console.log(`${ok1 ? 'PASS' : 'FAIL'} | 1. Compact single-line main() | steps=${compactRes.steps.length} out=${JSON.stringify(compactRes.stdout.trim())}`);
  if (ok1) passed++;

  // 2. Unbraced loop tracing
  const loopRes = await executeCpp({
    code: `#include <iostream>\nusing namespace std;\nint main() {\n    int sum = 0;\n    for (int i = 1; i <= 5; i++)\n        sum += i;\n    cout << sum;\n    return 0;\n}`,
    language: 'cpp',
  });
  const ok2 = loopRes.ok && loopRes.steps.length >= 6 && loopRes.stdout.trim() === '15';
  console.log(`${ok2 ? 'PASS' : 'FAIL'} | 2. Unbraced loop tracing | steps=${loopRes.steps.length} out=${JSON.stringify(loopRes.stdout.trim())}`);
  if (ok2) passed++;

  // 3. Uninitialized local variable displays <uninitialized> before assignment
  const uninitRes = await executeCpp({
    code: `#include <iostream>\nusing namespace std;\nint main() {\n    int x;\n    x = 42;\n    cout << x;\n    return 0;\n}`,
    language: 'cpp',
  });
  const sawUninit = uninitRes.steps.some((s) =>
    s.callStack.some((f) => f.variables.some((v) => v.name === 'x' && v.value.value === '<uninitialized>'))
  );
  const sawInit = uninitRes.steps.some((s) =>
    s.callStack.some((f) => f.variables.some((v) => v.name === 'x' && v.value.value === 42))
  );
  const ok3 = uninitRes.ok && sawUninit && sawInit;
  console.log(`${ok3 ? 'PASS' : 'FAIL'} | 3. Uninitialized variable tracking | sawUninit=${sawUninit} sawInit=${sawInit}`);
  if (ok3) passed++;

  // 4. Nonzero program exit code exposed
  const exitRes = await executeCpp({
    code: `int main() {\n    int a = 1;\n    return 7;\n}`,
    language: 'cpp',
  });
  const ok4 = exitRes.ok && exitRes.exitCode === 7;
  console.log(`${ok4 ? 'PASS' : 'FAIL'} | 4. Nonzero exit code exposed | exitCode=${exitRes.exitCode}`);
  if (ok4) passed++;

  // 5. Function Focus hides harness main() & _ct_* vars + tracks 4 repeated calls
  const fnCode = `struct Node { int data; Node* next; Node(int v) : data(v), next(nullptr) {} };
class LL {
    Node* head;
public:
    LL() : head(nullptr) {}
    void push(int v) {
        Node* n = new Node(v);
        n->next = head;
        head = n;
    }
};`;
  const { classes, functions } = extractClassesAndFunctions(fnCode);
  const pushFn = functions.find((f) => f.name === 'push')!;
  const args = generateTestInputsForFunction(pushFn, classes, 'normal');
  const repRes = await executeCpp({
    code: fnCode,
    language: 'cpp',
    functionFocus: {
      functionId: pushFn.id,
      functionName: pushFn.name,
      className: pushFn.className,
      signature: pushFn.signature,
      preset: 'normal',
      args,
      repeatCount: 4,
      repeatMode: 'persistent',
    },
  });
  const lastStep = repRes.steps[repRes.steps.length - 1];
  const noHarnessFrame = repRes.steps.every((s) => !s.callStack.some((f) => f.functionName === 'main'));
  const noInternalVars = repRes.steps.every((s) =>
    s.callStack.every((f) => !f.variables.some((v) => v.name.startsWith('_ct_')))
  );
  const ok5 = repRes.ok && lastStep?.callNumber === 4 && noHarnessFrame && noInternalVars;
  console.log(`${ok5 ? 'PASS' : 'FAIL'} | 5. Function Focus 4x repeat + clean stack | lastCall=${lastStep?.callNumber} noHarness=${noHarnessFrame} noInternalVars=${noInternalVars}`);
  if (ok5) passed++;

  // 6. Trace step limit reports trace_limit_reached (not infinite_loop)
  const limRes = await executeCpp({
    code: `int main() {\n    int s = 0;\n    for (int i = 0; i < 200; i++) {\n        s += i;\n    }\n    return 0;\n}`,
    language: 'cpp',
    maxSteps: 50,
  });
  const ok6 = limRes.ok && limRes.truncated && limRes.runtimeError?.type === 'trace_limit_reached';
  console.log(`${ok6 ? 'PASS' : 'FAIL'} | 6. Trace limit classification | type=${limRes.runtimeError?.type}`);
  if (ok6) passed++;

  console.log(`\nAudit Verification Suite: ${passed}/${total} passed`);
  if (passed !== total) process.exit(1);
}

main();
