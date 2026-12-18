import type { SupportedLanguage } from '../../shared/types';

export interface CodeExample {
  id: string;
  title: string;
  category:
    | 'Searching'
    | 'Sorting'
    | 'Linked Lists'
    | 'Stacks & Queues'
    | 'Trees & Heaps'
    | 'Graphs'
    | 'Recursion & DP'
    | 'Pointers & Memory'
    | 'Interactive'
    | 'Python';
  language: SupportedLanguage;
  stdin?: string;
  code: string;
}

export interface PracticeExercise {
  id: string;
  title: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  prompt: string;
  starterCode: string;
  testCases: Array<{ input: string; expectedOutput: string; label: string }>;
}

export const EXAMPLE_LIBRARY: CodeExample[] = [
  {
    id: 'node-objects',
    title: 'Class Node & Pointer Linking',
    category: 'Linked Lists',
    language: 'cpp',
    code: `#include <iostream>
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
    Node* head = new Node(10);
    Node* second = new Node(20);

    head->next = second;

    cout << head->data << " -> " << head->next->data << endl;
    delete second;
    delete head;
    return 0;
}`,
  },
  {
    id: 'bubble-sort',
    title: 'Bubble Sort',
    category: 'Sorting',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

int main() {
    vector<int> arr = {5, 1, 4, 2, 8, 3};
    int n = arr.size();

    for (int i = 0; i < n - 1; i++) {
        for (int j = 0; j < n - i - 1; j++) {
            if (arr[j] > arr[j + 1]) {
                swap(arr[j], arr[j + 1]);
            }
        }
    }

    for (int x : arr) {
        cout << x << " ";
    }
    cout << endl;
    return 0;
}`,
  },
  {
    id: 'linear-search',
    title: 'Linear Search',
    category: 'Searching',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
using namespace std;

int linearSearch(vector<int>& arr, int target) {
    for (int i = 0; i < (int)arr.size(); i++) {
        if (arr[i] == target) {
            return i;
        }
    }
    return -1;
}

int main() {
    vector<int> arr = {14, 7, 23, 3, 19, 11};
    int target = 19;
    int idx = linearSearch(arr, target);
    cout << "Found at index: " << idx << endl;
    return 0;
}`,
  },
  {
    id: 'binary-search',
    title: 'Binary Search',
    category: 'Searching',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
using namespace std;

int binarySearch(vector<int>& arr, int target) {
    int low = 0;
    int high = (int)arr.size() - 1;
    while (low <= high) {
        int mid = low + (high - low) / 2;
        if (arr[mid] == target) {
            return mid;
        } else if (arr[mid] < target) {
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return -1;
}

int main() {
    vector<int> arr = {2, 5, 8, 12, 16, 23, 38, 56};
    int target = 23;
    int result = binarySearch(arr, target);
    cout << "Index: " << result << endl;
    return 0;
}`,
  },
  {
    id: 'selection-sort',
    title: 'Selection Sort',
    category: 'Sorting',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

int main() {
    vector<int> arr = {29, 10, 14, 37, 13};
    int n = arr.size();

    for (int i = 0; i < n - 1; i++) {
        int minIdx = i;
        for (int j = i + 1; j < n; j++) {
            if (arr[j] < arr[minIdx]) {
                minIdx = j;
            }
        }
        if (minIdx != i) {
            swap(arr[i], arr[minIdx]);
        }
    }

    for (int x : arr) cout << x << " ";
    return 0;
}`,
  },
  {
    id: 'insertion-sort',
    title: 'Insertion Sort',
    category: 'Sorting',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
using namespace std;

int main() {
    vector<int> arr = {12, 11, 13, 5, 6};
    int n = arr.size();

    for (int i = 1; i < n; i++) {
        int key = arr[i];
        int j = i - 1;
        while (j >= 0 && arr[j] > key) {
            arr[j + 1] = arr[j];
            j--;
        }
        arr[j + 1] = key;
    }

    for (int x : arr) cout << x << " ";
    return 0;
}`,
  },
  {
    id: 'merge-sort',
    title: 'Merge Sort',
    category: 'Sorting',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
using namespace std;

void mergeRanges(vector<int>& arr, int left, int mid, int right) {
    vector<int> temp;
    int i = left;
    int j = mid + 1;
    while (i <= mid && j <= right) {
        if (arr[i] <= arr[j]) {
            temp.push_back(arr[i++]);
        } else {
            temp.push_back(arr[j++]);
        }
    }
    while (i <= mid) temp.push_back(arr[i++]);
    while (j <= right) temp.push_back(arr[j++]);
    for (int k = 0; k < (int)temp.size(); k++) {
        arr[left + k] = temp[k];
    }
}

void mergeSort(vector<int>& arr, int left, int right) {
    if (left >= right) return;
    int mid = left + (right - left) / 2;
    mergeSort(arr, left, mid);
    mergeSort(arr, mid + 1, right);
    mergeRanges(arr, left, mid, right);
}

int main() {
    vector<int> arr = {38, 27, 43, 3, 9, 82, 10};
    mergeSort(arr, 0, (int)arr.size() - 1);
    for (int x : arr) cout << x << " ";
    return 0;
}`,
  },
  {
    id: 'quick-sort',
    title: 'Quick Sort',
    category: 'Sorting',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

int partitionArr(vector<int>& arr, int low, int high) {
    int pivot = arr[high];
    int i = low - 1;
    for (int j = low; j < high; j++) {
        if (arr[j] < pivot) {
            i++;
            swap(arr[i], arr[j]);
        }
    }
    swap(arr[i + 1], arr[high]);
    return i + 1;
}

void quickSort(vector<int>& arr, int low, int high) {
    if (low < high) {
        int pi = partitionArr(arr, low, high);
        quickSort(arr, low, pi - 1);
        quickSort(arr, pi + 1, high);
    }
}

int main() {
    vector<int> arr = {10, 7, 8, 9, 1, 5};
    quickSort(arr, 0, (int)arr.size() - 1);
    for (int x : arr) cout << x << " ";
    return 0;
}`,
  },
  {
    id: 'linked-list',
    title: 'Linked List Operations',
    category: 'Linked Lists',
    language: 'cpp',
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

    // Insert 15 after head
    Node* inserted = new Node(15);
    inserted->next = head->next;
    head->next = inserted;

    Node* curr = head;
    while (curr != nullptr) {
        cout << curr->val << " -> ";
        curr = curr->next;
    }
    cout << "nullptr" << endl;

    // Clean up heap memory
    while (head != nullptr) {
        Node* tmp = head;
        head = head->next;
        delete tmp;
    }
    return 0;
}`,
  },
  {
    id: 'doubly-linked-list',
    title: 'Doubly Linked List',
    category: 'Linked Lists',
    language: 'cpp',
    code: `#include <iostream>
using namespace std;

struct DNode {
    int data;
    DNode* prev;
    DNode* next;
    DNode(int v) : data(v), prev(nullptr), next(nullptr) {}
};

void pushFront(DNode*& head, int val) {
    DNode* node = new DNode(val);
    node->next = head;
    if (head != nullptr) {
        head->prev = node;
    }
    head = node;
}

int main() {
    DNode* head = nullptr;
    pushFront(head, 30);
    pushFront(head, 20);
    pushFront(head, 10);

    DNode* curr = head;
    while (curr != nullptr) {
        cout << curr->data << " <-> ";
        curr = curr->next;
    }
    cout << "NULL" << endl;
    return 0;
}`,
  },
  {
    id: 'circular-linked-list',
    title: 'Circular Linked List',
    category: 'Linked Lists',
    language: 'cpp',
    code: `#include <iostream>
using namespace std;

struct CNode {
    int data;
    CNode* next;
    CNode(int v) : data(v), next(nullptr) {}
};

int main() {
    CNode* head = new CNode(10);
    CNode* second = new CNode(20);
    CNode* tail = new CNode(30);

    head->next = second;
    second->next = tail;
    tail->next = head;

    CNode* curr = head;
    for (int i = 0; i < 4; i++) {
        cout << curr->data << " -> ";
        curr = curr->next;
    }
    cout << "..." << endl;
    return 0;
}`,
  },
  {
    id: 'interactive-linked-list',
    title: 'Interactive Linked List Menu',
    category: 'Interactive',
    language: 'cpp',
    stdin: '1\n10\n1\n20\n2\n30\n4\n0\n',
    code: `#include <iostream>
#include <stack>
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
        cout << "1.InsertBeg 2.InsertEnd 3.Delete 4.Display 0.Exit\\nChoice: ";
        if (!(cin >> choice)) break;
        if (choice == 1) {
            int val;
            cout << "Enter value to insert: ";
            cin >> val;
            list.insertBeginning(val);
        } else if (choice == 2) {
            int val;
            cout << "Enter value for end: ";
            cin >> val;
            list.insertEnd(val);
        } else if (choice == 3) {
            int val;
            cout << "Enter value to delete: ";
            cin >> val;
            list.deleteByValue(val);
        } else if (choice == 4) {
            list.display();
        }
    }
    return 0;
}`,
  },
  {
    id: 'stack-queue',
    title: 'Stack, Queue & Priority Queue',
    category: 'Stacks & Queues',
    language: 'cpp',
    code: `#include <iostream>
#include <stack>
#include <queue>
using namespace std;

int main() {
    stack<int> st;
    queue<int> q;
    priority_queue<int> pq;

    int values[] = {15, 42, 7, 29};
    for (int i = 0; i < 4; i++) {
        st.push(values[i]);
        q.push(values[i]);
        pq.push(values[i]);
    }

    cout << "Stack top: " << st.top() << endl;
    st.pop();

    cout << "Queue front: " << q.front() << endl;
    q.pop();

    cout << "PQ max: " << pq.top() << endl;
    pq.pop();
    return 0;
}`,
  },
  {
    id: 'bst-ops',
    title: 'Binary Search Tree',
    category: 'Trees & Heaps',
    language: 'cpp',
    code: `#include <iostream>
using namespace std;

struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    TreeNode(int v) : val(v), left(nullptr), right(nullptr) {}
};

TreeNode* insertBST(TreeNode* root, int key) {
    if (root == nullptr) {
        return new TreeNode(key);
    }
    if (key < root->val) {
        root->left = insertBST(root->left, key);
    } else if (key > root->val) {
        root->right = insertBST(root->right, key);
    }
    return root;
}

void inorder(TreeNode* root) {
    if (root == nullptr) return;
    inorder(root->left);
    cout << root->val << " ";
    inorder(root->right);
}

int main() {
    TreeNode* root = nullptr;
    int keys[] = {50, 30, 70, 20, 40, 60, 80};
    for (int i = 0; i < 7; i++) {
        root = insertBST(root, keys[i]);
    }
    inorder(root);
    return 0;
}`,
  },
  {
    id: 'avl-tree',
    title: 'AVL Tree Rotations',
    category: 'Trees & Heaps',
    language: 'cpp',
    code: `#include <iostream>
#include <algorithm>
using namespace std;

struct AVLNode {
    int val;
    int height;
    AVLNode* left;
    AVLNode* right;
    AVLNode(int v) : val(v), height(1), left(nullptr), right(nullptr) {}
};

int h(AVLNode* n) {
    return n ? n->height : 0;
}

int balance(AVLNode* n) {
    return n ? h(n->left) - h(n->right) : 0;
}

AVLNode* rotateLeft(AVLNode* x) {
    AVLNode* y = x->right;
    AVLNode* t2 = y->left;
    y->left = x;
    x->right = t2;
    x->height = 1 + max(h(x->left), h(x->right));
    y->height = 1 + max(h(y->left), h(y->right));
    return y;
}

AVLNode* rotateRight(AVLNode* y) {
    AVLNode* x = y->left;
    AVLNode* t2 = x->right;
    x->right = y;
    y->left = t2;
    y->height = 1 + max(h(y->left), h(y->right));
    x->height = 1 + max(h(x->left), h(x->right));
    return x;
}

AVLNode* insertAVL(AVLNode* node, int key) {
    if (!node) return new AVLNode(key);
    if (key < node->val) node->left = insertAVL(node->left, key);
    else if (key > node->val) node->right = insertAVL(node->right, key);
    else return node;

    node->height = 1 + max(h(node->left), h(node->right));
    int bf = balance(node);
    if (bf < -1 && key > node->right->val) return rotateLeft(node);
    if (bf > 1 && key < node->left->val) return rotateRight(node);
    return node;
}

int main() {
    AVLNode* root = nullptr;
    root = insertAVL(root, 10);
    root = insertAVL(root, 20);
    root = insertAVL(root, 30);
    root = insertAVL(root, 40);
    root = insertAVL(root, 50);
    cout << "AVL root: " << root->val << endl;
    return 0;
}`,
  },
  {
    id: 'heap-ops',
    title: 'Max-Heap Operations',
    category: 'Trees & Heaps',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

void heapify(vector<int>& heap, int n, int i) {
    int largest = i;
    int left = 2 * i + 1;
    int right = 2 * i + 2;
    if (left < n && heap[left] > heap[largest]) largest = left;
    if (right < n && heap[right] > heap[largest]) largest = right;
    if (largest != i) {
        swap(heap[i], heap[largest]);
        heapify(heap, n, largest);
    }
}

int main() {
    vector<int> heap = {4, 10, 3, 5, 1, 15, 8};
    int n = heap.size();
    for (int i = n / 2 - 1; i >= 0; i--) {
        heapify(heap, n, i);
    }
    cout << "Max element: " << heap[0] << endl;
    return 0;
}`,
  },
  {
    id: 'min-heap-ops',
    title: 'Min-Heap Operations',
    category: 'Trees & Heaps',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

void heapifyMin(vector<int>& heap, int n, int i) {
    int smallest = i;
    int left = 2 * i + 1;
    int right = 2 * i + 2;
    if (left < n && heap[left] < heap[smallest]) smallest = left;
    if (right < n && heap[right] < heap[smallest]) smallest = right;
    if (smallest != i) {
        swap(heap[i], heap[smallest]);
        heapifyMin(heap, n, smallest);
    }
}

int main() {
    vector<int> heap = {20, 15, 8, 10, 5, 7, 12};
    int n = heap.size();
    for (int i = n / 2 - 1; i >= 0; i--) {
        heapifyMin(heap, n, i);
    }
    cout << "Min element: " << heap[0] << endl;
    return 0;
}`,
  },
  {
    id: 'bfs-dfs',
    title: 'Graph BFS & DFS',
    category: 'Graphs',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <queue>
using namespace std;

int main() {
    int n = 6;
    vector<vector<int>> adj = {
        {1, 2},
        {0, 3, 4},
        {0, 4},
        {1, 5},
        {1, 2, 5},
        {3, 4}
    };

    vector<int> visited(n, 0);
    queue<int> q;
    visited[0] = 1;
    q.push(0);

    cout << "BFS order: ";
    while (!q.empty()) {
        int u = q.front();
        q.pop();
        cout << u << " ";
        for (int v : adj[u]) {
            if (!visited[v]) {
                visited[v] = 1;
                q.push(v);
            }
        }
    }
    cout << endl;
    return 0;
}`,
  },
  {
    id: 'dijkstra',
    title: "Dijkstra's Shortest Path",
    category: 'Graphs',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <queue>
using namespace std;

int main() {
    int n = 5;
    vector<vector<pair<int, int>>> adj(n);
    adj[0].push_back({1, 4});
    adj[0].push_back({2, 1});
    adj[2].push_back({1, 2});
    adj[1].push_back({3, 1});
    adj[2].push_back({3, 5});
    adj[3].push_back({4, 3});

    const int INF = 1000000000;
    vector<int> dist(n, INF);
    vector<int> visited(n, 0);
    dist[0] = 0;

    for (int iter = 0; iter < n; iter++) {
        int u = -1;
        for (int i = 0; i < n; i++) {
            if (!visited[i] && (u == -1 || dist[i] < dist[u])) {
                u = i;
            }
        }
        if (u == -1 || dist[u] == INF) break;
        visited[u] = 1;
        for (auto edge : adj[u]) {
            int v = edge.first;
            int w = edge.second;
            if (dist[u] + w < dist[v]) {
                dist[v] = dist[u] + w;
            }
        }
    }

    for (int i = 0; i < n; i++) {
        cout << "dist[" << i << "]=" << dist[i] << " ";
    }
    return 0;
}`,
  },
  {
    id: 'prim-mst',
    title: "Prim's MST",
    category: 'Graphs',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
using namespace std;

int main() {
    int n = 5;
    vector<vector<int>> graph = {
        {0, 2, 0, 6, 0},
        {2, 0, 3, 8, 5},
        {0, 3, 0, 0, 7},
        {6, 8, 0, 0, 9},
        {0, 5, 7, 9, 0}
    };

    const int INF = 1000000000;
    vector<int> key(n, INF);
    vector<int> inMST(n, 0);
    key[0] = 0;
    int mstWeight = 0;

    for (int count = 0; count < n; count++) {
        int u = -1;
        for (int i = 0; i < n; i++) {
            if (!inMST[i] && (u == -1 || key[i] < key[u])) {
                u = i;
            }
        }
        inMST[u] = 1;
        mstWeight += key[u];
        for (int v = 0; v < n; v++) {
            if (graph[u][v] > 0 && !inMST[v] && graph[u][v] < key[v]) {
                key[v] = graph[u][v];
            }
        }
    }

    cout << "Prim MST total weight: " << mstWeight << endl;
    return 0;
}`,
  },
  {
    id: 'kruskal-mst',
    title: "Kruskal's MST",
    category: 'Graphs',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

struct Edge {
    int u;
    int v;
    int w;
};

int findRoot(vector<int>& parent, int x) {
    while (parent[x] != x) {
        x = parent[x];
    }
    return x;
}

int main() {
    int n = 4;
    vector<Edge> edges = {
        {0, 1, 10},
        {0, 2, 6},
        {0, 3, 5},
        {1, 3, 15},
        {2, 3, 4}
    };

    sort(edges.begin(), edges.end(), [](const Edge& a, const Edge& b) {
        return a.w < b.w;
    });

    vector<int> parent = {0, 1, 2, 3};
    int mstCost = 0;
    for (int i = 0; i < (int)edges.size(); i++) {
        int ru = findRoot(parent, edges[i].u);
        int rv = findRoot(parent, edges[i].v);
        if (ru != rv) {
            parent[ru] = rv;
            mstCost += edges[i].w;
        }
    }

    cout << "Kruskal MST weight: " << mstCost << endl;
    return 0;
}`,
  },
  {
    id: 'fibonacci-rec',
    title: 'Fibonacci Recursion',
    category: 'Recursion & DP',
    language: 'cpp',
    code: `#include <iostream>
using namespace std;

int fib(int n) {
    if (n <= 1) {
        return n;
    }
    int a = fib(n - 1);
    int b = fib(n - 2);
    return a + b;
}

int main() {
    int result = fib(5);
    cout << "fib(5) = " << result << endl;
    return 0;
}`,
  },
  {
    id: 'knapsack-dp',
    title: '0/1 Knapsack (2D DP)',
    category: 'Recursion & DP',
    language: 'cpp',
    code: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

int main() {
    vector<int> wt = {1, 3, 4, 5};
    vector<int> val = {1, 4, 5, 7};
    int n = wt.size();
    int W = 7;

    vector<vector<int>> dp(n + 1, vector<int>(W + 1, 0));

    for (int i = 1; i <= n; i++) {
        for (int w = 1; w <= W; w++) {
            if (wt[i - 1] <= w) {
                dp[i][w] = max(dp[i - 1][w], val[i - 1] + dp[i - 1][w - wt[i - 1]]);
            } else {
                dp[i][w] = dp[i - 1][w];
            }
        }
    }

    cout << "Max knapsack value: " << dp[n][W] << endl;
    return 0;
}`,
  },
  {
    id: 'pointers-memory',
    title: 'Pointers, Heap & Dangling Demo',
    category: 'Pointers & Memory',
    language: 'cpp',
    code: `#include <iostream>
using namespace std;

int main() {
    int stackVal = 42;
    int* ptrA = new int(100);
    int* ptrB = new int(250);

    *ptrA = *ptrA + stackVal;
    cout << "ptrA = " << *ptrA << ", ptrB = " << *ptrB << endl;

    delete ptrA;
    // ptrA is now a dangling pointer until reassigned to nullptr!
    ptrA = nullptr;

    // Intentionally omit deleting ptrB to see leak warning
    return 0;
}`,
  },
  {
    id: 'python-bsearch',
    title: 'Binary Search (Python)',
    category: 'Python',
    language: 'python',
    code: `def binary_search(arr, target):
    low = 0
    high = len(arr) - 1
    while low <= high:
        mid = (low + high) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            low = mid + 1
        else:
            high = mid - 1
    return -1

arr = [3, 7, 11, 18, 25, 31, 44]
idx = binary_search(arr, 25)
print("Found at:", idx)
`,
  },
];

export const PRACTICE_EXERCISES: PracticeExercise[] = [
  {
    id: 'ex-reverse-array',
    title: 'Reverse an Array In-Place',
    difficulty: 'Beginner',
    prompt: 'Read n followed by n integers from stdin, reverse the vector in-place using two pointers (left and right), and print the reversed elements separated by spaces.',
    starterCode: `#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

int main() {
    int n;
    cin >> n;
    vector<int> arr(n);
    for (int i = 0; i < n; i++) cin >> arr[i];

    // TODO: Reverse arr in-place with left and right pointers

    for (int i = 0; i < n; i++) {
        cout << arr[i] << (i + 1 < n ? " " : "");
    }
    return 0;
}`,
    testCases: [
      { label: 'Odd length', input: '5\n1 2 3 4 5\n', expectedOutput: '5 4 3 2 1' },
      { label: 'Even length', input: '4\n10 20 30 40\n', expectedOutput: '40 30 20 10' },
    ],
  },
  {
    id: 'ex-two-sum-sorted',
    title: 'Two Sum on Sorted Array',
    difficulty: 'Intermediate',
    prompt: 'Read n, target, and n sorted integers. Use two pointers (left, right) to print the 0-based indices `i j` of two elements that sum to target, or `-1` if none.',
    starterCode: `#include <iostream>
#include <vector>
using namespace std;

int main() {
    int n, target;
    cin >> n >> target;
    vector<int> arr(n);
    for (int i = 0; i < n; i++) cin >> arr[i];

    int left = 0, right = n - 1;
    while (left < right) {
        int sum = arr[left] + arr[right];
        if (sum == target) {
            cout << left << " " << right;
            return 0;
        } else if (sum < target) {
            left++;
        } else {
            right--;
        }
    }
    cout << -1;
    return 0;
}`,
    testCases: [
      { label: 'Found pair', input: '5 9\n2 4 5 7 11\n', expectedOutput: '0 3' },
      { label: 'Not found', input: '4 20\n1 2 3 4\n', expectedOutput: '-1' },
    ],
  },
  {
    id: 'ex-linked-list-sum',
    title: 'Sum a Linked List & Free Memory',
    difficulty: 'Intermediate',
    prompt: 'Build a linked list from n input integers, compute the sum while traversing, print the sum, and delete all nodes without memory leaks.',
    starterCode: `#include <iostream>
using namespace std;

struct Node {
    int val;
    Node* next;
    Node(int v) : val(v), next(nullptr) {}
};

int main() {
    int n;
    cin >> n;
    Node* head = nullptr;
    Node* tail = nullptr;
    for (int i = 0; i < n; i++) {
        int x;
        cin >> x;
        Node* node = new Node(x);
        if (!head) {
            head = tail = node;
        } else {
            tail->next = node;
            tail = node;
        }
    }
    int total = 0;
    Node* curr = head;
    while (curr != nullptr) {
        total += curr->val;
        curr = curr->next;
    }
    cout << total;
    while (head != nullptr) {
        Node* tmp = head;
        head = head->next;
        delete tmp;
    }
    return 0;
}`,
    testCases: [
      { label: 'Three nodes', input: '3\n10 20 30\n', expectedOutput: '60' },
      { label: 'Single node', input: '1\n42\n', expectedOutput: '42' },
    ],
  },
];
