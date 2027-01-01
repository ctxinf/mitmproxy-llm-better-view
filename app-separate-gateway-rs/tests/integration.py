"""Run the actual embedded binary against local synthetic HTTP and SSE upstreams."""
import base64
import contextlib
import http.client
import http.server
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse

BIN = str(Path(sys.argv[1]).resolve())
FAKE_KEY = "synthetic-key-not-a-real-credential"
PASSWORD = "test"
stream_last_sent = threading.Event()
seen = []

class Mock(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        obj = json.loads(body)
        seen.append((self.path, self.headers.get("Authorization"), obj))
        if obj.get("model") == "finish-reason-fixture":
            if obj.get("stream"):
                result=(b'data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}\n\n'
                    b'data: {"choices":[{"finish_reason":null},{"finish_reason":"stop"}]}\n\n'
                    b'data: [DONE]\n\n')
                self.send_response(200)
                self.send_header("Content-Type","text/event-stream")
                self.send_header("Content-Length",str(len(result)))
                self.end_headers()
                self.wfile.write(result[:95]);self.wfile.flush()
                time.sleep(.01)
                self.wfile.write(result[95:]);self.wfile.flush()
            else:
                result=json.dumps({"choices":[{"message":{"content":"x"*128*1024},"finish_reason":"length"}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type","application/json")
                self.send_header("Content-Length",str(len(result)))
                self.end_headers()
                self.wfile.write(result);self.wfile.flush()
        elif self.path.split("?")[0].endswith("/responses") and obj.get("stream"):
            rid = "resp_second" if obj.get("previous_response_id") else "resp_first"
            event = lambda typ, content: ("event: " + typ + "\ndata: " + json.dumps(content) + "\n\n").encode()
            chunks = [
                event("response.created", {"type":"response.created","response":{"id":rid,"object":"response","output":[]}}),
                event("response.completed", {"type":"response.completed","response":{"id":rid,"object":"response","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"answer"}]}]}})
            ]
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(sum(map(len,chunks))))
            self.end_headers()
            self.wfile.write(chunks[0]);self.wfile.flush()
            time.sleep(0.7)
            stream_last_sent.set()
            self.wfile.write(chunks[1]);self.wfile.flush()
        else:
            result = json.dumps({"ok": True, "echo":obj}).encode()
            self.send_response(201)
            self.send_header("Content-Type","application/json")
            self.send_header("Set-Cookie","upstream-secret-cookie=synthetic")
            self.send_header("Content-Length",str(len(result)))
            self.end_headers()
            self.wfile.write(result);self.wfile.flush()

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1",0))
        return s.getsockname()[1]

def request(port,path,method="GET",body=None,cookie=None,headers=None,tls=False):
    conn = (http.client.HTTPSConnection("127.0.0.1",port,context=ssl._create_unverified_context(),timeout=8)
            if tls else http.client.HTTPConnection("127.0.0.1",port,timeout=8))
    h = dict(headers or {})
    if body is not None:
        h["Content-Type"]="application/json"
        body=json.dumps(body)
    if cookie: h["Cookie"]=cookie
    conn.request(method,path,body,h)
    resp=conn.getresponse()
    result=(resp.status,dict(resp.getheaders()),resp.read())
    conn.close()
    return result

def data(*args, status=200, **kwargs):
    actual,headers,body=request(*args,**kwargs)
    assert actual==status,(actual,status,body[:300])
    return json.loads(body) if body else None

def wait_flows(port, path="/_admin/flows", *, count=1, cookie=None, timeout=8):
    """Capture is asynchronous. Wait for the expected committed rows, not a fixed delay."""
    deadline = time.monotonic() + timeout
    while True:
        result = data(port, path, cookie=cookie)
        if result["total"] == count and all(row["state"] != "pending" for row in result["items"]):
            return result
        assert time.monotonic() < deadline, (path, count, result)
        time.sleep(0.01)

@contextlib.contextmanager
def server(tmp,db,port,extra=(),password=None,tls=False,environment=None,ready_path="/"):
    # Run away from the checkout. Static files must be embedded.
    env=dict(os.environ)
    env.pop("LLMV_ADMIN_PASSWORD",None)
    env.pop("LLMV_LEGACY_DB_PATH",None)
    if environment is not None: env.update(environment)
    if password is not None: env["LLMV_ADMIN_PASSWORD"]=password
    log=Path(tmp)/f"server-{port}.log"
    with log.open("wb") as fp:
        p=subprocess.Popen([BIN,*(["--db",str(db)] if db is not None else []),"--listen","127.0.0.1","--port",str(port),*extra],cwd=tmp,env=env,stdout=fp,stderr=fp)
        try:
            for _ in range(100):
                if p.poll() is not None: raise AssertionError(log.read_text())
                try:
                    if request(port,ready_path,"GET",tls=tls)[0]==200: break
                except (OSError,http.client.HTTPException): pass
                time.sleep(0.1)
            else: raise AssertionError("server failed to start: "+log.read_text())
            yield
        finally:
            if p.poll() is None:
                p.terminate()
                try:p.wait(5)
                except subprocess.TimeoutExpired:p.kill();p.wait()

def main():
    with tempfile.TemporaryDirectory(prefix="llmv-test-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        upstream=http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock)
        thread=threading.Thread(target=upstream.serve_forever,daemon=True);thread.start()
        port=free_port()
        try:
            with server(tmp,db,port,password=PASSWORD):
                status,headers,html=request(port,"/")
                assert status==200 and b"LLM Better View" in html
                js=re.search(rb'src="((?:\./|/)assets/[^"]+\.js)"',html)
                assert js and request(port,urllib.parse.urljoin("/",js.group(1).decode()))[0]==200
                assert b'name="llmv-base-path" content=""' in html and b'<base href="/"' in html
                assert request(port,"/_admin/flows")[0]==401
                assert request(port,"/_admin/login","POST",{"password":"wrong"})[0]==401
                status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
                assert status==200
                cookie=headers.get("set-cookie") or headers.get("Set-Cookie")
                assert cookie and "HttpOnly" in cookie and "SameSite=Strict" in cookie
                cookie=cookie.split(";",1)[0]
                assert data(port,"/_admin/session",cookie=cookie)["authenticated"]
                url=f"http://127.0.0.1:{upstream.server_port}/base"
                r={"name":"local","upstream":url,"enabled":True}
                assert request(port,"/_admin/routes","PUT",r,cookie,{"Origin":"https://other.test"})[0]==403
                assert request(port,"/_admin/routes","PUT",r,cookie)[0]==204
                assert data(port,"/_admin/routes",cookie=cookie)[0]==r
                auth={"Authorization":"Bearer "+FAKE_KEY,"X-Session-Id":"thread-A"}
                for i in range(2):
                    result=data(port,"/proxy/local/v1/chat/completions?key=synthetic-query-key","POST",{"model":"mock-chat","messages":[{"role":"user","content":str(i)}]},headers=auth,status=201)
                    assert result["ok"]
                assert seen[-1][0]=="/base/v1/chat/completions?key=synthetic-query-key"
                assert seen[-1][1]=="Bearer "+FAKE_KEY
                data(port,"/proxy/local/v1/messages","POST",{"model":"mock-claude","messages":[]},headers={"X-DeepSeek-Harness-Session-Id":"dsh-test","x-api-key":FAKE_KEY},status=201)
                data(port,"/proxy/local/v1beta/models/gemini-test:generateContent","POST",{"contents":[]},status=201)
                for i in range(2):
                    stream_last_sent.clear()
                    c=http.client.HTTPConnection("127.0.0.1",port,timeout=8)
                    body={"model":"mock-responses","input":"test","stream":True}
                    if i: body["previous_response_id"]="resp_first"
                    c.request("POST","/proxy/local/v1/responses",json.dumps(body),{"Content-Type":"application/json","Authorization":"Bearer "+FAKE_KEY})
                    res=c.getresponse()
                    assert res.status==200
                    first=res.readline()
                    assert b"response.created" in first and not stream_last_sent.is_set(),"SSE was buffered until end"
                    rest=res.read()
                    assert b"response.completed" in rest
                    c.close()
                all_flows=wait_flows(port,count=6,cookie=cookie)
                assert all_flows["total"]==6,all_flows["total"]
                items=all_flows["items"]
                chat=[x for x in items if x["standard"]=="openai"]
                rsp=[x for x in items if x["standard"]=="openai-response"]
                assert all(x["state"]=="complete" for x in items),[(x["state"],x["path"]) for x in items]
                assert len(chat)==2 and chat[0]["session"]==chat[1]["session"] and chat[0]["session"]
                assert len(rsp)==2 and rsp[0]["session"]==rsp[1]["session"] and rsp[0]["session"]
                assert any(x["standard"]=="claude" for x in items)
                assert any(x["standard"]=="gemini" and x["model"]=="gemini-test" for x in items)
                assert data(port,"/_admin/flows?standard=openai-family",cookie=cookie)["total"]==4
                assert data(port,"/_admin/flows?model=mock-chat",cookie=cookie)["total"]==2
                assert data(port,"/_admin/flows?key="+chat[0]["key_id"],cookie=cookie)["total"]==5
                assert data(port,"/_admin/flows?host="+urllib.parse.quote(chat[0]["host"]),cookie=cookie)["total"]==6
                assert data(port,"/_admin/flows?from="+str(int(time.time()*1000)+100000),cookie=cookie)["total"]==0
                assert data(port,"/_admin/flows?limit=1&offset=1",cookie=cookie)["total"]==6
                f=data(port,"/_admin/flows/"+chat[0]["id"],cookie=cookie)
                assert "synthetic-query-key" not in f["path"]
                assert FAKE_KEY not in json.dumps(f["request_headers"])
                assert "upstream-secret-cookie" not in json.dumps(f["response_headers"])
                assert "synthetic" not in f["key_mask"]
                assert json.loads(f["request_body"])["model"]=="mock-chat"
                raw=request(port,"/_admin/flows/"+rsp[0]["id"]+"/body/response",cookie=cookie)
                assert raw[0]==200 and b"response.completed" in raw[2]
                settings=data(port,"/_admin/settings",cookie=cookie)
                settings["capture_bytes"]=8
                assert request(port,"/_admin/settings","PUT",settings,cookie)[0]==200
                result=data(port,"/proxy/local/v1/chat/completions","POST",{"model":"truncation-test","messages":[{"role":"user","content":"long text"}]},headers=auth,status=201)
                assert result["echo"]["messages"][0]["content"]=="long text"
                truncated=wait_flows(port,"/_admin/flows?model=truncation-test",cookie=cookie)["items"][0]
                assert truncated["req_truncated"] and truncated["res_truncated"]
                settings["auth_enabled"]=False
                assert request(port,"/_admin/settings","PUT",settings,cookie)[0]==200
                assert data(port,"/_admin/session")["authenticated"]
                print("PASS embedded UI, login, CSRF, dynamic routes, streaming SSE, protocol/session groups, filters, credential redaction, capture limits")
            # Worker restart must preserve DB contents and no-login settings.
            with server(tmp,db,port):
                assert data(port,"/_admin/flows")["total"]==7
                assert data(port,"/_admin/routes")[0]["name"]=="local"
                settings=data(port,"/_admin/settings");assert not settings["auth_enabled"]
                settings["auth_enabled"]=True
                assert request(port,"/_admin/settings","PUT",settings)[0]==200
                assert request(port,"/_admin/flows")[0]==401
                print("PASS persistence across restart and auth switch")
            with sqlite3.connect(db) as conn:
                assert conn.execute("select count(*) from flows").fetchone()[0]==7
                assert conn.execute("select v from kv where k='password_hash'").fetchone()[0].startswith("$argon2")
                assert FAKE_KEY not in "".join(row[0] for row in conn.execute("select request_headers from flows"))
            # Inbound TLS listener and Secure cookie; synthetic self-signed certificate only.
            cert=Path(tmp)/"cert.pem";key=Path(tmp)/"key.pem"
            ca=Path(tmp)/"ca.pem";ca_key=Path(tmp)/"ca-key.pem";csr=Path(tmp)/"leaf.csr";ext=Path(tmp)/"leaf.ext"
            ext.write_text("subjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n")
            def openssl(*args):subprocess.run(["openssl",*map(str,args)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            openssl("req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=Mock CA","-keyout",ca_key,"-out",ca,"-addext","basicConstraints=critical,CA:TRUE")
            openssl("req","-new","-newkey","rsa:2048","-nodes","-subj","/CN=127.0.0.1","-keyout",key,"-out",csr)
            openssl("x509","-req","-in",csr,"-CA",ca,"-CAkey",ca_key,"-CAcreateserial","-out",cert,"-days","1","-extfile",ext)
            https_upstream=http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock)
            ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(cert,key)
            https_upstream.socket=ctx.wrap_socket(https_upstream.socket,server_side=True)
            threading.Thread(target=https_upstream.serve_forever,daemon=True).start()
            tls_port=free_port()
            try:
                with server(tmp,db,tls_port,extra=("--tls-cert",str(cert),"--tls-key",str(key),"--upstream-ca",str(ca)),tls=True):
                    assert request(tls_port,"/",tls=True)[0]==200
                    status,headers,_=request(tls_port,"/_admin/login","POST",{"password":PASSWORD},tls=True)
                    cookie=(headers.get("set-cookie") or headers.get("Set-Cookie"))
                    assert status==200 and "Secure" in cookie
                    route={"name":"tls-test","upstream":f"https://127.0.0.1:{https_upstream.server_port}","enabled":True}
                    assert request(tls_port,"/_admin/routes","PUT",route,cookie.split(";",1)[0],tls=True)[0]==204
                    result=data(tls_port,"/proxy/tls-test/v1/chat/completions","POST",{"model":"tls-test","messages":[]},tls=True,status=201)
                    assert result["ok"]
                print("PASS inbound HTTPS, Secure cookie and validated HTTPS upstream")
            finally:
                https_upstream.shutdown();https_upstream.server_close()
        finally:
            upstream.shutdown();upstream.server_close()

def test_proxy_prefix_and_spa():
    class Echo(http.server.BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def echo(self):
            payload=self.rfile.read(int(self.headers.get("Content-Length",0)))
            response=json.dumps({"method":self.command,"path":self.path,"body":payload.decode()}).encode()
            self.send_response(200)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(response)))
            self.end_headers()
            if self.command!="HEAD": self.wfile.write(response)
        do_GET=do_POST=do_PUT=do_PATCH=do_DELETE=do_OPTIONS=do_HEAD=echo
    with tempfile.TemporaryDirectory(prefix="llmv-prefix-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        port=free_port()
        upstream=http.server.ThreadingHTTPServer(("127.0.0.1",0),Echo)
        threading.Thread(target=upstream.serve_forever,daemon=True).start()
        try:
            # Simulate old persisted JSON lacking proxy_prefix to ensure upgrades
            # retain /proxy without modifying the existing database.
            with server(tmp,db,port,password=PASSWORD):
                pass
            with sqlite3.connect(db) as conn:
                config=json.loads(conn.execute("SELECT v FROM kv WHERE k='settings'").fetchone()[0])
                config.pop("proxy_prefix",None)
                conn.execute("UPDATE kv SET v=? WHERE k='settings'",(json.dumps(config),))
            with server(tmp,db,port):
                status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
                assert status==200
                cookie=(headers.get("set-cookie") or headers.get("Set-Cookie")).split(";",1)[0]
                initial=data(port,"/_admin/settings",cookie=cookie)
                assert initial["proxy_prefix"]=="/proxy"
                timestamp=data(port,"/_admin/session")["server"]["build_time"]
                assert isinstance(timestamp,int) and 1_000_000_000_000 < timestamp < 10_000_000_000_000
                info=data(port,"/_admin/info",cookie=cookie)
                assert info["server"]["build_time"]==timestamp
                route={"name":"echo","upstream":f"http://127.0.0.1:{upstream.server_port}/base","enabled":True}
                assert request(port,"/_admin/routes","PUT",route,cookie)[0]==204
                assert data(port,"/proxy/echo/test")["path"]=="/base/test"
                for invalid in ("","/","proxy","/a/","/a//b","/a/..","/a%2fb","/_admin/foo","/api","/assets","/icons","/settings","/flows/x"):
                    payload={**initial,"proxy_prefix":invalid}
                    assert request(port,"/_admin/settings","PUT",payload,cookie)[0]==400,invalid
                    assert data(port,"/_admin/settings",cookie=cookie)["proxy_prefix"]=="/proxy"
                changed={**initial,"proxy_prefix":"/custom/llm_v2"}
                assert request(port,"/_admin/settings","PUT",changed)[0]==401
                assert request(port,"/_admin/settings","PUT",changed,cookie,{"Origin":"https://untrusted.test"})[0]==403
                assert request(port,"/_admin/settings","PUT",changed,cookie)[0]==200
                endpoint="/custom/llm_v2/echo/model%2Fpart?key=a%2Fb&alt=sse"
                assert request(port,"/proxy/echo/test","POST",{})[0]==404
                assert request(port,"/custom/llm_v2evil/echo/test")[0]==404
                assert request(port,"/custom/llm_v2/unknown/test")[0]==404
                for method in ("GET","POST","PUT","PATCH","DELETE","OPTIONS","HEAD"):
                    result=request(port,endpoint,method,{"hello":"world"} if method in ("POST","PUT","PATCH") else None)
                    assert result[0]==200,(method,result)
                    if method!="HEAD":
                        echoed=json.loads(result[2])
                        assert echoed["method"]==method and echoed["path"]=="/base/model%2Fpart?key=a%2Fb&alt=sse"
                flow_id=wait_flows(port,count=8,cookie=cookie)["items"][0]["id"]
                html=request(port,"/")[2]
                for path in ["/settings","/flows","/flows/"+flow_id,*["/flows/"+flow_id+"/"+suffix for suffix in ("request","response","http","http/headers","http/request","http/response","http/timing")]]:
                    status,headers,body=request(port,path)
                    assert status==200 and body==html,path
                    assert request(port,path,"HEAD")[0]==200
                for path in ("/assets/missing.js","/icons/missing.svg","/foo.js","/_admin/no-such-api","/flows/"+flow_id+"/http/missing.js","/flows/"+flow_id+"/response/extra"):
                    assert request(port,path)[0]==404,path
                assert request(port,"/settings","POST",{})[0]==404
                assert request(port,"/_admin/flows")[0]==401
            with server(tmp,db,port):
                status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
                cookie=(headers.get("set-cookie") or headers.get("Set-Cookie")).split(";",1)[0]
                assert data(port,"/_admin/settings",cookie=cookie)["proxy_prefix"]=="/custom/llm_v2"
                assert data(port,"/custom/llm_v2/echo/test")["path"]=="/base/test"
        finally:
            upstream.shutdown();upstream.server_close()
    print("PASS configurable proxy prefix, auth/CSRF, all HTTP methods, path/query, persistence, build epoch and SPA deep links")

def test_message_count():
    with tempfile.TemporaryDirectory(prefix="llmv-message-count-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        port=free_port()
        upstream=http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock)
        threading.Thread(target=upstream.serve_forever,daemon=True).start()
        try:
            with server(tmp,db,port,extra=("--no-auth",)):
                route={"name":"counts","upstream":f"http://127.0.0.1:{upstream.server_port}","enabled":True}
                assert request(port,"/_admin/routes","PUT",route)[0]==204
                cases=[
                    ("v1/chat/completions",{"model":"chat","messages":[{"role":"system","content":"system"},{"role":"user","content":"hi"}]},2),
                    ("v1/messages",{"model":"claude","messages":[{"role":"user","content":"hi"},{"role":"assistant","content":"ok"},{"role":"user","content":"next"}]},3),
                    ("v1beta/models/gemini:generateContent",{"contents":[{"role":"user","parts":[{"text":"hi"}]}]},1),
                    ("v1internal:streamGenerateContent",{"request":{"contents":[{},{}]}},2),
                    ("v1/responses",{"model":"responses","input":[{"type":"message","role":"user","content":"hi"},{"type":"function_call_output","call_id":"x","output":"hi"}]},2),
                    ("v1/responses",{"model":"responses","input":"hello"},1),
                    ("v1/chat/completions",{"model":"chat","messages":[]},0),
                    ("v1/chat/completions",{"model":"chat","messages":None},None),
                    ("v1/chat/completions",{"model":"chat","messages":{"role":"user"}},None),
                    ("v1/chat/completions",{"model":"chat"},None),
                    ("other",{"messages":[{},{}]},None),
                ]
                expected={}
                for path,payload,count in cases:
                    assert request(port,"/proxy/counts/"+path,"POST",payload)[0]==201
                    # Use the newest unobserved ID rather than relying on millisecond ordering.
                    items=wait_flows(port,"/_admin/flows?limit=100",count=len(expected)+1)["items"]
                    item=next(r for r in items if r["id"] not in expected)
                    assert item["message_count"]==count,(path,item)
                    detail=data(port,"/_admin/flows/"+item["id"])
                    assert detail["message_count"]==count and json.loads(detail["request_body"])==payload
                    expected[item["id"]]=count
                settings=data(port,"/_admin/settings")
                assert request(port,"/_admin/settings","PUT",{**settings,"capture_bytes":8})[0]==200
                assert request(port,"/proxy/counts/v1/chat/completions","POST",{"model":"truncated","messages":[{},{}]})[0]==201
                truncated=wait_flows(port,"/_admin/flows?model=truncated")["items"][0]
                assert truncated["req_truncated"] and truncated["message_count"]==2
                assert request(port,"/_admin/settings","PUT",{**settings,"capture_bytes":0})[0]==200
                assert request(port,"/proxy/counts/v1/messages","POST",{"model":"uncaptured","messages":[{},{},{}]})[0]==201
                uncaptured=wait_flows(port,"/_admin/flows?model=uncaptured")["items"][0]
                assert uncaptured["req_truncated"] and uncaptured["message_count"]==3
            with server(tmp,db,port):
                # Newly computed counts survive restart even when capture was off.
                assert data(port,"/_admin/flows?model=truncated")["items"][0]["message_count"]==2
                assert data(port,"/_admin/flows?model=uncaptured")["items"][0]["message_count"]==3
            with sqlite3.connect(db) as conn:
                # Simulate an existing pre-count schema (only the new column removed).
                conn.execute("ALTER TABLE flows DROP COLUMN message_count")
                malformed=next(id for id,count in expected.items() if count is None)
                invalid=b'{"messages":['
                conn.execute("UPDATE flows SET request_body=?,req_bytes=? WHERE id=?",(invalid,len(invalid),malformed))
            with server(tmp,db,port):
                items=data(port,"/_admin/flows?limit=100")["items"]
                expected[truncated["id"]]=None
                expected[uncaptured["id"]]=None
                assert {r["id"]:r["message_count"] for r in items}==expected
                assert data(port,"/_admin/flows/"+truncated["id"])["message_count"] is None
            with server(tmp,db,port):
                # Migration is idempotent and never re-infers unknown capture.
                assert {r["id"]:r["message_count"] for r in data(port,"/_admin/flows?limit=100")["items"]}==expected
        finally:
            upstream.shutdown();upstream.server_close()
    print("PASS protocol message counts, null/zero, full-before-truncation and historical migration")

def test_host_icons():
    with tempfile.TemporaryDirectory(prefix="llmv-host-icons-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        port=free_port()
        # Existing database lacking the new table; preserve the rest of its data.
        with server(tmp,db,port,password=PASSWORD):
            pass
        with sqlite3.connect(db) as conn:
            conn.execute("DROP TABLE host_icons")
        svg=lambda text: {"kind":"upload","mime":"image/svg+xml","data":base64.b64encode(text.encode()).decode()}
        png={"kind":"upload","mime":"image/png","data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5OwAAAAASUVORK5CYII="}
        builtin={"kind":"builtin","id":"openai"}
        endpoint="/_admin/host-icons"
        hostpath=lambda host: endpoint+"/"+urllib.parse.quote(host,safe="")
        with server(tmp,db,port):
            assert request(port,endpoint)[0]==401
            assert request(port,hostpath("example.com"),"PUT",builtin)[0]==401
            assert request(port,hostpath("example.com"),"DELETE")[0]==401
            status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
            assert status==200
            cookie=(headers.get("set-cookie") or headers.get("Set-Cookie")).split(";",1)[0]
            assert data(port,endpoint,cookie=cookie)=={}
            assert request(port,hostpath("example.com"),"PUT",builtin,cookie,{"Origin":"https://untrusted.test"})[0]==403
            assert request(port,hostpath("Example.COM."),"PUT",builtin,cookie)[0]==204
            assert request(port,hostpath("[2001:0DB8::1]"),"PUT",png,cookie)[0]==204
            assert request(port,hostpath("example.com"),"DELETE",cookie=cookie,headers={"Origin":"https://untrusted.test"})[0]==403
            assert data(port,endpoint,cookie=cookie)=={"example.com":builtin,"[2001:db8::1]":png}
            for host in ("example.com:443","https://example.com","bad..example","x@y","example.com/path","[::1]:80"):
                assert request(port,hostpath(host),"PUT",builtin,cookie)[0]==400,host
            for icon in (
                {"kind":"builtin","id":"../evil"}, {"kind":"builtin","id":"https://example.org/a.svg"}, {"kind":"builtin","id":"not-a-brand"},
                {"kind":"upload","mime":"text/html","data":"PHNjcmlwdD4="},
                {"kind":"upload","mime":"image/png","data":"dGVzdA=="},
                {"kind":"upload","mime":"image/jpeg","data":"invalid!"},
                svg("<svg><script>alert(1)</script></svg>"),
                svg('<svg><path onload="x"/></svg>'),
                svg('<svg><foreignObject/></svg>'),
                svg('<svg><use href="https://example.org/icon.svg"/></svg>'),
                svg('<svg><path fill="url(https://example.org/icon.svg)"/></svg>'),
                svg("<svg/>"+" "*(32768-len("<svg/>")+1)),
            ):
                assert request(port,hostpath("example.com"),"PUT",icon,cookie)[0]==400,icon["kind"]
            assert data(port,endpoint,cookie=cookie)["example.com"]==builtin
            exact=svg("<svg/>"+" "*(32768-len("<svg/>")))
            assert request(port,hostpath("exact-limit.example"),"PUT",exact,cookie)[0]==204
            good_svg=svg('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L2 2"/></svg>')
            assert request(port,hostpath("EXAMPLE.COM"),"PUT",good_svg,cookie)[0]==204
            assert data(port,endpoint,cookie=cookie)["example.com"]==good_svg
        with server(tmp,db,port):
            status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
            cookie=(headers.get("set-cookie") or headers.get("Set-Cookie")).split(";",1)[0]
            expected={"example.com":good_svg,"[2001:db8::1]":png,"exact-limit.example":exact}
            assert data(port,endpoint,cookie=cookie)==expected
            assert request(port,hostpath("EXAMPLE.COM."),"DELETE",cookie=cookie)[0]==204
            assert request(port,hostpath("EXAMPLE.COM."),"DELETE",cookie=cookie)[0]==204
            del expected["example.com"]
            assert data(port,endpoint,cookie=cookie)==expected
        with server(tmp,db,port):
            status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
            cookie=(headers.get("set-cookie") or headers.get("Set-Cookie")).split(";",1)[0]
            assert data(port,endpoint,cookie=cookie)==expected
    print("PASS host-icon CRUD, host normalization, authentication/CSRF, image validation/32KiB, legacy table and restart")

def test_client_identity():
    with tempfile.TemporaryDirectory(prefix="llmv-client-id-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        port=free_port()
        upstream=http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock)
        threading.Thread(target=upstream.serve_forever,daemon=True).start()
        try:
            with server(tmp,db,port,extra=("--no-auth",)):
                route={"name":"client-id","upstream":f"http://127.0.0.1:{upstream.server_port}","enabled":True}
                assert request(port,"/_admin/routes","PUT",route)[0]==204
                cases=[
                    ({"User-Agent":"pi/1.12.0 (linux; node/v24.24.0; x64)"},"pi"),
                    ({"User-Agent":"claude-cli/2.1.358 (external, sdk-cli)","x-app":"cli"},"claudecode"),
                    ({"User-Agent":"codex_cli_rs/0.180.0 (Linux 6.1; x86_64) Terminal/1","originator":"codex_cli_rs"},"codex"),
                    ({"User-Agent":"deepseek-harness/0.4.0-rc.1 (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/sdk"},"dsh"),
                    ({"User-Agent":"goose/1.65.0"},"goose"),
                    ({"User-Agent":"GitHubCopilotChat/0.44.0"},"github-copilot"),
                    ({"User-Agent":"Cline/4.1.16 ai-sdk/provider-utils/1","x-opencode-session":"synthetic"},"cline"),
                    ({"User-Agent":"Hermes-Agent/1.0.6"},"hermes"),
                    ({"User-Agent":"OpenAI/Python 1","HTTP-Referer":"https://hermes-agent.nousresearch.com","X-Title":"Hermes Agent"},"hermes"),
                    ({"User-Agent":"pi/1.12.0","HTTP-Referer":"https://openclaw.ai","X-OpenRouter-Title":"OpenClaw"},"openclaw"),
                    ({"User-Agent":"GithubCopilot/1.155.0","Editor-Version":"aider/0.86.3.dev"},"aider"),
                    ({"User-Agent":"OpenAI/JS 6.15.0","X-Title":"Hermes Agent"},"OpenAI"),
                    ({"User-Agent":"Anthropic/Python 1","x-opencode-session":"synthetic"},"Anthropic"),
                    ({"User-Agent":"Mozilla/5.0 (Cline/4.1.16)"},"Mozilla"),
                ]
                for num,(headers,expected) in enumerate(cases):
                    model=f"fixture-{num}"
                    assert request(port,"/proxy/client-id/v1/chat/completions","POST",{"model":model,"messages":[]},headers=headers)[0]==201
                    item=wait_flows(port,"/_admin/flows?model="+model)["items"][0]
                    assert item["client"]==expected,(headers,item)
                    detail=data(port,"/_admin/flows/"+item["id"])
                    assert detail["client"]==expected
                    assert dict(detail["request_headers"])["user-agent"]==headers["User-Agent"]
        finally:
            upstream.shutdown();upstream.server_close()
    print("PASS declared client identities and unknown SDK fallback in list/detail")

def test_default_database():
    """Renaming the executable/default directory must not lose existing data."""
    with tempfile.TemporaryDirectory(prefix="llmv-db-path-") as tmp:
        root=Path(tmp)
        # Same known isolated locations on Linux, Windows and macOS.
        env={"HOME":str(root), "XDG_DATA_HOME":str(root), "LOCALAPPDATA":str(root), "APPDATA":str(root)}
        data_dir=root/"Library"/"Application Support" if sys.platform=="darwin" else root
        legacy=data_dir/"llm-better-view"/"flows.sqlite"
        current=data_dir/"llm-better-view-gateway"/"llm-better-view-gateway-flows.sqlite"
        previous=data_dir/"llm-better-view-gateway"/"flows.sqlite"
        docker=root/"data"/"flows.sqlite"
        env["LLMV_LEGACY_DB_PATH"]=str(docker)
        explicit=root/"custom.sqlite"
        route={"name":"legacy-data","upstream":"https://example.test","enabled":True}
        port=free_port()
        # Docker's original /data/flows.sqlite; simulate that persistent volume.
        with server(tmp,docker,port,extra=("--no-auth",),environment=env):
            assert request(port,"/_admin/routes","PUT",route)[0]==204
        with server(tmp,None,port,environment=env):
            assert data(port,"/_admin/routes")==[route]
            assert Path(data(port,"/_admin/info")["db_path"]).resolve()==docker.resolve()
        # Simulate a database initialized by the old binary at its old default path.
        with server(tmp,legacy,port,extra=("--no-auth",),environment=env):
            assert request(port,"/_admin/routes","PUT",route)[0]==204
        with server(tmp,None,port,environment=env):
            assert data(port,"/_admin/routes")==[route]
            assert Path(data(port,"/_admin/info")["db_path"]).resolve()==legacy.resolve()
        assert legacy.is_file() and not current.exists()
        with server(tmp,explicit,port,extra=("--no-auth",),environment=env):
            assert data(port,"/_admin/routes")==[]
            assert Path(data(port,"/_admin/info")["db_path"]).resolve()==explicit.resolve()
        # Previous renamed directory's old basename takes precedence over earlier legacy.
        with server(tmp,previous,port,extra=("--no-auth",),environment=env):
            assert data(port,"/_admin/routes")==[]
        with server(tmp,None,port,environment=env):
            assert Path(data(port,"/_admin/info")["db_path"]).resolve()==previous.resolve()
            assert data(port,"/_admin/routes")==[]
        # An existing canonical database takes precedence; never move/delete old data.
        with server(tmp,current,port,extra=("--no-auth",),environment=env):
            assert data(port,"/_admin/routes")==[]
        with server(tmp,None,port,environment=env):
            assert Path(data(port,"/_admin/info")["db_path"]).resolve()==current.resolve()
            assert data(port,"/_admin/routes")==[]
        assert legacy.is_file() and previous.is_file() and docker.is_file()
    with tempfile.TemporaryDirectory(prefix="llmv-db-new-") as tmp:
        root=Path(tmp)
        env={"HOME":str(root), "XDG_DATA_HOME":str(root), "LOCALAPPDATA":str(root), "APPDATA":str(root)}
        data_dir=root/"Library"/"Application Support" if sys.platform=="darwin" else root
        with server(tmp,None,free_port(),extra=("--no-auth",),environment=env):
            assert (data_dir/"llm-better-view-gateway"/"llm-better-view-gateway-flows.sqlite").is_file()
            assert not (data_dir/"llm-better-view"/"flows.sqlite").exists()
    # Model the actual Linux image's HOME/XDG variables and volume mount.
    if sys.platform.startswith("linux"):
        with tempfile.TemporaryDirectory(prefix="llmv-db-container-") as tmp:
            volume=Path(tmp)/"data"
            old=volume/"flows.sqlite"
            xdg=volume/".local"/"share"
            canonical=xdg/"llm-better-view-gateway"/"llm-better-view-gateway-flows.sqlite"
            env={"HOME":str(volume),"XDG_DATA_HOME":str(xdg),"LLMV_LEGACY_DB_PATH":str(old)}
            with server(tmp,None,free_port(),extra=("--no-auth",),environment=env):
                assert canonical.is_file() and not old.exists()
    # Without a user-data environment, preserve existing legacy relative DB too.
    with tempfile.TemporaryDirectory(prefix="llmv-db-fallback-") as tmp:
        root=Path(tmp)
        env={key:"" for key in ("HOME","XDG_DATA_HOME","LOCALAPPDATA","APPDATA")}
        legacy=root/"llm-view.sqlite"
        current=root/"llm-better-view-gateway-flows.sqlite"
        previous=root/"llm-better-view-gateway.sqlite"
        port=free_port()
        with server(tmp,legacy,port,extra=("--no-auth",),environment=env):
            assert request(port,"/_admin/routes","PUT",route)[0]==204
        with server(tmp,None,port,environment=env):
            assert data(port,"/_admin/routes")==[route]
        assert legacy.is_file() and not current.exists()
        with server(tmp,previous,port,extra=("--no-auth",),environment=env):
            assert data(port,"/_admin/routes")==[]
        with server(tmp,None,port,environment=env):
            assert data(port,"/_admin/routes")==[]
        assert previous.is_file() and not current.exists()
    with tempfile.TemporaryDirectory(prefix="llmv-db-relative-") as tmp:
        env={key:"" for key in ("HOME","XDG_DATA_HOME","LOCALAPPDATA","APPDATA")}
        with server(tmp,None,free_port(),extra=("--no-auth",),environment=env):
            assert (Path(tmp)/"llm-better-view-gateway-flows.sqlite").is_file()
    print("PASS new default DB path, legacy reuse in-place, new path precedence and explicit --db")

def test_service_base_path():
    with tempfile.TemporaryDirectory(prefix="llmv-base-path-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        port=free_port()
        mount="/gateway/v2"
        admin=mount+"/_admin"
        upstream=http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock)
        threading.Thread(target=upstream.serve_forever,daemon=True).start()
        try:
            # Trailing slash normalizes away in the runtime base path and cookie scope.
            with server(tmp,db,port,extra=("--base-path",mount+"/"),password=PASSWORD,ready_path=mount+"/"):
                status,headers,html=request(port,mount+"/")
                assert status==200
                assert b'name="llmv-base-path" content="/gateway/v2"' in html
                assert b'<base href="/gateway/v2/"' in html
                csp = headers["content-security-policy"].lower()
                for directive in ("base-uri 'self'", "object-src 'none'", "frame-src 'none'", "form-action 'none'"):
                    assert directive in csp, directive
                for path in ("/","/_admin/session","/settings","/assets/missing.js",mount+"evil/",mount+"/_admin/no-such"):
                    assert request(port,path)[0]==404,path
                status,headers,_=request(port,mount+"?view=all")
                assert status==308 and headers.get("location")==mount+"/?view=all"
                assert request(port,mount,"POST",{})[0]==404
                js=re.search(rb'src="(\./assets/[^"]+\.js)"',html)
                css=re.search(rb'href="(\./assets/[^"]+\.css)"',html)
                assert js and css
                for asset in (js.group(1),css.group(1),b"./favicon.png",b"./icons/openai.svg"):
                    path=urllib.parse.urljoin(mount+"/",asset.decode())
                    assert request(port,path)[0]==200,path
                    assert request(port,path.removeprefix(mount))[0]==404,path
                assert request(port,admin+"/info")[0]==401
                status,headers,_=request(port,admin+"/login","POST",{"password":PASSWORD})
                assert status==200
                cookie=headers.get("set-cookie")
                assert cookie and f"Path={admin};" in cookie and "HttpOnly" in cookie
                cookie=cookie.split(";",1)[0]
                info=data(port,admin+"/info",cookie=cookie)
                assert info["base_path"]==mount and info["listen"]==f"http://127.0.0.1:{port}{mount}"
                assert request(port,admin+"/session/refresh","POST",{},cookie)[0]==200
                route={"name":"mounted","upstream":f"http://127.0.0.1:{upstream.server_port}/upstream","enabled":True}
                assert request(port,admin+"/routes","PUT",route,cookie,{"Origin":"https://evil.test"})[0]==403
                assert request(port,admin+"/routes","PUT",route,cookie)[0]==204
                body={"model":"fixture","messages":[]}
                assert data(port,mount+"/proxy/mounted/v1/chat/completions?key=a%2Fb","POST",body,status=201)["ok"]
                assert seen[-1][0]=="/upstream/v1/chat/completions?key=a%2Fb"
                assert request(port,"/proxy/mounted/v1/chat/completions","POST",body)[0]==404
                settings=data(port,admin+"/settings",cookie=cookie)
                assert request(port,admin+"/settings","PUT",{**settings,"proxy_prefix":"/relay/llm"},cookie)[0]==200
                assert request(port,mount+"/proxy/mounted/v1/chat/completions","POST",body)[0]==404
                assert data(port,mount+"/relay/llm/mounted/v1/chat/completions?key=a%2Fb","POST",body,status=201)["ok"]
                assert seen[-1][0]=="/upstream/v1/chat/completions?key=a%2Fb"
                flow=data(port,admin+"/flows",cookie=cookie)["items"][0]["id"]
                for path in (mount+"/settings",mount+"/flows",mount+"/flows/"+flow+"/http/headers"):
                    status,_,body=request(port,path)
                    assert status==200 and body==html,path
                    assert request(port,path,"HEAD")[0]==200
                status,headers,_=request(port,admin+"/logout","POST",{},cookie)
                assert status==200 and f"Path={admin};" in headers.get("set-cookie","")
                assert request(port,admin+"/flows",cookie=cookie)[0]==401
            with server(tmp,db,port,extra=("--base-path","/")):
                status,headers,_=request(port,"/_admin/login","POST",{"password":PASSWORD})
                assert status==200 and "Path=/_admin;" in headers.get("set-cookie","")
                cookie=headers["set-cookie"].split(";",1)[0]
                assert data(port,"/_admin/info",cookie=cookie)["base_path"]==""
                assert data(port,"/relay/llm/mounted/v1/chat/completions","POST",{"model":"fixture"},status=201)["ok"]
                assert request(port,mount+"/_admin/session")[0]==404
            for invalid in ("", "gateway", "//", "/foo//bar", "/a/../b", "/a/./b", "/a%2fb", "/a?x", "/a#x", "/a;unsafe", "/a\\b", '/a"b'):
                p=subprocess.run([BIN,"--base-path",invalid,"--db",str(Path(tmp)/"invalid.sqlite")],capture_output=True,timeout=3)
                assert p.returncode!=0 and b"Base path must be" in p.stderr,(invalid,p.stderr)
            assert not (Path(tmp)/"invalid.sqlite").exists()
        finally:
            upstream.shutdown();upstream.server_close()
    print("PASS service mount path, relative assets, SPA deep links, redirects, cookie scope, dynamic proxy prefix and restart at root")

def test_batch_delete_and_cleanup():
    with tempfile.TemporaryDirectory(prefix="llmv-cleanup-") as tmp:
        db = Path(tmp) / "flows.sqlite"
        upstream = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Mock)
        thread = threading.Thread(target=upstream.serve_forever, daemon=True)
        thread.start()
        port = free_port()
        try:
            with server(tmp, db, port, password=PASSWORD):
                # Auth required
                assert request(port, "/_admin/flows/cleanup-count")[0] == 401
                assert request(port, "/_admin/flows/batch-delete", "POST", {"ids": ["x"]})[0] == 401
                assert request(port, "/_admin/flows/cleanup", "POST", {})[0] == 401

                status, headers, _ = request(port, "/_admin/login", "POST", {"password": PASSWORD})
                assert status == 200
                cookie = headers["set-cookie"].split(";", 1)[0]

                # CSRF check
                assert request(port, "/_admin/flows/batch-delete", "POST", {"ids": ["x"]}, cookie, {"Origin": "https://evil.test"})[0] == 403
                assert request(port, "/_admin/flows/cleanup", "POST", {}, cookie, {"Origin": "https://evil.test"})[0] == 403

                # Validation checks
                assert request(port, "/_admin/flows/batch-delete", "POST", {"ids": []}, cookie)[0] == 400
                assert request(port, "/_admin/flows/cleanup-count?from=2000&to=1000", "GET", None, cookie)[0] == 400
                assert request(port, "/_admin/flows/cleanup", "POST", {"from": 2000, "to": 1000}, cookie)[0] == 400

                # Create route and 5 flows
                route = {"name": "demo", "upstream": f"http://127.0.0.1:{upstream.server_port}", "enabled": True}
                assert request(port, "/_admin/routes", "PUT", route, cookie)[0] == 204
                for i in range(5):
                    assert data(port, "/proxy/demo/v1/chat/completions", "POST", {"model": f"m{i}", "messages": []}, status=201)["ok"]

                items = wait_flows(port, count=5, cookie=cookie)["items"]
                assert len(items) == 5

                # Adjust timestamps in SQLite to test deterministic time ranges & pending preservation
                base = 1_700_000_000_000
                con = sqlite3.connect(db)
                for idx, item in enumerate(items):
                    con.execute("UPDATE flows SET started=? WHERE id=?", (base + idx * 10_000, item["id"]))
                # Mark the newest flow (idx=4) as pending to verify it is never deleted
                pending_id = items[4]["id"]
                con.execute("UPDATE flows SET state='pending' WHERE id=?", (pending_id,))
                con.commit()
                con.close()

                # Batch delete items[0], items[1], and pending_id -> should delete 2, preserve pending
                res = data(port, "/_admin/flows/batch-delete", "POST", {"ids": [items[0]["id"], items[1]["id"], pending_id]}, cookie)
                assert res["deleted"] == 2, res
                remaining = data(port, "/_admin/flows", cookie=cookie)["items"]
                assert len(remaining) == 3

                # Cleanup count: all deletable (items[2] at +20s, items[3] at +30s; pending excluded)
                assert data(port, "/_admin/flows/cleanup-count", cookie=cookie)["count"] == 2
                # Range covering only items[2] (+20s)
                c1 = data(port, f"/_admin/flows/cleanup-count?from={base + 15_000}&to={base + 25_000}", cookie=cookie)
                assert c1["count"] == 1, c1

                # Delete that range
                d1 = data(port, "/_admin/flows/cleanup", "POST", {"from": base + 15_000, "to": base + 25_000}, cookie)
                assert d1["deleted"] == 1, d1
                assert data(port, "/_admin/flows/cleanup-count", cookie=cookie)["count"] == 1

                # Delete all remaining deletable flows
                d2 = data(port, "/_admin/flows/cleanup", "POST", {}, cookie)
                assert d2["deleted"] == 1, d2
                assert data(port, "/_admin/flows/cleanup-count", cookie=cookie)["count"] == 0

                # Only pending flow remains
                final_items = data(port, "/_admin/flows", cookie=cookie)["items"]
                assert [f["id"] for f in final_items] == [pending_id]
        finally:
            upstream.shutdown()
            upstream.server_close()
    print("PASS batch-delete and time-range cleanup APIs (auth, CSRF, validation, pending preservation)")

def test_route_ordering():
    with tempfile.TemporaryDirectory(prefix="llmv-route-order-") as tmp:
        db = Path(tmp) / "flows.sqlite"
        port = free_port()
        with server(tmp, db, port, password=PASSWORD):
            assert request(port, "/_admin/routes/reorder", "PUT", {"names": ["z", "a"]})[0] == 401
            status, headers, _ = request(port, "/_admin/login", "POST", {"password": PASSWORD})
            assert status == 200
            cookie = headers["set-cookie"].split(";", 1)[0]

            # Create routes in non-alphabetical order: zeta, alpha, mid
            for name in ("zeta", "alpha", "mid"):
                r = {"name": name, "upstream": f"https://{name}.example.test", "enabled": True}
                assert request(port, "/_admin/routes", "PUT", r, cookie)[0] == 204
            names = [r["name"] for r in data(port, "/_admin/routes", cookie=cookie)]
            assert names == ["zeta", "alpha", "mid"], names

            # Updating an existing route keeps its order
            assert request(port, "/_admin/routes", "PUT", {"name": "zeta", "upstream": "https://zeta2.example.test", "enabled": False}, cookie)[0] == 204
            names = [r["name"] for r in data(port, "/_admin/routes", cookie=cookie)]
            assert names == ["zeta", "alpha", "mid"], names

            # CSRF check on reorder
            assert request(port, "/_admin/routes/reorder", "PUT", {"names": ["mid", "zeta", "alpha"]}, cookie, {"Origin": "https://evil.test"})[0] == 403

            # Reorder to mid, zeta, alpha
            assert request(port, "/_admin/routes/reorder", "PUT", {"names": ["mid", "zeta", "alpha"]}, cookie)[0] == 204
            names = [r["name"] for r in data(port, "/_admin/routes", cookie=cookie)]
            assert names == ["mid", "zeta", "alpha"], names

            # Adding a new route appends to the end
            assert request(port, "/_admin/routes", "PUT", {"name": "beta", "upstream": "https://beta.example.test", "enabled": True}, cookie)[0] == 204
            names = [r["name"] for r in data(port, "/_admin/routes", cookie=cookie)]
            assert names == ["mid", "zeta", "alpha", "beta"], names

        # Order persists across restart
        with server(tmp, db, port):
            status, headers, _ = request(port, "/_admin/login", "POST", {"password": PASSWORD})
            assert status == 200
            cookie = headers["set-cookie"].split(";", 1)[0]
            names = [r["name"] for r in data(port, "/_admin/routes", cookie=cookie)]
            assert names == ["mid", "zeta", "alpha", "beta"], names
    print("PASS route creation ordering, reorder API, CSRF, and restart persistence")

def test_unmatched_warn_logging():
    with tempfile.TemporaryDirectory(prefix="llmv-unmatched-warn-") as tmp:
        db = Path(tmp) / "flows.sqlite"
        port1 = free_port()
        with server(tmp, db, port1, password=PASSWORD):
            assert request(port1, "/proxy/nonexistent/v1/chat/completions", "POST", {"model": "x"})[0] == 404
            assert request(port1, "/v1/chat/completions", "POST", {"model": "x"})[0] == 404
        log1 = (Path(tmp) / f"server-{port1}.log").read_text()
        assert "WARN" in log1 and "unknown route" in log1 and "/proxy/nonexistent/v1/chat/completions" in log1, log1
        assert "no matching proxy prefix" in log1 and "/v1/chat/completions" in log1, log1

        port2 = free_port()
        with server(tmp, db, port2, extra=("--no-warn-unmatched",)):
            assert request(port2, "/proxy/nonexistent/v1/chat/completions", "POST", {"model": "x"})[0] == 404
            assert request(port2, "/v1/chat/completions", "POST", {"model": "x"})[0] == 404
        log2 = (Path(tmp) / f"server-{port2}.log").read_text()
        assert "unmatched request" not in log2, log2
    print("PASS unmatched request console warn logging (default on, --no-warn-unmatched disables)")

def test_async_capture():
    """A stalled writer cannot stall a valid upstream response or WAL reader."""
    with tempfile.TemporaryDirectory(prefix="llmv-capture-") as tmp:
        db=Path(tmp)/"flows.sqlite"
        port=free_port()
        with http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock) as upstream:
            threading.Thread(target=upstream.serve_forever,daemon=True).start()
            try:
                with server(tmp,db,port,extra=("--no-auth","--capture-queue-mib","1","--request-memory-mib","2")):
                    assert request(port,"/_admin/routes","PUT",{"name":"mock","upstream":f"http://127.0.0.1:{upstream.server_port}","enabled":True})[0]==204
                    # Hold a real SQLite write lock until the proxy returns.
                    with sqlite3.connect(db, isolation_level=None) as lock:
                        lock.execute("BEGIN IMMEDIATE")
                        try:
                            t=time.monotonic()
                            assert data(port,"/proxy/mock/v1/chat/completions","POST",{"model":"blocked-writer","messages":[]},status=201)["ok"]
                            assert time.monotonic()-t<2.0
                            assert data(port,"/_admin/flows")["total"]==0
                            assert data(port,"/_admin/routes")[0]["name"]=="mock"
                        finally: lock.execute("ROLLBACK")
                    row=wait_flows(port,"/_admin/flows?model=blocked-writer")["items"][0]
                    assert row["state"]=="complete"
                    # An oversize capture queue reservation drops the body rather than
                    # the forward request; metadata and terminal state remain.
                    payload={"model":"over-budget","messages":[{"role":"user","content":"x"*(1536*1024)}]}
                    assert data(port,"/proxy/mock/v1/chat/completions","POST",payload,status=201)["echo"]==payload
                    row=wait_flows(port,"/_admin/flows?model=over-budget")["items"][0]
                    detail=data(port,"/_admin/flows/"+row["id"])
                    assert row["req_truncated"] and detail["request_body"]==""
                    info=data(port,"/_admin/info")["performance"]
                    assert info["storage"]["dropped_capture_bytes"]>=1536*1024,info
                    # Unknown-length/chunked callers charge actual bytes instead
                    # of reserving their whole configured per-request maximum.
                    chunked = http.client.HTTPConnection("127.0.0.1",port,timeout=5)
                    try:
                        chunked.request("POST","/proxy/mock/v1/chat/completions",
                            iter([b'{"model":"chunked-memory",',b'"messages":[]}']),
                            {"Content-Type":"application/json"},encode_chunked=True)
                        response=chunked.getresponse()
                        assert response.status==201,response.status
                        assert json.loads(response.read())["echo"]["model"]=="chunked-memory"
                    finally: chunked.close()
                    assert wait_flows(port,"/_admin/flows?model=chunked-memory")["total"]==1
                    # Global request memory budget is independent from capture storage.
                    # A rejected Content-Length need not be uploaded (and clients
                    # writing the entire body without Expect may see a closed socket).
                    oversized = http.client.HTTPConnection("127.0.0.1",port,timeout=5)
                    try:
                        oversized.putrequest("POST","/proxy/mock/v1/chat/completions")
                        oversized.putheader("Content-Type","application/json")
                        oversized.putheader("Content-Length",str(3*1024**2))
                        oversized.putheader("Expect","100-continue")
                        oversized.endheaders()
                        response=oversized.getresponse()
                        assert response.status==503, response.status
                        response.read()
                    finally: oversized.close()
                    assert data(port,"/_admin/info")["performance"]["storage"]["request_rejected"]==1
                    assert data(port,"/_admin/flows?model=reject")["total"]==0
                    # Split SSE lines and multiple choices must not lose finish reason;
                    # large non-stream JSON is parsed outside the writer transaction.
                    for stream, expected, count in [(True,"stop",1),(False,"length",2)]:
                        result=request(port,"/proxy/mock/v1/chat/completions","POST",{"model":"finish-reason-fixture","messages":[],"stream":stream})
                        assert result[0]==200
                        rows=wait_flows(port,"/_admin/flows?model=finish-reason-fixture",count=count)["items"]
                        item=next(r for r in rows if r["finish_reason"]==expected)
                        assert item["state"]=="complete"
                        assert request(port,"/_admin/flows/"+item["id"]+"/body/response")[2]==result[2]
                with server(tmp,db,port):
                    assert wait_flows(port,count=5)["total"]==5
            finally: upstream.shutdown()
    print("PASS async fail-open capture, independent WAL reads, bounded capture and request memory, restart")

if __name__ == "__main__":
    main()
    test_default_database()
    test_client_identity()
    test_host_icons()
    test_message_count()
    test_proxy_prefix_and_spa()
    test_service_base_path()
    test_batch_delete_and_cleanup()
    test_route_ordering()
    test_unmatched_warn_logging()
    test_async_capture()
    from relay_compat import run as verify_relays
    verify_relays(server, free_port, request, data)
