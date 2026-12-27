"""Run against the built Vite preview with Playwright and Chromium."""
import os
from playwright.sync_api import sync_playwright

base = os.getenv("KASHIF_PREVIEW", "http://127.0.0.1:4174")
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROME_PATH", "/usr/bin/chromium"))
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(4000)
    page.goto(base + "/sample")
    assert page.locator("html").get_attribute("data-theme") == "dark"
    page.locator("[data-theme-toggle]:visible").first.click()
    page.reload()
    assert page.locator("html").get_attribute("data-theme") == "light"
    page.goto(base + "/design.html")
    page.locator("[data-view=dashboard]").first.wait_for(state="attached")
    for width in (1440, 1280, 768, 390):
        page.set_viewport_size({"width": width, "height": 900})
        for lang in ("ar", "en"):
            page.locator("[data-language]").click()
            page.wait_for_timeout(350)
            assert page.locator("html").get_attribute("lang") == lang
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (lang, width)
    page.set_viewport_size({"width": 1440, "height": 900})
    for view in ("findings","evidence","operations","composer","readers","reports","scan_launch","scan_profiles","engines","dashboard"):
        page.locator(f"[data-view={view}]").first.click()
        page.locator(f"main[data-current={view}]").wait_for()
        if view in ("scan_launch","scan_profiles","engines"):
            assert page.locator("main :is(input,button,select):enabled").count() == 0
    assert not errors, errors
    browser.close()
