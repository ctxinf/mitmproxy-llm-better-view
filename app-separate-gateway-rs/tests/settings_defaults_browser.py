"""Verify Settings default hints against compiled frontend, without contacting a real server.

Build web/dist first; requires Python Playwright and Chromium (CHROMIUM_PATH optional).
Most fixture values are deliberately non-default to catch current-value tooltips.
"""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "web/dist"
ORIGIN = "http://gateway.test"
DEFAULT_HINTS = {
    "Capture limit per direction (MiB)": "8 MiB per direction",
    "Max request body size (MiB)": "32 MiB",
    "Time group gap (minutes)": "30 minutes",
    "Live polling interval (seconds)": "5 seconds",
    "Require admin password": "Enabled",
    "New admin password (leave blank to retain current)": "blank",
    "Host icons": "No host overrides",
    "Summary fields": "fields enabled",
    "Site icon and title": "Enabled",
    "Floating message navigator": "Enabled",
}
STORAGE = """
localStorage.setItem('llmv:v2:pollSeconds', '10');
localStorage.setItem('llmv:showBrand', 'false');
localStorage.setItem('llmv:showFloatNav', 'false');
localStorage.setItem('llmv:v1:summaryVisibility', JSON.stringify({model: false}));
"""


def serve(route, base=""):
    path = urlparse(route.request.url).path
    if base:
        assert path.startswith(base + "/"), path  # Nothing escapes deployment mount.
        path = path.removeprefix(base)
    assert route.request.method == "GET", (route.request.method, path)
    responses = {
        "_admin/session": {"authenticated": True, "auth_enabled": False},
        "_admin/settings": {"proxy_prefix": "/custom", "gap_minutes": 45, "auth_enabled": False,
                            "capture_bytes": 12 * 1048576, "max_request_bytes": 40 * 1048576},
        "_admin/routes": [{"name": "demo", "enabled": True, "upstream": "https://example.test"}],
        "_admin/host-icons": {"example.test": {"kind": "builtin", "id": "claude"}},
        "_admin/info": {"server": {"version": "test", "build_hash": "abc", "build_time": 0},
                        "listen": ORIGIN, "startup_args": [], "db_path": "fixture", "db_bytes": 0,
                        "wal_bytes": 0, "flow_count": 0, "session": None},
        "_admin/flows": {"items": [], "total": 0},
        "_admin/facets": {"standards": [], "hosts": [], "models": [], "keys": []},
    }
    if path.startswith("/_admin/"):
        key = path.lstrip("/")
        return route.fulfill(status=200 if key in responses else 404,
                             json=responses.get(key, {"error": "not found"}))
    file = DIST / path.lstrip("/")
    if file.is_file():
        return route.fulfill(path=file)
    template = (DIST / "index.html").read_text().replace(
        'name="llmv-base-path" content=""', f'name="llmv-base-path" content="{base}"'
    ).replace('<base href="/"', f'<base href="{base}/"')
    route.fulfill(content_type="text/html", body=template)


def get_hint(page, label):
    trigger = page.get_by_role("button", name=f"Default value for {label}", exact=True)
    expect(trigger).to_have_count(1)
    tooltip_id = trigger.get_attribute("aria-describedby")
    assert tooltip_id, label
    return trigger, page.locator(f'[role="tooltip"][id="{tooltip_id}"]')


def check_position_and_theme(page, tooltip):
    box = tooltip.bounding_box()
    view = page.viewport_size
    assert box is not None and view is not None
    assert 0 <= box["x"] and box["x"] + box["width"] <= view["width"] + 1, box
    assert 0 <= box["y"] and box["y"] + box["height"] <= view["height"] + 1, box
    # Its computed colors must follow the same tokens as the active app theme.
    assert tooltip.evaluate("""el => {
        const probe = document.createElement("div");
        probe.style.backgroundColor = "var(--cf-surface)";
        probe.style.color = "var(--cf-text)";
        document.body.appendChild(probe);
        const actual = getComputedStyle(el), expected = getComputedStyle(probe);
        const matches = actual.backgroundColor === expected.backgroundColor && actual.color === expected.color;
        probe.remove();
        return matches;
    }""")


def setup_page(context, base=""):
    page = context.new_page()
    page.route("**/*", lambda route: serve(route, base))
    page.add_init_script(STORAGE)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(ORIGIN + base + "/settings")
    return page, errors


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        context = browser.new_context(viewport={"width": 1024, "height": 760}, color_scheme="light")
        page, errors = setup_page(context)
        expect(page.get_by_role("spinbutton", name="Capture limit per direction (MiB)")).to_have_value("12")
        expect(page.get_by_role("spinbutton", name="Max request body size (MiB)")).to_have_value("40")
        expect(page.get_by_role("spinbutton", name="Time group gap (minutes)")).to_have_value("45")
        expect(page.get_by_role("combobox", name="Live polling interval (seconds)")).to_have_value("10")
        expect(page.get_by_role("switch", name="Require admin password")).to_have_attribute("aria-checked", "false")
        expect(page.get_by_role("switch", name="Show site icon and title")).to_have_attribute("aria-checked", "false")
        expect(page.get_by_role("button", name="Configure (15/16) ›")).to_be_visible()
        expect(page.get_by_role("button", name="Configure (1) ›")).to_be_visible()
        expect(page.locator(".cf-info-hint")).to_have_count(len(DEFAULT_HINTS))

        for theme in ["light", "dark"]:
            page.emulate_media(color_scheme=theme)
            expect(page.locator("html")).to_have_attribute("data-theme", theme)
            for label, default in DEFAULT_HINTS.items():
                trigger, tooltip = get_hint(page, label)
                expect(tooltip).not_to_be_visible()
                trigger.hover()
                expect(tooltip).to_be_visible()
                expect(tooltip).to_contain_text("Default:")
                expect(tooltip).to_contain_text(default)
                check_position_and_theme(page, tooltip)
                page.mouse.move(0, 0)
                expect(tooltip).not_to_be_visible()

        trigger, tooltip = get_hint(page, "Capture limit per direction (MiB)")
        page.get_by_role("spinbutton", name="Capture limit per direction (MiB)").focus()
        page.keyboard.press("Shift+Tab")
        expect(trigger).to_be_focused()
        expect(tooltip).to_be_visible()
        page.keyboard.press("Escape")
        expect(tooltip).not_to_be_visible()
        assert not errors, errors
        context.close()

        # Touch opens and dismisses the real tooltip; narrow view stays within viewport.
        touch = browser.new_context(viewport={"width": 390, "height": 650}, has_touch=True, color_scheme="light")
        mobile, errors = setup_page(touch, "/nested/gateway")
        expect(mobile.get_by_role("button", name=f"Copy client base URL: {ORIGIN}/nested/gateway/custom/demo")).to_be_visible()
        trigger, tooltip = get_hint(mobile, "New admin password (leave blank to retain current)")
        trigger.tap()
        expect(tooltip).to_be_visible()
        check_position_and_theme(mobile, tooltip)
        trigger.tap()
        expect(tooltip).not_to_be_visible()
        assert not errors, errors
        browser.close()
    print("PASS Settings default hints: exact defaults despite non-default fixture values, light/dark hover, keyboard/Escape, touch tap, mounted route URL, viewport positioning")


if __name__ == "__main__":
    run()
