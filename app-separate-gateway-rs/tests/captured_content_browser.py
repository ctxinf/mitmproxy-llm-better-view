"""Prove that captured Markdown/HTML and image URLs cannot load resources.

Use compiled web/dist (no CSP in this harness) so the client-side fix itself
must prevent requests, even to the gateway's own origin. All data is synthetic.
"""
import base64
import json
import os
import uuid
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway-capture-security.test"
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5OwAAAAASUVORK5CYII="
SVG = base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg"><image href="/unsafe-svg.png"/></svg>').decode()
MARKDOWN = """# Captured markdown fixture

**Formatting survives**

![architecture](architecture.png)

![absolute](/unsafe-local.png)

![external](https://capture-fixture.invalid/unsafe.png)

![protocol relative](//capture-fixture.invalid/unsafe-relative.png)

![by reference][pic]

[pic]: /unsafe-reference.png

[local link](/unsafe-navigation)

[external link](https://capture-fixture.invalid/unsafe-navigation)

<https://capture-fixture.invalid/unsafe-autolink>

https://capture-fixture.invalid/unsafe-bare

<img src="/unsafe-html.png" onerror="window.capturedContentExecuted=true">

<picture><source srcset="/unsafe-srcset.png"><img src="/unsafe-picture.png"></picture>

<iframe src="/unsafe-iframe"></iframe>

<svg><use href="/unsafe-svg-ref"/></svg>

<style>@import url('/unsafe-style.css');</style>

<div style="background:url('/unsafe-background.png')">Style</div>

<form action="/unsafe-form"><input name="data" value="fixture"></form>

<custom-tag src="/unsafe-custom"><img src="/unsafe-nested.png"></custom-tag>

[not executable](javascript:window.capturedContentExecuted=true)
"""
URLS = ["architecture.png", "/unsafe-image", "https://capture-fixture.invalid/unsafe-image.png",
        "//capture-fixture.invalid/unsafe-image.png", "data:image/svg+xml;base64," + SVG,
        "data:image/png;base64," + SVG, "data:image/png;base64," + PNG]

def responses_parts():
    return [{"type": "input_text", "text": MARKDOWN}] + [
        {"type": "input_image", "image_url": url} for url in URLS
    ]

FIXTURES = {
    "openai-response": ("/v1/responses", {"model": "fixture", "input": [
        {"type": "message", "role": "user", "content": responses_parts()}]},
        {"id": "resp_security", "object": "response", "model": "fixture", "output": [
            {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": MARKDOWN}]}]}),
    "openai": ("/v1/chat/completions", {"model": "fixture", "messages": [
        {"role": "user", "content": [{"type": "text", "text": MARKDOWN}] + [
            {"type": "image_url", "image_url": {"url": url}} for url in URLS]}]},
        {"id":"chat_security","object":"chat.completion","model":"fixture","choices":[
            {"index":0,"message":{"role":"assistant","content":MARKDOWN},"finish_reason":"stop"}]}),
    "claude": ("/v1/messages", {"model":"fixture","max_tokens":100,"messages":[{"role":"user","content":[
        {"type":"text","text":MARKDOWN},
        {"type":"image","source":{"type":"base64","media_type":"image/svg+xml","data":SVG}},
        {"type":"image","source":{"type":"base64","media_type":"image/png","data":PNG}},
    ]}]}, {"id":"msg_security","type":"message","role":"assistant","model":"fixture",
           "content":[{"type":"text","text":MARKDOWN}]}),
    "gemini": ("/v1beta/models/fixture:generateContent", {"contents":[{"role":"user","parts":[
        {"text":MARKDOWN}, {"inlineData":{"mimeType":"image/svg+xml","data":SVG}},
        {"inlineData":{"mimeType":"image/png","data":PNG}}
    ]}]}, {"candidates":[{"content":{"role":"model","parts":[{"text":MARKDOWN}]}}]}),
}
FLOWS = {}
for standard, (path, req, res) in FIXTURES.items():
    FLOWS[standard] = dict(
        id=str(uuid.uuid4()), host="example.test", route="fixture", path=path, method="POST",
        standard=standard, model="fixture", state="complete", started=5, finished=10, status=200,
        request_body=json.dumps(req), response_body=json.dumps(res), request_headers=[], response_headers=[],
        content_type="application/json", key_id="", key_mask="", session="", session_source="",
        req_bytes=1000, res_bytes=1000, req_truncated=False, res_truncated=False, error=None,
    )

def run():
    attempted = []
    def serve(route):
        url = urlparse(route.request.url)
        path = url.path
        if url.netloc != urlparse(ORIGIN).netloc or "unsafe" in path or path.endswith("architecture.png"):
            attempted.append(route.request.url)
            return route.fulfill(status=404, body="blocked test request")
        if path.startswith("/_admin/"):
            key = path.removeprefix("/_admin/")
            responses = {
                "flows": {"items": list(FLOWS.values()), "total": len(FLOWS)},
                "routes": [dict(name="fixture", upstream="https://example.test", enabled=True)],
                "settings": dict(proxy_prefix="/proxy", gap_minutes=30, auth_enabled=False,
                                 capture_bytes=100, max_request_bytes=100),
                "facets": dict(standards=[], hosts=[], models=[], keys=[]),
                "session": dict(authenticated=True, auth_enabled=False), "host-icons": {},
                **{f'flows/{flow["id"]}': flow for flow in FLOWS.values()},
            }
            return route.fulfill(status=200 if key in responses else 404,
                                 json=responses.get(key, {"error": "not found"}))
        file = DIST / path.lstrip("/")
        route.fulfill(path=file if file.is_file() else DIST / "index.html")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport=dict(width=1280, height=900))
        page.route("**/*", serve)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        for standard, flow in FLOWS.items():
            for direction in ("request", "response"):
                page.goto(f"{ORIGIN}/flows/{flow['id']}/{direction}")
                prose = page.locator(".llm-prose").filter(has=page.get_by_role("heading", name="Captured markdown fixture"))
                expect(prose).to_be_visible()
                expect(prose.locator("strong")).to_have_text("Formatting survives")
                expect(prose).to_contain_text("architecture.png")
                assert not prose.locator("a, img, iframe, svg, form, picture, source, link, style, script, object, embed").count()
                link = prose.get_by_text("local link", exact=False).first
                before = page.url
                link.click()
                assert page.url == before
                if direction == "request":
                    img = page.locator(".llm-image-block__img")
                    expect(img).to_have_count(1)
                    assert img.evaluate("el => el.src.startsWith('data:image/png;base64,') && el.complete && el.naturalWidth > 0")
                    expect(page.locator(".llm-image-block--blocked")).to_have_count(6 if standard.startswith("openai") else 1)
                # Let image and prefetch requests (if any) reach the network.
                page.wait_for_timeout(150)
                assert not attempted, (standard, direction, attempted)
                assert not page.evaluate("Boolean(window.capturedContentExecuted)")
                print(f"PASS {standard} {direction}: no captured-content HTTP requests", flush=True)
        assert not errors, errors
        browser.close()

if __name__ == "__main__":
    run()
