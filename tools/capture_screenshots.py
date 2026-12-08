"""Drive the demo and export the three Task 8.1 figures.

    python tools/capture_screenshots.py                     # server must be running
    python tools/capture_screenshots.py --base http://127.0.0.1:9000

The visitor panel is captured at the configured screen dimensions and pixel
ratio (640 x 480 CSS px at 2x by default). Scenario switches and sensor
signals are clicked on the presenter console, so a single
run reproduces the whole demo: queue -> recommended gate -> map handover -> rain ->
borrow -> return.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

import urllib.request
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
RAW = SHOTS / "raw"

def api(base: str, path: str, payload: Dict[str, Any] | None = None) -> Dict[str, Any]:
    url = base + path
    if payload is None:
        request = urllib.request.Request(url)
    else:
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.loads(response.read().decode("utf-8"))


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = (
        ["C:/Windows/Fonts/seguisb.ttf", "C:/Windows/Fonts/segoeuib.ttf"]
        if bold
        else ["C:/Windows/Fonts/segoeui.ttf"]
    )
    for path in candidates:
        if Path(path).is_file():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def compose(title: str, panels: List[Tuple[Path, str]], out: Path) -> None:
    images = [Image.open(path).convert("RGB") for path, _ in panels]
    pad, gap = 30, 24
    caption_h = 66
    title_h = 104
    width = pad * 2 + sum(im.width for im in images) + gap * (len(images) - 1)
    height = title_h + max(im.height for im in images) + caption_h + pad

    canvas = Image.new("RGB", (width, height), "#ffffff")
    draw = ImageDraw.Draw(canvas)

    draw.rectangle([0, 0, width, 8], fill="#0d5560")
    draw.text((pad, 30), title, fill="#10272e", font=font(34, bold=True))
    draw.text((pad, 72), "Simulation — simulated data, mock terminal, no live services",
              fill="#5c7378", font=font(22))

    x = pad
    for image, caption in zip(images, panels):
        canvas.paste(image, (x, title_h))
        draw.rectangle([x - 1, title_h - 1, x + image.width, title_h + image.height],
                       outline="#c3d2d6", width=2)
        text = caption[1]
        text_width = draw.textlength(text, font=font(24, bold=True))
        draw.text((x + (image.width - text_width) / 2, title_h + image.height + 20),
                  text, fill="#0d3f47", font=font(24, bold=True))
        x += image.width + gap

    canvas.save(out)
    print(f"figure written: {out}")


def launch_browser(playwright, channel: str | None):
    """Use the bundled Chromium, or fall back to an installed Edge/Chrome."""
    attempts = [channel] if channel else [None, "msedge", "chrome"]
    last_error: Exception | None = None
    for candidate in attempts:
        try:
            browser = playwright.chromium.launch(**({"channel": candidate} if candidate else {}))
            print(f"browser: {candidate or 'bundled chromium'}")
            return browser
        except Exception as exc:  # pragma: no cover - environment dependent
            last_error = exc
    raise last_error if last_error else RuntimeError("no browser available")


def shot(page: Page, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    page.locator(".device").screenshot(path=str(path))
    print(f"  captured {path.name}")
    return path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8770")
    parser.add_argument("--channel", default=None,
                        help="Force a browser channel (msedge, chrome). Default: bundled chromium, then Edge, then Chrome.")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    SHOTS.mkdir(parents=True, exist_ok=True)
    RAW.mkdir(parents=True, exist_ok=True)

    screen = api(base, "/api/presenter/reset", {})["visitor"]["screen"]
    panel_w, panel_h, scale = screen["css_width"], screen["css_height"], screen["pixel_ratio"]
    api(base, "/api/presenter/queue/refresh", {})

    with sync_playwright() as playwright:
        browser = launch_browser(playwright, args.channel)

        visitor_context = browser.new_context(
            viewport={"width": panel_w, "height": panel_h},
            device_scale_factor=scale,
        )
        visitor = visitor_context.new_page()
        visitor.goto(f"{base}/", wait_until="networkidle")
        visitor.wait_for_selector("#view-home.active")

        console = browser.new_context(viewport={"width": 1440, "height": 980})
        presenter = console.new_page()
        presenter.goto(f"{base}/presenter", wait_until="networkidle")
        presenter.wait_for_selector("#alg-table tbody tr")

        # ── Figure 1: destination choice ───────────────────────────────────
        presenter.click("#btn-refresh")
        visitor.get_by_text("Estimated wait 8–12 min").wait_for(timeout=15000)
        visitor.wait_for_timeout(500)
        fig1 = shot(visitor, RAW / "01-destination-choice.png")
        compose(
            "Figure 1 — Destination choice",
            [(fig1, "Fresh queue reading · wait range · two open alternatives")],
            SHOTS / "figure1-destination-choice.png",
        )

        # ── Figure 2: guidance confirmation and handover ───────────────────
        visitor.locator('#destinations .primary button[data-act="select"]').click()
        visitor.wait_for_selector("#view-destination.active")
        visitor.get_by_role("button", name="Guide me to the junction").click()
        visitor.wait_for_selector("#view-confirm.active")
        visitor.wait_for_timeout(400)
        fig2a = shot(visitor, RAW / "02a-confirm-guidance.png")

        visitor.get_by_role("button", name="Start guided section").click()
        visitor.wait_for_selector("#view-arrived.active", timeout=30000)
        visitor.wait_for_timeout(500)
        fig2b = shot(visitor, RAW / "02b-arrived-junction.png")

        compose(
            "Figure 2 — Guidance and handover",
            [
                (fig2a, "1 · Route confirmation (guided section = 50 m)"),
                (fig2b, "2 · End of guided section · Continue on foot"),
            ],
            SHOTS / "figure2-guidance-handover.png",
        )

        # ── Figure 3: rain, borrow, return ─────────────────────────────────
        visitor.get_by_role("button", name="Back to panel").click()
        visitor.wait_for_selector("#view-home.active")
        presenter.click("#sw-rain")
        visitor.get_by_text("Light rain, 18 °C").wait_for(timeout=15000)
        visitor.wait_for_timeout(500)
        fig3a = shot(visitor, RAW / "03a-rain-home.png")

        visitor.get_by_role("button", name="Borrow umbrella ›").click()
        visitor.wait_for_selector("#view-umbrella.active")
        visitor.get_by_role("button", name="Borrow an umbrella").click()
        visitor.get_by_text("Assigned slot").wait_for(timeout=15000)
        visitor.wait_for_timeout(400)
        fig3b = shot(visitor, RAW / "03b-borrow-assigned-slot.png")

        presenter.click('#ub-buttons button[data-signal="removed"]')
        visitor.get_by_role("button", name="Confirm removal").wait_for(timeout=15000)
        visitor.get_by_role("button", name="Confirm removal").click()
        visitor.get_by_text("Umbrella taken from").wait_for(timeout=15000)
        visitor.get_by_role("button", name="Done").click()
        visitor.wait_for_timeout(400)

        visitor.get_by_role("button", name="Return an umbrella").click()
        visitor.get_by_text("place umbrella").wait_for(timeout=15000)
        presenter.click('#ub-buttons button[data-signal="latch"]')
        visitor.get_by_role("button", name="Confirm return").wait_for(timeout=15000)
        visitor.get_by_role("button", name="Confirm return").click()
        visitor.get_by_text("Umbrella returned to").wait_for(timeout=15000)
        visitor.wait_for_timeout(400)
        fig3c = shot(visitor, RAW / "03c-return-latch-confirmed.png")

        compose(
            "Figure 3 — Weather and amenities",
            [
                (fig3a, "1 · Rain on: umbrella entry appears"),
                (fig3b, "2 · Borrow: assigned slot + sensor"),
                (fig3c, "3 · Return: simulated latch confirmation"),
            ],
            SHOTS / "figure3-weather-umbrella.png",
        )

        presenter.screenshot(path=str(SHOTS / "presenter-console.png"), full_page=True)
        print(f"figure written: {SHOTS / 'presenter-console.png'}")

        snapshot = api(base, "/api/state")
        manifest = {
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "base_url": base,
            "panel": {"css_width": panel_w, "css_height": panel_h, "device_scale_factor": scale},
            "figures": [
                "screenshots/figure1-destination-choice.png",
                "screenshots/figure2-guidance-handover.png",
                "screenshots/figure3-weather-umbrella.png",
            ],
            "algorithm_candidates": snapshot["presenter"]["algorithm"]["candidates"],
            "umbrella_ledger": snapshot["presenter"]["umbrella"]["history"],
            "umbrella_stock": snapshot["presenter"]["umbrella"]["stock"],
        }
        (SHOTS / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        print("manifest written: screenshots/manifest.json")
        browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
