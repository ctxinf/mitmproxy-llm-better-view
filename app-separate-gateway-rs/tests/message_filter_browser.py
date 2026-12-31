"""Exercise the actual compiled message sections and their frontend-only type filter."""
import json
import os
import uuid
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway-message-filter.test"

ROLES = ["user", "assistant", "user", "assistant", "user"]
RESPONSE_ITEMS = [
    {"role": "user", "content": "Question one"},
    {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "Answer"}]},
    {"type": "function_call", "call_id": "call_fixture", "name": "test", "arguments": "{}"},
    {"type": "function_call_output", "call_id": "call_fixture", "output": "Tool result"},
    {"type": "reasoning", "id": "rs_fixture", "summary": [{"type": "summary_text", "text": "Reasoning"}]},
    {"role": "user", "content": "Question two"},
]
FIXTURES = {
    "openai-response": ("/v1/responses", {"model": "fixture", "input": RESPONSE_ITEMS}),
    "openai": ("/v1/chat/completions", {"model": "fixture", "messages": [
        {"role": role, "content": f"Chat {i}"} for i, role in enumerate(ROLES)
    ]}),
    "claude": ("/v1/messages", {"model": "fixture", "max_tokens": 32, "system": "System prompt", "messages": [
        {"role": role, "content": f"Claude {i}"} for i, role in enumerate(ROLES)
    ]}),
    "gemini": ("/v1beta/models/fixture:generateContent", {"contents": [
        {"role": "model" if role == "assistant" else role, "parts": [{"text": f"Gemini {i}"}]}
        for i, role in enumerate(ROLES)
    ]}),
}
FLOWS = {}
for standard, (path, body) in FIXTURES.items():
    response = ({"id": "resp_fixture", "object": "response", "model": "fixture", "output": RESPONSE_ITEMS[1:5]}
                if standard == "openai-response" else {})
    FLOWS[standard] = dict(
        id=str(uuid.uuid4()), route="sample", host="example.test", path=path, method="POST",
        standard=standard, status=200, state="complete", started=5, finished=10,
        content_type="application/json", request_body=json.dumps(body), response_body=json.dumps(response),
        request_headers=[], response_headers=[], model="fixture", key_id="", key_mask="",
        session="", session_source="", req_bytes=200, res_bytes=200, error=None,
    )


def serve(route):
    path = urlparse(route.request.url).path
    if path.startswith("/_admin/"):
        key = path.removeprefix("/_admin/")
        responses = {
            "flows": {"items": list(FLOWS.values()), "total": len(FLOWS)},
            "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
            "settings": dict(proxy_prefix="/proxy", gap_minutes=30, auth_enabled=False,
                             capture_bytes=100, max_request_bytes=100),
            "facets": dict(standards=[], hosts=[], models=[], keys=[]),
            "session": dict(authenticated=True, auth_enabled=False),
            "host-icons": {},
            **{f'flows/{flow["id"]}': flow for flow in FLOWS.values()},
        }
        return route.fulfill(status=200 if key in responses else 404,
                             json=responses.get(key, {"error": "not found"}))
    file = DIST / path.lstrip("/")
    route.fulfill(path=file if file.is_file() else DIST / "index.html")


def exercise(page, standard, direction, section_title, types, hide_label, expected_indices):
    flow = FLOWS[standard]
    page.goto(f"{ORIGIN}/flows/{flow['id']}/{direction}")
    section = page.locator(f'.llm-section[data-nav-section="{section_title}"]')
    items = section.locator("[data-nav-msg]")
    total = sum(types.values())
    expect(items).to_have_count(total)
    header = section.locator(".llm-section__head")
    eye = header.get_by_role("button", name="Filter message types")
    count = header.locator(".cf-count")
    expect(count).to_have_text(str(total))
    assert not eye.evaluate("el => el.classList.contains('is-active')")
    header.get_by_role("button", name="Collapse all", exact=True).click()
    expect(items.locator(".llm-msg__body")).to_have_count(0)
    header.get_by_role("button", name="Expand all", exact=True).click()
    expect(items.locator(".llm-msg__body")).to_have_count(total)
    eye.click()
    dialog = page.get_by_role("dialog", name=f"{section_title} · Filter message types")
    expect(dialog).to_be_visible()
    cards = dialog.locator(".llm-message-filter__card")
    expect(cards).to_have_count(len(types))
    for label, n in types.items():
        button = dialog.get_by_role("button", name=f"{label} [{n}]", exact=True)
        expect(button).to_have_attribute("aria-pressed", "true")
    hidden = dialog.get_by_role("button", name=f"{hide_label} [{types[hide_label]}]", exact=True)
    hidden.click()
    expect(hidden).to_have_attribute("aria-pressed", "false")
    expect(hidden).to_have_class("llm-message-filter__card is-off")
    expect(count).to_have_text(f"{total-types[hide_label]}/{total}")
    expect(items).to_have_count(len(expected_indices))
    assert items.evaluate_all("nodes => nodes.map(el => el.dataset.navMsg)") == expected_indices
    assert eye.evaluate("el => el.classList.contains('is-active')")
    bounds = dialog.bounding_box()
    assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= page.viewport_size["width"]
    if directory := os.getenv("MESSAGE_FILTER_SCREENSHOT_DIR"):
        page.screenshot(path=str(Path(directory)/f"{standard}-{direction}-{page.viewport_size['width']}.png"))
    # Hide all, keep stable counts and permit recovery without reopening a section.
    for card in cards.all():
        if card.get_attribute("aria-pressed") == "true":
            card.click()
    expect(items).to_have_count(0)
    expect(section.get_by_text("All message types are hidden.")).to_be_visible()
    expect(count).to_have_text(f"0/{total}")
    dialog.get_by_role("button", name="Show all").click()
    expect(items).to_have_count(total)
    expect(count).to_have_text(str(total))
    assert not eye.evaluate("el => el.classList.contains('is-active')")
    hidden.click()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(items).to_have_count(len(expected_indices))
    # Filtered IDs are the only ones in quick jump (if multiple remain).
    if len(expected_indices) > 1:
        nav = page.locator(".cf-float-nav__item")
        expect(nav).to_have_count(len(expected_indices))
        assert nav.all_text_contents() == ["#" + i for i in expected_indices]
    # Closing and reloading in the current browser session does not reset
    # choices (including inspector remounts during live updates).
    page.reload()
    expect(items).to_have_count(len(expected_indices))
    assert eye.evaluate("el => el.classList.contains('is-active')")
    eye.click()
    expect(dialog).to_be_visible()
    expect(hidden).to_have_attribute("aria-pressed", "false")
    hidden.click()
    dialog.get_by_role("button", name="Close message filter").click()
    expect(items).to_have_count(total)
    assert not eye.evaluate("el => el.classList.contains('is-active')")
    print(f"PASS {standard} {direction} {page.viewport_size['width']}px", flush=True)


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        for width, theme in ((1280, "light"), (390, "dark")):
            page = browser.new_page(viewport=dict(width=width, height=800), color_scheme=theme)
            page.route("**/*", serve)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            exercise(page, "openai-response", "request", "Input",
                     {"USER": 2, "ASSISTANT": 1, "FUNCTION_CALL": 1, "FUNCTION_CALL_OUTPUT": 1, "REASONING": 1},
                     "FUNCTION_CALL", ["1", "2", "4", "5", "6"])
            exercise(page, "openai-response", "response", "Output",
                     {"ASSISTANT": 1, "FUNCTION_CALL": 1, "FUNCTION_CALL_OUTPUT": 1, "REASONING": 1},
                     "REASONING", ["1", "2", "3"])
            for provider, title, assistant in (("openai", "Messages", "ASSISTANT"),
                                              ("claude", "Messages", "ASSISTANT"),
                                              ("gemini", "Contents", "MODEL")):
                exercise(page, provider, "request", title, {"USER": 3, assistant: 2},
                         "USER", ["2", "4"])
            assert not errors, errors
            page.close()
        browser.close()


if __name__ == "__main__":
    run()
