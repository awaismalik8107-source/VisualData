import type { AIAssistRequest, AIAssistResponse, AISuggestion } from '../../shared/types.js';

function estimateComplexity(code: string): { estimatedTime: string; estimatedSpace: string; note: string } {
  const lower = code.toLowerCase();
  const loopCount = (code.match(/\b(for|while)\s*\(/g) || []).length;
  const hasSort = /\b(mergesort|quicksort|heapsort|std::sort|sort\s*\()/i.test(code);
  const hasBinarySearch = /\bmid\s*=\s*/.test(lower) && /\b(left|low|lo)\b/.test(lower) && /\b(right|high|hi)\b/.test(lower);
  const hasFibRecursion = /\bfib\s*\([^)]*-\s*1\)\s*\+\s*fib\s*\([^)]*-\s*2\)/.test(lower);
  const has2DTable = /vector\s*<\s*vector\s*</.test(code) || /\[\s*[^\]]+\s*\]\s*\[\s*[^\]]+\s*\]/.test(code);

  if (hasFibRecursion) {
    return {
      estimatedTime: 'O(2^n)',
      estimatedSpace: 'O(n) call stack',
      note: 'Estimated from exponential branching recursion. Compare with measured runtime steps.',
    };
  }
  if (hasBinarySearch) {
    return {
      estimatedTime: 'O(log n)',
      estimatedSpace: 'O(1)',
      note: 'Estimated from halving search interval each iteration.',
    };
  }
  if (hasSort) {
    return {
      estimatedTime: 'O(n log n)',
      estimatedSpace: 'O(n) or O(log n)',
      note: 'Estimated for divide-and-conquer / heap sorting.',
    };
  }
  if (has2DTable) {
    return {
      estimatedTime: 'O(R × C)',
      estimatedSpace: 'O(R × C)',
      note: 'Estimated from 2D table / matrix traversal.',
    };
  }
  if (loopCount >= 2) {
    return {
      estimatedTime: 'O(n²)',
      estimatedSpace: 'O(1) auxiliary',
      note: 'Estimated heuristic based on multiple loops; verify nesting depth against measured operations.',
    };
  }
  if (loopCount === 1) {
    return {
      estimatedTime: 'O(n)',
      estimatedSpace: 'O(1) auxiliary',
      note: 'Estimated from single linear pass.',
    };
  }
  return {
    estimatedTime: 'O(1)',
    estimatedSpace: 'O(1)',
    note: 'Estimated constant-time execution.',
  };
}

function buildLocalGroundedResponse(req: AIAssistRequest): AIAssistResponse {
  const { mode, currentStep, diagnostics = [], runtimeError, stats, code } = req;
  const complexity = estimateComplexity(code);

  if (mode === 'practice') {
    const questions: string[] = [];
    const details: string[] = [];

    if (diagnostics.length > 0) {
      const first = diagnostics[0];
      details.push(`Compiler flagged line ${first.line}: ${first.message}`);
      questions.push(`Look closely at line ${first.line} (and the line right before it). What syntax element or declaration might be missing?`);
      questions.push('Does every variable referenced on this line exist in the current scope?');
    } else if (runtimeError) {
      details.push(`Execution failed at line ${runtimeError.line} (${runtimeError.type.replace(/_/g, ' ')}).`);
      questions.push(`What were the variable/pointer values right before line ${runtimeError.line}?`);
      questions.push('Which precondition or boundary guard would prevent this state?');
    } else if (currentStep) {
      details.push(`Currently paused at line ${currentStep.line} in ${currentStep.functionName}().`);
      if (currentStep.changedVariables.length > 0) {
        details.push(`Variables modified on this step: ${currentStep.changedVariables.join(', ')}.`);
      }
      questions.push(`Before stepping forward, what do you predict the next line will change?`);
      questions.push('Does the loop invariant or data structure property still hold at this step?');
    } else {
      details.push('Run the program first to inspect live execution state.');
      questions.push('What is the base case or termination condition of your algorithm?');
      questions.push('What edge cases (empty input, single element, duplicates) should you test?');
    }

    return {
      ok: true,
      source: 'local-heuristic',
      mode,
      summary: 'Practice Mode: Guiding hints without spoiling the full solution.',
      details,
      guidingQuestions: questions,
    };
  }

  if (mode === 'assisted') {
    const suggestions: AISuggestion[] = [];
    const details: string[] = [];

    for (const d of diagnostics.slice(0, 3)) {
      details.push(`Line ${d.line}: ${d.message}`);
      if (d.suggestion) {
        suggestions.push({
          title: `Fix diagnostic on line ${d.line}`,
          description: d.suggestion,
          line: d.line,
        });
      }
    }

    if (runtimeError) {
      details.push(`Runtime error at line ${runtimeError.line}: ${runtimeError.explanation}`);
      if (runtimeError.type === 'null_dereference') {
        suggestions.push({
          title: 'Add nullptr guard before dereferencing',
          description: 'Check `if (ptr != nullptr)` before accessing fields via `->` or `*ptr`.',
          line: runtimeError.line,
        });
      } else if (runtimeError.type === 'infinite_loop') {
        suggestions.push({
          title: 'Verify loop progress condition',
          description: 'Ensure loop counters or pointers advance toward the termination condition on every branch.',
          line: runtimeError.line,
        });
      }
    }

    // Check for raw `new` without matching `delete`
    if (/\bnew\b/.test(code) && !/\bdelete\b/.test(code)) {
      suggestions.push({
        title: 'Potential memory leak detected',
        description: 'Code allocates heap memory with `new` but contains no `delete`. Free heap nodes before exiting.',
      });
    }

    if (details.length === 0) {
      details.push('No syntax or runtime errors detected in the current trace.');
      if (stats) {
        details.push(`Measured runtime: ${stats.steps} steps, ${stats.comparisons} comparisons, ${stats.assignments} updates.`);
      }
    }

    return {
      ok: true,
      source: 'local-heuristic',
      mode,
      summary: suggestions.length > 0
        ? `Assisted Mode: ${suggestions.length} actionable suggestion(s) found.`
        : 'Assisted Mode: Code compiles and runs cleanly.',
      details,
      suggestions,
    };
  }

  // Learning Mode
  const details: string[] = [];
  if (currentStep) {
    details.push(`Step ${currentStep.index + 1} (line ${currentStep.line}, ${currentStep.functionName}()): ${currentStep.explanation}`);
    details.push(`Active call stack depth: ${currentStep.callStack.length} frame(s).`);
    if (currentStep.heap.length > 0) {
      const live = currentStep.heap.filter((h) => !h.freed).length;
      details.push(`Heap memory: ${live} live block(s), ${currentStep.heap.length - live} freed.`);
    }
  } else {
    details.push('Run the code to generate a step-by-step grounded walkthrough.');
  }

  if (stats) {
    details.push(
      `Measured runtime counters: ${stats.steps} traced steps, ${stats.comparisons} comparisons, ${stats.swaps} swaps, ${stats.functionCalls} function calls, max recursion depth ${stats.maxDepth}.`
    );
  }

  return {
    ok: true,
    source: 'local-heuristic',
    mode,
    summary: currentStep
      ? `Learning Mode — Step ${currentStep.index + 1} Walkthrough`
      : 'Learning Mode — Algorithm Overview',
    details,
    complexity,
  };
}

export async function runAIAssistant(req: AIAssistRequest): Promise<AIAssistResponse> {
  const cfg = req.providerConfig;
  if (!cfg || cfg.provider === 'none') {
    return buildLocalGroundedResponse(req);
  }

  const systemPrompt =
    req.mode === 'practice'
      ? 'You are a CS tutor in PRACTICE MODE. Give hints and guiding questions ONLY. Never reveal the complete solution. Ground every statement in the provided execution trace.'
      : req.mode === 'assisted'
        ? 'You are a CS coding assistant in ASSISTED MODE. Offer concise syntax/logic fixes and explain why each change helps. Ground everything in the provided diagnostics and execution trace.'
        : 'You are a CS educator in LEARNING MODE. Explain the current execution step, underlying data structure concepts, and clearly distinguish measured runtime statistics from estimated Big-O complexity. Never invent execution results.';

  const userPayload = JSON.stringify({
    language: req.language,
    question: req.prompt || 'Analyze current state',
    currentStep: req.currentStep
      ? {
          index: req.currentStep.index,
          line: req.currentStep.line,
          functionName: req.currentStep.functionName,
          explanation: req.currentStep.explanation,
          changedVariables: req.currentStep.changedVariables,
          stats: req.currentStep.stats,
        }
      : null,
    diagnostics: req.diagnostics || [],
    runtimeError: req.runtimeError || null,
    code: req.code.slice(0, 6000),
  });

  try {
    let text = '';
    if (cfg.provider === 'openai' || cfg.provider === 'ollama') {
      const endpoint =
        cfg.provider === 'ollama'
          ? `${(cfg.baseUrl || 'http://127.0.0.1:11434').replace(/\/$/, '')}/v1/chat/completions`
          : `${(cfg.baseUrl || 'https://api.openai.com').replace(/\/$/, '')}/v1/chat/completions`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: cfg.model || (cfg.provider === 'ollama' ? 'llama3.2' : 'gpt-4o-mini'),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPayload },
          ],
          temperature: 0.2,
        }),
      });
      if (!res.ok) throw new Error(`Provider HTTP ${res.status}`);
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      text = json.choices?.[0]?.message?.content || '';
    } else if (cfg.provider === 'gemini') {
      const model = cfg.model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey || '')}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPayload}` }] }],
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      text = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (cfg.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey || '',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: cfg.model || 'claude-3-5-haiku-latest',
          max_tokens: 700,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPayload }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
      const json = (await res.json()) as { content?: Array<{ text?: string }> };
      text = json.content?.[0]?.text || '';
    }

    if (text.trim()) {
      const local = buildLocalGroundedResponse(req);
      return {
        ...local,
        source: 'ai-provider',
        summary: `AI (${cfg.provider}) — ${req.mode.toUpperCase()} mode`,
        details: text.split(/\n+/).filter((l) => l.trim().length > 0),
      };
    }
  } catch (err) {
    const fallback = buildLocalGroundedResponse(req);
    fallback.details.unshift(
      `AI provider (${cfg.provider}) unavailable (${err instanceof Error ? err.message : 'network error'}). Showing grounded local analysis.`
    );
    return fallback;
  }

  return buildLocalGroundedResponse(req);
}
