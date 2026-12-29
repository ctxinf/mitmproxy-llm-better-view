"""Actual embedded release binary and local mock upstream, isolated DB."""
import os
from pathlib import Path
import http.server, threading, tempfile, uuid
from playwright.sync_api import sync_playwright, expect
import integration as i

with tempfile.TemporaryDirectory(prefix='gateway-browser-') as tmp:
    port = i.free_port()
    origin = f'http://127.0.0.1:{port}'
    upstream = http.server.ThreadingHTTPServer(('127.0.0.1', 0), i.Mock)
    thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    thread.start()
    try:
        with i.server(tmp, Path(tmp)/'flows.sqlite', port, extra=('--no-auth',)):
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'), args=['--no-sandbox','--disable-dev-shm-usage'])
                page = browser.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(origin)
                first = page.get_by_role('link', name='Configure your first route')
                expect(first).to_be_visible()
                first.click()
                expect(page).to_have_url(origin+'/settings#settings-routes')
                settings = i.data(port,'/_admin/settings')
                assert i.request(port,'/_admin/settings','PUT',{**settings,'proxy_prefix':'/relay/custom'})[0] == 200
                assert i.request(port,'/_admin/routes','PUT',{'name':'local','upstream':f'http://127.0.0.1:{upstream.server_port}/base','enabled':True})[0] == 204
                page.go_back()
                expect(page.get_by_role('button',name=f'{origin}/relay/custom/local')).to_be_visible()
                assert i.request(port,'/relay/custom/local/v1/chat/completions?stream=false','POST',{'model':'browser-smoke','messages':[{'role':'system','content':'style'},{'role':'user','content':'test'}]})[0] == 201
                page.reload()
                row = page.locator('button.cf-flow-row').first
                expect(row).to_be_visible()
                assert page.get_by_role('button',name=f'{origin}/relay/custom/local').count() == 0
                page.get_by_role('button', name='Display', exact=False).click()
                dialog = page.get_by_role('dialog',name='Display options')
                # These checkbox labels are independent, and both default to off.
                method = dialog.get_by_text('Method',exact=True)
                path = dialog.get_by_text('Path',exact=True)
                count = dialog.get_by_role('checkbox',name='Message count')
                badge = row.locator('.cf-flow-row__message-count')
                expect(count).not_to_be_checked()
                expect(badge).to_have_count(0)
                count.check()
                expect(badge).to_have_text('[2]')
                expect(badge).to_have_attribute('title','Message count: 2 items in request.messages; not conversation turns')
                method.click()
                expect(row.locator('.cf-method')).to_have_text('POST')
                expect(row.locator('.cf-flow-row__path')).to_have_count(0)
                path.click()
                expect(row.locator('.cf-flow-row__path')).to_have_text('/base/v1/chat/completions')
                assert '?stream=false' in row.locator('.cf-flow-row__path').get_attribute('title')
                method.click()
                expect(row.locator('.cf-method')).to_have_count(0)
                page.keyboard.press('Escape')
                row.click()
                row.click()
                expect(page.get_by_role('tab', name='Request',exact=True)).to_have_attribute('aria-selected','true')
                f = i.data(port,'/_admin/flows')['items'][0]['id']
                page.get_by_role('tab', name='Response',exact=True).click()
                expect(page).to_have_url(f'{origin}/flows/{f}/response')
                page.reload()
                expect(page.get_by_role('tab',name='Response',exact=True)).to_have_attribute('aria-selected','true')
                page.get_by_role('tab',name='HTTP',exact=True).click()
                page.get_by_role('tab',name='Timing',exact=True).click()
                expect(page).to_have_url(f'{origin}/flows/{f}/http/timing')
                page.reload()
                expect(page.get_by_role('tab',name='Timing',exact=True)).to_have_attribute('aria-selected','true')
                page.go_back()
                expect(page.get_by_role('tab',name='Headers',exact=True)).to_have_attribute('aria-selected','true')
                page.go_forward()
                expect(page.get_by_role('tab',name='Timing',exact=True)).to_have_attribute('aria-selected','true')
                page.goto(f'{origin}/flows/{uuid.uuid4()}/response')
                expect(page.get_by_text('This request no longer exists.')).to_be_visible()
                assert not errors, errors
                browser.close()
                print('PASS real browser: empty route states, actual captured HTTP request, independent Method and Path options, detail tabs and history/deep links, missing flow, no JS errors')
    finally:
        upstream.shutdown()
        upstream.server_close()
