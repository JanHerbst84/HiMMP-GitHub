# Practical guide, version 2.0

Whole-page renders of the guide's start page, all 14 chapters and the glossary at 390 and 1280 px in the light and the dark theme (64 renders). No page scrolls sideways, has a broken image, or logs a console error. The phone renders were read in the dark theme and the desktop renders in the light theme.

| id | page, width | finding | severity | disposition | evidence or reason |
| --- | --- | --- | --- | --- | --- |
| G1 | All guide pages, 390 and 1280 px | The version line named the version without its date. | medium | fixed | Every page now reads "Version 2.0, 29 December 2026", and the version check compares the line with the shared source. |
| G2 | All guide pages, 390 and 1280 px | The copyright line named 2025 only. | low | fixed | It names 2025 and 2026. The damaged copyright sign in chapters 11 and 13 is repaired in the source. |
| G3 | Chapter 8 at 390 px | Table 8.1 is wider than the phone screen. | low | rejected | The table scrolls inside its own frame, the producer column comes first, and the page itself does not scroll sideways. |
