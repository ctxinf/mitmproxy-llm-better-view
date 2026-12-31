"""Check long message indices and time/session group headers in the compiled UI."""
import json
import os
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway-long-messages.test"
FLOW_ID = "64f0741b-79ab-4600-873d-745d59059a95"
COUNT = 123
STARTED = int(time.time() * 1000) - 60000
FLOW = dict(
    id=FLOW_ID, host="example.test", path="/v1/responses", method="POST",
    started=STARTED, finished=STARTED + 10, route="sample",
    standard="openai-response", status=200, state="complete",
    content_type="application/json", model="fixture", key_id="", key_mask="",
    session="session-a-1234", session_source="previous_response_id", req_bytes=200, res_bytes=200,
    req_truncated=False, res_truncated=False, error=None, message_count=COUNT,
    client="codex",
)
ROWS = [FLOW, {**FLOW, "id": "second", "session_source": "affinity:prompt_cache_key", "started": FLOW["started"] - 1000},
        {**FLOW, "id": "third", "session": "session-b-1234", "session_source": "x-session-id", "started": FLOW["started"] - 7200000}]
DETAIL = {
    **FLOW, "request_headers": [], "response_headers": [],
    "request_body": json.dumps({"model": "fixture", "input": [
        {"type": "message", "role": "user", "content": [{"type": "input_text", "text": f"Request {i}\n" + "Sample text\n" * 8}]}
        for i in range(COUNT)]}),
    "response_body": json.dumps({"id": "resp_fixture", "model": "fixture", "object": "response", "output": [
        {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": f"Response {i}\n" + "Sample text\n" * 8}]}
        for i in range(COUNT)]}),
}


def serve(route):
    path = urlparse(route.request.url).path
    if path.startswith("/_admin/"):
        key = path.removeprefix("/_admin/")
        responses = {
            "flows": dict(items=ROWS, total=len(ROWS)),
            f"flows/{FLOW_ID}": DETAIL,
            "session": dict(authenticated=True, auth_enabled=False),
            "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
            "settings": dict(proxy_prefix="/proxy", gap_minutes=30, auth_enabled=False,
                             capture_bytes=100, max_request_bytes=100),
            "facets": dict(standards=[], hosts=[], models=[], keys=[]),
            "host-icons": {},
        }
        return route.fulfill(status=200 if key in responses else 404,
                             json=responses.get(key, {"error": "not found"}))
    file = DIST / path.lstrip("/")
    route.fulfill(path=file if file.is_file() else DIST / "index.html")


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        for width, height, theme in ((1280, 1000, "light"), (390, 800, "dark"), (1280, 480, "dark")):
            page = browser.new_page(viewport=dict(width=width, height=height), color_scheme=theme)
            page.route("**/*", serve)
            page.goto(f"{ORIGIN}/flows/{FLOW_ID}/request")
            for mode, selector in (("time", ".cf-group-row"), ("session", ".cf-session-row")):
                page.evaluate("(mode) => localStorage.setItem('llmv:v2:groupMode', JSON.stringify(mode))", mode)
                page.reload()
                header = page.locator(selector).first
                toggle = header.locator(".cf-group-toggle")
                expect(page.locator(selector)).to_have_count(2)
                expect(page.locator(".cf-flow-row")).to_have_count(3)
                expect(toggle).to_have_attribute("aria-expanded", "true")
                if mode == "session":
                    label = toggle.locator(".cf-session-row__title")
                    expect(label).to_have_text("Session (inferred) · session-")
                    expect(label).to_have_attribute("title", "Grouping source: previous_response_id, prompt_cache_key\nShared affinity or cache keys can span different conversations.")
                    expect(page.locator(selector).nth(1).locator(".cf-session-row__title")).to_have_attribute("title", "Grouping source: x-session-id")
                icon = toggle.locator("svg")
                expect(icon).to_be_visible()
                assert icon.evaluate("el => getComputedStyle(el).transform") != "none"
                assert header.evaluate("""el => {
                    const row = document.querySelector('.cf-flow-row');
                    return getComputedStyle(el).backgroundColor !== getComputedStyle(row).backgroundColor;
                }""")
                toggle.click()
                expect(toggle).to_have_attribute("aria-expanded", "false")
                expect(page.locator(".cf-flow-row")).to_have_count(1)
                assert icon.evaluate("el => el.classList.contains('is-collapsed')")
                header.locator(".cf-group-sort-btn").click()
                expect(toggle).to_have_attribute("aria-expanded", "false")
                toggle.focus()
                page.keyboard.press("Enter")
                expect(toggle).to_have_attribute("aria-expanded", "true")
                expect(page.locator(".cf-flow-row")).to_have_count(3)
                if directory := os.getenv("GROUP_NAV_SCREENSHOT_DIR"):
                    page.locator(".cf-list-pane").screenshot(path=str(Path(directory)/f"groups-{mode}-{width}-{height}.png"))

            for direction in ("request", "response"):
                page.goto(f"{ORIGIN}/flows/{FLOW_ID}/{direction}")
                nav = page.get_by_role("navigation", name="Message quick jump")
                messages = page.locator("[data-nav-msg]")
                expect(messages).to_have_count(COUNT)
                messages.nth(6).evaluate("el => el.scrollIntoView({block:'start'})")
                expect(nav).to_be_visible()
                indices = nav.locator(".cf-float-nav__item")
                expect(indices).to_have_count(COUNT)
                scroller = nav.locator(".cf-float-nav__list")
                result = nav.evaluate("""el => {
                    const r = el.getBoundingClientRect();
                    const list = el.querySelector('.cf-float-nav__list');
                    const items = [...list.children].filter(b => {
                        const rect = b.getBoundingClientRect(), l = list.getBoundingClientRect();
                        return rect.top >= l.top && rect.bottom <= l.bottom;
                    });
                    const gutter = el.closest('.cf-inspector-gutter');
                    const bottom = gutter.querySelector('.cf-inspector-gutter__bottom').getBoundingClientRect();
                    return {top:r.top,bottom:r.bottom,height:r.height,visible:items.length,
                            overlap:bottom.height>0 && r.bottom>bottom.top,
                            within:gutter.getBoundingClientRect().right<=innerWidth};
                }""")
                assert result["top"] >= -1 and result["bottom"] <= height + 1, result
                assert not result["overlap"] and result["within"], result
                assert result["visible"] >= (25 if height >= 800 else 8), result
                # Scroll the index itself, without scrolling the inspected content.
                stage = page.locator(".cf-visual-stage")
                before = stage.evaluate("el => [el.scrollTop, window.scrollY]")
                scroller.evaluate("el => el.scrollTop = el.scrollHeight")
                expect(indices.last).to_be_in_viewport()
                assert stage.evaluate("el => [el.scrollTop, window.scrollY]") == before
                target = messages.nth(110)
                label = "#" + target.get_attribute("data-nav-msg")
                nav.get_by_role("button", name=label, exact=True).click()
                expect(nav.get_by_role("button", name=label, exact=True)).to_have_attribute("aria-current", "true", timeout=10000)
                assert nav.get_by_role("button", name=label, exact=True).evaluate("""el => {
                    const r=el.getBoundingClientRect(), l=el.parentElement.getBoundingClientRect();
                    return r.top>=l.top-1 && r.bottom<=l.bottom+1;
                }""")
                if directory := os.getenv("GROUP_NAV_SCREENSHOT_DIR"):
                    page.screenshot(path=str(Path(directory)/f"nav-{direction}-{width}-{height}.png"))
                print(f"PASS {width}x{height} {theme} {direction}: {result}", flush=True)
            page.close()
        browser.close()


if __name__ == "__main__":
    run()
