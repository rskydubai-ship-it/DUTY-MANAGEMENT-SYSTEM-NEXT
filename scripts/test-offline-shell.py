"""Run with Python Playwright and Chromium. No HTTP server or backend needed."""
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


def local_only(route):
    url = urlsplit(route.request.url)
    if (url.scheme, url.netloc) != ("https", "offline.invalid"):
        errors.append("External request: " + url.netloc)
        return route.abort()
    if url.path.startswith("/api/"):
        api_attempts.add(url.path)
        return route.abort("internetdisconnected")
    path = (root / (url.path.lstrip("/") or "index.html")).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        errors.append("Missing local resource: " + url.path)
        return route.abort()
    served.add(path.suffix)
    route.fulfill(path=path)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium"))
    context = browser.new_context(service_workers="block", viewport={"width": 360, "height": 800})
    context.route("**/*", local_only)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(origin, wait_until="networkidle")
    for label in ("DUTY PUNCH", "EMPLOYEE LOGIN", "ADMIN LOGIN", "REGISTER"):
        expect(page.get_by_text(label, exact=True)).to_be_visible()
    page.get_by_text("EMPLOYEE LOGIN", exact=True).click()
    expect(page.get_by_role("heading", name="Employee Login")).to_be_visible()
    page.get_by_text("Back to Home").click()
    expect(page.get_by_text("DUTY PUNCH", exact=True)).to_be_visible()
    browser.close()

if errors or not {".html", ".js", ".css", ".woff2", ".png"} <= served:
    raise RuntimeError((errors, served))
print("Local landing and navigation passed. Blocked API requests:", sorted(api_attempts))
