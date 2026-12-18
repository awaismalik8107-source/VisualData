import { extractClassesAndFunctions, generateTestInputsForFunction } from '../../shared/functionAnalysis.js';
import { executeCpp } from '../engines/cppEngine.js';
import {
  sendInteractiveCppInput,
  startInteractiveCppSession,
  stopInteractiveCppSession,
} from '../engines/interactiveSession.js';

const LINKED_LIST_ADT = `#include <iostream>
#include <stack>
using namespace std;

// Comment with keywords: new Node, delete ptr, return 0, for while if
struct Node {
    int data;
    Node* next;
    Node(int val) : data(val), next(nullptr) {}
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

    void insertEnd(int val) {
        Node* temp = new Node(val);
        if (!head) {
            head = temp;
            return;
        }
        Node* curr = head;
        while (curr->next != nullptr) {
            curr = curr->next;
        }
        curr->next = temp;
    }

    void insertAfter(int target, int val) {
        Node* curr = head;
        while (curr != nullptr && curr->data != target) {
            curr = curr->next;
        }
        if (curr != nullptr) {
            Node* temp = new Node(val);
            temp->next = curr->next;
            curr->next = temp;
        }
    }

    void deleteByValue(int val) {
        if (!head) return;
        if (head->data == val) {
            Node* del = head;
            head = head->next;
            delete del;
            return;
        }
        Node* curr = head;
        while (curr->next != nullptr && curr->next->data != val) {
            curr = curr->next;
        }
        if (curr->next != nullptr) {
            Node* del = curr->next;
            curr->next = del->next;
            delete del;
        }
    }

    bool search(int val) {
        Node* curr = head;
        while (curr != nullptr) {
            if (curr->data == val) return true;
            curr = curr->next;
        }
        return false;
    }

    int countNodes() {
        int c = 0;
        Node* curr = head;
        while (curr != nullptr) {
            c++;
            curr = curr->next;
        }
        return c;
    }

    void reverseList() {
        Node* prev = nullptr;
        Node* curr = head;
        while (curr != nullptr) {
            Node* nxt = curr->next;
            curr->next = prev;
            prev = curr;
            curr = nxt;
        }
        head = prev;
    }

    void displayReverseStack() {
        stack<int> st;
        Node* curr = head;
        while (curr != nullptr) {
            st.push(curr->data);
            curr = curr->next;
        }
        while (!st.empty()) {
            cout << st.top() << " ";
            st.pop();
        }
        cout << endl;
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
        cout << "1.InsertBeg 2.InsertEnd 3.InsertAfter 4.Delete 5.Search 6.Count 7.Reverse 8.RevStack 9.Display 0.Exit\\n";
        cout << "Enter choice = ";
        if (!(cin >> choice)) break;
        if (choice == 1) {
            int val;
            cout << "Enter new value to insert = ";
            cin >> val;
            list.insertBeginning(val);
        } else if (choice == 2) {
            int val;
            cout << "Enter new value for end = ";
            cin >> val;
            list.insertEnd(val);
        } else if (choice == 3) {
            int t, val;
            cout << "Enter target and value = ";
            cin >> t >> val;
            list.insertAfter(t, val);
        } else if (choice == 4) {
            int val;
            cout << "Enter the value you wish to delete = ";
            cin >> val;
            list.deleteByValue(val);
        } else if (choice == 5) {
            int val;
            cout << "Enter value to search = ";
            cin >> val;
            cout << (list.search(val) ? "FOUND" : "NOT_FOUND") << endl;
        } else if (choice == 6) {
            cout << "COUNT=" << list.countNodes() << endl;
        } else if (choice == 7) {
            list.reverseList();
        } else if (choice == 8) {
            list.displayReverseStack();
        } else if (choice == 9) {
            list.display();
        }
    }
    return 0;
}
`;

async function main() {
  let passed = 0;
  const total = 5;

  // TEST 1: Keywords inside cout strings ("delete", "new") & comments compile cleanly + Interactive Session
  console.log('--- TEST 1: Interactive LinkedList ADT Menu Session ---');
  let sess = await startInteractiveCppSession({ code: LINKED_LIST_ADT, language: 'cpp', maxSteps: 2000, timeoutMs: 8000 });
  const t1StartOk = sess.ok && sess.status === 'waiting_input' && Boolean(sess.sessionId) && (sess.waitingPrompt || '').includes('Enter choice = ');
  if (!t1StartOk) {
    console.log('FAIL | Test 1 start:', sess.status, sess.diagnostics, sess.waitingPrompt);
  } else {
    const inputs = ['1', '10', '1', '20', '2', '30', '3', '20 25', '6', '5', '25', '8', '7', '4', '10', '9', '0'];
    for (const inp of inputs) {
      if (!sess.sessionId) break;
      sess = await sendInteractiveCppInput(sess.sessionId, inp);
    }
    if (sess.sessionId) stopInteractiveCppSession(sess.sessionId);

    const out = sess.stdout;
    const ok =
      sess.ok &&
      sess.status === 'completed' &&
      out.includes('COUNT=4') &&
      out.includes('FOUND') &&
      out.includes('30 10 25 20') && // reverse stack display of 20->25->10->30
      out.includes('30 -> 25 -> 20 -> NULL'); // after reverse (30->10->25->20) and delete 10
    console.log(`${ok ? 'PASS' : 'FAIL'} | Interactive LinkedList ADT | steps=${sess.steps.length} | finalOut=${JSON.stringify(out.slice(-60))}`);
    if (ok) passed++;
    else console.log('  Full stdout:', out);
  }

  // TEST 2: Function Focus Mode + Repeat Calls (3) Persistent State Mode -> 30 -> 20 -> 10 -> NULL
  console.log('--- TEST 2: Function Focus Repeat Calls (Persistent State) ---');
  const { classes, functions } = extractClassesAndFunctions(LINKED_LIST_ADT);
  const insBeg = functions.find((f) => f.name === 'insertBeginning' && f.className === 'LinkedList');
  if (!insBeg) {
    console.log('FAIL | insertBeginning not detected');
  } else {
    const baseArgs = generateTestInputsForFunction(insBeg, classes, 'normal');
    const res = await executeCpp({
      code: LINKED_LIST_ADT,
      language: 'cpp',
      maxSteps: 1000,
      functionFocus: {
        functionId: insBeg.id,
        functionName: insBeg.name,
        className: insBeg.className,
        signature: insBeg.signature,
        preset: 'custom',
        args: [{ ...baseArgs[0], value: '10' }],
        repeatCount: 3,
        repeatMode: 'persistent',
      },
    });
    const last = res.steps[res.steps.length - 1];
    const top = last?.callStack[last.callStack.length - 1];
    const headVar = top?.variables.find((v) => v.name === 'head');
    const liveNodes = (last?.heap || []).filter((h) => !h.freed);
    const hasOriginVal = liveNodes.some((h) => h.originLabel === 'val');
    // Head should point to node with data=30, whose next is 20, whose next is 10
    const byAddr = new Map(liveNodes.map((h) => [h.address, h]));
    const n1 = headVar?.value.pointsTo ? byAddr.get(headVar.value.pointsTo) : undefined;
    const n2 = n1?.value?.fields?.next?.pointsTo ? byAddr.get(n1.value.fields.next.pointsTo) : undefined;
    const n3 = n2?.value?.fields?.next?.pointsTo ? byAddr.get(n2.value.fields.next.pointsTo) : undefined;
    const ok =
      res.ok &&
      liveNodes.length === 3 &&
      hasOriginVal &&
      n1?.value?.fields?.data?.value === 30 &&
      n2?.value?.fields?.data?.value === 20 &&
      n3?.value?.fields?.data?.value === 10 &&
      n3?.value?.fields?.next?.pointsTo === null;
    console.log(
      `${ok ? 'PASS' : 'FAIL'} | Repeat Calls Persistent (30->20->10) | nodes=${liveNodes.length} | head=${n1?.value?.fields?.data?.value}->${n2?.value?.fields?.data?.value}->${n3?.value?.fields?.data?.value} | originLabel=${n1?.originLabel}`
    );
    if (ok) passed++;
  }

  // TEST 3: Function Focus Repeat Calls (Independent Mode)
  console.log('--- TEST 3: Function Focus Repeat Calls (Independent Mode) ---');
  if (insBeg) {
    const baseArgs = generateTestInputsForFunction(insBeg, classes, 'normal');
    const res = await executeCpp({
      code: LINKED_LIST_ADT,
      language: 'cpp',
      maxSteps: 1000,
      functionFocus: {
        functionId: insBeg.id,
        functionName: insBeg.name,
        className: insBeg.className,
        signature: insBeg.signature,
        preset: 'custom',
        args: [{ ...baseArgs[0], value: '10' }],
        repeatCount: 3,
        repeatMode: 'independent',
      },
    });
    const last = res.steps[res.steps.length - 1];
    const top = last?.callStack[last.callStack.length - 1];
    const headVar = top?.variables.find((v) => v.name === 'head');
    const byAddr = new Map((last?.heap || []).map((h) => [h.address, h]));
    const n1 = headVar?.value.pointsTo ? byAddr.get(headVar.value.pointsTo) : undefined;
    // In independent mode, 3rd call started fresh so head->data == 30 and head->next == nullptr!
    const ok = res.ok && n1?.value?.fields?.data?.value === 30 && n1?.value?.fields?.next?.pointsTo === null;
    console.log(`${ok ? 'PASS' : 'FAIL'} | Repeat Calls Independent | head=${n1?.value?.fields?.data?.value} next=${n1?.value?.fields?.next?.pointsTo}`);
    if (ok) passed++;
  }

  // TEST 4: Platform warning for system("cls") is NOT a syntax error
  console.log('--- TEST 4: Platform Warning (system("cls")) ---');
  const clsCode = `#include <iostream>\n#include <cstdlib>\nusing namespace std;\nint main() { int x = 42; if (false) system("cls"); cout << x; return 0; }`;
  const clsRes = await executeCpp({ code: clsCode, language: 'cpp' });
  const ok4 = clsRes.ok && (clsRes.platformWarnings?.length ?? 0) > 0 && clsRes.stdout.trim() === '42';
  console.log(`${ok4 ? 'PASS' : 'FAIL'} | Platform Warning | warnings=${JSON.stringify(clsRes.platformWarnings)}`);
  if (ok4) passed++;

  // TEST 5: Performance Cache Benchmark (cold vs cached trace)
  console.log('--- TEST 5: Performance Cache Benchmark ---');
  const t0 = Date.now();
  const cachedRes = await executeCpp({ code: clsCode, language: 'cpp' });
  const cacheMs = Date.now() - t0;
  const ok5 = cachedRes.ok && cachedRes.timings?.cacheHit === 'trace' && cacheMs < 50;
  console.log(`${ok5 ? 'PASS' : 'FAIL'} | Cache Hit Latency | coldCompile=${clsRes.compileTimeMs}ms cachedHit=${cacheMs}ms cacheType=${cachedRes.timings?.cacheHit}`);
  if (ok5) passed++;

  console.log(`\nLinkedList ADT Regression Suite: ${passed}/${total} passed`);
  if (passed !== total) process.exit(1);
}

main();
