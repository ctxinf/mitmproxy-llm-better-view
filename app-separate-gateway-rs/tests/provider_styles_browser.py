"""Verify original provider header tints and Claude thinking against the built UI.

Run after web build with Python Playwright and Chromium (CHROMIUM_PATH optional).
All captured flows are deterministic, synthetic fixtures.
"""
import json
import os
import uuid
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway.test"
OPAQUE = "synthetic-redacted-opaque-data"

# Dashboard.vue and CollapsibleSection.vue: preserve subject colors with 20%/30% mix.
PALETTE = {
    "claude": "#d97757",
    "gemini": "#3185fe",
    "openai": "#08080866",
    "openai-response": "#21212166",
}
REQUESTS = {
    "claude": ("/v1/messages", {
        "model": "claude-demo", "max_tokens": 100,
        "messages": [{"role": "assistant", "content": [
            {"type": "thinking", "thinking": "Visible request thinking"},
            {"type": "redacted_thinking", "data": OPAQUE},
            {"type": "text", "text": "Visible answer"},
        ]}],
        "tools": [{"name": "demo", "description": "Demo tool", "input_schema": {"type": "object"}}],
    }),
    "gemini": ("/v1beta/models/gemini-demo:generateContent", {
        "contents": [{"role": "user", "parts": [{"text": "Demo request"}]}],
        "tools": [{"functionDeclarations": [{"name": "demo", "parameters": {"type": "object"}}]}],
    }),
    "openai": ("/v1/chat/completions", {
        "model": "openai-demo", "messages": [{"role": "user", "content": "Demo request"}],
        "tools": [{"type": "function", "function": {"name": "demo", "parameters": {"type": "object"}}}],
    }),
    "openai-response": ("/v1/responses", {
        "model": "openai-demo", "input": "Demo request",
        "tools": [{"type": "function", "name": "demo", "parameters": {"type": "object"}}],
    }),
}
RESPONSES = {
    "claude": {
        "id": "msg_demo", "type": "message", "role": "assistant", "model": "claude-demo",
        "content": [
            {"type": "thinking", "thinking": "Visible response thinking"},
            {"type": "redacted_thinking", "data": OPAQUE},
            {"type": "text", "text": "Visible answer"},
        ], "stop_reason": "end_turn", "usage": {"input_tokens": 8, "output_tokens": 10},
    },
    "gemini": {"candidates": [{"content": {"role": "model", "parts": [{"text": "Demo response"}]}, "finishReason": "STOP"}]},
    "openai": {"id": "ch_demo", "model": "openai-demo", "choices": [{"index": 0, "message": {
        "role": "assistant", "content": "Demo response", "reasoning": "OpenAI reasoning comparator",
    }, "finish_reason": "stop"}]},
    "openai-response": {"id": "resp_demo", "object": "response", "status": "completed", "model": "openai-demo", "output": []},
}
FLOWS = {}
for standard, (path, body) in REQUESTS.items():
    fid = str(uuid.uuid4())
    FLOWS[standard] = dict(
        id=fid, route="demo", host="localhost", method="POST", path=path, standard=standard,
        model=body.get("model", "gemini-demo"), key_id="", key_mask="", session="", session_source="",
        started=5, finished=10, status=200, state="complete", content_type="application/json",
        request_body=json.dumps(body), response_body=json.dumps(RESPONSES[standard]),
        req_bytes=100, res_bytes=100, req_truncated=False, res_truncated=False,
        request_headers=[], response_headers=[], error=None,
    )


def serve(route):
    path = urlparse(route.request.url).path
    if path.startswith("/_admin/"):
        key = path.removeprefix("/_admin/")
        responses = {
            "session": {"authenticated": True, "auth_enabled": False},
            "settings": {"proxy_prefix": "/proxy", "gap_minutes": 30, "auth_enabled": False,
                         "capture_bytes": 1024, "max_request_bytes": 1024},
            "routes": [{"name": "demo", "upstream": "http://localhost", "enabled": True}],
            "flows": {"items": list(FLOWS.values()), "total": len(FLOWS)},
            "count": {"total": len(FLOWS)},
            "facets": {"standards": [[standard, 1] for standard in FLOWS], "hosts": [], "models": [], "keys": []},
            **{f'flows/{flow["id"]}': flow for flow in FLOWS.values()},
        }
        return route.fulfill(status=200 if key in responses else 404, json=responses.get(key, {"error": "not found"}))
    file = DIST / path.lstrip("/")
    route.fulfill(path=file if file.is_file() else DIST / "index.html")


def expected_color(page, color, percent):
    # Obtain the browser's canonical serialization of the original CSS expression.
    return page.evaluate("""([color, percent]) => {
        const probe = document.createElement('div');
        probe.style.backgroundColor = `color-mix(in srgb, ${color} ${percent}%, transparent)`;
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
    }""", [color, percent])


def check_tints(page, standard):
    headers = page.locator(".llm-section__head")
    expect(headers.first).to_be_visible()
    page.mouse.move(1, 1)
    color = expected_color(page, PALETTE[standard], 20)
    assert all(actual == color for actual in headers.evaluate_all(
        "(nodes) => nodes.map(node => getComputedStyle(node).backgroundColor)"
    )), (standard, color, headers.evaluate_all(
        "(nodes) => nodes.map(node => getComputedStyle(node).backgroundColor)"
    ))
    headers.first.hover()
    expect(headers.first).to_have_css("background-color", expected_color(page, PALETTE[standard], 30))
    page.mouse.move(1, 1)


def check_thinking(page, response):
    thinking = page.locator("details.llm-reasoning-details").filter(has=page.locator("summary", has_text="thinking")).filter(has_not=page.locator("summary", has_text="redacted"))
    expect(thinking).to_have_count(1)
    assert thinking.evaluate("(el) => el.open") == response
    if not response:
        thinking.locator("summary").click()
    body = thinking.locator(".llm-reasoning-details__body")
    expect(body).to_be_visible()
    expect(body).to_contain_text("Visible response thinking" if response else "Visible request thinking")
    expect(body).to_have_css("border-left-width", "3px")
    expect(body).to_have_css("border-left-color", "rgb(139, 92, 246)")
    for side in ["top", "right", "bottom"]:
        expect(body).to_have_css(f"border-{side}-width", "0px")
    expect(body).to_have_css("font-style", "italic")
    expect(body.locator(".llm-format-tabs")).to_have_count(0)
    thinking.locator("summary").click()
    expect(body).not_to_be_visible()
    redacted = page.locator("details.llm-reasoning-details").filter(has=page.locator("summary", has_text="redacted thinking"))
    expect(redacted).to_have_count(1)
    redacted.locator("summary").click()
    expect(redacted).to_contain_text("Thinking content is redacted by the provider.")
    assert OPAQUE not in redacted.inner_text()


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH"),
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        page = browser.new_page(color_scheme="light")
        page.route("**/*", serve)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        for theme in ["light", "dark"]:
            page.emulate_media(color_scheme=theme)
            for standard, flow in FLOWS.items():
                for direction in ["request", "response"]:
                    page.goto(f'{ORIGIN}/flows/{flow["id"]}/{direction}')
                    expect(page.locator("html")).to_have_attribute("data-theme", theme)
                    check_tints(page, standard)
                    if standard == "claude":
                        check_thinking(page, direction == "response")

        assert not errors, errors
        browser.close()
    print("PASS original provider section tints/hover for request & response in both themes; Claude thinking and redacted disclosure style and defaults")


if __name__ == "__main__":
    run()
