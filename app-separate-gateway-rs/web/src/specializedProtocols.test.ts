import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractSummary } from "./components/FlowInspector";
import { LlmVisualizer } from "./components/llm/LlmVisualizer";
import { PROTOCOL_OPTION_GROUPS } from "./components/llm/registry";
import { EmbeddingRequestView } from "./components/llm/embedding/EmbeddingRequestView";
import { EmbeddingResponseView } from "./components/llm/embedding/EmbeddingResponseView";
import {
  buildCompactEmbeddingPayload,
  summarizeVector,
} from "./components/llm/embedding/types";
import { RerankRequestView } from "./components/llm/rerank/RerankRequestView";
import { RerankResponseView } from "./components/llm/rerank/RerankResponseView";
import { extractCompactUsage } from "./components/llm/rerank/types";
import { SystemOneRequestView } from "./components/llm/systemone/SystemOneRequestView";
import { SystemOneResponseView } from "./components/llm/systemone/SystemOneResponseView";
import { parseContent } from "./protocol";

test("Embedding request/response puts Basic Info first, supports View Raw, and renders compact vector rows", () => {
  const reqHtml = renderToStaticMarkup(
    createElement(EmbeddingRequestView, {
      data: {
        model: "Qwen3-Embedding-0.6B",
        input: ["如何恢复误删的 Git 分支？", "Recover a deleted branch with git reflog."],
      },
    }),
  );
  assert.ok(reqHtml.indexOf("Basic Info") < reqHtml.indexOf("Inputs"));
  assert.match(reqHtml, /View Raw/);
  assert.match(reqHtml, /llm-rerank-doc-row/);
  assert.match(reqHtml, />0\.</);
  assert.match(reqHtml, /如何恢复误删的 Git 分支？/);

  const vecA = Array.from({ length: 64 }, (_, i) => (i === 0 ? 1 : 0));
  const vecB = Array.from({ length: 64 }, (_, i) => (i === 0 ? 0.8 : i === 1 ? 0.6 : 0));
  const resPayload = {
    id: "embd-test123",
    object: "list",
    model: "Qwen3-Embedding-0.6B",
    data: [
      { index: 0, object: "embedding", embedding: vecA },
      { index: 1, object: "embedding", embedding: vecB },
    ],
    usage: { prompt_tokens: 34, total_tokens: 34, completion_tokens: 0 },
  };
  const resHtml = renderToStaticMarkup(
    createElement(EmbeddingResponseView, {
      data: resPayload,
      requestData: {
        model: "Qwen3-Embedding-0.6B",
        input: ["如何恢复误删的 Git 分支？", "Recover a deleted branch with git reflog."],
      },
    }),
  );
  assert.ok(resHtml.indexOf("Basic Info") < resHtml.indexOf("Embeddings"));
  assert.match(resHtml, /#0/);
  assert.match(resHtml, /64d/);
  assert.match(resHtml, /Show raw/);
  assert.match(resHtml, /58 more/);
  assert.match(resHtml, /如何恢复误删的 Git 分支？/);
  assert.match(resHtml, /Recover a deleted branch with git reflog\./);
  assert.doesNotMatch(resHtml, /Cosine Similarity Matrix/);
  assert.doesNotMatch(resHtml, /‖v‖₂/);
  // Copy vector is only rendered inside the expanded Show raw panel
  assert.doesNotMatch(resHtml, /Copy vector/);

  const summary = summarizeVector(vecB);
  assert.equal(summary.dim, 64);
  assert.equal(summary.preview.length, 6);

  const compacted = buildCompactEmbeddingPayload(resPayload);
  const firstCompacted = (compacted.data as Array<{ embedding: string }>)[0].embedding;
  assert.match(firstCompacted, /64 floats omitted/);
});

test("Rerank request/response puts Basic Info first, uses numbered doc indices, and strips noisy zero usage", () => {
  const reqHtml = renderToStaticMarkup(
    createElement(RerankRequestView, {
      data: {
        model: "Qwen3-Reranker-0.6B",
        query: "如何恢复误删的 Git 分支？",
        documents: ["doc zero", "doc one", "doc two"],
        top_n: 2,
      },
    }),
  );
  assert.ok(
    reqHtml.indexOf('data-nav-section="Basic Info"') <
      reqHtml.indexOf('data-nav-section="Query"'),
  );
  assert.ok(
    reqHtml.indexOf('data-nav-section="Query"') <
      reqHtml.indexOf('data-nav-section="Candidate Documents"'),
  );
  assert.match(reqHtml, />0\.</);
  assert.match(reqHtml, />1\.</);
  assert.match(reqHtml, /doc one/);

  const resPayload = {
    results: [
      { index: 1, relevance_score: 0.9926, document: { text: "Recover with reflog", multi_modal: null } },
      { index: 0, relevance_score: 0.9422, document: { text: "使用 reflog 查找提交", multi_modal: null } },
      { index: 2, relevance_score: 0.0233, document: { text: "Unrelated doc", multi_modal: null } },
    ],
    usage: {
      prompt_tokens: 297,
      completion_tokens: 0,
      total_tokens: 297,
      claude_cache_creation_5_m_tokens: 0,
    },
  };
  const resHtml = renderToStaticMarkup(
    createElement(RerankResponseView, { data: resPayload }),
  );
  assert.ok(resHtml.indexOf("Basic Info") < resHtml.indexOf("Ranked Results"));
  assert.match(resHtml, /doc\[1\]/);
  assert.match(resHtml, /0\.9926/);
  assert.match(resHtml, /Sharpest drop:/);
  assert.doesNotMatch(resHtml, /multi_modal/);
  assert.doesNotMatch(resHtml, /claude_cache_creation_5_m_tokens/);

  assert.deepEqual(extractCompactUsage(resPayload.usage), [
    ["prompt_tokens", 297],
    ["total_tokens", 297],
  ]);
});

test("SystemOne renders generic State as raw, Questions options like tool parameters, and Basic Info first", () => {
  // Supports arbitrary JsonValue state (string, object, array, null)
  const reqHtmlObj = renderToStaticMarkup(
    createElement(SystemOneRequestView, {
      data: {
        model: "vllm-sr/d3-lite",
        state: {
          customKey: "hello",
          nested: [1, true, null],
        },
        questions: {
          reversible: {
            type: "noul",
            instructions: "Is the proposed action easy to undo?",
            criteria: { true: "Easy", false: "Hard" },
          },
        },
      },
    }),
  );
  assert.ok(
    reqHtmlObj.indexOf('data-nav-section="Basic Info"') <
      reqHtmlObj.indexOf('data-nav-section="Action / State"'),
  );
  assert.ok(
    reqHtmlObj.indexOf('data-nav-section="Action / State"') <
      reqHtmlObj.indexOf('data-nav-section="Questions"'),
  );
  assert.match(reqHtmlObj, /customKey/);
  assert.match(reqHtmlObj, /llm-s1-json-wrap/);
  assert.match(reqHtmlObj, /llm-param-tree/);
  assert.match(reqHtmlObj, /llm-param-name">true</);
  assert.doesNotMatch(reqHtmlObj, /llm-tool-name">reversible</);
  assert.match(reqHtmlObj, /View Raw/);

  const reqHtmlStr = renderToStaticMarkup(
    createElement(SystemOneRequestView, {
      data: {
        model: "vllm-sr/d3-lite",
        state: "plain string state",
        questions: {},
      },
    }),
  );
  assert.match(reqHtmlStr, /plain string state/);

  const resHtml = renderToStaticMarkup(
    createElement(SystemOneResponseView, {
      data: {
        id: "decision-abc",
        object: "structured_decision",
        model: "vllm-sr/d3-lite",
        answers: {
          reversible: {
            type: "noul",
            noul: 0.04,
            probabilities: { yes: 0.04, no: 0.96 },
            confidence: 0.96,
          },
          hazard: {
            type: "choice",
            choice: "force_push",
            probabilities: {
              force_push: 0.95,
              push_or_publish: 0.03,
              none: 0.015,
              opt_a: 0.002,
              opt_b: 0.001,
              opt_c: 0.001,
            },
            confidence: 0.95,
          },
        },
        diagnostics: {
          reversible: { label_mass: 1.0, argmax_is_label: true },
          hazard: { label_mass: 0.72, argmax_is_label: false },
        },
        usage: { input_tokens: 475, output_tokens: 0 },
        joint: null,
      },
    }),
  );
  assert.ok(resHtml.indexOf("Basic Info") < resHtml.indexOf("Answers"));
  assert.match(resHtml, /force_push/);
  assert.doesNotMatch(resHtml, /llm-s1-verdict-strip/);
  assert.match(resHtml, /non-label argmax!/);
  assert.match(resHtml, /\+ 3 low-probability options/);
});

test("Protocol Renderer groups separate LLMs, specialized APIs, and Other HTTP", () => {
  assert.equal(PROTOCOL_OPTION_GROUPS.length, 3);
  assert.deepEqual(
    PROTOCOL_OPTION_GROUPS[0].map((o) => o.value),
    ["openai", "openai-response", "claude", "gemini"],
  );
  assert.deepEqual(
    PROTOCOL_OPTION_GROUPS[1].map((o) => o.value),
    ["openai-embedding", "rerank", "systemone"],
  );
  assert.deepEqual(
    PROTOCOL_OPTION_GROUPS[2].map((o) => o.value),
    ["other"],
  );
});

test("Protocol isolation: malformed payloads and cross-protocol switching never crash views or summaries", () => {
  const standards = ["openai-embedding", "rerank", "systemone"] as const;
  for (const std of standards) {
    const parsed = parseContent(std, '{"unexpected": 123}', "response", true);
    assert.deepEqual(parsed.data, { unexpected: 123 });

    const summary = extractSummary(
      std,
      { input: 42, documents: "bad", questions: [] },
      { data: "bad", results: null, answers: 123 },
      0,
      "fallback",
    );
    assert.equal(summary.model, "fallback");

    for (const direction of ["request", "response"] as const) {
      const html = renderToStaticMarkup(
        createElement(LlmVisualizer, {
          standard: std,
          direction,
          body: '{"wrong_shape": true, "input": null, "data": "oops", "results": 99, "answers": []}',
          isSse: false,
          sseEvents: 0,
          path: "/v1/test",
          onSelectStandard: () => {},
        }),
      );
      assert.match(html, /llm-provider-theme/);
    }
  }
});
