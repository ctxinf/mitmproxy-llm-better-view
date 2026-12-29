"""Test request summary settings against actual embedded UI and a local mock upstream."""
import os
import json
from pathlib import Path
import http.server
import threading
import tempfile
from playwright.sync_api import sync_playwright, expect
import integration as i


class ResponsesMock(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert payload["model"] == "z-ai/glm-5.3-flash"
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
            assert i.request(port, "/proxy/summary/v1/responses", "POST", payload,
                             headers={"Authorization": "Bearer sk-or-fixture18"})[0] == 200
            flow = i.data(port, "/_admin/flows")["items"][0]
            flow_url = origin + "/flows/" + flow["id"] + "/request"
            expected = {
                "model": "z-ai/glm-5.3-flash", "inputs": "11", "tools": "6", "stream": "true",
                "outputs": "2", "tokens": "3,762", "status": "completed", "sse_events": "79",
                "api_key": "sk-or**18",
            }
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                            args=["--no-sandbox", "--disable-dev-shm-usage"])
                page = browser.new_page(locale="en-US", viewport={"width":1280,"height":900})
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(flow_url)
                summary = page.locator(".cf-inspector__summary")
                expect(summary.locator(".cf-summary-field")).to_have_count(9)
                for field, value in expected.items():
                    expect(summary.locator(f'[data-summary-field="{field}"] .cf-summary-field__value')).to_have_text(value)

                page.goto(origin + "/settings")
                row = page.locator(".cf-kv-flat__row").filter(
                    has=page.get_by_role("button", name="Default value for Inspector summary chips"))
                button = row.get_by_role("button", name="Configure (16/16) ›")
                button.click()
                dialog = page.get_by_role("dialog", name="Inspector summary chips")
                expect(dialog).to_be_visible()
                expect(dialog.get_by_role("checkbox")).to_have_count(16)
                assert all(box.is_checked() for box in dialog.get_by_role("checkbox").all())
                for field,value in expected.items():
                    expect(dialog.locator(f'[data-summary-field="{field}"] .cf-summary-field__value')).to_have_text(value)
                if os.getenv("SUMMARY_SCREENSHOT"):
                    page.screenshot(path=os.environ["SUMMARY_SCREENSHOT"])
                for label in ("Model", "Inputs", "Tokens", "API key"):
                    dialog.get_by_role("checkbox", name=label, exact=True).uncheck()
                page.keyboard.press("Escape")
                expect(dialog).not_to_be_visible()
                expect(row.get_by_role("button", name="Configure (12/16) ›")).to_be_visible()

                page.goto(flow_url)
                expect(summary.locator(".cf-summary-field")).to_have_count(5)
                for field in ("model","inputs","tokens","api_key"):
                    expect(summary.locator(f'[data-summary-field="{field}"]')).to_have_count(0)
                for field in ("tools","stream","outputs","status","sse_events"):
                    expect(summary.locator(f'[data-summary-field="{field}"]')).to_be_visible()
                page.reload()
                expect(summary.locator(".cf-summary-field")).to_have_count(5)

                # Old/partial preferences must disable only the saved field.
                page.evaluate("localStorage.setItem('llmv:v1:summaryVisibility', JSON.stringify({model:false}))")
                page.reload()
                expect(summary.locator(".cf-summary-field")).to_have_count(8)
                expect(summary.locator('[data-summary-field="model"]')).to_have_count(0)
                page.goto(origin + "/settings")
                row.get_by_role("button", name="Configure (15/16) ›").click()
                expect(dialog.get_by_role("checkbox",name="Model",exact=True)).not_to_be_checked()
                dialog.get_by_role("button",name="Reset",exact=True).click()
                assert all(box.is_checked() for box in dialog.get_by_role("checkbox").all())
                dialog.get_by_role("button",name="Done",exact=True).click()
                page.goto(flow_url)
                expect(summary.locator(".cf-summary-field")).to_have_count(9)
                page.set_viewport_size({"width":390,"height":844})
                page.goto(origin+"/settings")
                row.get_by_role("button",name="Configure (16/16) ›").click()
                expect(dialog).to_be_visible()
                assert dialog.bounding_box()["width"] <= 390
                dialog.get_by_role("checkbox",name="API key",exact=True).focus()
                page.keyboard.press("Space")
                expect(dialog.get_by_role("checkbox",name="API key",exact=True)).not_to_be_checked()
                page.keyboard.press("Escape")
                expect(dialog).not_to_be_visible()
                assert not errors, errors
                browser.close()
                print("PASS summary settings: actual inspector/preview, 16 fields, hide/reset/persistence, old storage, keyboard/mobile")
    finally:
        upstream.shutdown()
        upstream.server_close()
