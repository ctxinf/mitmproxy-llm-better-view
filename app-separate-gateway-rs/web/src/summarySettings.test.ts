import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extractSummary } from "./components/FlowInspector";
import { SummaryChip } from "./components/SummaryChip";
import { DEFAULT_SUMMARY_VISIBILITY, SUMMARY_FIELD_DEFS, normalizeSummaryVisibility, summaryPart, visibleSummaryParts } from "./summarySettings";

test("summary preferences preserve old explicit false and default new fields enabled", () => {
  assert.equal(Object.keys(DEFAULT_SUMMARY_VISIBILITY).length, 16);
  assert.ok(Object.values(DEFAULT_SUMMARY_VISIBILITY).every(Boolean));
  assert.deepEqual(normalizeSummaryVisibility(null), DEFAULT_SUMMARY_VISIBILITY);
  const updated = normalizeSummaryVisibility({ model: false, tools: false, tokens: "false", unknown: false });
  assert.equal(updated.model, false);
  assert.equal(updated.tools, false);
  assert.equal(updated.tokens, true);
  assert.equal(updated.api_key, true);
  assert.equal(Object.hasOwn(updated, "unknown"), false);
});

test("every protocol summary has unique stable IDs matching all configurable chips", () => {
  const fixtures = [
    extractSummary("openai", { model: "gpt", messages: [{}], tools: [{}], stream: true }, { choices: [{finish_reason: "stop"}], usage: {total_tokens: 12} }, 3, ""),
    extractSummary("openai-response", { model: "gpt", input: [{}], tools: [{}], stream: true }, { output: [{}], usage: {total_tokens: 12}, status: "completed" }, 3, ""),
    extractSummary("claude", { model: "claude", messages: [{}], tools: [{}] }, { content: [{}], usage: {input_tokens: 1, output_tokens: 2}, stop_reason: "end_turn" }, 3, ""),
    extractSummary("gemini", { model: "gemini", contents: [{}], tools: [{}] }, { candidates: [{finishReason: "STOP"}], usageMetadata: {totalTokenCount: 3} }, 3, ""),
  ];
  const union = new Set<string>();
  for (const fixture of fixtures) {
    const parts = [summaryPart("model", fixture.model), ...fixture.reqParts, ...fixture.resParts, summaryPart("api_key", "sk-**xx")];
    assert.equal(new Set(parts.map(p => p.id)).size, parts.length);
    parts.forEach(p => union.add(p.id));
    const hidden = normalizeSummaryVisibility({ model: false, tokens: false, api_key: false });
    assert.deepEqual(visibleSummaryParts(parts, hidden).map(p => p.id), parts.filter(p => !["model", "tokens", "api_key"].includes(p.id)).map(p => p.id));
    assert.deepEqual(visibleSummaryParts(parts, DEFAULT_SUMMARY_VISIBILITY), parts);
  }
  assert.deepEqual([...union].sort(), SUMMARY_FIELD_DEFS.map(f => f.id).sort());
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
