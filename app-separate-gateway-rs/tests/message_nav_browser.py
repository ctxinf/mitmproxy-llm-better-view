"""Regression for overlap between message navigation and SmartViewer actions.

Build web/dist first; alternatively set GATEWAY_UI_DEV_URL to a running Vite
dev server. Uses mock API data, Chromium and Python Playwright.
"""
import json
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
DEV = os.getenv("GATEWAY_UI_DEV_URL")
ORIGIN = DEV or "http://127.0.0.1:42002"
FLOW_ID = "64f0741b-79ab-4600-873d-745d59059a95"


def run():
    long_text = "\n".join("text " + str(i) + " " + "abcdefghijklmnopqrstuvwxyz " * 12 for i in range(90))
    req = {"model": "fixture", "input": [
        {"type": "message", "role": "user", "content": [{"type": "input_text", "text": long_text}]}
        for _ in range(12)
    ]}
    response_text = "response " + long_text
    res = {"id": "resp_fixture", "object": "response", "model": "fixture", "output": [
        {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": response_text}]}
        for _ in range(12)
    ]}
    flow = dict(
        id=FLOW_ID, host="example.test", path="/v1/responses", method="POST", started=5,
        finished=10, route="sample", standard="openai-response", status=200, state="complete",
        content_type="application/json", request_body=json.dumps(req), response_body=json.dumps(res),
        request_headers=[], response_headers=[], model="fixture", key_id="", key_mask="",
        session="", session_source="", req_bytes=2, res_bytes=5, error=None,
    )

    def serve(route):
        path = urlparse(route.request.url).path
        if path.startswith("/_admin/"):
            key = path.removeprefix("/_admin/")
            responses = {
                "flows": {"items": [flow], "total": 1},
                "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
                "settings": dict(proxy_prefix="/proxy", gap_minutes=1, auth_enabled=False,
                                 capture_bytes=100, max_request_bytes=100),
                "facets": dict(standards=[["openai-response", 1]], hosts=[], models=[], keys=[]),
                "session": dict(authenticated=True, auth_enabled=False),
                f"flows/{FLOW_ID}": flow,
            }
            return route.fulfill(status=200 if key in responses else 404,
                                 json=responses.get(key, {"error": "not found"}))
        if DEV:
            return route.continue_()
        file = DIST / path.lstrip("/")
        route.fulfill(path=file if file.is_file() else DIST / "index.html")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                             args=["--disable-dev-shm-usage", "--no-sandbox"])
        for width in (1280, 390):
            page = browser.new_page(viewport={"width": width, "height": 800}, permissions=["clipboard-read", "clipboard-write"])
            page.route("**/*", serve)
            for direction in ("request", "response"):
                page.goto(f"{ORIGIN}/flows/{FLOW_ID}/{direction}")
                nav = page.get_by_role("navigation", name="Message quick jump")
                box = page.locator(".llm-msg .llm-smart-viewer__body").nth(2)
                box.evaluate("(el) => el.scrollIntoView({block: 'start'})", timeout=5000)
                expect(nav).to_be_visible()
                # Force RAW if heuristic interpreted this text as Markdown.
                if not box.get_by_role("button", name="Toggle line wrap").count():
                    box.locator("xpath=ancestor::article[@data-nav-msg]").get_by_role(
                        "button", name="JSON", exact=True
                    ).click()
                assert nav.bounding_box()["x"] >= box.bounding_box()["x"] + box.bounding_box()["width"], (
                    width, direction, nav.bounding_box(), box.bounding_box()
                )
                # Hover inside body and cross its top-right hover controls.
                box.hover(position={"x": 4, "y": 5})
                wrap = box.get_by_role("button", name="Toggle line wrap")
                copy = box.get_by_role("button", name="Copy content")
                full = box.get_by_role("button", name="Expand full height")
                for control in (wrap, copy, full):
                    control.hover()
                    assert control.evaluate("""b => {
                      const r = b.getBoundingClientRect();
                      return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                    }"""), (width, direction, control)
                wrap.click()
                expect(box.locator("pre")).not_to_have_class("llm-code-pre is-wrap")
                copy.click()
                expect(copy).to_have_attribute("title", "Copied")
                assert page.evaluate("navigator.clipboard.readText()") == (long_text if direction == "request" else response_text)
                full.click()
                expect(box.get_by_role("button", name="Collapse view")).to_be_visible()
                # Quick jump remains usable after clicking all body tools.
                target = page.locator("[data-nav-msg]").nth(5)
                label = "#" + target.get_attribute("data-nav-msg")
                nav.get_by_role("button", name=label, exact=True).click()
                page.wait_for_function("""idx => {
                  const el = [...document.querySelectorAll('[data-nav-msg]')].find(x=>x.dataset.navMsg===idx);
                  return el && el.getBoundingClientRect().top >= -10 && el.getBoundingClientRect().top < 160;
                }""", arg=label[1:])
            # Disabled nav and fewer than two messages must release the gutter.
            page.evaluate('localStorage.setItem("llmv:showFloatNav", "false")')
            page.reload()
            stage = page.locator(".cf-visual-stage")
            content = page.locator(".cf-visual-content")
            expect(content).to_be_visible()
            expect(nav).to_have_count(0)
            assert abs(stage.bounding_box()["width"] - content.bounding_box()["width"]) < 1
            page.evaluate('localStorage.setItem("llmv:showFloatNav", "true")')
            full_response = flow["response_body"]
            flow["response_body"] = json.dumps({**res, "output": res["output"][:1]})
            page.reload()
            expect(page.locator("[data-nav-msg]")).to_have_count(1)
            expect(nav).to_have_count(0)
            assert abs(stage.bounding_box()["width"] - content.bounding_box()["width"]) < 1
            flow["response_body"] = full_response
            page.close()
        browser.close()
    print("Message navigation overlap checks passed (request/response, desktop/mobile).")


if __name__ == "__main__":
    run()
