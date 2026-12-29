"""Exercise host icon configuration via the real gateway and Chromium.
Pass the release binary path; optionally set CHROMIUM_PATH.
"""
import http.server
import json
import os
from pathlib import Path
import tempfile
import threading
from playwright.sync_api import expect, sync_playwright

import integration as i

SVG = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="1" y="1" width="22" height="22" rx="4" fill="#0088ff"/></svg>'


def run():
    with tempfile.TemporaryDirectory(prefix="gateway-host-icons-") as tmp:
        port = i.free_port()
        origin = f"http://127.0.0.1:{port}"
        db = Path(tmp) / "flows.sqlite"
        upstream = http.server.ThreadingHTTPServer(("127.0.0.1", 0), i.Mock)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        try:
            with i.server(tmp, db, port, extra=("--no-auth",)):
                local = f"http://127.0.0.1:{upstream.server_port}/base"
                for route in (
                    {"name":"local","upstream":local,"enabled":True},
                    {"name":"duplicate","upstream":"http://127.0.0.1:32101","enabled":False},
                    {"name":"other","upstream":"https://example.test/v1","enabled":False},
                ):
                    assert i.request(port,"/_admin/routes","PUT",route)[0]==204
                assert i.request(port,"/_admin/host-icons/saved.example","PUT",{"kind":"builtin","id":"openrouter"})[0]==204
                with sync_playwright() as p:
                    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox","--disable-dev-shm-usage"])
                    context = browser.new_context(viewport={"width":1280,"height":900}, permissions=["clipboard-read","clipboard-write"])
                    page = context.new_page()
                    errors=[]
                    page.on("pageerror",lambda e:errors.append(str(e)))
                    page.goto(origin+"/settings")
                    configure=page.get_by_role("button",name="Configure",exact=False)
                    configure.click()
                    dialog=page.get_by_role("dialog",name="Host icons")
                    expect(dialog).to_be_visible()
                    rows=dialog.locator(".cf-host-icon-row")
                    expect(rows).to_have_count(3)
                    assert set(rows.locator(".cf-host-icon-host").all_text_contents())=={"127.0.0.1","example.test","saved.example"}
                    # No old saved host is dropped, despite being absent from current routes.
                    expect(dialog.get_by_role("button",name="Configure icon for saved.example").locator("img")).to_have_attribute("src","/icons/host-icons/openrouter.svg")
                    dialog.get_by_role("button",name="Configure icon for 127.0.0.1").click()
                    picker=page.get_by_role("dialog",name="Choose host icon")
                    expect(picker.get_by_role("button",name="Default",exact=True)).to_have_attribute("aria-pressed","true")
                    expect(picker.locator(".cf-host-icon-choice")).to_have_count(24)
                    picker.get_by_role("button",name="DeepSeek",exact=True).click()
                    picker.get_by_role("button",name="Save",exact=True).click()
                    expect(dialog.get_by_role("button",name="Configure icon for 127.0.0.1").locator("img")).to_have_attribute("src","/icons/host-icons/deepseek.svg")
                    assert i.data(port,"/_admin/host-icons")["127.0.0.1"]=={"kind":"builtin","id":"deepseek"}
                    dialog.get_by_role("button",name="Close host icons").click()
                    # New path mapping uses local first, both wildcard suffixes, clipboard still base URL.
                    local_status=page.locator(".cf-rp-row__status").filter(has=page.get_by_role("button",name="Copy client base URL: "+origin+"/proxy/local"))
                    expect(local_status.locator("code")).to_have_count(2)
                    assert local_status.locator("code").all_text_contents() == [origin+"/proxy/local/**",local+"/**"]
                    local_status.get_by_role("button",name="Copy client base URL: "+origin+"/proxy/local").click()
                    assert page.evaluate("navigator.clipboard.readText()")==origin+"/proxy/local"
                    assert i.request(port,"/proxy/local/v1/chat/completions","POST",{"model":"fixture","messages":[{"role":"user","content":"hello"}]})[0]==201
                    page.get_by_role("link",name="Home").click()
                    row=page.locator("button.cf-flow-row").first
                    expect(row.locator("img.cf-provider-icon")).to_have_attribute("src","/icons/host-icons/deepseek.svg")
                    row.click()
                    expect(page.locator(".cf-protocol-trigger img")).to_have_attribute("src","/icons/host-icons/deepseek.svg")
                    expect(page.locator(".cf-protocol-trigger")).to_have_attribute("title",__import__("re").compile("Protocol: OpenAI"))
                    page.reload()
                    expect(page.locator(".cf-protocol-trigger img")).to_have_attribute("src","/icons/host-icons/deepseek.svg")
                    # Upload limit and valid SVG using the actual file input; save to SQLite.
                    page.get_by_role("link",name="Settings").click()
                    configure.click()
                    dialog.get_by_role("button",name="Configure icon for 127.0.0.1").click()
                    upload=picker.locator('input[type=file]')
                    upload.set_input_files({"name":"large.svg","mimeType":"image/svg+xml","buffer":b"x"*32769})
                    expect(picker.get_by_role("alert")).to_contain_text("32 KB")
                    upload.set_input_files({"name":"custom.svg","mimeType":"image/svg+xml","buffer":SVG})
                    expect(picker.get_by_text("Uploaded image selected")).to_be_visible()
                    picker.get_by_role("button",name="Save",exact=True).click()
                    expect(dialog.get_by_role("button",name="Configure icon for 127.0.0.1").locator("img")).to_have_attribute("src",__import__("re").compile(r"^data:image/svg\+xml;base64,"))
                    assert i.data(port,"/_admin/host-icons")["127.0.0.1"]["kind"]=="upload"
                    dialog.get_by_role("button",name="Close host icons").click()
                    page.get_by_role("link",name="Home").click()
                    expect(row.locator("img.cf-provider-icon")).to_have_attribute("src",__import__("re").compile(r"^data:image/svg\+xml;base64,"))
                    row.click()
                    expect(page.locator(".cf-protocol-trigger img")).to_have_attribute("src",__import__("re").compile(r"^data:image/svg\+xml;base64,"))
                    assert page.locator(".cf-protocol-trigger img").evaluate("(el)=>el.complete && el.naturalWidth > 0")
                    # Clear restores original protocol icon, not route classification.
                    page.get_by_role("link",name="Settings").click()
                    configure.click()
                    dialog.get_by_role("button",name="Configure icon for 127.0.0.1").click()
                    picker.get_by_role("button",name="Default",exact=True).click()
                    picker.get_by_role("button",name="Save",exact=True).click()
                    expect(dialog.get_by_role("button",name="Configure icon for 127.0.0.1").locator("img")).to_have_count(0)
                    dialog.get_by_role("button",name="Close host icons").click()
                    page.get_by_role("link",name="Home").click()
                    expect(row.locator("img.cf-provider-icon")).to_have_attribute("src","/icons/openai.svg")
                    assert not errors, errors
                    browser.close()
            # Saved orphan stays after restart, cleared default stays absent.
            with i.server(tmp,db,port):
                assert i.data(port,"/_admin/host-icons")=={"saved.example":{"kind":"builtin","id":"openrouter"}}
        finally:
            upstream.shutdown()
            upstream.server_close()
    print("PASS host icon union, 23 local presets, actual list/detail overrides, SVG upload/limit/clear/restart, route mapping and clipboard")


if __name__ == "__main__":
    run()
