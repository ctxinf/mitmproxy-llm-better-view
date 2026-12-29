import assert from "node:assert/strict";
import test from "node:test";
import { servicePath, serviceBasePath, stripServicePath } from "./basePath";
import { readLocation, flowHref } from "./navigation";
import { clientIcon } from "./clientIcons";
import { hostIconSrc } from "./hostIcons";

test("deployment mount composes routes at a whole segment boundary", () => {
  assert.equal(servicePath("/settings", "/nested/gateway"), "/nested/gateway/settings");
  assert.equal(stripServicePath("/nested/gateway", "/nested/gateway"), "/");
  assert.equal(stripServicePath("/nested/gateway/flows/123", "/nested/gateway"), "/flows/123");
  assert.equal(stripServicePath("/nested/gateway-other/settings", "/nested/gateway"), undefined);
  assert.equal(readLocation(new URL("https://host/nested/gateway/settings#settings-routes"), "/nested/gateway").routesTarget, "settings-routes");
  assert.equal(readLocation(new URL("https://host/nested/gateway/flows/123/http/headers"), "/nested/gateway").httpSubTab, "headers");
});

test("only trusted normalized mount metadata controls local URLs", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "document");
  let content = "/a/b";
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelector: () => ({content}) } });
  try {
    assert.equal(serviceBasePath(), "/a/b");
    assert.equal(flowHref("123", "response"), "/a/b/flows/123/response");
    assert.equal(clientIcon("pi")?.src, "/a/b/icons/client-tools/pi.svg");
    assert.equal(hostIconSrc({kind:"builtin",id:"openai"}), "/a/b/icons/host-icons/openai.svg");
    for (const invalid of ["/a/../b", "//example.org", "https://host/a", "/a?x", "/a%2fb", "/a/"]) {
      content = invalid;
      assert.equal(serviceBasePath(), "");
      assert.equal(servicePath("/_admin/session"), "/_admin/session");
    }
  } finally {
    if (prior) Object.defineProperty(globalThis, "document", prior);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
