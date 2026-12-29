# Guide figure sources

The web figures use the colour schematic profile from the figure design playbook. The SVGs have their own opaque paper surface. Text, shape and position carry the information in greyscale. The responsive layouts and PNG outputs are separate assets with the same content.

From the repository root, set `TMPDIR` to the job’s designated scratch directory. Use the existing Pillow, Fontconfig, Arial, Chrome and companion tool checkouts. `FIGKIT_TOOLS` and `DESIGN_TOOLS` can point to other local copies of their respective tools directories. The Chrome renderer honours `REVIEW_PAGE_QA_CHROME`.

```sh
python3 nextjs-site/tools/guide-figures/draw.py --coordinates "$JOB/soundstage-coordinate-comparison.csv"
python3 nextjs-site/tools/guide-figures/analyser_trial.py "$JOB/analyser-trial"
python3 nextjs-site/tools/guide-figures/render.py --renders "$JOB/renders" --trial "$JOB/analyser-trial/index.html"
```

Set `JOB` to an existing handoff directory before running the commands. The masters and same size PNGs are written to `findings/Figures/v2/`. The render command captures each SVG on light and dark page backgrounds at both widths. Choose the wide masters for the 800 px placement and the narrow masters for the 350 px placement. Select the layout by the width available to the individual figure if two soundstages share a row. Each SVG has its intrinsic aspect ratio.

## Soundstage coordinates

The eight panels in `soundstages.json` use full source PNG coordinates, with the top left pixel at the origin. Each mark is stored as `[id, original label, group, x, y]`. The anchor is the centre of the original label’s visible bounds, including both lines when the label wraps. These points document the source artwork’s layout. They are schematic positions.

Each panel records the left and right bounds at the front and the top and bottom centre of the frame strokes as `[left, back, right, front]`. The renderer linearly maps these bounds into a common trapezoid using the same fractional positions for both layouts. The cymbal overhead span is independently recorded as `[left tip x, right tip x, line y]`. Producer heading coordinates are retained for audit. The page can use its producer selector or headings to identify the corresponding figures.

The comparison CSV lists the original pixels, the frame fractions and the transferred SVG coordinates. A callout’s centre is reported separately from its mark. `relative_depth` increases from back to front. The CSV records repeated marks individually even when they have the same printed label. The drawings use British English for “Harmonising vocals”.

## Analyser trial

The standalone Figure 7.1 trial keeps complete pixel crops and pairs them with an optional low frequency crop from each original panel. The trial is built into the handoff directory. Source plot colours, markers and curves come from the analyser screenshot pixels. The legend and producer labels are HTML.

## Career years

`career-credits.json` records the Discogs credit behind each first year in Figure 2.1.
