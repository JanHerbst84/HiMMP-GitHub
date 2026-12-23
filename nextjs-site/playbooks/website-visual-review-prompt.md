# Visual review prompt (first, blind pass)

Give the reviewer the contents of the packet’s `blind/` directory and the native-size text
crops. Keep the brief, code, comparison packet and change list for the evidence pass.

Supply a native-size (1:1) crop of one text block per template. The blind manifest identifies
each view and gives its capture details, including the measured scrollbar gutter and image
loading diagnostics.

```text
You are seeing screenshots of a website for the first time. You have no brief,
code or change list. Do not assume anything is intentional.

For EACH image, before judging:
1. List the main blocks with approximate positions (left/top/right/bottom, px).
2. Name the largest empty area INSIDE the content, its size and what borders it.
   Say whether it separates groups or looks as if something is missing.
   Check whether equal-height cards or repeated rows leave empty space inside.
3. Side-by-side blocks: where does each end? Give the difference in px.
4. What is this page for on first sight? Squint: which block is heaviest,
   which three things are seen first, and does that match the likely reading or action order?
   Which small item needs to be noticed but may disappear?
5. Is each heading clearly closer to its own text than to the text above?
6. Follow the left edges and the outer 20 px of all four sides. Report anything
   misaligned, cut off, or a different colour from its surroundings. Trace
   recurring column edges, baselines and gutters and identify any drift.
   Check the manifest for the scrollbar gutter width. The gutter itself is
   expected. A separate strip or a layout shift still deserves a finding.
   Check the manifest for image loading diagnostics. Report the blank area and
   note any evidence that an asset did not load.
7. Is any text, control outline, icon or chart mark hard to see? Do any chart
   categories look alike? Flag each candidate to MEASURE and name the colours,
   marks or states to check, including text over photos and faint tints used
   to separate content. Leave contrast ratios to measurement. Point to
   controls that look like plain text and labels that sit too far from their
   controls to show the connection.
8. Does the page feel dense, patchy or too uniform for its purpose? Point to
   variations in spacing, colour and type, and say which features appear
   related or disconnected.
9. What job does each main image do? Does the crop retain its subject, and are
   caption, image and related text visibly grouped? What looks generic to any
   website, unfinished or unnecessarily distracting?
10. Which page is this, how can you tell from the navigation, and what would
   you click next?

Then compare images:
11. Same page across widths: what breaks, strands or reorders?
12. Same template across pages: what differs without a reason?
13. Across templates, which margins, type roles, accent roles and repeated
    components feel related, and where do they drift? Can you recognise the
    same site with the logo covered? Does variation follow the page’s purpose?
14. Closed/open pairs: list EVERYTHING that moved or changed besides the dialog.
15. In the 1:1 text crops, are any words stranded on a line? Is the line length
    hard to read? Compare size, weight, spacing and alignment of equivalent
    headings, body copy, labels and captions. Flag faint or competing
    emphasis, and note whether typographic contrast clarifies the levels.
    Flag similar-looking letters or digits where a mistake would matter.

Report every irregularity, including ones you think are deliberate (mark these
"possibly intended"). For each: image, region in px, what a visitor would
notice, severity, confidence. Use low for a local irregularity, medium for a
noticeable disruption to reading or navigation, high for a prominent fault
such as a broken main-page intro or header, and critical for a fault that
prevents a primary task.
If an image has no findings, give its answers to 2, 3 and 6 as evidence.
Do not praise. Do not suggest code.
```

## Merge and stop

Compare the independent results after the visual and copy reviewers finish. Merge the visual and copy
findings by shared cause before writing the ledger. Keep every affected route, width,
state and piece of evidence with its finding, including findings raised by one reviewer
alone. Measure the visibility candidates flagged in the visual pass before deciding them.
In the evidence pass, use the measured evidence and a short human review of the
highest-visibility findings and one image per template to settle dispositions. Rerun a
targeted review when a fix changes the affected view. End the model review once the
findings have evidence and dispositions. Hertzum & Jacobsen (2001, doc 7979, PDF pp. 2, 18)
found wide variation in agreement and reported diminishing returns in one study with
additional evaluators. Duan et al. (2024, CHI, doc 7972, PDF pp. 11, 13) found that feedback
from their text-based GPT-4 setup was less useful in later rounds and that human experts
found more whole-page and contextual issues.
