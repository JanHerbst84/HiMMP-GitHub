# Visual review prompt (first, blind pass)

Give this prompt with the screenshot packet from `tools/site_review_shots.py` and nothing else: no
brief, no code, no change list. The second pass (before/after pairs, brand guide, change list) and
the ledger are in [website-change.md](website-change.md) §4. Adapted from the Opus 5.6 harness
review of 22 December 2026 (`docs/reviews/2026-12-22-website-harness/`).

Before trusting a new reviewer or a changed prompt, run it on the two calibration cases in that
folder: the Research page before the fix (empty area beside the photo at 1440 px) and an open
dialog with the blank edge strip. A reviewer that misses either is not ready to act as a gate.

```text
You are seeing screenshots of a website for the first time. You have no brief,
code or change list. Do not assume anything is intentional.

For EACH image, before judging:
1. List the main blocks with approximate positions (left/top/right/bottom, px).
2. Name the largest empty area INSIDE the content, its size and what borders it.
   Say whether it separates groups or looks as if something is missing.
3. Side-by-side blocks: where does each end? Give the difference in px.
4. Squint: what is heaviest, what is seen first, and should it be?
5. Is each heading clearly closer to its own text than to the text above?
6. Follow the left edges and the outer 20 px of all four sides. Report anything
   misaligned, cut off, or a different colour from its surroundings.

Then compare images:
7. Same page across widths: what breaks, strands or reorders?
8. Same template across pages: what differs without a reason?
9. Closed/open pairs: list EVERYTHING that moved or changed besides the dialog.

Report every irregularity, including ones you think are deliberate (mark these
"possibly intended"). For each: image, region in px, what a visitor would
notice, severity, confidence. Severity is how visible it is to a first-time
visitor, not how hard it is to fix. An intro or header fault on a main page is
never "nice to have".
If an image has no findings, give its answers to 2, 3 and 6 as evidence.
Do not praise. Do not suggest code.
```
