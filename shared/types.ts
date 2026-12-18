export type SupportedLanguage = 'cpp' | 'python' | 'javascript';

export type AssistantMode = 'practice' | 'assisted' | 'learning';

export type ExecutionStatus =
  | 'idle'
  | 'analyzing'
  | 'compiling'
  | 'running'
  | 'waiting_input'
  | 'paused'
  | 'completed'
  | 'failed';

export type ErrorCategory =
  | 'user_compile'
  | 'instrumentation'
  | 'backend'
  | 'missing_compiler'
  | 'platform_runtime'
  | 'unsupported';

export type LabelDisplayMode = 'combined' | 'value' | 'variable';

export type RepeatMode = 'persistent' | 'independent';

export interface PipelineTimings {
  instrumentMs: number;
  compileMs: number;
  executeMs: number;
  traceProcessMs: number;
  cacheHit?: 'trace' | 'binary' | 'none';
}

export type VisualizationKind =
  | 'auto'
  | 'objects'
  | 'array'
  | 'linked-list'
  | 'tree'
  | 'graph'
  | 'stack-queue'
  | 'dp-table'
  | 'recursion'
  | 'memory'
  | 'classes';

export interface CompilerDiagnostic {
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'note';
  message: string;
  suggestion?: string;
}

export interface RuntimeErrorInfo {
  type:
    | 'null_dereference'
    | 'out_of_bounds'
    | 'division_by_zero'
    | 'stack_overflow'
    | 'infinite_loop'
    | 'trace_limit_reached'
    | 'timeout'
    | 'memory_leak'
    | 'dangling_pointer'
    | 'runtime_error';
  message: string;
  line: number;
  functionName?: string;
  address?: string;
  explanation: string;
}

export interface TracedValue {
  kind:
    | 'primitive'
    | 'string'
    | 'pointer'
    | 'array'
    | 'matrix'
    | 'struct'
    | 'container'
    | 'unknown';
  type: string;
  value: unknown;
  address?: string;
  pointsTo?: string | null;
  dangling?: boolean;
  containerKind?: 'vector' | 'stack' | 'queue' | 'priority_queue' | 'list' | 'set' | 'map' | 'pair';
  fields?: Record<string, TracedValue>;
  elements?: TracedValue[];
}

export interface VariableSnapshot {
  name: string;
  type: string;
  address: string;
  value: TracedValue;
  isParam?: boolean;
  changed?: boolean;
}

export interface StackFrameSnapshot {
  id: number;
  functionName: string;
  callLine: number;
  activeLine: number;
  depth: number;
  variables: VariableSnapshot[];
  returnValue?: TracedValue;
}

export interface HeapBlockSnapshot {
  address: string;
  type: string;
  size: number;
  freed: boolean;
  allocatedAtLine: number;
  freedAtLine?: number;
  originLabel?: string;
  value?: TracedValue;
}

export interface TraceEventMeta {
  kind:
    | 'step'
    | 'call'
    | 'return'
    | 'assign'
    | 'compare'
    | 'swap'
    | 'alloc'
    | 'free'
    | 'output'
    | 'error';
  detail?: string;
  comparedIndices?: number[];
  swappedIndices?: number[];
  activeIndices?: number[];
  targetVariable?: string;
}

export interface TraceStep {
  index: number;
  line: number;
  functionName: string;
  callNumber?: number;
  event: TraceEventMeta;
  explanation: string;
  stdout: string;
  callStack: StackFrameSnapshot[];
  globals: VariableSnapshot[];
  heap: HeapBlockSnapshot[];
  changedVariables: string[];
  stats: ExecutionStats;
}

export interface ExecutionStats {
  steps: number;
  comparisons: number;
  assignments: number;
  swaps: number;
  functionCalls: number;
  currentDepth: number;
  maxDepth: number;
  heapAllocations: number;
  heapFrees: number;
  liveHeapBytes: number;
  peakHeapBytes: number;
}

export interface MemoryLeakWarning {
  address: string;
  type: string;
  size: number;
  allocatedAtLine: number;
}

export interface DetectedStructure {
  kind: Exclude<VisualizationKind, 'auto'>;
  confidence: number;
  primaryVariable?: string;
  label: string;
  details?: string;
}

export interface TraceResponse {
  ok: boolean;
  language: SupportedLanguage;
  compiler?: string;
  status?: ExecutionStatus;
  exitCode?: number | null;
  sessionId?: string;
  waitingPrompt?: string;
  errorCategory?: ErrorCategory;
  platformWarnings?: string[];
  timings?: PipelineTimings;
  compileTimeMs: number;
  executionTimeMs: number;
  diagnostics: CompilerDiagnostic[];
  runtimeError?: RuntimeErrorInfo;
  memoryLeaks: MemoryLeakWarning[];
  danglingWarnings: Array<{ step: number; line: number; variable: string; address: string }>;
  stdout: string;
  steps: TraceStep[];
  truncated: boolean;
  detectedStructures: DetectedStructure[];
  limitations: string[];
}

export type InputPreset = 'normal' | 'empty' | 'single' | 'multiple' | 'edge' | 'custom';

export interface FunctionParamInfo {
  name: string;
  type: string;
  raw: string;
  isReference: boolean;
  isPointer: boolean;
  isConst: boolean;
}

export interface DetectedFunctionInfo {
  id: string;
  name: string;
  className?: string;
  returnType: string;
  params: FunctionParamInfo[];
  signature: string;
  line: number;
  endLine: number;
  isOverloaded: boolean;
}

export interface GeneratedArgInput {
  paramName: string;
  paramType: string;
  kind: 'primitive' | 'string' | 'array' | 'matrix' | 'linked-list' | 'tree' | 'stack' | 'queue' | 'object' | 'raw';
  value: string; // Editable representation e.g. "10, 20, 30" or "5"
  label: string;
  isTestInput: boolean;
  limitation?: string;
}

export interface FunctionFocusConfig {
  functionId: string;
  functionName: string;
  className?: string;
  signature: string;
  startLine?: number;
  endLine?: number;
  preset: InputPreset;
  args: GeneratedArgInput[];
  repeatCount?: number;
  repeatMode?: RepeatMode;
  perCallArgs?: GeneratedArgInput[][];
  instanceArgs?: GeneratedArgInput[];
}

export interface ExecuteRequest {
  code: string;
  language: SupportedLanguage;
  stdin?: string;
  maxSteps?: number;
  timeoutMs?: number;
  functionFocus?: FunctionFocusConfig | null;
}

export interface AIProviderConfig {
  provider: 'none' | 'openai' | 'anthropic' | 'gemini' | 'ollama';
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface AIAssistRequest {
  mode: AssistantMode;
  language: SupportedLanguage;
  code: string;
  prompt?: string;
  currentStep?: TraceStep | null;
  diagnostics?: CompilerDiagnostic[];
  runtimeError?: RuntimeErrorInfo | null;
  stats?: ExecutionStats | null;
  providerConfig?: AIProviderConfig;
}

export interface AISuggestion {
  title: string;
  description: string;
  originalSnippet?: string;
  replacementSnippet?: string;
  line?: number;
}

export interface AIAssistResponse {
  ok: boolean;
  source: 'local-heuristic' | 'ai-provider';
  mode: AssistantMode;
  summary: string;
  details: string[];
  guidingQuestions?: string[];
  complexity?: {
    estimatedTime: string;
    estimatedSpace: string;
    note: string;
  };
  suggestions?: AISuggestion[];
}
