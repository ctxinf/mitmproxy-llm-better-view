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
