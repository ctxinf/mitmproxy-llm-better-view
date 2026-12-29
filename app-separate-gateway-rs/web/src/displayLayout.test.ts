import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateDisplayLayout } from "./displayLayout";
import { DEFAULT_DISPLAY_LAYOUT } from "./types";

test("old combined field retains position and checked state for both new fields", () => {
  const { method, message_count, finish_reason, ...oldEnabled } = DEFAULT_DISPLAY_LAYOUT.enabled;
  for (const path of [true, false]) {
    const got = migrateDisplayLayout({
      line1: ["key", "host", "model", "icon", "client", "ago", "time"],
      line2: ["preview", "path"],
      enabled: { ...oldEnabled, path },
    });
    assert.deepEqual(got.line1, ["key", "host", "model", "icon", "client", "ago", "time", "message_count", "finish_reason"]);
    assert.equal(got.enabled.message_count, false);
    assert.equal(got.enabled.finish_reason, false);
    assert.deepEqual(got.line2, ["preview", "method", "path"]);
    assert.equal(got.enabled.method, path);
    assert.equal(got.enabled.path, path);
  }
});

test("already split fields keep independent ordering and checked state on each reload", () => {
  const layout = {
    line1: DEFAULT_DISPLAY_LAYOUT.line1.filter(id => id !== "method"),
    line2: ["method", "preview"],
    enabled: { ...DEFAULT_DISPLAY_LAYOUT.enabled, method: true, path: false },
  };
  assert.deepEqual(migrateDisplayLayout(layout), layout);
  assert.deepEqual(migrateDisplayLayout(migrateDisplayLayout(layout)), layout);
});

test("missing or unknown fields recover safely without duplicating known fields", () => {
  assert.deepEqual(migrateDisplayLayout(null), DEFAULT_DISPLAY_LAYOUT);
  assert.deepEqual(migrateDisplayLayout({line1: "", line2: []}), DEFAULT_DISPLAY_LAYOUT);
  const result = migrateDisplayLayout({line1: ["path", "bogus", "path"], line2: ["path"], enabled: {path: false}});
  assert.equal(result.line1[0], "method");
  assert.equal(result.line1[1], "path");
  assert.equal(new Set([...result.line1, ...result.line2]).size, 12);
  assert.equal(result.line1.length + result.line2.length, 12);
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildRouteMapping, FlowListPane } from "./components/FlowListPane";
import { groupFlows } from "./grouping";
import type { DisplayLayout, Flow } from "./types";

const row: Flow = {
  id: "fixture", started: 123000, finished: 123100, route: "relay", host: "example.com",
  method: "POST", path: "/api/v1/chat?stream=true", standard: "other", model: "",
  key_id: "", key_mask: "", session: "", session_source: "", status: 200, state: "complete",
  content_type: "application/json", req_bytes: 0, res_bytes: 0, req_truncated: false,
  res_truncated: false, error: null,
};
const routeMap = new Map([["relay", { name: "relay", upstream: "https://example.com/api", enabled: true }]]);
test("custom proxy prefix route mappings retain upstream prefix stripping", () => {
  assert.equal(buildRouteMapping(row, routeMap).localUrl, "/proxy/relay/v1/chat?stream=true");
  assert.deepEqual(buildRouteMapping(row, routeMap, "/gateway/llm"), {
    localUrl: "/gateway/llm/relay/v1/chat?stream=true",
    remoteUrl: "https://example.com/api/v1/chat?stream=true",
    summary: "POST /gateway/llm/relay/v1/chat?stream=true  =>  https://example.com/api/v1/chat?stream=true",
  });
});

test("rendered flow rows show Method and Path independently and on assigned lines", () => {
  const noop = () => {};
  function markup(method: boolean, path: boolean, countEnabled = false, count: number | null = 7, standard: Flow["standard"] = "openai") {
    const displayLayout: DisplayLayout = {
      line1: DEFAULT_DISPLAY_LAYOUT.line1.filter(id => id !== "path"),
      line2: ["path", "preview"],
      enabled: { ...DEFAULT_DISPLAY_LAYOUT.enabled, method, path, message_count: countEnabled },
    };
    return renderToStaticMarkup(createElement(FlowListPane, {
      groups: groupFlows([{ ...row, message_count: count, standard }], false, false, 30), total: 1, offset: 0, pageSize: 100,
      itemCount: 1, selectedId: "", facets: { hosts: [], models: [], keys: [], standards: [] },
      standard: "", onStandardChange: noop, host: "", onHostChange: noop,
      model: "", onModelChange: noop, apiKey: "", onApiKeyChange: noop,
      from: "", onFromChange: noop, to: "", onToChange: noop, hasAnyFilter: false,
      onClearFilters: noop, groupMode: "none", onGroupModeChange: noop, gapMinutes: 30,
      displayLayout, onDisplayLayoutChange: noop, onResetDisplay: noop, collapsed: false,
      onToggleCollapsed: noop, width: 400, routeMap, proxyPrefix: "/gateway", onSelect: noop, onOffsetChange: noop, onPageSizeChange: noop,
    }));
  }
  assert.match(markup(true, false), /class="cf-client-icon cf-client-icon--empty" aria-hidden="true"/);
  assert.doesNotMatch(markup(true, false), /aria-label="Flow pages"/);
  assert.match(markup(true, false), /aria-label="Rows per page"/);
  assert.match(markup(true, false), /class="cf-method"[^>]*>POST<\/span>/);
  assert.doesNotMatch(markup(true, false), /class="cf-flow-row__path"/);
  assert.doesNotMatch(markup(false, true), /class="cf-method"/);
  assert.match(markup(false, true), /class="cf-flow-row__path"[^>]*>\/api\/v1\/chat<\/span>/);
  assert.match(markup(true, true), /cf-flow-row__top[\s\S]*class="cf-method"[\s\S]*cf-flow-row__line2[\s\S]*class="cf-flow-row__path"/);
  assert.doesNotMatch(markup(false, false), /cf-flow-row__message-count/);
  assert.match(markup(false, false, true, 7), /class="cf-client-badge cf-flow-row__message-count"/);
  assert.match(markup(false, false, true, 7), /title="Message count: 7 items in request\.messages; not conversation turns"[^>]*>7<\/span>/);
  assert.match(markup(false, false, true, 0, "gemini"), /Message count: 0 items in request\.contents[^>]*>0<\/span>/);
  assert.match(markup(false, false, true, 1, "openai-response"), /Message count: 1 item in request\.input[^>]*>1<\/span>/);
  assert.doesNotMatch(markup(false, false, true, null), /cf-flow-row__message-count/);
});
