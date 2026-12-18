import { executeCpp } from '../engines/cppEngine.js';
import { executePython } from '../engines/pythonEngine.js';

const TESTS = [
  {
    name: 'Bubble Sort (Array + Swaps)',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

int main() {
    vector<int> arr = {5, 1, 4, 2, 8};
    int n = arr.size();
    for (int i = 0; i < n - 1; i++) {
        for (int j = 0; j < n - i - 1; j++) {
            if (arr[j] > arr[j + 1]) {
                swap(arr[j], arr[j + 1]);
            }
        }
    }
    for (int x : arr) cout << x << " ";
    return 0;
}`,
    expectOk: true,
    expectStruct: 'array',
    expectStdout: '1 2 4 5 8',
  },
  {
    name: 'Linked List (Heap Nodes + Delete)',
    code: `#include <iostream>
using namespace std;

struct Node {
    int val;
    Node* next;
    Node(int v) : val(v), next(nullptr) {}
};

int main() {
    Node* head = new Node(10);
    head->next = new Node(20);
    head->next->next = new Node(30);
    Node* curr = head;
    while (curr != nullptr) {
        cout << curr->val << " ";
        curr = curr->next;
    }
    delete head->next->next;
    delete head->next;
    delete head;
    return 0;
}`,
    expectOk: true,
    expectStruct: 'linked-list',
    expectStdout: '10 20 30',
  },
  {
    name: 'BST Insertion (Tree + Recursion)',
    code: `#include <iostream>
using namespace std;

struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    TreeNode(int v) : val(v), left(nullptr), right(nullptr) {}
};

TreeNode* insert(TreeNode* root, int val) {
    if (root == nullptr) {
        return new TreeNode(val);
    }
    if (val < root->val) {
        root->left = insert(root->left, val);
    } else {
        root->right = insert(root->right, val);
    }
    return root;
}

int main() {
    TreeNode* root = nullptr;
    root = insert(root, 50);
    root = insert(root, 30);
    root = insert(root, 70);
    root = insert(root, 20);
    cout << root->val;
    return 0;
}`,
    expectOk: true,
    expectStruct: 'tree',
    expectStdout: '50',
  },
  {
    name: 'Compilation Error Diagnostics',
    code: `#include <iostream>
using namespace std;
int main() {
    int x = 10
    cout << x;
    return 0;
}`,
    expectOk: false,
  },
  {
    name: 'Null Pointer Dereference Capture',
    code: `#include <iostream>
using namespace std;
struct Node { int val; Node* next; };
int main() {
    Node* p = nullptr;
    int x = 5;
    cout << p->val;
    return 0;
}`,
    expectOk: true,
    expectRuntimeError: 'null_dereference',
  },
];

async function run() {
  let passed = 0;
  for (const t of TESTS) {
    const res = await executeCpp({ code: t.code, language: 'cpp', maxSteps: 500, timeoutMs: 8000 });
    let ok = res.ok === t.expectOk;
    if (t.expectStdout && !res.stdout.includes(t.expectStdout)) ok = false;
    if (t.expectStruct && !res.detectedStructures.some((d) => d.kind === t.expectStruct)) ok = false;
    if (t.expectRuntimeError && res.runtimeError?.type !== t.expectRuntimeError) ok = false;

    console.log(
      `${ok ? 'PASS' : 'FAIL'} | ${t.name} | compile=${res.compileTimeMs}ms exec=${res.executionTimeMs}ms steps=${res.steps.length} structs=[${res.detectedStructures.map((d) => d.kind).join(',')}] err=${res.runtimeError?.type || res.diagnostics[0]?.message || 'none'}`
    );
    if (!ok) {
      console.log('  stdout:', JSON.stringify(res.stdout));
      console.log('  diags:', res.diagnostics);
      console.log('  runtimeError:', res.runtimeError);
    } else {
      passed++;
    }
  }

  // Quick Python smoke test
  const pyRes = await executePython({
    code: `arr = [3, 1, 2]\narr.sort()\nprint(arr)\n`,
    language: 'python',
    maxSteps: 100,
    timeoutMs: 5000,
  });
  const pyOk = pyRes.ok && pyRes.steps.length > 0 && pyRes.stdout.includes('[1, 2, 3]');
  console.log(`${pyOk ? 'PASS' : 'FAIL'} | Python sys.settrace | steps=${pyRes.steps.length} stdout=${JSON.stringify(pyRes.stdout.trim())}`);
  if (pyOk) passed++;

  console.log(`\nSummary: ${passed}/${TESTS.length + 1} passed`);
  if (passed !== TESTS.length + 1) process.exit(1);
}

run();
