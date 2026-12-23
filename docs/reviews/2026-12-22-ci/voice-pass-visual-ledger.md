# Voice guide pass and Publications mobile review

| id | page, width | finding | severity | disposition | evidence or reason | owner | review date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VP1 | Publications, 320 px | Long publication titles extend outside their columns. | warning | fixed | The Playwright panel check measures text ranges and fails on the Mynett title on the baseline. The title wraps with the original published wording. | | |
| VP2 | Publications, 320 × 568 | The sticky section bar obscures the first disclosure and its first link during keyboard navigation. | warning | fixed | Both obstructions were reproduced. Playwright checks immediate focus visibility, including with page scripts disabled, and verifies that Tab and Shift+Tab within the sticky bar preserve the jump position. | | |
| VP3 | Home, Approach, Team, Publications, Findings and findings chapters 1, 3, 12 and 14, 768–1920 px | Approved wording changes wrap differently at some desktop and tablet widths. | warning | deferred | The Playwright layout checks record the changed text-measure counts and maxima for the affected routes and widths. | integrator | 2027-02-19 |
