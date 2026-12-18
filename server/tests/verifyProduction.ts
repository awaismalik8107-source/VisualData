const BASE = 'https://visualdatastructure.vercel.app';

const INTERACTIVE_CODE = `#include <iostream>
using namespace std;

struct Node {
    int data;
    Node* next;
    Node(int v) : data(v), next(nullptr) {}
};

class LinkedList {
private:
    Node* head;
public:
    LinkedList() : head(nullptr) {}
    void insertBeginning(int val) {
        Node* temp = new Node(val);
        temp->next = head;
        head = temp;
    }
    void display() {
        Node* curr = head;
        while (curr != nullptr) {
            cout << curr->data << " -> ";
            curr = curr->next;
        }
        cout << "NULL" << endl;
    }
};

int main() {
    LinkedList list;
    int choice = -1;
    while (choice != 0) {
        cout << "1.Insert 4.Display 0.Exit\\nChoice: ";
        if (!(cin >> choice)) break;
        if (choice == 1) {
            int val;
            cout << "Val: ";
            cin >> val;
            list.insertBeginning(val);
        } else if (choice == 4) {
            list.display();
        }
    }
    return 0;
}`;

async function postJson(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return { status: res.status, data: { raw: text.slice(0, 300) } };
  }
}

async function main() {
  console.log('1. Checking production /api/health...');
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  console.log('Health:', JSON.stringify(health));

  console.log('\n2. Testing compile-once persistent interactive session on production...');
  const tStart = Date.now();
  const s0 = await postJson('/api/session/start', { code: INTERACTIVE_CODE, language: 'cpp', maxSteps: 1000 });
  console.log(
    `start (${Date.now() - tStart}ms): http=${s0.status} ok=${s0.data.ok} status=${s0.data.status} compileMs=${s0.data.compileTimeMs} compiler=${s0.data.compiler} session=${Boolean(s0.data.sessionId)}`
  );
  if (!s0.data.ok || s0.data.status !== 'waiting_input' || !s0.data.sessionId) {
    console.log('FAIL start:', JSON.stringify(s0.data).slice(0, 500));
    process.exit(1);
  }

  let sessionId = s0.data.sessionId;
  for (const inp of ['1', '10', '4', '0']) {
    const t0 = Date.now();
    const stepRes = await postJson('/api/session/input', {
      sessionId,
      input: inp,
      code: INTERACTIVE_CODE,
      language: 'cpp',
    });
    const d = stepRes.data;
    console.log(
      `input="${inp}" (${Date.now() - t0}ms): ok=${d.ok} status=${d.status} compileMs=${d.compileTimeMs} steps=${d.steps?.length} heap=${d.steps?.[d.steps.length - 1]?.heap?.length ?? 0} out=${JSON.stringify((d.stdout || '').slice(-40))}`
    );
    if (!d.ok || d.compileTimeMs !== 0) {
      console.log('FAIL input step:', JSON.stringify(d).slice(0, 500));
      process.exit(1);
    }
    if (d.sessionId) sessionId = d.sessionId;
    if (inp === '0') {
      if (d.status !== 'completed' || !(d.stdout || '').includes('10 -> NULL')) {
        console.log('FAIL final output check:', d.stdout);
        process.exit(1);
      }
    }
  }

  console.log('\n3. Testing Function Focus 4x Repeat Calls on production...');
  const repRes = await postJson('/api/execute', {
    code: INTERACTIVE_CODE,
    language: 'cpp',
    functionFocus: {
      functionId: 'LinkedList::insertBeginning@15',
      functionName: 'insertBeginning',
      className: 'LinkedList',
      signature: 'void LinkedList::insertBeginning(int val)',
      preset: 'normal',
      args: [{ paramName: 'val', paramType: 'int', kind: 'primitive', value: '5', label: 'Test Input', isTestInput: true }],
      repeatCount: 4,
      repeatMode: 'persistent',
    },
  });
  const rd = repRes.data;
  const lastStep = rd.steps?.[rd.steps.length - 1];
  const noHarnessMain = (rd.steps || []).every((s: { callStack: Array<{ functionName: string }> }) => !s.callStack.some((f) => f.functionName === 'main'));
  console.log(
    `repeat4: ok=${rd.ok} compileMs=${rd.compileTimeMs} steps=${rd.steps?.length} lastCall=${lastStep?.callNumber} heap=${lastStep?.heap?.length} noHarnessMain=${noHarnessMain}`
  );
  if (!rd.ok || lastStep?.callNumber !== 4 || (lastStep?.heap?.length ?? 0) !== 4 || !noHarnessMain) {
    console.log('FAIL repeat4:', JSON.stringify(rd).slice(0, 500));
    process.exit(1);
  }

  console.log('\nALL PRODUCTION E2E TESTS PASSED!');
}

main();
