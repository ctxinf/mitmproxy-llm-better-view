"""Test the HTTP Request/Response clipboard controls on the built frontend."""
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://127.0.0.1:42001"
ID = "64f0741b-79ab-4600-873d-745d59059a95"
REQ = '{"model":"fixture", "messages":[{"role":"user","content":"test"}]}\n'
RES = 'event: response.created\ndata: {"id":"fixture"}\n\nevent: response.done\ndata: {"result":"test"}\n\n'


def run():
    flow = dict(
        id=ID, host="example.test", path="/chat", method="POST", started=5,
        finished=10, route="sample", standard="other", status=200, state="complete",
        content_type="text/event-stream", request_body=REQ, response_body=RES,
        request_headers=[], response_headers=[], model="", key_id="", key_mask="",
        session="", session_source="", req_bytes=len(REQ), res_bytes=len(RES), error=None,
        req_truncated=False, res_truncated=True,
    )

    def serve(route):
        url = urlparse(route.request.url)
        if url.netloc != urlparse(ORIGIN).netloc:
            return route.abort()
        path = url.path
        if path.startswith("/_admin/"):
            key = path.removeprefix("/_admin/")
            records = {
                "session": dict(authenticated=True, auth_enabled=False),
                "flows": {"items": [flow], "total": 1},
                "routes": [dict(name="sample", upstream="https://example.test", enabled=True)],
                "settings": dict(proxy_prefix="/proxy", gap_minutes=1, auth_enabled=False, capture_bytes=1000, max_request_bytes=1000),
                "facets": dict(standards=[["other", 1]], hosts=[], models=[], keys=[]),
                f"flows/{ID}": flow,
            }
            return route.fulfill(status=200 if key in records else 404, json=records.get(key, {"error": "not found"}))
        file = DIST / path.lstrip("/")
        route.fulfill(path=file if file.is_file() else DIST / "index.html")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox", "--disable-dev-shm-usage"])
        context = browser.new_context(permissions=["clipboard-read", "clipboard-write"])
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", serve)
        detail = f"{ORIGIN}/flows/{ID}/http/"
        page.goto(detail + "request")
        copy = page.get_by_role("button", name="Copy body", exact=True)
        expect(copy).to_be_visible()
        expect(page.locator(".dt-code")).to_have_text(json.dumps(json.loads(REQ), indent=2))
        copy.click()
        assert page.evaluate("navigator.clipboard.readText()") == REQ
        page.get_by_role("button", name="Raw", exact=True).click()
        copy.click()
        assert page.evaluate("navigator.clipboard.readText()") == REQ
        curl = page.get_by_role("button", name="Copy cURL")
        curl.click()
        expect(page.get_by_role("button", name="Copy as Gateway cURL")).to_be_visible()
        page.keyboard.press("Escape")
        page.goto(detail + "response")
        expect(copy).to_have_attribute("title", "Copy captured body (truncated)")
        copy.click()
        assert page.evaluate("navigator.clipboard.readText()") == RES
        expect(page.get_by_text("Captured body copied (truncated)", exact=True)).to_be_visible()
        # No body means no misleading copy action.
        flow["response_body"] = ""
        page.reload()
        expect(page.get_by_text("No response payload captured.")).to_be_visible()
        expect(copy).to_have_count(0)
        assert not errors, errors
        browser.close()
    print("PASS HTTP request and response raw-body clipboard, Pretty/Raw, cURL, truncation, empty body")


if __name__ == "__main__":
    run()
