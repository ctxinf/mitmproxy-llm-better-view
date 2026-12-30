"""Test summary settings against a real gateway and local synthetic upstream.

Default: test embedded UI. With SUMMARY_WEB_DIST set, serve the rebuilt UI
instead while retaining the real gateway's admin API and captured flows.
"""
import os
import json
from pathlib import Path
import http.server
import threading
import tempfile
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
import integration as i


class ResponsesMock(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert payload["model"] in ("z-ai/glm-5.3-flash", "missing-price", "zero-price")
        complete = {
            "id": "resp_summary_fixture",
            "object": "response",
            "model": payload["model"],
            "status": "completed",
            "output": [
                {"id": "msg_1", "type": "message", "role": "assistant", "status": "completed",
                 "content": [{"type": "output_text", "text": "Example", "annotations": []}]},
                {"id": "msg_2", "type": "message", "role": "assistant", "status": "completed",
                 "content": [{"type": "output_text", "text": "Result", "annotations": []}]},
            ],
            "usage": {"total_tokens": 3762, "input_tokens": 3700, "output_tokens": 62},
        }
        if payload["model"] != "missing-price":
            complete["usage"]["cost"] = 0 if payload["model"] == "zero-price" else 0.001234
        events = [
            {"type": "response.created", "response": {**complete, "output": [], "status": "in_progress"}},
            *[{"type": "response.in_progress", "response": {"id":complete["id"], "status": "in_progress"}} for _ in range(77)],
            {"type": "response.completed", "response": complete},
        ]
        body = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


with tempfile.TemporaryDirectory(prefix="gateway-summary-browser-") as tmp:
    port = i.free_port()
    origin = f"http://127.0.0.1:{port}"
    upstream = http.server.ThreadingHTTPServer(("127.0.0.1", 0), ResponsesMock)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    try:
        with i.server(tmp, Path(tmp) / "flows.sqlite", port, extra=("--no-auth",)):
            assert i.request(port, "/_admin/routes", "PUT", {
                "name": "summary", "upstream": f"http://127.0.0.1:{upstream.server_port}", "enabled": True,
            })[0] == 204
            payload = {
                "model": "z-ai/glm-5.3-flash", "stream": True,
                "input": [{"role":"user", "content":"fixture"}] * 11,
                "tools": [{"type":"function", "name":f"tool_{n}", "parameters":{"type":"object"}} for n in range(6)],
            }
            def capture(model):
                assert i.request(port, "/proxy/summary/v1/responses", "POST", {**payload, "model": model},
                                 headers={"Authorization": "Bearer sk-or-fixture18"})[0] == 200
                flow = next(item for item in i.data(port, "/_admin/flows")["items"] if item["model"] == model)
                return flow, origin + "/flows/" + flow["id"] + "/request"

            flow, flow_url = capture(payload["model"])
            _, missing_url = capture("missing-price")
            _, zero_url = capture("zero-price")
            expected = {
                "model": "z-ai/glm-5.3-flash", "inputs": "11", "tools": "6", "stream": "true",
                "outputs": "2", "tokens": "3,762", "status": "completed",
            }
            off_by_default = ("API key", "Choices", "SSE events", "Size", "Price")

            def format_bytes(n):
                if n < 1024:
                    return f"{n} B"
                if n < 1024 * 1024:
                    return f"{n / 1024:.1f} KiB"
                return f"{n / (1024 * 1024):.2f} MiB"

            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                            args=["--no-sandbox", "--disable-dev-shm-usage"])
                page = browser.new_page(locale="en-US", viewport={"width":1280,"height":900})
                if dist_path := os.getenv("SUMMARY_WEB_DIST"):
                    dist = Path(dist_path).resolve()
                    def serve_new_ui(route):
                        path = urlparse(route.request.url).path
                        if path.startswith("/_admin/"):
                            return route.continue_()
                        file = dist / path.lstrip("/")
                        route.fulfill(path=file if file.is_file() else dist / "index.html")
                    page.route(origin + "/**", serve_new_ui)

                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                summary = page.locator(".cf-inspector__summary")
                def chip(field):
                    return summary.locator(f'[data-summary-field="{field}"]')
                def value(field):
                    return chip(field).locator(".cf-summary-field__value")
                row = page.locator(".cf-kv-flat__row").filter(
                    has=page.get_by_role("button", name="Default value for Inspector summary chips"))
                dialog = page.get_by_role("dialog", name="Inspector summary chips")
                def open_settings(count):
                    page.goto(origin + "/settings")
                    row.get_by_role("button", name=f"Configure ({count}/19) ›").click()
                    expect(dialog).to_be_visible()
                def box(label):
                    return dialog.get_by_role("checkbox", name=label, exact=True)
                def toggle(label):
                    box(label).focus()
                    page.keyboard.press("Space")
                def check_defaults():
                    expect(dialog.get_by_role("checkbox")).to_have_count(19)
                    for checkbox in dialog.get_by_role("checkbox").all():
                        assert checkbox.is_checked() == (checkbox.get_attribute("aria-label") not in off_by_default)

                # Fresh install and partial settings have both new fields off.
                page.goto(flow_url)
                expect(summary.locator(".cf-summary-field")).to_have_count(7)
                for field, text in expected.items():
                    expect(value(field)).to_have_text(text)
                for field in ("size", "price", "sse_events", "api_key"):
                    expect(chip(field)).to_have_count(0)

                open_settings(14)
                check_defaults()
                expect(dialog.locator('[data-summary-field="size"] .cf-summary-field__value')).to_have_text("↑ 12.4 KiB ↓ 3.2 KiB")
                expect(dialog.locator('[data-summary-field="price"] .cf-summary-field__value')).to_have_text("$0.001234")
                if os.getenv("SUMMARY_SCREENSHOT"):
                    page.screenshot(path=os.environ["SUMMARY_SCREENSHOT"])
                toggle("Size")
                toggle("Price")
                expect(box("Size")).to_be_checked()
                expect(box("Price")).to_be_checked()
                dialog.get_by_role("button", name="Done", exact=True).click()
                expect(row.get_by_role("button", name="Configure (16/19) ›")).to_be_visible()

                page.goto(flow_url)
                expect(summary.locator(".cf-summary-field")).to_have_count(9)
                expect(value("size")).to_have_text(f"↑ {format_bytes(flow['req_bytes'])} ↓ {format_bytes(flow['res_bytes'])}")
                expect(value("price")).to_have_text("$0.001234")
                expect(value("size")).to_have_attribute("title", f"Request body: {flow['req_bytes']:,} bytes · Response body: {flow['res_bytes']:,} bytes")
                page.reload()
                expect(value("price")).to_have_text("$0.001234")
                expect(chip("size")).to_be_visible()

                # Missing cost doesn't render, but an actual zero is valid.
                page.goto(missing_url)
                expect(chip("size")).to_be_visible()
                expect(chip("price")).to_have_count(0)
                page.goto(zero_url)
                expect(value("price")).to_have_text("$0.00")
                page.goto(flow_url)
                if os.getenv("SUMMARY_INSPECTOR_SCREENSHOT"):
                    expect(value("price")).to_have_text("$0.001234")
                    page.screenshot(path=os.environ["SUMMARY_INSPECTOR_SCREENSHOT"])

                open_settings(16)
                toggle("Size")
                dialog.get_by_role("button", name="Done", exact=True).click()
                page.goto(flow_url)
                expect(chip("size")).to_have_count(0)
                expect(value("price")).to_have_text("$0.001234")
                open_settings(15)
                toggle("Price")
                toggle("Size")
                dialog.get_by_role("button", name="Done", exact=True).click()
                page.goto(flow_url)
                expect(chip("size")).to_be_visible()
                expect(chip("price")).to_have_count(0)

                # Stored settings missing the new fields must not turn them on.
                page.evaluate("localStorage.setItem('llmv:v3:summaryVisibility', JSON.stringify({model:false}))")
                page.reload()
                expect(chip("model")).to_have_count(0)
                for field in ("size", "price"):
                    expect(chip(field)).to_have_count(0)
                open_settings(13)
                dialog.get_by_role("button", name="Reset", exact=True).click()
                check_defaults()
                dialog.get_by_role("button", name="Done", exact=True).click()
                page.goto(flow_url)
                expect(summary.locator(".cf-summary-field")).to_have_count(7)

                page.set_viewport_size({"width":390,"height":844})
                open_settings(14)
                assert dialog.bounding_box()["width"] <= 390
                toggle("Size")
                toggle("Price")
                dialog.get_by_role("button", name="Done", exact=True).click()
                page.goto(flow_url)
                expect(chip("size")).to_be_visible()
                expect(value("price")).to_have_text("$0.001234")
                assert not errors, errors
                browser.close()
                print("PASS summary settings: 19 fields, actual captured size and SSE cost, missing/zero, persistence, reset, and mobile")
    finally:
        upstream.shutdown()
        upstream.server_close()
