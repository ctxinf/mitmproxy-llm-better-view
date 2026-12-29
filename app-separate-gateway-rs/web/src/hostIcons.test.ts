import test from "node:test";
import assert from "node:assert/strict";
import { HOST_ICON_CATALOG } from "./hostIconCatalog";
import { configuredHosts, hostIconSrc, iconForHost, normalizeHost, readUploadedIcon, routeHostname } from "./hostIcons";
import { extractSummary } from "./components/FlowInspector";

test("host icon union preserves obsolete saved hosts, dedupes route host and ignores ports/path", () => {
  const icons = { "old.example": { kind: "builtin" as const, id: "openai" } };
  assert.deepEqual(configuredHosts(icons, [
    { upstream: "https://API.Example:443/v1" },
    { upstream: "http://api.example:9090/foo" },
    { upstream: "https://extra.example./v1" },
    { upstream: "http://[::1]:8080/" },
  ]), ["[::1]", "api.example", "extra.example", "old.example"].sort((a,b)=>a.localeCompare(b)));
  assert.equal(routeHostname("https://api.example:9000/base"), "api.example");
  assert.equal(normalizeHost("[::1]:8080"), "[::1]");
  assert.equal(iconForHost(icons, "OLD.EXAMPLE:9090"), icons["old.example"]);
  assert.equal(iconForHost(icons, "other.example"), undefined);
});

test("icon URLs only permit known local catalog and supported data MIME", () => {
  assert.equal(HOST_ICON_CATALOG.length, 23);
  assert.equal(hostIconSrc({kind:"builtin",id:"deepseek"}), "/icons/host-icons/deepseek.svg");
  assert.equal(hostIconSrc({kind:"builtin",id:"../../bad"}), undefined);
  assert.equal(hostIconSrc({kind:"upload",mime:"text/html",data:"YmFk"}), undefined);
  assert.equal(hostIconSrc({kind:"upload",mime:"image/svg+xml",data:"YmFk"}), "data:image/svg+xml;base64,YmFk");
  assert.equal(hostIconSrc({kind:"upload",mime:"image/png",data:"a".repeat(44000)}), undefined);
});

test("upload preflight enforces 32 KiB byte limit", async () => {
  const atLimit = await readUploadedIcon(new File([new Uint8Array(32768)], "test.png", {type:"image/png"}));
  assert.equal(atLimit.kind, "upload");
  await assert.rejects(readUploadedIcon(new File([new Uint8Array(32769)], "test.png", {type:"image/png"})));
  await assert.rejects(readUploadedIcon(new File(["<html>"], "test.html", {type:"text/html"})));
});

test("Responses inspector summary yields consistent label/value pairs, including wrapped SSE metadata", () => {
  const result = extractSummary("openai-response", {model:"fixture",input:Array(11).fill({}),tools:Array(6).fill({}),stream:true}, {
    response:{output:[{},{}],usage:{total_tokens:3762},status:"completed"},meta:{event_count:79}
  },0,"");
  assert.equal(result.model,"fixture");
  assert.deepEqual(result.reqParts,[{id:"inputs",label:"Inputs",value:11},{id:"tools",label:"Tools",value:6},{id:"stream",label:"Stream",value:"true"}]);
  assert.deepEqual(result.resParts,[{id:"outputs",label:"Outputs",value:2},{id:"tokens",label:"Tokens",value:(3762).toLocaleString()},{id:"status",label:"Status",value:"completed"},{id:"sse_events",label:"SSE events",value:79}]);
});
