import { executeCpp } from '../engines/cppEngine.js';
import { selectCursorAwareStep } from '../../src/utils/cursorState.js';

const HEADER = `#include <iostream>
using namespace std;

class Node {
public:
    int data;
    Node* next;
    Node(int value) {
        data = value;
        next = nullptr;
    }
};

int main() {
`;

async function run() {
  const stages = [
    {
      name: 'Stage 0: Empty main()',
      body: `    return 0;\n}`,
      cursorLine: 15,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) =>
        r.ok && (sel.step?.heap.length ?? 0) === 0,
    },
    {
      name: 'Stage 1: Create first Node(10)',
      body: `    Node* head = new Node(10);\n    return 0;\n}`,
      cursorLine: 15,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) =>
        r.ok && sel.step?.heap.length === 1 && sel.step.heap[0].value?.fields?.data?.value === 10 && sel.step.heap[0].value?.fields?.next?.pointsTo === null,
    },
    {
      name: 'Stage 2: Create second Node(20)',
      body: `    Node* head = new Node(10);\n    Node* second = new Node(20);\n    return 0;\n}`,
      cursorLine: 16,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) =>
        r.ok && sel.step?.heap.length === 2 && sel.step.heap[1].value?.fields?.data?.value === 20,
    },
    {
      name: 'Stage 3: Connect head->next = second',
      body: `    Node* head = new Node(10);\n    Node* second = new Node(20);\n    head->next = second;\n    return 0;\n}`,
      cursorLine: 17,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) =>
        r.ok && sel.step?.heap[0]?.value?.fields?.next?.pointsTo === sel.step?.heap[1]?.address,
    },
    {
      name: 'Stage 4: Modify head->data = 50',
      body: `    Node* head = new Node(10);\n    Node* second = new Node(20);\n    head->next = second;\n    head->data = 50;\n    return 0;\n}`,
      cursorLine: 18,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) =>
        r.ok && sel.step?.heap[0]?.value?.fields?.data?.value === 50,
    },
    {
      name: 'Stage 5: Reassign pointer head = second',
      body: `    Node* head = new Node(10);\n    Node* first = head;\n    Node* second = new Node(20);\n    head->next = second;\n    head->data = 50;\n    head = second;\n    return 0;\n}`,
      cursorLine: 20,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) => {
        const top = sel.step?.callStack[sel.step.callStack.length - 1];
        const headVar = top?.variables.find((v) => v.name === 'head');
        const secondVar = top?.variables.find((v) => v.name === 'second');
        return Boolean(r.ok && headVar?.value.pointsTo && headVar.value.pointsTo === secondVar?.value.pointsTo);
      },
    },
    {
      name: 'Stage 6: Delete node + Cursor-Aware check (line 18 shows live, line 21 shows deleted)',
      body: `    Node* head = new Node(10);\n    Node* first = head;\n    Node* second = new Node(20);\n    head->next = second;\n    head->data = 50;\n    head = second;\n    delete first;\n    return 0;\n}`,
      cursorLine: 21,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) => {
        const beforeDel = selectCursorAwareStep(r.steps, 18, HEADER + `    Node* head = new Node(10);\n    Node* first = head;\n    Node* second = new Node(20);\n    head->next = second;\n    head->data = 50;\n    head = second;\n    delete first;\n    return 0;\n}`);
        return Boolean(
          r.ok &&
          beforeDel.step?.heap[0]?.freed === false &&
          sel.step?.heap[0]?.freed === true
        );
      },
    },
    {
      name: 'Stage 7: Syntax error detected gracefully',
      body: `    Node* head = new Node(10)\n    return 0;\n}`,
      cursorLine: 15,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>) => !r.ok && r.diagnostics.length > 0,
    },
    {
      name: 'Stage 8: Syntax error corrected -> recovers cleanly',
      body: `    Node* head = new Node(10);\n    Node* second = new Node(20);\n    head->next = second;\n    return 0;\n}`,
      cursorLine: 17,
      verify: (r: Awaited<ReturnType<typeof executeCpp>>, sel: ReturnType<typeof selectCursorAwareStep>) =>
        r.ok && sel.step?.heap[0]?.value?.fields?.next?.pointsTo === sel.step?.heap[1]?.address,
    },
  ];

  let passed = 0;
  for (const s of stages) {
    const code = HEADER + s.body;
    const res = await executeCpp({ code, language: 'cpp', maxSteps: 500, timeoutMs: 8000 });
    const sel = selectCursorAwareStep(res.steps, s.cursorLine, code);
    const ok = s.verify(res, sel);
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${s.name} | steps=${res.steps.length} | note=${sel.note || 'none'}`);
    if (ok) passed++;
    else {
      console.log('  diagnostics:', res.diagnostics);
      console.log('  step:', sel.step?.line, sel.step?.heap);
    }
  }

  console.log(`\nAcceptance Test: ${passed}/${stages.length} passed`);
  if (passed !== stages.length) process.exit(1);
}

run();
