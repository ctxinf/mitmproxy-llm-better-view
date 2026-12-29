"""Full browser regression for a real gateway mounted below a nested base path."""
import http.server
import os
from pathlib import Path
import tempfile
import threading
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
import integration as i


def run():
    mount = "/nested/gateway"
    with tempfile.TemporaryDirectory(prefix="gateway-base-browser-") as tmp:
        db = Path(tmp) / "flows.sqlite"
        port = i.free_port()
        origin = f"http://127.0.0.1:{port}"
        base = origin + mount
        upstream = http.server.ThreadingHTTPServer(("127.0.0.1", 0), i.Mock)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        try:
            with i.server(tmp, db, port, extra=("--base-path", mount), password=i.PASSWORD, ready_path=mount + "/"):
                with sync_playwright() as p:
                    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--no-sandbox", "--disable-dev-shm-usage"])
                    context = browser.new_context(viewport={"width":1280,"height":900}, permissions=["clipboard-read","clipboard-write"])
                    page = context.new_page()
                    errors, escaped = [], []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.on("request", lambda req: escaped.append(req.url) if req.url.startswith(origin) and not urlparse(req.url).path.startswith(mount + "/") and urlparse(req.url).path != mount else None)
                    page.goto(base + "/")
                    logo = page.locator(".cf-login-brand img")
                    expect(logo).to_have_attribute("src", mount + "/logo.png")
                    assert logo.evaluate("img=>img.complete && img.naturalWidth>0")
                    page.get_by_label("Admin password").fill(i.PASSWORD)
                    page.get_by_role("button", name="Sign in").click()
                    expect(page.get_by_role("link", name="Home")).to_be_visible()
                    assert any(c["name"]=="llmv_session" and c["path"]==mount+"/_admin" for c in context.cookies()), context.cookies()
                    route={"name":"local","upstream":f"http://127.0.0.1:{upstream.server_port}/base","enabled":True}
                    assert page.request.put(base+"/_admin/routes",data=route).status==204
                    assert page.request.put(base+"/_admin/host-icons/127.0.0.1",data={"kind":"builtin","id":"deepseek"}).status==204
                    assert page.request.post(base+"/proxy/local/v1/chat/completions",data={"model":"fixture","messages":[{"role":"user","content":"hello mounted gateway"}]},headers={"User-Agent":"pi/1.12.0"}).status==201
                    page.goto(base+"/")
                    row=page.locator("button.cf-flow-row").first
                    provider=row.locator("img.cf-provider-icon")
                    expect(provider).to_have_attribute("src",mount+"/icons/host-icons/deepseek.svg")
                    assert provider.evaluate("img=>img.complete && img.naturalWidth>0")
                    client=row.locator(".cf-client-icon img")
                    expect(client).to_have_attribute("src",mount+"/icons/client-tools/pi.svg")
                    assert client.evaluate("img=>img.complete && img.naturalWidth>0")
                    row.click()
                    tab=page.get_by_role("tab",name="Response",exact=True)
                    assert tab.get_attribute("href").startswith(mount+"/flows/")
                    tab.click()
                    expect(tab).to_have_attribute("aria-selected","true")
                    page.reload()
                    expect(tab).to_have_attribute("aria-selected","true")
                    http_tab=page.get_by_role("tab",name="HTTP",exact=True)
                    http_tab.click()
                    expect(http_tab).to_have_attribute("aria-selected","true")
                    assert page.url.startswith(base+"/flows/") and "/http" in page.url
                    page.get_by_role("link",name="Settings").click()
                    expect(page).to_have_url(base+"/settings")
                    copy=page.get_by_role("button", name="Copy client base URL: "+base+"/proxy/local")
                    expect(copy).to_be_visible()
                    copy.click()
                    assert page.evaluate("navigator.clipboard.readText()") == base+"/proxy/local"
                    page.get_by_role("button",name="Sign out").click()
                    expect(page.get_by_label("Admin password")).to_be_visible()
                    expect(page).to_have_url(base+"/")
                    assert not any(c["name"]=="llmv_session" for c in context.cookies())
                    assert not escaped, escaped
                    assert not errors, errors
                    browser.close()
        finally:
            upstream.shutdown()
            upstream.server_close()
    print("PASS mounted gateway: real login/cookie, assets, captured traffic icons, deep links, route URL/clipboard and logout")


if __name__ == "__main__":
    run()
