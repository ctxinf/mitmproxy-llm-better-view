#!/usr/bin/env python3
"""Integrated UI smoke test against a disposable, running gateway with admin auth disabled."""
from datetime import datetime
from zoneinfo import ZoneInfo
import os
import sys
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

BASE = sys.argv[1].rstrip("/")
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else os.getenv("CHROMIUM_PATH")
NAME = "settings-ui-test-" + uuid4().hex[:6]
UPSTREAM = "http://127.0.0.1:12345/demo"
TZ = "Asia/Tokyo"


def ensure(response):
    assert response.ok, (response.status, response.text())
    return response


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM,
        args=["--no-sandbox", "--disable-dev-shm-usage"],
    )
    context = browser.new_context(
        viewport={"width": 1280, "height": 900},
        timezone_id=TZ,
        permissions=["clipboard-read", "clipboard-write"],
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    request = context.request
    session = ensure(request.get(BASE + "/_admin/session")).json()
    assert session["authenticated"] and not session["auth_enabled"], "Use a throwaway no-auth gateway for this test"
    initial = ensure(request.get(BASE + "/_admin/settings")).json()
    old = initial["proxy_prefix"]
    new = "/gateway-ui-" + uuid4().hex[:6] + "/local"
    route = {"name": NAME, "upstream": UPSTREAM, "enabled": True}
    ensure(request.put(BASE + "/_admin/routes", data=route))
    try:
        page.goto(BASE + "/settings")
        prefix = page.get_by_role("textbox", name="Proxy path prefix")
        expect(prefix).to_have_value(old)
        save = page.get_by_role("button", name="Save prefix")
        expect(save).to_be_disabled()

        # Both exact endpoints, with no trailing punctuation, are clear inline code.
        row = page.locator(".cf-rp-row").filter(has=page.get_by_role("textbox", name="Route name").and_(page.locator(f'[value="{NAME}"]')))
        expect(row).to_have_count(1)
        old_url = BASE + old + "/" + NAME
        upstream_btn = row.get_by_role("button", name="Copy upstream URL: " + UPSTREAM)
        old_btn = row.get_by_role("button", name="Copy client base URL: " + old_url)
        expect(upstream_btn.locator("code")).to_have_text(UPSTREAM + "/**")
        expect(old_btn.locator("code")).to_have_text(old_url + "/**")
        status = row.locator(".cf-rp-row__status")
        assert status.locator("code").all_text_contents() == [old_url + "/**", UPSTREAM + "/**"]
        assert "=>" in status.inner_text()
        assert not status.inner_text().strip().endswith(".")
        upstream_btn.click()
        expect(page.get_by_text("Upstream URL copied", exact=True)).to_be_visible()
        assert page.evaluate("navigator.clipboard.readText()") == UPSTREAM
        old_btn.click()
        expect(page.get_by_text("Base URL copied", exact=True)).to_be_visible()
        assert page.evaluate("navigator.clipboard.readText()") == old_url

        prefix.fill("/_admin/block")
        save.click()
        expect(page.locator(".cf-rp-prefix [role=alert]")).to_contain_text("reserved")
        assert ensure(request.get(BASE + "/_admin/settings")).json()["proxy_prefix"] == old
        expect(old_btn).to_be_visible()

        # Prefix saves independently; draft capture settings are not persisted or lost.
        capture = page.get_by_role("spinbutton", name="Capture limit per direction (MiB)")
        orig_mib = float(capture.input_value())
        draft_mib = orig_mib + 1 if orig_mib < 64 else orig_mib - 1
        draft = str(int(draft_mib)) if draft_mib.is_integer() else str(draft_mib)
        capture.fill(draft)
        prefix.fill(new)
        expect(old_btn).to_be_visible()
        save.click()
        expect(save).to_be_disabled()
        new_url = BASE + new + "/" + NAME
        new_btn = row.get_by_role("button", name="Copy client base URL: " + new_url)
        expect(new_btn.locator("code")).to_have_text(new_url + "/**")
        expect(capture).to_have_value(draft)
        persisted = ensure(request.get(BASE + "/_admin/settings")).json()
        assert persisted["proxy_prefix"] == new
        assert persisted["capture_bytes"] == initial["capture_bytes"]
        assert persisted["auth_enabled"] == initial["auth_enabled"]
        page.reload()
        expect(prefix).to_have_value(new)
        expect(new_btn).to_be_visible()
        expect(capture).to_have_value(str(int(orig_mib)) if orig_mib.is_integer() else str(orig_mib))

        brand = page.get_by_role("switch", name="Show top bar logo and title")
        expect(brand).to_have_attribute("aria-checked", "true")
        expect(page.locator(".cf-brand-logo")).to_be_visible()
        brand.click()
        expect(brand).to_have_attribute("aria-checked", "false")
        expect(page.locator(".cf-brand-logo")).to_have_count(0)
        expect(page.locator(".cf-brand__title")).to_have_count(0)
        page.reload()
        expect(brand).to_have_attribute("aria-checked", "false")
        expect(page.locator(".cf-brand-logo")).to_have_count(0)
        brand.click()
        expect(page.locator(".cf-brand-logo")).to_be_visible()
        expect(brand).to_have_attribute("aria-checked", "true")

        repo = page.get_by_role("link", name="GitHub · ctxinf/mitmproxy-llm-better-view")
        expect(repo).to_have_attribute("href", "https://github.com/ctxinf/mitmproxy-llm-better-view")
        expect(repo).to_have_attribute("target", "_blank")

        # An unrelated form must not revert a newer prefix saved in another tab.
        external_prefix = new + "/external"
        current = ensure(request.get(BASE + "/_admin/settings")).json()
        ensure(request.put(BASE + "/_admin/settings", data={**current, "proxy_prefix": external_prefix}))
        expect(prefix).to_have_value(new)
        capture.fill(draft)
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="Save settings", exact=True).click()
        expect(prefix).to_have_value(external_prefix)
        assert ensure(request.get(BASE + "/_admin/settings")).json()["proxy_prefix"] == external_prefix

        # Millisecond timestamp is rendered in the selected browser local timezone.
        info = ensure(request.get(BASE + "/_admin/info")).json()
        ms = info["server"]["build_time"]
        assert isinstance(ms, (int, float)) and ms > 0, ms
        local = datetime.fromtimestamp(ms / 1000, tz=ZoneInfo(TZ)).strftime("%Y-%m-%d %H:%M")
        expect(page.locator("#settings-basic")).to_contain_text(local)
        expect(page.locator(".cf-version-badge")).to_contain_text(local)

        # Narrow screens must wrap URL chips within their status; no trailing punctuation.
        page.set_viewport_size({"width": 390, "height": 844})
        status = row.locator(".cf-rp-row__status")
        status.scroll_into_view_if_needed()
        assert status.evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
        assert not errors, errors
        print("PASS: Settings URL chips & exact clipboard, prefix validation/save/reload without committing other edits or reverting newer prefix, brand preference persisted, repo hyperlink, local timestamp, narrow URL wrapping")
    finally:
        # Never leave the temporary prefix or route.
        ensure(request.put(BASE + "/_admin/settings", data=initial))
        ensure(request.delete(BASE + "/_admin/routes/" + NAME))
        context.close()
        browser.close()
