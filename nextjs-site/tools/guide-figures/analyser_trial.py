#!/usr/bin/env python3
"""Build a local Figure 7.1 trial from pixel-preserving crops and HTML labels."""

import argparse
from pathlib import Path

from PIL import Image

from draw import ROOT, TOKENS

SOURCE = ROOT / "findings/Figures/Fig7.1_Kick=Bass.png"
FULL_CROPS = (
    ("Middleton", (28, 218, 3823, 1238)),
    ("Odeholm", (28, 1281, 3823, 2309)),
)
DETAIL_X = 66, 1560

TRIAL_CSS = """
* { box-sizing: border-box; }
body { margin: 0; background: var(--color-bg); color: var(--color-fg);
       font: 1rem/1.5 var(--body-font); }
main { margin: 0 auto; max-width: 54rem; padding: 1.25rem; }
h1, h2 { margin: 0; line-height: 1.25; }
h1 { font-size: var(--type-lg); }
h2 { font-size: var(--type-md); }
.legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4);
          margin: var(--space-3) 0 var(--space-4); padding: 0; list-style: none; }
.key { display: inline-block; margin-right: .4em; font-size: 1.25em; }
figure { margin: var(--space-4) 0 0; padding: var(--space-3);
         border: 1px solid var(--color-rule); border-radius: var(--radius-md);
         background: var(--color-surface); }
img { display: block; width: 100%; height: auto; margin-top: var(--space-2); }
details { margin-top: var(--space-2); }
details img { max-width: 34rem; }
summary { width: fit-content; cursor: pointer; }
summary:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
"""


def build_trial(output):
    output.mkdir(parents=True, exist_ok=True)
    sections = []
    with Image.open(SOURCE) as source:
        for name, bounds in FULL_CROPS:
            stem = name.lower()
            left, top, right, bottom = bounds
            full = source.crop(bounds)
            detail = source.crop((DETAIL_X[0], top, DETAIL_X[1], bottom))
            full.save(output / f"{stem}.png")
            detail.save(output / f"{stem}-detail.png")
            sections.append(f"""
<figure aria-labelledby="{stem}">
  <figcaption><h2 id="{stem}">{name}</h2></figcaption>
  <img src="{stem}.png" width="{full.width}" height="{full.height}"
       alt="Full frequency plot for the {name} mix, with traces for guitar, kick and bass.">
  <details open>
    <summary>Low frequency detail</summary>
    <img src="{stem}-detail.png" width="{detail.width}" height="{detail.height}"
         alt="Enlarged view of the source markers and low frequency traces for the {name} mix.">
  </details>
</figure>""")

    markup = f"""<!doctype html>
<html lang="en-GB">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Figure 7.1 crop trial</title>
<style>{TOKENS.read_text(encoding="utf-8")}\n{TRIAL_CSS}</style>
<main>
<h1>Overlapping kick and bass frequencies</h1>
<ul class="legend" aria-label="Plot markers" role="list">
  <li><span class="key" aria-hidden="true">○</span>Guitar</li>
  <li><span class="key" aria-hidden="true">□</span>Kick</li>
  <li><span class="key" aria-hidden="true">△</span>Bass</li>
</ul>
{''.join(sections)}
</main>
</html>
"""
    (output / "index.html").write_text(markup, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build_trial(parser.parse_args().output)
