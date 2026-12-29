import { test } from "node:test";
import assert from "node:assert/strict";
import { parseContent } from "./protocol";
test("OpenAI Chat SSE aggregates choices", () => {
  const text =
    "data: " +
    JSON.stringify({
      id: "chatcmpl_test",
      object: "chat.completion.chunk",
      created: 1,
      model: "test",
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: "hello" },
          finish_reason: null,
        },
      ],
    }) +
    "\n\n" +
    "data: " +
    JSON.stringify({
      id: "chatcmpl_test",
      object: "chat.completion.chunk",
      created: 1,
      model: "test",
      choices: [
        { index: 0, delta: { content: " world" }, finish_reason: "stop" },
      ],
    }) +
    "\n\ndata: [DONE]\n\n";
  const r = parseContent("openai", text, "response", true);
  assert.equal(r.error, undefined);
  assert.ok(JSON.stringify(r.data).includes("hello world"));
});
test("Responses uses separate aggregation, not Chat", () => {
  const response = {
    id: "resp_test",
    object: "response",
    model: "test",
    status: "completed",
    output: [
      {
        id: "msg_test",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: "answer", annotations: [] }],
      },
    ],
  };
  const text =
    "event: response.completed\ndata: " +
    JSON.stringify({ type: "response.completed", response }) +
    "\n\n";
  const r = parseContent("openai-response", text, "response", true);
  assert.equal(r.error, undefined);
  assert.ok(JSON.stringify(r.data).includes("resp_test"));
});
test("Gemini wrapper normalization and raw fallback", () => {
  const r = parseContent(
    "gemini",
    JSON.stringify({
      request: { contents: [{ role: "user", parts: [{ text: "example" }] }] },
      model: "gemini-test",
    }),
    "request",
    false,
  );
  assert.equal(r.error, undefined);
  assert.ok(JSON.stringify(r.data).includes("example"));
  assert.equal(
    parseContent("other", "not json", "response", false).data,
    "not json",
  );
});

test("Claude SSE uses the latest reported cumulative input, output and cache usage", () => {
  const event = (type: string, fields: object) =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
  const stream = (initial: object, ...updates: object[]) =>
    event("message_start", {
      message: { id: "msg_test", model: "claude-test", role: "assistant",
        stop_reason: null, stop_sequence: null, usage: initial },
    }) + updates.map(usage =>
      event("message_delta", { delta: {}, usage }),
    ).join("") + event("message_stop", {});
  const usageOf = (text: string) => {
    const result = parseContent("claude", text, "response", true);
    assert.equal(result.error, undefined);
    return (result.data as { usage: unknown }).usage;
  };
  assert.deepEqual(usageOf(stream(
    { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 },
    { output_tokens: 12, input_tokens: 144 },
    { output_tokens: 26, cache_read_input_tokens: 20, cache_creation_input_tokens: 8 },
    { input_tokens: null, output_tokens: "invalid", cache_read_input_tokens: null },
  )), {
    input_tokens: 144, output_tokens: 26,
    cache_read_input_tokens: 20, cache_creation_input_tokens: 8,
  });
  assert.deepEqual(usageOf(stream(
    { input_tokens: 17, output_tokens: 1, cache_read_input_tokens: 12, cache_creation_input_tokens: 5 },
    { output_tokens: 4 },
    { output_tokens: 0 },
  )), {
    input_tokens: 17, output_tokens: 0,
    cache_read_input_tokens: 12, cache_creation_input_tokens: 5,
  });
});
