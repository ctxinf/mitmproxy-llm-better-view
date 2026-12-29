"""Chromium interaction regression: actual drag-and-drop, pagination, count/empty client badge.

Build web/dist first or provide GATEWAY_UI_DEV_URL. Uses synthetic API data.
"""
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Error as PlaywrightError, expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
DEV = os.getenv("GATEWAY_UI_DEV_URL")
ORIGIN = DEV or "http://127.0.0.1:42003"


def run():
    flow = dict(
        id="fixture", host="example.test", path="/v1/responses", method="POST",
        started=5, finished=10, route="sample", standard="openai-response", status=200,
        state="complete", content_type="application/json", model="fixture", key_id="",
        key_mask="", session="", session_source="", req_bytes=2, res_bytes=5,
        error=None, message_count=12, client=None,
    )
    size_total = 2200
    requests = []
    held = []
    hold_query = None

    def serve(route):
        url = urlparse(route.request.url)
        if url.path.startswith("/_admin/"):
            key = url.path.removeprefix("/_admin/")
            if key == "flows":
                query = parse_qs(url.query)
                limit = int(query.get("limit", ["100"])[0])
                offset = int(query.get("offset", ["0"])[0])
                requests.append((limit, offset))
                if (limit, offset) == hold_query:
                    held.append(route)
                    return
                items = [{**flow, "id": f"flow-{i}"} for i in range(offset, min(size_total, offset + limit))]
                return route.fulfill(json=dict(items=items, total=size_total))
            if key.startswith("flows/"):
                return route.fulfill(json={**flow, "id": key.split("/")[1],
                    "request_headers": [], "response_headers": [],
                    "request_body": '{"model":"fixture","input":"hi"}', "response_body": '{"id":"resp","object":"response","output":[]}'})
            responses = {
                "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
                "settings": dict(proxy_prefix="/proxy", gap_minutes=1, auth_enabled=False,
                                 capture_bytes=100, max_request_bytes=100),
                "facets": dict(standards=[["openai-response", size_total]], hosts=[], models=[], keys=[]),
                "session": dict(authenticated=True, auth_enabled=False),
            }
            return route.fulfill(status=200 if key in responses else 404,
                                 json=responses.get(key, {"error": "not found"}))
        if DEV:
            return route.continue_()
        file = DIST / url.path.lstrip("/")
        route.fulfill(path=file if file.is_file() else DIST / "index.html")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                             args=["--disable-dev-shm-usage", "--no-sandbox"])
        for width, theme in ((1280, "light"), (390, "dark")):
            size_total = 2200
            page = browser.new_page(viewport={"width": width, "height": 900}, color_scheme=theme)
            page.set_default_timeout(10000)
            page.route("**/*", serve)
            page.add_init_script("""if (!localStorage.getItem("llmv:v7:displayLayout"))
              localStorage.setItem("llmv:v7:displayLayout", JSON.stringify({
                line1:["client","message_count","host","icon","time","model","key","method","path","ago"],
                line2:["preview"], enabled:{client:true,message_count:true,host:true,model:false,ago:false}
              }));""")
            page.goto(ORIGIN + "/flows/flow-0/request")
            list_pane = page.locator(".cf-list-pane")
            row = list_pane.locator(".cf-flow-row").first
            empty = row.locator(".cf-client-icon--empty")
            expect(empty).to_be_visible()
            bounds = empty.bounding_box()
            assert bounds["width"] == bounds["height"] == 17
            assert empty.evaluate("el => getComputedStyle(el).backgroundColor") == "rgba(0, 0, 0, 0)"
            count = row.locator(".cf-flow-row__message-count")
            expect(count).to_have_text("12")
            assert count.evaluate("""el => {
              const a = getComputedStyle(el), b = getComputedStyle(document.querySelector('.cf-summary-field'));
              const c = getComputedStyle(document.querySelector('.cf-summary-field__value'));
              return a.color === c.color && a.borderColor === b.borderColor && a.backgroundColor === b.backgroundColor;
            }""")
            display = page.get_by_role("button", name="Display", exact=False)
            display.click()
            dialog = page.get_by_role("dialog", name="Display options")
            def zone(line):
                return dialog.locator(f'[data-display-line="{line}"]')
            def item(field):
                return dialog.locator(f'[data-display-field="{field}"]')
            def order(line):
                return zone(line).locator("[data-display-field]").evaluate_all("els => els.map(e => e.dataset.displayField)")
            def drag(field, line, before, target=None, after=False, cancel=False, screenshot=False):
                source = item(field).locator(".cf-drag-handle")
                source.scroll_into_view_if_needed()
                rect = source.bounding_box()
                x, y = rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2
                page.mouse.move(x,y)
                page.mouse.down()
                page.mouse.move(x+8,y+3,steps=5)
                destination = item(target) if target else zone(line)
                dst = destination.bounding_box()
                dx = dst["x"] + dst["width"]/2
                dy = dst["y"] + dst["height"] * (.8 if after else .2) if target else dst["y"] + dst["height"] - 3
                page.mouse.move(dx,dy,steps=12)
                # Chromium often needs a second mouse event at target to dispatch dragover.
                page.mouse.move(dx,dy+1,steps=2)
                expect(zone(line)).to_have_class(re.compile(r"\bis-over\b"))
                marker = zone(line) if before is None else item(before)
                selector = "is-insert-end" if before is None else "is-insert-before"
                expect(marker).to_have_class(re.compile(r"\b" + selector + r"\b"))
                if not cancel:
                    assert marker.evaluate(f"e => getComputedStyle(e,'::{ 'after' if before is None else 'before'}').height") == "2px"
                if screenshot and (dir := os.getenv("GATEWAY_UI_TEST_SCREENSHOT_DIR")):
                    page.screenshot(path=str(Path(dir)/f"display-drag-{width}.png"))
                if cancel:
                    page.mouse.move(2,2,steps=8)
                page.mouse.up()
                expect(dialog.locator(".is-insert-before, .is-insert-end, .is-dragging, .is-over")).to_have_count(0)

            # Same-line both directions and exact top/bottom-half targets.
            original = order("line1")
            drag("host", "line1", "client", target="client", screenshot=True)
            assert order("line1") == ["host", *[f for f in original if f != "host"]]
            drag("host", "line1", "icon", target="message_count", after=True)
            assert order("line1") == original
            # Cross-line and end positions; truly empty target is still a drop zone.
            drag("host", "line2", None, target="preview", after=True)
            assert order("line2") == ["preview", "host"]
            drag("host", "line1", "icon", target="icon")
            drag("preview", "line1", None)
            assert order("line2") == []
            drag("preview", "line2", None)
            assert order("line2") == ["preview"]
            print(f"{width}px: drop positions passed", flush=True)
            # Cancelling outside the zone never persists changes.
            snapshot = (order("line1"), order("line2"))
            drag("host", "line2", "preview", target="preview", cancel=True)
            assert (order("line1"),order("line2")) == snapshot
            checkbox = item("message_count").get_by_role("checkbox")
            checkbox.uncheck()
            expect(count).to_have_count(0)
            checkbox.check()
            expect(count).to_be_visible()
            page.reload()
            display.click()
            assert (order("line1"),order("line2")) == snapshot
            page.keyboard.press("Escape")

            # Numbered pages and true request offsets, with saved page size.
            pager = page.get_by_role("navigation", name="Flow pages")
            expect(pager.get_by_role("button", name="Page 1", exact=True)).to_have_attribute("aria-current","page")
            expect(pager.get_by_role("button", name="Page 22", exact=True)).to_be_visible()
            pager.get_by_role("button", name="Page 22", exact=True).click()
            expect(pager.get_by_role("button", name="Page 22", exact=True)).to_have_attribute("aria-current","page")
            expect(list_pane.locator(".cf-list-footer__summary")).to_contain_text("2101–2200 / 2200")
            assert requests[-1] == (100,2100)
            expect(pager.get_by_role("button", name="Page 21", exact=True)).to_be_visible()
            size = page.get_by_role("combobox", name="Rows per page")
            size.select_option("50")
            expect(pager.get_by_role("button", name="Page 1", exact=True)).to_have_attribute("aria-current","page")
            expect(list_pane.locator(".cf-list-footer__summary")).to_contain_text("1–50 / 2200")
            assert requests[-1] == (50,0)
            expect(pager.get_by_role("button", name="Page 44", exact=True)).to_be_visible()
            page.reload()
            expect(size).to_have_value("50")
            assert pager.evaluate("el => el.scrollWidth <= el.clientWidth")

            # Page changes must fetch even if Live is paused and an older
            # request has not returned; stale results must never win.
            page.get_by_role("button", name="Live", exact=True).click()
            hold_query = (50, 50)
            pager.get_by_role("button", name="Page 2", exact=True).click()
            for _ in range(30):
                if held: break
                page.wait_for_timeout(30)
            assert held, "page 2 request never started"
            pager.get_by_role("button", name="Page 3", exact=True).click()
            expect(list_pane.locator(".cf-list-footer__summary")).to_contain_text("101–150 / 2200")
            assert requests[-1] == (50,100)
            # The browser may already have cancelled this route. If it still
            # accepts a response, pass a visibly stale result to the client.
            try:
                held.pop().fulfill(json=dict(items=[{**flow,"id":"stale-page"}], total=size_total))
            except PlaywrightError:
                pass
            hold_query = None
            page.wait_for_timeout(100)
            expect(list_pane.locator(".cf-list-footer__summary")).to_contain_text("101–150 / 2200")
            size_total = 2
            page.get_by_role("button", name="Refresh now").click()
            expect(list_pane.locator(".cf-list-footer__summary")).to_contain_text("1–2 / 2")
            expect(pager).to_have_count(0)
            expect(size).to_have_value("50")
            page.close()
            print(f"{width}px {theme}: drag, badges, numbered pagination passed", flush=True)
        browser.close()


if __name__ == "__main__":
    run()
