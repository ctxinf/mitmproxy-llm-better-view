import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CLIENT_ICON_CATALOG, clientIcon } from "./clientIcons";
import { ClientBadge, parseClientName } from "./components/ClientBadge";

test("every known client maps to an embedded, labeled brand SVG", () => {
  for (const [id, label] of CLIENT_ICON_CATALOG) {
    const icon = clientIcon(id)!;
    assert.equal(icon.label, label);
    const svg = readFileSync(new URL(`../public${icon.src}`, import.meta.url), "utf8");
    assert.match(svg, /<svg\b/);
    const html = renderToStaticMarkup(createElement(ClientBadge, {client: id}));
    assert.match(html, /class="cf-client-icon"/);
    assert.ok(html.includes(`src="${icon.src}"`));
    assert.ok(html.includes(`aria-label="${label}"`));
    assert.doesNotMatch(html, /class="cf-client-badge"/);
  }
});

test("unknown client and generic SDKs keep the original text badge", () => {
  for (const name of ["some-agent", "OpenAI/Python 1", "axios", "Mozilla", "constructor", "__proto__"]) {
    assert.equal(clientIcon(name), undefined);
    const html = renderToStaticMarkup(createElement(ClientBadge, {client: name}));
    assert.match(html, /class="cf-client-badge"/);
    assert.doesNotMatch(html, /class="cf-client-icon"/);
  }
  assert.equal(parseClientName("custom/1.0 (Linux)"), "custom");
  assert.equal(renderToStaticMarkup(createElement(ClientBadge, {client: " "})), "");
});
