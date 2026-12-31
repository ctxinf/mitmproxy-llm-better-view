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
        message_count=12, client="codex",
    )
    pi = {**flow, "id": "64f0741b-79ab-4600-873d-745d59059a96", "client": "pi", "message_count": 4}
    unknown = {**flow, "id": "64f0741b-79ab-4600-873d-745d59059a97", "client": "fixture-cli", "message_count": 0}

    rows = [flow, pi, unknown]

    def serve(route):
        path = urlparse(route.request.url).path
        if path.startswith("/_admin/"):
            key = path.removeprefix("/_admin/")
            responses = {
                "flows": {"items": [{k: v for k, v in row.items() if k not in ("request_body", "response_body")} for row in rows], "total": len(rows)},
                "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
                "settings": dict(proxy_prefix="/proxy", gap_minutes=1, auth_enabled=False,
                                 capture_bytes=100, max_request_bytes=100),
                "facets": dict(standards=[["openai-response", len(rows)]], hosts=[], models=[], keys=[]),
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
        for width, theme in ((1280,"light"), (390,"light"), (390,"dark"), (820,"dark"), (821,"light")):
            page = browser.new_page(viewport={"width": width, "height": 800}, permissions=["clipboard-read", "clipboard-write"], color_scheme=theme)
            page.set_default_timeout(8000)
            page.route("**/*", serve)
            page.add_init_script("""if (!localStorage.getItem("llmv:v7:displayLayout"))
              localStorage.setItem("llmv:v7:displayLayout", JSON.stringify({
                line1:["client","message_count","host"],line2:[],
                enabled:{client:true,message_count:true,host:true,model:false,ago:false}
              }));""")
            def verify_tabs(active):
                tabs = page.locator(".cf-direction-tab")
                expect(tabs).to_have_count(3)
                assert tabs.evaluate_all("""(links, active) => links.every(link => {
                  const current = link.textContent.trim().toLowerCase() === active;
                  const style = getComputedStyle(link);
                  const bar = getComputedStyle(link, '::after');
                  return link.getAttribute('aria-selected') === String(current) &&
                    style.textDecorationLine === (current ? 'none' : 'underline') &&
                    (!current || (bar.height === '2px' && bar.backgroundColor !== 'rgba(0, 0, 0, 0)'));
                })""", active), (width, theme, active)

            # Verify actual tab click navigation and selected/unselected styles.
            print(f"{width}px {theme}: tabs/list", flush=True)
            page.goto(f"{ORIGIN}/flows/{FLOW_ID}/request")
            verify_tabs("request")
            if width == 390:
                home = page.get_by_role("link", name="Home")
                expect(home).to_be_visible()
                assert home.evaluate("""link => {
                  const a = link.getBoundingClientRect();
                  const b = document.querySelector(".cf-toolbar__right").getBoundingClientRect();
                  const logo = link.querySelector("img").getBoundingClientRect();
                  return a.right <= b.left && logo.right <= b.left && b.right <= innerWidth;
                }"""), (width, theme, "toolbar")
            for direction in ("response", "http", "request"):
                page.locator(".cf-direction-tabs").get_by_role("tab", name="HTTP" if direction=="http" else direction.capitalize(), exact=True).click()
                expect(page).to_have_url(f"{ORIGIN}/flows/{FLOW_ID}/{direction}")
                verify_tabs(direction)
                if width == 390 and direction == "response" and (screenshot_dir := os.getenv("GATEWAY_UI_TEST_SCREENSHOT_DIR")):
                    page.screenshot(path=str(Path(screenshot_dir) / f"tabs-{width}-{theme}.png"))

            if width <= 820:
                page.get_by_role("button", name="Display", exact=False).click()
                popover = page.get_by_role("dialog", name="Display options")
                expect(popover).to_be_visible()
                bounds = popover.bounding_box()
                assert 0 <= bounds["x"] and bounds["x"] + bounds["width"] <= width
                checkbox = popover.get_by_role("checkbox", name="Method", exact=True)
                checkbox.scroll_into_view_if_needed()
                assert checkbox.evaluate("""el => {
                  const r=el.getBoundingClientRect();
                  return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                }""")
                page.keyboard.press("Escape")
                expect(popover).to_have_count(0)

            # Dense list scrolling/collapse at both sides of the responsive breakpoint.
            rows.extend({**unknown, "id": f"fixture-{i}"} for i in range(45))
            try:
                page.reload()
                expect(page.locator(".cf-flow-row")).to_have_count(len(rows))
                list_pane = page.locator(".cf-list-pane")
                if width <= 820:
                    assert list_pane.evaluate("el => getComputedStyle(el).position") == "relative"
                    scroller = list_pane.locator(".cf-flow-scroll")
                    assert scroller.evaluate("el => el.clientHeight <= 321 && el.scrollHeight > el.clientHeight")
                    scroller.evaluate("el => el.scrollTop = el.scrollHeight")
                    assert scroller.evaluate("el => el.scrollTop") > 0
                    page.get_by_role("button", name="Collapse list panel").click()
                    expect(list_pane).to_have_class("cf-list-pane cf-list-pane--collapsed")
                    assert scroller.evaluate("el => el.scrollWidth > el.clientWidth && el.clientHeight <= 34")
                    scroller.evaluate("el => el.scrollLeft = el.scrollWidth")
                    assert scroller.evaluate("el => el.scrollLeft") > 0
                    page.get_by_role("button", name="Expand list panel").click()
                else:
                    # The desktop pane is fixed in the split workspace's normal
                    # flow, while only its rows and inspector stage scroll.
                    assert list_pane.evaluate("el => getComputedStyle(el).position") == "relative"
            finally:
                del rows[3:]
            if width in (820, 821):
                page.close()
                continue
            for direction in ("request", "response"):
                page.goto(f"{ORIGIN}/flows/{FLOW_ID}/{direction}")
                nav = page.get_by_role("navigation", name="Message quick jump")
                box = page.locator(".llm-msg .llm-smart-viewer__body").nth(2)
                if width == 1280 and direction == "request":
                    for client, label in [("codex","Codex"),("pi","Pi")]:
                        icon = page.locator(f'.cf-client-icon[title="Client: {label}"] img')
                        expect(icon).to_be_visible()
                        expect(icon).to_have_attribute("src", f"/icons/client-tools/{client}.svg")
                        assert icon.evaluate("img => img.complete && img.naturalWidth > 0")
                    unknown_badge = page.locator('.cf-client-badge[title="Client: fixture-cli"]')
                    expect(unknown_badge).to_have_text("fixture-cli")
                    count_badge = page.locator(".cf-client-badge.cf-flow-row__message-count").first
                    expect(count_badge).to_have_text("12")
                    assert count_badge.evaluate("""badge => {
                      const a=getComputedStyle(badge), b=getComputedStyle(document.querySelector('.cf-summary-field'));
                      const value=getComputedStyle(document.querySelector('.cf-summary-field__value'));
                      return a.borderColor===b.borderColor && a.backgroundColor===b.backgroundColor &&
                        a.color===value.color;
                    }""")
                box.evaluate("(el) => el.scrollIntoView({block: 'center'})", timeout=5000)
                expect(nav).to_be_visible()
                list_rect = page.locator(".cf-list-pane").bounding_box()
                if width <= 820:
                    assert list_rect["y"] + list_rect["height"] <= 0, (
                        width, theme, direction, list_rect
                    )
                    # A scrolled-away list is not a hit-test target over inspector text.
                    assert not page.evaluate("""() => {
                      const el = document.elementFromPoint(innerWidth / 2, 10);
                      return !!el?.closest('.cf-list-pane');
                    }""")
                else:
                    assert list_rect["y"] == 36, list_rect
                nav_width = nav.bounding_box()["width"]
                assert 24 <= nav_width <= 35, (width, direction, nav_width)
                gutter = page.locator(".cf-visual-stage").evaluate("el => el.clientWidth") - page.locator(".cf-visual-content").bounding_box()["width"]
                assert gutter <= 37, (width, direction, gutter)
                print(f"{width}px {theme} {direction}: nav {nav_width:.1f}px, content gutter {gutter:.1f}px", flush=True)
                expect(nav.get_by_role("button", name="Jump to Messages section (12)")).to_be_visible()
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
                if screenshot_dir := os.getenv("GATEWAY_UI_TEST_SCREENSHOT_DIR"):
                    copy.hover()
                    page.screenshot(path=str(Path(screenshot_dir) / f"nav-{width}-{theme}-{direction}.png"))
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
                assert abs(nav.bounding_box()["width"] - nav_width) < 1
                nav.get_by_role("button", name="Jump to Messages section (12)").click()
                page.wait_for_function("""section => {
                  const el = document.querySelector('[data-nav-section="' + section + '"]');
                  return el && el.getBoundingClientRect().top >= -10 && el.getBoundingClientRect().top < 160;
                }""", arg="Input" if direction == "request" else "Output")
            # Disabled nav and fewer than two messages must not leave nav in DOM;
            # gutter stays compact (<=37px for scroll jump buttons if scrollable, 0px otherwise).
            page.evaluate('localStorage.setItem("llmv:showFloatNav", "false")')
            page.reload()
            stage = page.locator(".cf-visual-stage")
            content = page.locator(".cf-visual-content")
            expect(content).to_be_visible()
            expect(nav).to_have_count(0)
            gutter_no_nav = stage.evaluate("el => el.clientWidth") - content.bounding_box()["width"]
            assert gutter_no_nav <= (37 if stage.evaluate("el => el.scrollHeight - el.clientHeight > 24") else 1)
            page.evaluate('localStorage.setItem("llmv:showFloatNav", "true")')
            full_response = flow["response_body"]
            flow["response_body"] = json.dumps({**res, "output": res["output"][:1]})
            page.reload()
            expect(page.locator("[data-nav-msg]")).to_have_count(1)
            expect(nav).to_have_count(0)
            gutter_one = stage.evaluate("el => el.clientWidth") - content.bounding_box()["width"]
            assert gutter_one <= (37 if stage.evaluate("el => el.scrollHeight - el.clientHeight > 24") else 1)
            flow["response_body"] = full_response
            page.close()
        browser.close()
    print("Message navigation overlap checks passed (request/response, desktop/mobile).")


if __name__ == "__main__":
    run()
