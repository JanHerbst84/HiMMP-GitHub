#!/usr/bin/env python3
"""Build the guide figure SVG masters and the soundstage coordinate table."""

import argparse
import csv
import os
import re
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parents[2]
TOKENS = ROOT / "nextjs-site/app/tokens.css"
sys.path.insert(0, os.environ.get("FIGKIT_TOOLS", str(Path.home() / "github/writing-tools/tools")))

from figkit import Canvas

from soundstage import load_panels, soundstage

FIGURE_DIR = ROOT / "findings/Figures/v2"


def token_colours():
    css = TOKENS.read_text(encoding="utf-8")
    colours = dict(re.findall(r"(--[\w-]+):\s*(#[\da-fA-F]{6})\s*;", css))
    return {
        "ink": colours["--color-ink"],
        "bg": colours["--color-paper"],
        "white": colours["--background-color"],
        "grey_lt": colours["--medium-gray"],
        "grey": colours["--dark-gray"],
        "ink_soft": colours["--secondary-color"],
        "light": colours["--light-gray"],
        "blue": "#257de0",
        "orange": "#f47230",
        "teal": "#00a884",
        "page_light": colours["--color-bone"],
        "page_dark": colours["--color-graphite"],
    }


P = token_colours()


def canvas(width, height):
    return Canvas(width, height, palette=P, font_family="Arial, Helvetica, sans-serif")


def spectrum(narrow):
    width = 350 if narrow else 800
    height = 184 if narrow else 240
    c = canvas(width, height)
    left, right = (48, 302) if narrow else (66, 734)
    top, rail = (31, 53) if narrow else (44, 69)
    c.text(20 if narrow else 28, top, "Naturalistic", size=17 if narrow else 23, weight="bold", anchor="start")
    c.text(width - (20 if narrow else 28), top, "Hyperreal", size=17 if narrow else 23, weight="bold", anchor="end")
    c.path(f"M {left} {rail} H {right}", stroke=P["ink_soft"], sw=1.5,
           marker_start=True, marker_end=True)

    entries = (
        ("Scheps", 0.00, 0),
        ("Exeter", 0.13, 1),
        ("Nordström", 0.37, 1),
        ("Bogren", 0.48, 0),
        ("Getgood", 0.62, 0),
        ("Otero", 0.73, 1),
        ("Middleton", 0.86, 2),
        ("Odeholm", 1.00, 0),
    )
    narrow_rows = (0, 1, 0, 1, 2, 0, 1, 2)
    for index, (name, position, wide_row) in enumerate(entries):
        row = narrow_rows[index] if narrow else wide_row
        x = round(left + (right - left) * position, 2)
        y = (92 + 35 * row) if narrow else (119 + 42 * row)
        c.text(x, y, name, size=15 if narrow else 22, weight="bold" if narrow else "normal")
    return c


CAREERS = (
    ("Andrew Scheps", 1987),
    ("Fredrik Nordström", 1992),
    ("Mike Exeter", 1994),
    ("Jens Bogren", 2000),
    ("Dave Otero", 2001),
    ("Josh Middleton", 2006),
    ("Adam Getgood", 2011),
    ("Buster Odeholm", 2013),
)


def timeline(narrow):
    width, height = (350, 520) if narrow else (800, 415)
    c = canvas(width, height)
    left, right = (29, 322) if narrow else (189, 763)
    end = 2026  # The boundary after the last day of 2025.

    def x(year):
        return round(left + (year - 1985) * (right - left) / (end - 1985), 3)

    base = height - 38
    label_size = 14 if narrow else 18
    row_y = tuple((65 + 52 * row) if narrow else (59 + 40 * row) for row in range(len(CAREERS)))
    for year in range(1985, end, 5):
        grid_segments = (
            [(y - 1, y + 20) for y in row_y[:-1]] + [(row_y[-1] - 1, base)]
            if narrow else [(41, base)]
        )
        for top, bottom in grid_segments:
            c.line(x(year), top, x(year), bottom, stroke=P["grey_lt"], sw=1, marker=False)
        c.line(x(year), base, x(year), base + 5, stroke=P["grey"], sw=1, marker=False)
        if not narrow or year % 10 == 0:
            c.text(x(year), base + 23, str(year), size=label_size)
    c.line(left, base, right, base, stroke=P["grey"], sw=1.25, marker=False)

    for y, (name, year) in zip(row_y, CAREERS, strict=True):
        bar_height = 12 if narrow else 27
        start = x(year)
        c.rect(start, y, right - start, bar_height, fill=P["ink_soft"], rx=0)
        if narrow:
            c.text(left, y - 7, name, size=15, weight="bold", anchor="start")
            c.text(right - 7, y - 7, str(year), size=14, anchor="end")
        else:
            c.text(left - 14, y + 20, name, size=18, weight="bold", anchor="end")
            c.text(start + 9, y + 20, str(year), size=17, fill=P["white"], anchor="start")

    c.line(right, 36, right, base, stroke=P["grey"], sw=1.2, marker=False)
    c.text(right, 27 if narrow else 29, "End of 2025", size=label_size, weight="bold", anchor="end")
    return c


FRAMEWORK = (
    ("Sonic", (
        ("Dynamic control", ("(compression and loudness)",)),
        ("Transient definition", ("(attack clarity)",)),
        ("Distortion density", ("(harmonics and saturation)",)),
        ("Tonal balance", ("(frequency distribution)",)),
        ("Low-frequency impact", ("(20 to 100 Hz physical sensation)",)),
        ("Spatial dimensions", ("(width, depth, immersion)",)),
    )),
    ("Cultural", (
        ("Genre expectations", ("(subgenre-specific qualities)",)),
        ("Historical context", ("(evolution of “heavy” sound)",)),
        ("Technological innovation", ("(new sounds/techniques)",)),
        ("Performance virtuosity", ("(technical impressiveness)",)),
        ("Tribal recognition", ("(insider acknowledgement", "of heaviness)")),
        ("Compositional traditions", ("(breakdown structures, etc.)",)),
    )),
    ("Emotional", (
        ("Aggression/intensity", ("(confrontational quality)",)),
        ("Dread/darkness", ("(psychological weight)",)),
        ("Tension/release", ("(compositional contrast)",)),
        ("Catharsis", ("(emotional release)",)),
        ("Surprise/novelty", ("(unexpected elements)",)),
        ("Power/dominance", ("(overwhelming sensation)",)),
    )),
)


def framework(narrow):
    c = canvas(*(350, 1196) if narrow else (800, 667))
    if narrow:
        cards = [(38, 77 + 369 * i, 296, 354) for i in range(3)]
        root_x = 16
        c.line(25, 51, 25, cards[-1][1] + 22, stroke=P["grey"], sw=1.4, marker=False)
        for x, y, _, _ in cards:
            c.line(25, y + 22, x, y + 22, stroke=P["grey"], sw=1.4, marker=False)
    else:
        cards = [(16 + 260 * i, 114, 248, 535) for i in range(3)]
        root_x = 319
        centres = [x + w / 2 for x, _, w, _ in cards]
        c.line(400, 64, 400, 89, stroke=P["grey"], sw=1.6, marker=False)
        c.line(centres[0], 89, centres[-1], 89, stroke=P["grey"], sw=1.6, marker=False)
        for centre in centres:
            c.line(centre, 89, centre, 114, stroke=P["grey"], sw=1.6, marker=False)

    root_w = 122 if narrow else 162
    c.rect(root_x, 17, root_w, 46 if not narrow else 34, fill=P["ink"], rx=5)
    c.text(root_x + root_w / 2, 48 if not narrow else 40, "Heaviness",
           size=23 if not narrow else 17, weight="bold", fill=P["white"])

    for (heading, items), (x, y, w, h) in zip(FRAMEWORK, cards, strict=True):
        c.rect(x, y, w, h, fill=P["white"], stroke=P["grey_lt"], sw=1.2, rx=7)
        c.text(x + 14, y + (28 if narrow else 36), heading, anchor="start",
               size=19 if narrow else 24, weight="bold")
        c.line(x + 14, y + (37 if narrow else 52), x + w - 14, y + (37 if narrow else 52),
               stroke=P["grey_lt"], sw=1, marker=False)

        for i, (label, gloss) in enumerate(items):
            yy = y + (59 + 46 * i if narrow else 86 + 74 * i)
            if heading == "Cultural" and i == 5:
                yy += 10 if narrow else 0
            size = 15 if narrow else 17
            # This one gloss is wider than a desktop card in a single line.
            if not narrow and label == "Low-frequency impact":
                gloss = ("(20 to 100 Hz physical", "sensation)")
            c.text(x + 14, yy, label, anchor="start", size=size, weight="bold")
            for j, line in enumerate(gloss, 1):
                c.text(x + 14, yy + (18 if narrow else 22) * j, line,
                       anchor="start", size=size, fill=P["ink_soft"])
    return c


def write_svg(canvas, path, label):
    markup = canvas.svg()
    prefix = f'<svg width="{canvas.width}" height="{canvas.height}"'
    if label:
        prefix += ' role="img" aria-labelledby="figure-name"'
        start, contents = markup.split(">", 1)
        markup = f'{start}>\n  <title id="figure-name">{label}</title>{contents}'
    path.write_text(markup.replace("<svg", prefix, 1), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=FIGURE_DIR)
    parser.add_argument("--coordinates", type=Path, required=True, help="Write the comparison CSV here")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    coordinates = []
    for narrow in (False, True):
        suffix = "-narrow" if narrow else ""
        for stem, title, draw in (
            ("Fig1.1_Spectrum", "Mixes from naturalistic to hyperreal", spectrum),
            ("Fig2.1_Timeline", "Producer career start years through 2025", timeline),
            ("Fig4.1_Heaviness_Framework", "Sonic, cultural and emotional dimensions of heaviness", framework),
        ):
            write_svg(draw(narrow), args.output / f"{stem}{suffix}.svg", title)

        for panel in load_panels(TOOLS / "soundstages.json"):
            stem = f"soundstage-{panel.slug}{suffix}"
            width, height = (350, 592) if narrow else (800, 540)
            c = canvas(width, height)
            coordinates.extend(soundstage(c, panel, narrow))
            write_svg(c, args.output / f"{stem}.svg", f"Soundstage of the {panel.mix} mix")

    with args.coordinates.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(coordinates[0]))
        writer.writeheader()
        writer.writerows(coordinates)


if __name__ == "__main__":
    main()
