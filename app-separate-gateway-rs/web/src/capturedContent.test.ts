import { test } from "node:test";
import assert from "node:assert/strict";
import { Marked } from "marked";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { configureCapturedMarkdown } from "@/utils/format/capturedMarkdown";
import { capturedRasterSrc } from "@/utils/format/capturedImage";
import { ImageBlock } from "./components/llm/shared/ImageBlock";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5OwAAAAASUVORK5CYII=";

test("captured markdown authors cannot create network requests or navigable links", () => {
  const renderer = configureCapturedMarkdown(new Marked());
  const text = [
    "# Heading",
    "**bold** and [local](/_admin/flows) and [remote](https://example.invalid/path)",
    "![relative](architecture.png)",
    "![absolute](https://example.invalid/track.png)",
    "![scheme-relative](//example.invalid/a.png)",
    "![reference][ref]",
    "[ref]: /probe",
    "<https://example.invalid/autolink>",
    "https://example.invalid/gfm",
    "<img src='/probe' onerror='alert(1)'>",
    "<iframe src='/probe'></iframe>",
    '<svg><use href="/probe"/></svg>',
    '<custom href="/probe"><img src="/probe"></custom>',
    "![data](" + PNG + ")",
    "[script](javascript:alert(1))",
  ].join("\n\n");
  const result = renderer.parse(text, { async: false });
  assert.match(result, /<h1>Heading<\/h1>/);
  assert.match(result, /<strong>bold<\/strong>/);
  assert.match(result, /architecture\.png/);
  assert.match(result, /https:\/\/example\.invalid\/path/);
  assert.match(result, /&lt;img/);
  assert.doesNotMatch(result, /<(?:a|img|iframe|script|svg|use|style|form|object|embed|link)\b/i);
  // No actual active URL-bearing attribute in a generated tag.
  assert.doesNotMatch(result, /<[^>]*\s(?:href|src|srcset|action|onerror)\s*=/i);
});

test("only captured raster data URLs with matching magic bytes can become image sources", () => {
  assert.equal(capturedRasterSrc(PNG), PNG);
  for (const url of [
    "architecture.png", "/_admin/flows", "//example.invalid/image", "https://example.invalid/track",
    "blob:http://localhost/000", "file:///tmp/image", "javascript:alert(1)",
    "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    "data:image/png;base64," + btoa("<svg/>"),
    "data:image/jpeg;base64," + PNG.split(",")[1],
    "data:image/png;base64,fake",
  ]) {
    assert.equal(capturedRasterSrc(url), undefined, url);
    const html = renderToStaticMarkup(createElement(ImageBlock, { url }));
    assert.match(html, /Image preview blocked/);
    assert.doesNotMatch(html, /<(?:img|a)\b|<link\b/i);
  }
  assert.match(renderToStaticMarkup(createElement(ImageBlock, { url: PNG })), /<img[^>]*src="data:image\/png;base64,/);
});
