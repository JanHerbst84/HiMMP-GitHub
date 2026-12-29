#!/usr/bin/env python3
"""Capture guide figure PNGs and presentation proofs in the local Chrome renderer."""

import argparse
import base64
import io
import json
import os
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from draw import FIGURE_DIR, P

sys.path.insert(0, os.environ.get("DESIGN_TOOLS", str(Path.home() / "github/design-tools/tools")))
from _cdp_browser import Browser, Tab, find_chrome


WIDTHS = (800, 350)
THEMES = ("light", "dark")
PAD = 16


def render_svg(tab, path, width, theme):
    root = ET.parse(path).getroot()
    native_width, native_height = int(root.get("width")), int(root.get("height"))
    height = round(width * native_height / native_width)
    tab.b.call("Emulation.setDeviceMetricsOverride", {
        "width": width + 2 * PAD, "height": height + 2 * PAD, "deviceScaleFactor": 1, "mobile": False,
    }, tab.s)
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    # At a non-native width, the rounded preview height can leave a fraction
    # of a pixel outside the SVG viewBox. Extend the paper surface to that edge.
    page = (f'<img src="data:image/svg+xml;base64,{data}" width="{width}" height="{height}" '
            f'style="display:block;background:{P["bg"]}" alt="">')
    tab.eval(f"""(async () => {{
        document.documentElement.style.background = {json.dumps(P[f"page_{theme}"])};
        document.body.style.margin = "{PAD}px";
        document.body.innerHTML = {json.dumps(page)};
        await document.images[0].decode();
        await document.fonts.ready;
    }})()""")
    return tab.screenshot_bytes()


def render_trial(browser, trial, output):
    for width in WIDTHS:
        for theme in THEMES:
            tab = Tab(browser, width + 2 * PAD, 800, theme)
            try:
                url = trial.resolve().as_uri()
                navigation = browser.call("Page.navigate", {"url": url}, tab.s)
                if navigation.get("errorText") or not browser.wait_load(tab.s, browser.timeout):
                    raise ValueError(f"cannot load trial {trial}")
                height = tab.eval(f"""(async () => {{
                    document.documentElement.dataset.theme = "{theme}";
                    await Promise.all([...document.images].map(image => image.decode()));
                    await document.fonts.ready;
                    return Math.ceil(document.querySelector("main").getBoundingClientRect().height);
                }})()""")
                browser.call("Emulation.setDeviceMetricsOverride", {
                    "width": width + 2 * PAD, "height": height, "deviceScaleFactor": 1, "mobile": False,
                }, tab.s)
                tab.screenshot(output / f"Fig7.1-crop-trial-{width}-{theme}.png")
            finally:
                tab.close()


def contact_sheet(files, output, *, thumb_width=360, max_height=400, columns=4, greyscale=False):
    font = ImageFont.truetype("DejaVuSans.ttf", 13)
    padding, cell_height = 12, max_height + 36
    rows = (len(files) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * (thumb_width + padding) + padding, rows * cell_height + padding), P["page_light"])
    draw = ImageDraw.Draw(sheet)
    for i, path in enumerate(files):
        x = padding + i % columns * (thumb_width + padding)
        y = padding + i // columns * cell_height
        with Image.open(path) as frame:
            picture = frame.convert("L" if greyscale else "RGB")
        picture.thumbnail((thumb_width, max_height), Image.Resampling.LANCZOS)
        sheet.paste(picture, (x, y + 19))
        draw.text((x, y), path.stem, font=font, fill=P["ink"])
    sheet.save(output)


def capture_assets(browser, figures, renders):
    # Reuse a local tab for external SVG image loads. The SVG has its own opaque
    # artwork panel. The page colour is intentionally visible around its edges.
    tab = Tab(browser, 850, 800, "light")
    try:
        for path in figures:
            for width in WIDTHS:
                for theme in THEMES:
                    png = render_svg(tab, path, width, theme)
                    (renders / f"{path.stem}-{width}-{theme}.png").write_bytes(png)
                    if theme == "light" and width == (350 if path.stem.endswith("-narrow") else 800):
                        with Image.open(io.BytesIO(png)) as proof:
                            art = proof.crop((PAD, PAD, proof.width - PAD, proof.height - PAD))
                            art.save(path.with_suffix(".png"))
    finally:
        tab.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=FIGURE_DIR)
    parser.add_argument("--renders", type=Path, required=True)
    parser.add_argument("--trial", type=Path)
    args = parser.parse_args()
    renders = args.renders
    renders.mkdir(parents=True, exist_ok=True)
    figures = sorted(args.assets.glob("*.svg"))
    browser = Browser(find_chrome(), True, 30, file_target=bool(args.trial))
    try:
        capture_assets(browser, figures, renders)
        if args.trial:
            render_trial(browser, args.trial, renders)
    finally:
        browser.close()
    stems = [path.stem for path in figures]
    if args.trial:
        stems.append("Fig7.1-crop-trial")
    proof_files = [renders / f"{stem}-{width}-{theme}.png"
                   for stem in stems for width in WIDTHS for theme in THEMES]
    contact_sheet(proof_files, renders / "contact-sheet.png")
    contact_sheet([path.with_suffix(".png") for path in figures],
                  renders / "contact-sheet-greyscale.png", greyscale=True)


if __name__ == "__main__":
    main()
