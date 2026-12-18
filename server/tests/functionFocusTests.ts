import { extractClassesAndFunctions, generateTestInputsForFunction } from '../../shared/functionAnalysis.js';
import { executeCpp } from '../engines/cppEngine.js';

interface TestCase {
  name: string;
  code: string;
  targetName: string;
  targetClass?: string;
  overloadIndex?: number;
  expectOk: boolean;
  extraCheck?: (res: Awaited<ReturnType<typeof executeCpp>>) => boolean;
}

const CASES: TestCase[] = [
  {
    name: '1. Simple integer function',
    code: `#include <iostream>
using namespace std;
void doublePrint(int x) {
    int y = x * 2;
    cout << y;
}`,
    targetName: 'doublePrint',
    expectOk: true,
    extraCheck: (r) => r.stdout.trim() === '10' && r.steps.length > 0,
  },
  {
    name: '2. Function returning a value',
    code: `int square(int n) {
    int ans = n * n;
    return ans;
}`,
    targetName: 'square',
    expectOk: true,
    extraCheck: (r) => r.steps.some((s) => s.callStack.some((f) => f.returnValue?.value === 25)),
  },
  {
    name: '3. Function modifying an array',
    code: `#include <vector>
using namespace std;
void doubleAll(vector<int>& arr) {
    for (int i = 0; i < (int)arr.size(); i++) {
        arr[i] = arr[i] * 2;
    }
}`,
    targetName: 'doubleAll',
    expectOk: true,
    extraCheck: (r) => {
      const last = r.steps[r.steps.length - 1];
      const top = last?.callStack[last.callStack.length - 1];
      const arr = top?.variables.find((v) => v.name === 'arr');
      return arr?.value.elements?.[0]?.value === 20;
    },
  },
  {
    name: '4. Linked list insertion (10->20->30 + insert 5)',
    code: `struct Node {
    int data;
    Node* next;
    Node(int v) : data(v), next(nullptr) {}
};
void insert(Node*& head, int value) {
    Node* temp = new Node(value);
    temp->next = head;
    head = temp;
}`,
    targetName: 'insert',
    expectOk: true,
    extraCheck: (r) => {
      const last = r.steps[r.steps.length - 1];
      // 3 initial nodes (10,20,30) + 1 newly inserted node (5) = 4 heap nodes
      return (last?.heap.length ?? 0) === 4;
    },
  },
  {
    name: '5. Linked list deletion',
    code: `struct Node {
    int data;
    Node* next;
    Node(int v) : data(v), next(nullptr) {}
};
void deleteHead(Node*& head) {
    if (!head) return;
    Node* temp = head;
    head = head->next;
    delete temp;
}`,
    targetName: 'deleteHead',
    expectOk: true,
    extraCheck: (r) => r.steps.some((s) => s.heap.some((h) => h.freed)),
  },
  {
    name: '6. Linked list reversal',
    code: `struct Node {
    int data;
    Node* next;
    Node(int v) : data(v), next(nullptr) {}
};
Node* reverseList(Node* head) {
    Node* prev = nullptr;
    Node* curr = head;
    while (curr != nullptr) {
        Node* nxt = curr->next;
        curr->next = prev;
        prev = curr;
        curr = nxt;
    }
    return prev;
}`,
    targetName: 'reverseList',
    expectOk: true,
    extraCheck: (r) => r.steps.length >= 6 && r.detectedStructures.some((d) => d.kind === 'linked-list'),
  },
  {
    name: '7. Binary search tree insertion',
    code: `struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    TreeNode(int v) : val(v), left(nullptr), right(nullptr) {}
};
TreeNode* insertBST(TreeNode* root, int key) {
    if (!root) return new TreeNode(key);
    if (key < root->val) root->left = insertBST(root->left, key);
    else root->right = insertBST(root->right, key);
    return root;
}`,
    targetName: 'insertBST',
    expectOk: true,
    extraCheck: (r) => r.detectedStructures.some((d) => d.kind === 'tree') && r.steps.length >= 4,
  },
  {
    name: '8. Recursive function',
    code: `int factorial(int n) {
    if (n <= 1) return 1;
    int sub = factorial(n - 1);
    return n * sub;
}`,
    targetName: 'factorial',
    expectOk: true,
    extraCheck: (r) => r.steps.some((s) => s.stats.maxDepth >= 4),
  },
  {
    name: '9. Class member function',
    code: `class Counter {
public:
    int total;
    Counter() : total(0) {}
    void add(int delta) {
        total += delta;
    }
};`,
    targetName: 'add',
    targetClass: 'Counter',
    expectOk: true,
    extraCheck: (r) => r.steps.length >= 2,
  },
  {
    name: '10. Multiple overloaded functions',
    code: `int addVals(int a, int b) {
    return a + b;
}
double addVals(double a, double b) {
    return a + b;
}`,
    targetName: 'addVals',
    overloadIndex: 1,
    expectOk: true,
    extraCheck: (r) => r.steps.length >= 2,
  },
  {
    name: '11. Function requiring another helper function',
    code: `int helperDouble(int x) {
    return x * 2;
}
int compute(int v) {
    int a = helperDouble(v);
    return a + 1;
}`,
    targetName: 'compute',
    expectOk: true,
    extraCheck: (r) => r.steps.some((s) => s.functionName === 'helperDouble'),
  },
  {
    name: '12. Function with compilation errors',
    code: `int brokenFn(int x) {
    int y = x +
    return y;
}`,
    targetName: 'brokenFn',
    expectOk: false,
    extraCheck: (r) => r.diagnostics.length > 0,
  },
];

async function main() {
  let passed = 0;

  for (const tc of CASES) {
    const { classes, functions } = extractClassesAndFunctions(tc.code);
    const matching = functions.filter(
      (f) => f.name === tc.targetName && (tc.targetClass ? f.className === tc.targetClass : true)
    );
    const fn = matching[tc.overloadIndex ?? 0];
    if (!fn) {
      console.log(`FAIL | ${tc.name} | Function not detected! Found:`, functions.map((f) => f.signature));
      continue;
    }

    const args = generateTestInputsForFunction(fn, classes, 'normal');
    const res = await executeCpp({
      code: tc.code,
      language: 'cpp',
      maxSteps: 500,
      timeoutMs: 8000,
      functionFocus: {
        functionId: fn.id,
        functionName: fn.name,
        className: fn.className,
        signature: fn.signature,
        preset: 'normal',
        args,
      },
    });

    const ok = res.ok === tc.expectOk && (!tc.extraCheck || tc.extraCheck(res));
    console.log(
      `${ok ? 'PASS' : 'FAIL'} | ${tc.name} | sig="${fn.signature}" | steps=${res.steps.length} | args=[${args.map((a) => `${a.paramName}=${a.value}`).join(', ')}]`
    );
    if (ok) passed++;
    else {
      console.log('   diags:', res.diagnostics);
      console.log('   stdout:', res.stdout);
    }
  }

  console.log(`\nFunction Focus QA Suite: ${passed}/${CASES.length} passed`);
  if (passed !== CASES.length) process.exit(1);
}

main();
