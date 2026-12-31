import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { OpenaiResponseRequest } from "@/types/openai-response/response-request";
import { OpenaiResponsesRequestView } from "./components/llm/openai-response/OpenaiResponsesRequestView";
import { OpenaiResponsesResponseView } from "./components/llm/openai-response/OpenaiResponsesResponseView";

function request(input: unknown) {
  return renderToStaticMarkup(createElement(OpenaiResponsesRequestView, {
    data: { model: "fixture", input } as OpenaiResponseRequest,
  }));
}
function response(output: unknown[]) {
  return renderToStaticMarkup(createElement(OpenaiResponsesResponseView, {
    data: { id: "resp_test", object: "response", output },
  }));
}

test("EasyInputMessage without type and typed assistant message render correct roles and direct text", () => {
  const html = request([
    { role: "user", content: [{ type: "input_text", text: "3+55+9^4=?" }] },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "Fixture answer" }] },
    { role: "developer", content: "Fixture instruction" },
  ]);
  assert.match(html, /llm-role-badge--user">USER<.*3\+55\+9\^4=\?/s);
  assert.match(html, /llm-role-badge--assistant">ASSISTANT<.*Fixture answer/s);
  assert.match(html, /llm-role-badge--system">DEVELOPER<.*Fixture instruction/s);
  assert.doesNotMatch(html, /llm-role-badge--system">SYSTEM</);
  assert.doesNotMatch(html, /INPUT_TEXT<|OUTPUT_TEXT</);
});

test("single easy input object and standalone string display real user role", () => {
  assert.match(request({ role: "user", content: "single" }), /llm-role-badge--user">USER<.*single/s);
  assert.match(request("plain"), /llm-role-badge--user">USER<.*plain/s);
});

test("reasoning text and summary appear without raw wrappers with request collapsed and response expanded", () => {
  const fixture = { type: "reasoning", summary: [{ type: "summary_text", text: "summary sample" }],
    content: [{ type: "reasoning_text", text: "reasoning sample" }], encrypted_content: "opaque" };
  const req = request([fixture]);
  const res = response([fixture]);
  for (const html of [req, res]) {
    assert.match(html, /llm-role-badge--thinking">REASONING</);
    assert.match(html, /summary sample.*reasoning sample/s);
    assert.match(html, /Encrypted reasoning content is hidden/);
    assert.doesNotMatch(html, /ASSISTANT<|reasoning_text|opaque/);
  }
  assert.match(req, /<details class="llm-reasoning-details">/);
  assert.match(res, /<details class="llm-reasoning-details" open="">/);
});

test("mixed content and function call output preserve type, order and call linkage", () => {
  const html = request([
    { role: "user", content: [
      { type: "input_text", text: "hello fixture" },
      { type: "input_image", image_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5OwAAAAASUVORK5CYII=" },
      { type: "input_file", file_id: "file_fixture" },
      { type: "refusal", refusal: "refused fixture" },
      { type: "future_part", whatever: "unknown retained" },
    ] },
    { type: "function_call", call_id: "call_fixture", name: "search", arguments: '{"query":"sample"}' },
    { type: "function_call_output", call_id: "call_fixture", output: [{ type: "input_text", text: "result fixture" }] },
    { type: "item_reference", id: "reference_fixture" },
    null,
  ]);
  assert.match(html, /hello fixture.*data:image\/png;base64,iVBORw0KGgo.*file_fixture.*refused fixture.*unknown retained/s);
  assert.match(html, /FUNCTION_CALL.*call_fixture.*sample.*FUNCTION_CALL_OUTPUT.*call_fixture.*result fixture/s);
  assert.match(html, /id="openai-response-call-.*id="openai-response-output-/s);
  assert.match(html, /ITEM_REFERENCE.*reference_fixture/s);
});
