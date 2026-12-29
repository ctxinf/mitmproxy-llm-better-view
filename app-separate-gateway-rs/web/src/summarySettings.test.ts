import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extractEffort, extractSummary } from "./components/FlowInspector";
import { SummaryChip } from "./components/SummaryChip";
import { DEFAULT_SUMMARY_VISIBILITY, SUMMARY_FIELD_DEFS, normalizeSummaryVisibility, summaryPart, visibleSummaryParts } from "./summarySettings";

test("summary preferences preserve old explicit false and default new fields enabled except choices, sse_events, and api_key", () => {
  assert.equal(Object.keys(DEFAULT_SUMMARY_VISIBILITY).length, 17);
  assert.equal(DEFAULT_SUMMARY_VISIBILITY.api_key, false);
  assert.equal(DEFAULT_SUMMARY_VISIBILITY.choices, false);
  assert.equal(DEFAULT_SUMMARY_VISIBILITY.sse_events, false);
  assert.ok(
    SUMMARY_FIELD_DEFS
      .filter((f) => !["api_key", "choices", "sse_events"].includes(f.id))
      .every((f) => DEFAULT_SUMMARY_VISIBILITY[f.id] === true),
  );
  assert.deepEqual(normalizeSummaryVisibility(null), DEFAULT_SUMMARY_VISIBILITY);
  const updated = normalizeSummaryVisibility({ model: false, tools: false, tokens: "false", unknown: false });
  assert.equal(updated.model, false);
  assert.equal(updated.tools, false);
  assert.equal(updated.tokens, true);
  assert.equal(updated.effort, true);
  assert.equal(updated.api_key, false);
  assert.equal(updated.choices, false);
  assert.equal(updated.sse_events, false);
  assert.equal(Object.hasOwn(updated, "unknown"), false);
});

test("every protocol summary has unique stable IDs matching all configurable chips", () => {
  const fixtures = [
    extractSummary("openai", { model: "gpt", effort: "low", messages: [{}], tools: [{}], stream: true }, { choices: [{finish_reason: "stop"}], usage: {total_tokens: 12, prompt_tokens: 10, prompt_tokens_details: {cached_tokens: 5}} }, 3, ""),
    extractSummary("openai-response", { model: "gpt", reasoning: { effort: "medium" }, input: [{}], tools: [{}], stream: true }, { output: [{}], usage: {total_tokens: 12, input_tokens: 10, input_tokens_details: {cached_tokens: 8}}, status: "completed" }, 3, ""),
    extractSummary("claude", { model: "claude", output_config: { effort: "high" }, messages: [{}], tools: [{}] }, { content: [{}], usage: {input_tokens: 2, cache_read_input_tokens: 8, output_tokens: 2}, stop_reason: "end_turn" }, 3, ""),
    extractSummary("gemini", { model: "gemini", generationConfig: { thinkingConfig: { thinkingLevel: "LOW" } }, contents: [{}], tools: [{}] }, { candidates: [{finishReason: "STOP"}], usageMetadata: {totalTokenCount: 10, promptTokenCount: 8, cachedContentTokenCount: 4} }, 3, ""),
  ];
  const union = new Set<string>();
  for (const fixture of fixtures) {
    const parts = [summaryPart("model", fixture.model), ...fixture.reqParts, ...fixture.resParts, summaryPart("api_key", "sk-**xx")];
    assert.equal(new Set(parts.map(p => p.id)).size, parts.length);
    parts.forEach(p => union.add(p.id));
    const hidden = normalizeSummaryVisibility({ model: false, tokens: false, api_key: false, choices: true, sse_events: true });
    assert.deepEqual(visibleSummaryParts(parts, hidden).map(p => p.id), parts.filter(p => !["model", "tokens", "api_key"].includes(p.id)).map(p => p.id));
    assert.deepEqual(
      visibleSummaryParts(parts, DEFAULT_SUMMARY_VISIBILITY).map(p => p.id),
      parts.filter(p => !["api_key", "choices", "sse_events"].includes(p.id)).map(p => p.id),
    );
  }
  assert.deepEqual([...union].sort(), SUMMARY_FIELD_DEFS.map(f => f.id).sort());
  // Cache hit percentages
  assert.equal(fixtures[0].resParts.find(p => p.id === "tokens")?.sub?.text, "(50%)");
  assert.equal(fixtures[0].resParts.find(p => p.id === "tokens")?.sub?.title, "Cache hit rate: 50%");
  assert.equal(fixtures[1].resParts.find(p => p.id === "tokens")?.sub?.text, "(80%)");
  assert.equal(fixtures[2].resParts.find(p => p.id === "tokens")?.sub?.text, "(80%)");
  assert.equal(fixtures[3].resParts.find(p => p.id === "tokens")?.sub?.text, "(50%)");
});

test("extractEffort handles optional effort across API standards", () => {
  assert.equal(extractEffort({ effort: "low" }), "low");
  assert.equal(extractEffort({ reasoning_effort: "high" }), "high");
  assert.equal(extractEffort({ reasoning: { effort: "medium" } }), "medium");
  assert.equal(extractEffort({ output_config: { effort: "max" } }), "max");
  assert.equal(extractEffort({ generationConfig: { thinkingConfig: { thinkingLevel: "HIGH" } } }), "high");
  assert.equal(extractEffort({ model: "gpt-4o", messages: [] }), "");
  assert.equal(extractEffort(null), "");
});

test("same chip renderer preserves model and masked-key styles", () => {
  const model = renderToStaticMarkup(createElement(SummaryChip, { part: summaryPart("model", "z-ai/glm-5.3-flash") }));
  const key = renderToStaticMarkup(createElement(SummaryChip, { part: summaryPart("api_key", "sk-or**18") }));
  const count = renderToStaticMarkup(createElement(SummaryChip, { part: summaryPart("inputs", 11) }));
  assert.match(model, /cf-summary-field__value cf-mono/);
  assert.match(model, /z-ai\/glm-5\.3-flash/);
  assert.match(key, /cf-summary-field cf-summary-key/);
  assert.match(key, /title="Masked API key"/);
  assert.match(count, /cf-summary-field__value cf-tabular/);
});
