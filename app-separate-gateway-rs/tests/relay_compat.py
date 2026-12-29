"""Local relay contract tests. No provider accounts, live models or credentials.

These are the client-facing formats documented by OpenRouter and New API, not a
simulation of either service's routing, billing, model availability or conversion.
"""
import http.client
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading
import time

PROMPT = "Which wire format is this?"
ANSWER = "Example answer."
KEY = "not-a-real-provider-key"
HERE = Path(__file__).resolve().parent
CLAUDE = "anthropic/claude-sonnet-4.5"
GEMINI = "google/gemini-2.5-flash"


def wire(protocol, model, stream):
    """The exact request and response bytes exchanged with our fixture upstream."""
    messages = [{"role": "user", "content": PROMPT}]
    compact = lambda obj: json.dumps(obj, separators=(",", ":"))
    sse = lambda data: ("data: " + compact(data) + "\n\n").encode()
    if protocol == "openai":
        path = "/v1/chat/completions"
        headers = {"Authorization": f"Bearer {KEY}"}
        payload = {"model": model, "messages": messages, "stream": stream}
        usage = {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9}
        common = {"id": "gen-fixture", "model": model, "created": 1}
        choice = {"index": 0, "message": {"role": "assistant", "content": ANSWER}, "finish_reason": "stop"}
        result = dict(common, object="chat.completion", choices=[choice], usage=usage)
        chunks = [b": OPENROUTER PROCESSING\n\n"]
        for text in ["Example", " answer."]:
            item = {"index": 0, "delta": {"content": text}, "finish_reason": None if text == "Example" else "stop"}
            chunks.append(sse(dict(common, object="chat.completion.chunk", choices=[item])))
        chunks.extend([sse(dict(common, object="chat.completion.chunk", choices=[], usage=usage)), b"data: [DONE]\n\n"])
    elif protocol == "claude":
        path = "/v1/messages"
        headers = {"x-api-key": KEY, "anthropic-version": "2023-06-01"}
        payload = {"model": model, "messages": messages, "stream": stream, "max_tokens": 16}
        start = {"id": "msg_fixture", "type": "message", "role": "assistant", "model": model,
                 "content": [], "stop_reason": None, "stop_sequence": None,
                 "usage": {"input_tokens": 7, "output_tokens": 0}}
        result = dict(start, content=[{"type": "text", "text": ANSWER}], stop_reason="end_turn",
                      usage={"input_tokens": 7, "output_tokens": 2})
        events = [
            ("message_start", {"message": start}),
            ("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
            ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": ANSWER}}),
            ("content_block_stop", {"index": 0}),
            ("message_delta", {"delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 2}}),
            ("message_stop", {}),
        ]
        chunks = [("event: " + kind + "\n").encode() + sse(dict(value, type=kind)) for kind, value in events]
    else:
        path = "/v1beta/models/" + model + (":streamGenerateContent?alt=sse" if stream else ":generateContent")
        headers = {"x-goog-api-key": KEY}
        payload = {"contents": [{"role": "user", "parts": [{"text": PROMPT}]}]}
        def gemini_result(parts, n, done=False):
            candidate = {"index": 0, "content": {"role": "model", "parts": parts}}
            if done:
                candidate["finishReason"] = "STOP"
            return {"modelVersion": model, "candidates": [candidate], "usageMetadata": {"totalTokenCount": n}}
        thought = {"thought": True, "text": "Fixture thought."}
        result = gemini_result([thought, {"text": ANSWER}], 9, True)
        chunks = [sse(gemini_result([thought], 7)), sse(gemini_result([{"text": ANSWER}], 9, True))]
    return path, headers, payload, chunks if stream else [compact(result).encode()]


def run(server, free_port, request, data):
    # Upstream only emits the rest of each stream after the client reads its first
    # line. This proves incremental delivery without timing/sleep assumptions.
    release = threading.Event()
    checks = []
    class Upstream(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def log_message(self, *args): pass
        def do_POST(self):
            path, headers, payload, chunks, stream = self.server.expected
            actual = self.rfile.read(int(self.headers["Content-Length"]))
            checks.append((self.path == path and all(self.headers.get(k) == v for k, v in headers.items())
                           and json.loads(actual) == payload))
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
            if stream:
                self.send_header("Transfer-Encoding", "chunked")
            else:
                self.send_header("Content-Length", str(len(chunks[0])))
            self.end_headers()
            for idx, chunk in enumerate(chunks):
                if stream:
                    self.wfile.write(f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n")
                else:
                    self.wfile.write(chunk)
                self.wfile.flush()
                if stream and idx == 0:
                    release.wait(5)
            if stream:
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()

    captures = []
    captured_ids = set()
    with tempfile.TemporaryDirectory(prefix="llmv-relay-") as tmp:
        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Upstream) as upstream:
            threading.Thread(target=upstream.serve_forever, daemon=True).start()
            port = free_port()
            try:
                with server(tmp, Path(tmp) / "test.sqlite", port, extra=("--no-auth",)):
                    for relay, prefix in [("openrouter", "/api"), ("newapi", "")]:
                        route = {"name": relay, "enabled": True,
                                 "upstream": f"http://127.0.0.1:{upstream.server_port}{prefix}"}
                        assert request(port, "/_admin/routes", "PUT", route)[0] == 204
                        cases = [("openai", CLAUDE), ("openai", GEMINI), ("claude", CLAUDE)]
                        if relay == "newapi":
                            cases.append(("gemini", "gemini-2.5-flash"))
                        for standard, model in cases:
                            for stream in (False, True):
                                path, headers, payload, chunks = wire(standard, model, stream)
                                upstream.expected = (prefix + path, headers, payload, chunks, stream)
                                release.clear()
                                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                                try:
                                    conn.request("POST", f"/proxy/{relay}{path}", json.dumps(payload),
                                                 {"Content-Type": "application/json", **headers})
                                    resp = conn.getresponse()
                                    assert resp.status == 200, (relay, path, resp.status)
                                    initial = resp.readline() if stream else b""
                                    release.set()
                                    raw = initial + resp.read()
                                finally:
                                    release.set()
                                    conn.close()
                                assert checks[-1] and raw == b"".join(chunks), (relay, path)
                                # On a chunked response the client can finish reading
                                # before SQLite finalizes. Do not depend on timestamps
                                # being distinct or on a fixed commit latency.
                                deadline = time.monotonic() + 3
                                while True:
                                    items = data(port, "/_admin/flows?limit=30")["items"]
                                    new = [r for r in items if r["id"] not in captured_ids]
                                    if len(new) == 1 and new[0]["state"] == "complete":
                                        item = new[0]
                                        break
                                    assert time.monotonic() < deadline, (relay, path, new)
                                    time.sleep(0.01)
                                captured_ids.add(item["id"])
                                detail = data(port, "/_admin/flows/" + item["id"])
                                assert (detail["route"], detail["model"], detail["standard"]) == (relay, model, standard)
                                assert detail["status"] == 200 and detail["state"] == "complete"
                                assert detail["preview_text"] == PROMPT and detail["key_id"]
                                assert KEY not in json.dumps(detail["request_headers"])
                                assert json.loads(detail["request_body"]) == payload
                                assert detail["response_body"].encode() == raw
                                captures.append({"standard": standard, "model": model, "stream": stream, "raw": raw.decode()})
            finally:
                release.set()
                upstream.shutdown()
    # Exercise the same frontend parseContent used by the visualizer against the
    # bytes the gateway actually wrote to SQLite (not a second set of fixtures).
    subprocess.run(["node", "--import", "tsx", "../tests/relay-viewer.ts"],
                   input=json.dumps(captures), text=True, cwd=HERE.parent / "web", check=True)
    print(f"PASS {len(captures)} OpenRouter/New API relay fixtures: auth forwarding, wire format, live SSE, captured content and viewer parsing")
