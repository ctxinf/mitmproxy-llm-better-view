import assert from "node:assert/strict";
import test from "node:test";
import { readLocation, flowHref } from "./navigation";
const at = (path: string) => readLocation(new URL(path, "https://example.org"));

test("direct links select settings and the routes section", () => {
  assert.equal(at("/").page, "flows");
  assert.equal(at("/settings").page, "settings");
  assert.equal(at("/settings#settings-routes").routesTarget, "settings-routes");
});
test("flow and tab URLs round trip, including nested HTTP inspection", () => {
  assert.equal(at("/flows/123").tab, "request");
  for (const tab of ["request", "response", "http"] as const) {
    assert.equal(at(flowHref("123", tab)).selectedId, "123");
    assert.equal(at(flowHref("123", tab)).tab, tab);
  }
  for (const sub of ["headers","request","response","timing"] as const) {
    const route = at(flowHref("123", "http", sub));
    assert.equal(route.tab, "http");
    assert.equal(route.httpSubTab, sub);
  }
});
