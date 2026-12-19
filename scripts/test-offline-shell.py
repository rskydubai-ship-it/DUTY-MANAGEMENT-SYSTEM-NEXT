"""Run with Python Playwright and Chromium. No HTTP server or backend needed."""
from os import environ
from pathlib import Path
from shutil import which
from sys import argv
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path(argv[1]).resolve(strict=True)
origin = "https://offline.invalid"
errors = []
served = set()
api_attempts = set()
pending = []
login_mode = None
actions = []


def local_only(route):
    url = urlsplit(route.request.url)
    if (url.scheme, url.netloc) != ("https", "offline.invalid"):
        errors.append("External request: " + url.netloc)
        return route.abort()
    if url.path.startswith("/api/"):
        api_attempts.add(url.path)
        if route.request.method == "POST":
            assert url.path == "/api/auth"
            actions.append(route.request.post_data_json["action"])
            if login_mode == "invalid":
                return route.fulfill(json={"success": False})
            if login_mode == "denied":
                return route.fulfill(status=401, json={"error": "Access denied"})
            if login_mode == "timeout":
                pending.append(route)
                return
        if stall:
            pending.append(route)
            return
        return route.abort("internetdisconnected")
    path = (root / (url.path.lstrip("/") or "index.html")).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        errors.append("Missing local resource: " + url.path)
        return route.abort()
    served.add(path.suffix)
    route.fulfill(path=path)


with sync_playwright() as playwright:
    chrome_path = (
        environ.get("CHROME_PATH")
        or which("chromium")
        or next(
            (
                p
                for p in (
                    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                )
                if Path(p).is_file()
            ),
            None,
        )
    )
    browser = playwright.chromium.launch(executable_path=chrome_path)
    for stall in (False, True):
        api_attempts.clear()
        served.clear()
        context = browser.new_context(
            service_workers="block", offline=True, viewport={"width": 360, "height": 800}
        )
        context.route("**/*", local_only)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin, wait_until="load" if stall else "networkidle")
        assert page.evaluate("navigator.onLine === false")
        assert page.evaluate("""async () => {
            await document.fonts.ready;
            return Array.from(document.fonts).some(font => font.status === 'loaded') &&
                Array.from(document.styleSheets).some(sheet => sheet.href?.startsWith(
                    location.origin + '/_next/static/css/') && sheet.cssRules.length > 0);
        }""")
        for label in ("DUTY PUNCH", "EMPLOYEE LOGIN", "ADMIN LOGIN", "REGISTER"):
            expect(page.get_by_text(label, exact=True)).to_be_visible()
        for label, name in (
            ("EMPLOYEE LOGIN", "Employee Login"),
            ("ADMIN LOGIN", "Administrator Login"),
        ):
            page.get_by_text(label, exact=True).click()
            expect(page.get_by_role("heading", name=name, exact=True)).to_be_visible()
            page.get_by_text("Back to Home").click()
            expect(page.get_by_text("DUTY PUNCH", exact=True)).to_be_visible()

        if "/api/auth" not in api_attempts or (stall and not pending):
            raise RuntimeError("Expected a session request during launch")
        if errors or not {".html", ".js", ".css", ".woff2", ".png"} <= served:
            raise RuntimeError((errors, served))
        print("Navigation passed with", "stalled" if stall else "blocked",
              "requests:", sorted(api_attempts))
        if pending:
            stall = False
            for route in pending:
                route.abort("internetdisconnected")
            page.wait_for_load_state("networkidle")
            pending.clear()
        else:
            page.goto(origin + "/offline.html")
            page.get_by_role("button", name="Retry Connection").click()
            expect(page).to_have_url(origin + "/")
            expect(page.get_by_text("DUTY PUNCH", exact=True)).to_be_visible()
            assert not errors, errors
            print("Offline fallback retry returned to the local root")
        context.close()
    for role in ("EMPLOYEE", "ADMIN"):
        context = browser.new_context(service_workers="block", offline=True)
        context.route("**/*", local_only)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin, wait_until="networkidle")
        # A CSP rejection happens before the route handler can see this URL.
        assert page.evaluate("""async () => {
            const blocked = new Promise(resolve => window.addEventListener(
                "securitypolicyviolation", e => resolve(e.effectiveDirective), {once:true}));
            try { await fetch("https://outside.invalid/api/health"); return false; }
            catch { return await Promise.race([blocked, new Promise(resolve =>
                setTimeout(() => resolve(false), 2000))]) === "connect-src"; }
        }""")
        page.get_by_text(role + " LOGIN", exact=True).click()
        username = page.locator('form input[type="text"]')
        password = page.locator('form input[type="password"]')
        username.fill("OFFLINE")
        password.fill("synthetic")
        for login_mode, notice in (
            ("blocked", "Please connect to the internet to use this feature."),
            ("denied", "Access denied"),
            ("invalid", "Sign-in could not be confirmed"),
            ("timeout", "Request timed out."),
        ):
            actions.clear()
            page.locator('form button[type="submit"]').click()
            expect(page.get_by_role("status")).to_contain_text(notice, timeout=19000)
            expect(username).to_have_value("OFFLINE")
            expect(password).to_have_value("synthetic")
            assert actions == [role + "_LOGIN"] and not context.cookies() and not errors, errors
            print(role, login_mode, "passed")
        for route in pending:
            route.abort("internetdisconnected")
        context.close()
        pending.clear()
    browser.close()
