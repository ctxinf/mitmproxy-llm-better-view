import { test } from "node:test";
import assert from "node:assert/strict";
import { extractReportedPrice, parseContent } from "./protocol";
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

const responseEvent = (type: string, fields: object) =>
  'event: ' + type + '\ndata: ' + JSON.stringify({type, ...fields}) + '\n\n';

const responseStream = (...events: [string, object][]) => {
  const parsed = parseContent("openai-response",
    events.map(([type, fields]) => responseEvent('response.' + type, fields)).join(''),
    'response', true);
  assert.equal(parsed.error, undefined);
  return parsed.data as {response: {output: any[]; status?: string; usage?: unknown}; meta: {unknown_event_types: string[]}};
};

test("Responses terminal output snapshot supersedes all provisional parts including unknown items", () => {
  const output = [
    {id:'reason',type:'reasoning',summary:[],content:[{type:'reasoning_text',text:'canonical'}]},
    {id:'message',type:'message',role:'assistant',content:[{type:'output_text',text:'final'}]},
    {id:'future',type:'future_item',data:{extra:true}},
  ];
  const result = responseStream(
    ['created', {response:{id:'r1',output:[]}}],
    ['output_item.added',{output_index:0,item:{id:'reason',type:'reasoning',summary:[{type:'summary_text',text:'stale'}]}}],
    ['reasoning_text.delta',{item_id:'reason',output_index:0,content_index:0,delta:'partial'}],
    ['output_item.added',{output_index:1,item:{id:'message',type:'message',role:'assistant',content:[]}}],
    ['output_text.delta',{item_id:'message',output_index:1,content_index:0,delta:'part'}],
    ['completed',{response:{id:'r1',status:'completed',output,usage:{input_tokens:1,output_tokens:2}}}],
  );
  assert.deepEqual(result.response.output, output);
  assert.deepEqual(result.response.usage, {input_tokens:1,output_tokens:2});
  assert.deepEqual(result.meta.unknown_event_types, []);
  for (const kind of ['completed','incomplete','failed']) {
    assert.deepEqual(responseStream(
      ['output_text.delta',{item_id:'m',output_index:0,content_index:0,delta:'old'}],
      [kind,{response:{status:kind,output:[]}}],
    ).response.output, []);
  }
});

test("Responses partial stream respects reasoning content and summary indexes and done replacements", () => {
  const id = {item_id:'rs_1',output_index:0};
  const result = responseStream(
    ['output_item.added',{output_index:0,item:{id:'rs_1',type:'reasoning',summary:[]}}],
    ['reasoning_summary_part.added',{...id,summary_index:0,part:{type:'summary_text',text:''}}],
    ['reasoning_summary_text.delta',{...id,summary_index:0,delta:'preview'}],
    ['reasoning_summary_text.done',{...id,summary_index:0,text:'summary'}],
    ['reasoning_summary_part.done',{...id,summary_index:0,part:{type:'summary_text',text:'summary'}}],
    ['reasoning_text.delta',{...id,content_index:1,delta:'second'}],
    ['reasoning_text.delta',{...id,content_index:0,delta:'first'}],
    ['reasoning_text.done',{...id,content_index:1,text:'second final'}],
  );
  assert.deepEqual(result.response.output[0], {
    id:'rs_1',type:'reasoning',
    summary:[{type:'summary_text',text:'summary'}],
    content:[{type:'reasoning_text',text:'first'},{type:'reasoning_text',text:'second final'}],
  });
  assert.deepEqual(result.meta.unknown_event_types,[]);
});

test("Responses partial message and tool output event aggregation preserves typed items and roles", () => {
  const msg = {item_id:'m1',output_index:1};
  const call = {item_id:'f1',output_index:2};
  const result = responseStream(
    ['output_item.added',{output_index:1,item:{id:'m1',type:'message',role:'assistant',content:[]}}],
    ['content_part.added',{...msg,content_index:0,part:{type:'output_text',text:'',annotations:[]}}],
    ['output_text.delta',{...msg,content_index:0,delta:'one'}],
    ['output_text.done',{...msg,content_index:0,text:'one done'}],
    ['output_text.annotation.added',{...msg,content_index:0,annotation_index:0,annotation:{type:'url_citation',url:'https://example.com'}}],
    ['output_text.delta',{...msg,content_index:1,delta:'two'}],
    ['refusal.delta',{...msg,content_index:2,delta:'no'}],
    ['refusal.done',{...msg,content_index:2,refusal:'no thanks'}],
    ['output_item.added',{output_index:2,item:{id:'f1',type:'function_call',call_id:'call_1',name:'search',arguments:''}}],
    ['function_call_arguments.delta',{...call,delta:'{"q":'}],
    ['function_call_arguments.delta',{...call,delta:'"x"}'}],
    ['function_call_arguments.done',{...call,arguments:'{"q":"final"}'}],
    ['output_item.done',{output_index:3,item:{id:'o1',type:'function_call_output',call_id:'call_1',output:'result'}}],
    ['output_item.done',{output_index:4,item:{id:'future',type:'future_type',role:'developer',payload:{foo:'bar'}}}],
  );
  const [message, fn, output, unknown] = result.response.output;
  assert.equal(message.role,'assistant');
  assert.deepEqual(message.content.map((part: any)=> [part.type,part.text ?? part.refusal]),[
    ['output_text','one done'],['output_text','two'],['refusal','no thanks'],
  ]);
  assert.equal(message.content[0].annotations[0].url,'https://example.com');
  assert.equal(fn.arguments,'{"q":"final"}');
  assert.equal(fn.call_id,'call_1');
  assert.equal(output.output,'result');
  assert.equal(unknown.role,'developer');
  assert.equal(unknown.payload.foo,'bar');
  assert.deepEqual(result.meta.unknown_event_types,[]);
});

test("Responses output-item done replaces earlier parts even with empty content", () => {
  const result = responseStream(
    ['output_item.added',{output_index:0,item:{id:'m',type:'message',role:'assistant',content:[]}}],
    ['output_text.delta',{item_id:'m',output_index:0,content_index:0,delta:'discarded'}],
    ['output_item.done',{output_index:0,item:{id:'m',type:'message',role:'assistant',status:'completed',content:[]}}],
  );
  assert.deepEqual(result.response.output[0].content,[]);
});

test("only explicit nonnegative finite provider usage cost is displayed", () => {
  assert.equal(extractReportedPrice("openai", { usage: { cost: 0.001234 } }), 0.001234);
  assert.equal(extractReportedPrice("openai", { usage: { cost: 0 } }), 0);
  assert.equal(extractReportedPrice("openai-response", { response: { usage: { cost: 0.037 } } }), 0.037);
  assert.equal(extractReportedPrice("claude", { usage: { cost: 0.025 } }), 0.025);
  assert.equal(extractReportedPrice("gemini", { response: { usageMetadata: { cost: 0.002 } } }), 0.002);
  for (const bad of [undefined, null, NaN, Infinity, -0.01, "0.01", {}]) {
    assert.equal(extractReportedPrice("openai", { usage: { cost: bad } }), undefined);
  }
  assert.equal(extractReportedPrice("openai", { usage: { total_tokens: 500, cost_details: { upstream_inference_cost: 3 } } }), undefined);
  assert.equal(extractReportedPrice("openai", { choices: [{ message: { content: { usage: { cost: 20 } } } }] }), undefined);
  assert.equal(extractReportedPrice("other", { usage: { cost: 3 } }), undefined);
});

test("SSE uses the last explicit reported price, not first usage or summed charges", () => {
  const event = (payload: object) => `data: ${JSON.stringify(payload)}\r\n\r\n`;
  const raw = event({ usage: { cost: 0.001 } })
    + event({ usage: { total_tokens: 42, cost: 0.0023 } })
    + event({ usage: null })
    + "data: [DONE]\r\n\r\n";
  assert.equal(extractReportedPrice("openai", { usage: { cost: 0.001 } }, raw), 0.0023);
  assert.equal(extractReportedPrice("openai", null, event({ usage: { total_tokens: 42 } })), undefined);
  assert.equal(extractReportedPrice("openai-response", null, "event: response.completed\ndata: {\ndata: \"response\": {\"usage\": {\"cost\": 0}}}\n\n"), 0);
  assert.equal(extractReportedPrice("claude", { usage: { input_tokens: 20 } }, event({ type: "message_delta", usage: { cost: 0.00021 } })), 0.00021);
  assert.equal(extractReportedPrice("gemini", null, event({ response: { usageMetadata: { cost: 0.003 } } })), 0.003);
});
