"""Exercise the built frontend in Chromium with a deterministic, offline API.

Build web/dist first. Requires Python Playwright and a Chromium installation
(optional CHROMIUM_PATH override). No real accounts, credentials, or traffic.
"""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway.test"
FLOW_ID = "64f0741b-79ab-4600-873d-745d59059a95"


def run():
    routes = []
    count = 0
    authenticated = True
    flow = dict(
        id=FLOW_ID, host="example.test", path="/chat", method="POST", started=5,
        finished=10, route="sample", standard="other", status=200, state="complete",
        content_type="text/plain", request_body="Hi", response_body="Hello",
        request_headers=[], response_headers=[], model="", key_id="", key_mask="",
        session="", session_source="", req_bytes=2, res_bytes=5, error=None,
    )

    def serve(route):
        nonlocal authenticated
        path = urlparse(route.request.url).path
        if path.startswith("/_admin/"):
            key = path.removeprefix("/_admin/")
            if key == "login":
                authenticated = True
                return route.fulfill(status=204)
            responses = {
                "flows": {"items": [flow] if count else [], "total": count},
                "routes": routes,
                "settings": dict(proxy_prefix="/custom", gap_minutes=1, auth_enabled=True,
                                 capture_bytes=100, max_request_bytes=100),
                "facets": dict(standards=[["other", count]] if count else [],
                               hosts=[], models=[], keys=[]),
                "session": dict(authenticated=authenticated, auth_enabled=True),
                "info": dict(server=dict(version="test", build_hash="abc", build_time=1000),
                             listen="local", startup_args=[], db_path="local", db_bytes=0,
                             wal_bytes=0, flow_count=count, session=None),
                f"flows/{FLOW_ID}": flow,
            }
            return route.fulfill(status=200 if key in responses else 404,
                                 json=responses.get(key, {"error": "not found"}))
        file = DIST / path.lstrip("/")
        if not file.is_file():
            file = DIST / "index.html"
        route.fulfill(path=file)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                             args=["--disable-dev-shm-usage"])
        page = browser.new_page()
        page.route("**/*", serve)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(ORIGIN)
        setup = page.get_by_role("link", name="Configure your first route")
        setup.click()
        expect(page).to_have_url(f"{ORIGIN}/settings#settings-routes")
        page.go_back()
        expect(setup).to_be_visible()

        routes.append(dict(name="sample", upstream="https://up.example", enabled=True))
        page.reload()
        base_url = page.get_by_role("button", name=f"{ORIGIN}/custom/sample")
        expect(base_url).to_be_visible()
        count = 1
        page.reload()
        expect(page.get_by_text("Select a request")).to_be_visible()
        expect(base_url).to_have_count(0)

        # An unauthenticated deep link must survive login and settings navigation.
        authenticated = False
        url = f"{ORIGIN}/flows/{FLOW_ID}/response"
        page.goto(url)
        page.get_by_placeholder("Enter password").fill("fixture")
        page.get_by_role("button", name="Sign in").click()
        expect(page).to_have_url(url)
        response = page.get_by_role("tab", name="Response", exact=True)
        expect(response).to_have_attribute("aria-selected", "true")
        page.get_by_role("link", name="Settings", exact=True).click()
        page.go_back()
        expect(page).to_have_url(url)
        expect(response).to_have_attribute("aria-selected", "true")

        page.get_by_role("tab", name="HTTP", exact=True).click()
        timing = page.get_by_role("tab", name="Timing", exact=True)
        timing.click()
        expect(page).to_have_url(f"{ORIGIN}/flows/{FLOW_ID}/http/timing")
        page.reload()
        expect(timing).to_have_attribute("aria-selected", "true")
        page.go_back()
        expect(page.get_by_role("tab", name="Headers")).to_have_attribute("aria-selected", "true")
        page.go_forward()
        expect(timing).to_have_attribute("aria-selected", "true")

        row = page.locator("button.cf-flow-row").first
        row.click()
        row.click()
        expect(page.get_by_role("tab", name="Request", exact=True)).to_have_attribute(
            "aria-selected", "true"
        )
        page.goto(f"{ORIGIN}/flows/87124bde-a18b-49df-b574-41456e9f31a3/response")
        expect(page.get_by_text("This request no longer exists.")).to_be_visible()
        assert not errors, errors
        browser.close()
    print("Navigation browser checks passed.")


if __name__ == "__main__":
    run()
