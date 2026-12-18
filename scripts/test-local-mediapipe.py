"""Exercise the pinned resolver against staged Android assets. No camera or backend."""
from pathlib import Path
from re import search
from shutil import which
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path("android/app/src/main/assets/public").resolve(strict=True)
package = Path("node_modules/@mediapipe/tasks-vision/vision_bundle.mjs")
policy = search(r'<meta http-equiv="Content-Security-Policy" content="[^"]+">',
                (root / "index.html").read_text()).group()
base = "/models/mediapipe/"
logger = ("POST", "odml.pa.googleapis.com", "/v1/log")


def local_only(route):
    url = urlsplit(route.request.url)
    if (url.scheme, url.netloc) != ("https", "offline.invalid"):
        # Never forward requests or record query strings, headers or payloads.
        external.add((route.request.method, url.hostname, url.path))
        return route.abort("internetdisconnected")
    if url.path.startswith("/api/"):
        assert route.request.method == "GET"
        return route.abort("internetdisconnected")
    if url.path == "/" and meta is None:
        return route.fulfill(path=root / "index.html")
    if url.path == "/":
        return route.fulfill(content_type="text/html", body="<head>" + meta + "</head>")
    if url.path == "/vision.mjs":
        return route.fulfill(content_type="text/javascript", path=package)
    path = (root / url.path.lstrip("/")).resolve()
    assert path.is_relative_to(root) and path.is_file()
    loaded.add(url.path)
    route.fulfill(path=path)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium"))
    for meta in ("", policy):
        external = set()
        loaded = set()
        context = browser.new_context(service_workers="block", offline=True)
        context.route("**/*", local_only)
        page = context.new_page()
        page.goto("https://offline.invalid")
        page.evaluate("""async () => {
            const mp = await import("/vision.mjs");
            const files = await mp.FilesetResolver.forVisionTasks("/models/mediapipe/wasm");
            const detector = await mp.FaceLandmarker.createFromOptions(files, {
                baseOptions: {modelAssetPath: "/models/mediapipe/face_landmarker.task",
                              delegate: "CPU"},
                runningMode: "VIDEO", numFaces: 2, minFaceDetectionConfidence: 0.58,
                minFacePresenceConfidence: 0.58, minTrackingConfidence: 0.5,
                outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
            });
            detector.close();
        }""")
        page.wait_for_timeout(500)
        assert loaded == {base + name for name in (
            "face_landmarker.task", "wasm/vision_wasm_internal.js",
            "wasm/vision_wasm_internal.wasm")}, loaded
        assert external <= ({logger} if not meta else set()), external
        print("Local CPU initialization passed. Offline CSP:", bool(meta),
              "intercepted external requests:", sorted(external))
        context.close()
    # Exercise the compiled app's Android source selection with camera disabled.
    # This emulates the platform indicator only, not a native WebView or plugin.
    meta = None
    loaded, external, warnings = set(), set(), []
    context = browser.new_context(service_workers="block", offline=True)
    context.route("**/*", local_only)
    context.add_init_script("""window.androidBridge = {};
        Object.defineProperty(navigator, "mediaDevices", {value: undefined});""")
    page = context.new_page()
    page.on("console", lambda msg: warnings.append(msg.text) if "[Biometrics]" in msg.text else None)
    page.goto("https://offline.invalid", wait_until="networkidle")
    assert page.evaluate("navigator.onLine === false")
    page.get_by_text("REGISTER", exact=True).click()
    page.get_by_role("button", name="Capture", exact=True).click()
    page.wait_for_function("""() => performance.getEntriesByType('resource').some(
        entry => entry.name.endsWith('vision_wasm_internal.wasm'))""", timeout=20000)
    expect(page.get_by_text("Loading biometric face detection")).to_be_hidden(timeout=30000)
    expect(page.get_by_text("Retry Loading Models")).to_have_count(0)
    assert not external and not warnings, (external, warnings)
    assert base + "face_landmarker.task" in loaded and len([url for url in loaded if url.endswith(".bin")]) == 3
    print("Compiled registration modal loaded local model and WASM files with Android platform simulated")
    context.close()
    browser.close()
