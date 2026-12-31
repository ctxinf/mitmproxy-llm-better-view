"""Verify the compiled pagination footer stays a single horizontal row."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway-pagination.test"
FLOW = dict(
    id="fixture", host="example.test", path="/v1/responses", method="POST",
    started=5, finished=10, route="sample", standard="openai-response", status=200,
    state="complete", content_type="application/json", model="fixture", key_id="",
    key_mask="", session="", session_source="", req_bytes=2, res_bytes=5,
    req_truncated=False, res_truncated=False, error=None,
)


def run():
    total = 2200

    def serve(route):
        url = urlparse(route.request.url)
        if url.path.startswith("/_admin/"):
            key = url.path.removeprefix("/_admin/")
            if key == "flows":
                query = parse_qs(url.query)
                limit, offset = int(query.get("limit", ["100"])[0]), int(query.get("offset", ["0"])[0])
                return route.fulfill(json=dict(total=total, items=[
                    {**FLOW, "id": f"flow-{i}"} for i in range(offset, min(total, offset + limit))
                ]))
            if key.startswith("flows/"):
                return route.fulfill(json={**FLOW, "id": key.split("/")[1],
                    "request_headers": [], "response_headers": [],
                    "request_body": '{"model":"fixture","input":"hi"}',
                    "response_body": '{"id":"resp","object":"response","output":[]}'})
            responses = {
                "session": dict(authenticated=True, auth_enabled=False),
                "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
                "settings": dict(proxy_prefix="/proxy", gap_minutes=30, auth_enabled=False,
                                 capture_bytes=100, max_request_bytes=100),
                "facets": dict(standards=[], hosts=[], models=[], keys=[]),
                "host-icons": {},
            }
            return route.fulfill(status=200 if key in responses else 404,
                                 json=responses.get(key, {"error": "not found"}))
        file = DIST / url.path.lstrip("/")
        route.fulfill(path=file if file.is_file() else DIST / "index.html")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        for viewport, pane_width in ((1280, 360), (1280, 240), (390, 360)):
            page = browser.new_page(viewport={"width": viewport, "height": 800})
            page.route("**/*", serve)
            page.add_init_script(f"localStorage.setItem('llmv:splitWidth', '{pane_width}')")
            page.goto(ORIGIN + "/flows/flow-0/request")
            footer = page.locator(".cf-list-footer")
            size = footer.get_by_role("combobox", name="Rows per page")
            pager = footer.get_by_role("navigation", name="Flow pages")
            expect(pager).to_be_visible()
            size.select_option("25")
            expect(pager.get_by_role("button", name="Page 88", exact=True)).to_be_visible()
            # A middle page has the longest normal sequence, including two ellipses.
            pager.get_by_role("button", name="Page 88", exact=True).click()
            expect(pager.get_by_role("button", name="Page 88", exact=True)).to_have_attribute("aria-current", "page")
            for number in (87, 86, 85, 84):
                button = pager.get_by_role("button", name=f"Page {number}", exact=True)
                button.click()
                expect(button).to_have_attribute("aria-current", "page")
            expect(pager.locator(".cf-page-gap")).to_have_count(2)
            expect(footer.locator(".cf-list-footer__summary")).to_contain_text("2076–2100 / 2200")
            result = footer.evaluate("""el => {
                const rect = node => node.getBoundingClientRect();
                const controls = [...el.querySelectorAll('.cf-list-footer__summary > span,.cf-page-size > *, .cf-pager > *')];
                const centers = controls.map(e => {const r = rect(e); return r.y+r.height/2});
                const footer = rect(el), count = rect(el.querySelector('.cf-list-footer__summary'));
                const pager = rect(el.querySelector('.cf-pager')), size = rect(el.querySelector('.cf-page-size'));
                return {aligned: Math.max(...centers)-Math.min(...centers)<2,
                        width:el.clientWidth,scrollWidth:el.scrollWidth,footerHeight:el.clientHeight,
                        ordered: count.right <= pager.left && pager.right <= size.left,
                        pagerOffset: Math.abs((pager.left+pager.right-footer.left-footer.right)/2),
                        rowsRight: footer.right-size.right};
            }""")
            assert result["aligned"] and result["ordered"], result
            if pane_width == 360:
                assert result["scrollWidth"] <= result["width"] + 1, result
                assert result["pagerOffset"] <= 12 and result["rowsRight"] <= 5, result
            else:
                # At the minimum desktop pane width, keep all controls in one
                # horizontal scroll region rather than wrapping or clipping.
                footer.evaluate("el => el.scrollLeft = el.scrollWidth")
                expect(pager.get_by_role("button", name="Page 88", exact=True)).to_be_in_viewport()
                expect(size).to_be_in_viewport()
                footer.evaluate("el => el.scrollLeft = 0")
                expect(pager.get_by_role("button", name="Page 1", exact=True)).to_be_in_viewport()
            if os.getenv("PAGINATION_SCREENSHOT_DIR"):
                footer.screenshot(path=str(Path(os.environ["PAGINATION_SCREENSHOT_DIR"])/f"footer-{viewport}-{pane_width}.png"))
            page.reload()
            expect(size).to_have_value("25")
            print(f"PASS viewport {viewport}, pane {pane_width}: {result}", flush=True)
            # The page-size selector remains on the count row for one page.
            total = 2
            page.reload()
            expect(footer.locator(".cf-list-footer__summary")).to_contain_text("1–2 / 2")
            expect(pager).to_have_count(0)
            expect(size).to_be_visible()
            total = 2200
            page.close()
        browser.close()


if __name__ == "__main__":
    run()
