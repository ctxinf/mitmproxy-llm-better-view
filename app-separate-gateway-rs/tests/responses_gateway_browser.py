"""Replay the Responses API nesting regressions through the real embedded binary.
Run with the gateway binary path; optionally set CHROMIUM_PATH.
"""
import http.server
import json
import os
from pathlib import Path
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright

import integration as i

REQUEST = {
    "model": "fixture",
    "stream": True,
    "input": [
        {"role": "user", "content": [{"type": "input_text", "text": "Untyped user input"}]},
        {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "**Prior answer**", "annotations": []}]},
        {"type": "function_call", "call_id": "call_local", "name": "demo", "arguments": '{"n":2}'},
        {"type": "function_call_output", "call_id": "call_local", "output": [{"type": "input_text", "text": "Tool result"}]},
        {"role": "user", "content": "Next question"},
    ],
}
OUTPUT = [
    {"type": "reasoning", "id": "rs_fixture", "summary": [{"type": "summary_text", "text": "Reasoning summary fixture"}],
     "content": [{"type": "reasoning_text", "text": "Reasoning text fixture"}]},
    {"type": "message", "role": "assistant", "id": "msg_fixture", "content": [{"type": "output_text", "text": "**Final answer fixture**", "annotations": []}]},
]


class MockResponses(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        response = {"id": "resp_fixture", "object": "response", "model": "fixture", "status": "completed", "output": OUTPUT}
        events = [
            {"type": "response.created", "response": {**response, "status": "in_progress", "output": []}},
            {"type": "response.output_item.added", "output_index": 0, "item": {"type": "reasoning", "id": "rs_fixture", "summary": [], "content": []}},
            {"type": "response.reasoning_text.delta", "item_id": "rs_fixture", "output_index": 0, "content_index": 0, "delta": "Reasoning text"},
            {"type": "response.completed", "response": response},
        ]
        body = b"".join(("event: " + e["type"] + "\ndata: " + json.dumps(e) + "\n\n").encode() for e in events)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def run():
    with tempfile.TemporaryDirectory(prefix="llmv-responses-browser-") as tmp:
        port = i.free_port()
        origin = f"http://127.0.0.1:{port}"
        upstream = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockResponses)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        try:
            with i.server(tmp, Path(tmp) / "test.sqlite", port, extra=("--no-auth",)):
                assert i.request(port, "/_admin/routes", "PUT", {"name": "fixture", "upstream": f"http://127.0.0.1:{upstream.server_port}", "enabled": True})[0] == 204
                assert i.request(port, "/proxy/fixture/v1/responses", "POST", REQUEST)[0] == 200
                flow = i.data(port, "/_admin/flows")["items"][0]
                assert flow["standard"] == "openai-response" and flow["message_count"] == 5
                detail = f"{origin}/flows/{flow['id']}"
                with sync_playwright() as p:
                    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox", "--disable-dev-shm-usage"])
                    page = browser.new_page()
                    errors = []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.goto(detail + "/request")
                    first = page.locator('.llm-section[data-nav-section="Input"] .llm-msg').first
                    expect(first.locator(".llm-role-badge")).to_have_text("USER")
                    expect(first.locator(".llm-msg__body")).to_contain_text("Untyped user input")
                    assert '"role"' not in first.locator(".llm-msg__body").inner_text()
                    expect(page.get_by_text("Tool result", exact=True)).to_be_visible()
                    page.goto(detail + "/response")
                    items = page.locator('.llm-section[data-nav-section="Output"] .llm-msg')
                    expect(items).to_have_count(2)
                    reason = items.first
                    expect(reason.locator(".llm-role-badge")).to_have_text("REASONING")
                    box = reason.locator("details.llm-reasoning-details")
                    expect(box).to_be_visible()
                    expect(box).to_contain_text("Reasoning summary fixture")
                    expect(box).to_contain_text("Reasoning text fixture")
                    expect(box.locator(".llm-reasoning-details__body")).to_have_css("font-style", "italic")
                    expect(items.nth(1).locator(".llm-role-badge")).to_have_text("ASSISTANT")
                    expect(items.nth(1).locator(".llm-msg__body")).to_contain_text("Final answer fixture")
                    assert not errors, errors
                    browser.close()
        finally:
            upstream.shutdown()
            upstream.server_close()
    print("PASS embedded Responses request (role-only message and tools), final SSE reasoning and answer, message count, no page errors")


if __name__ == "__main__":
    run()
