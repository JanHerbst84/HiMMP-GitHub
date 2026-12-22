# Voice guide pass and Publications mobile review

| id | page, width | finding | severity | disposition | evidence or reason |
| --- | --- | --- | --- | --- | --- |
| VP1 | Publications, 320 px | Long publication titles extend outside their columns. | warning | fixed | The Playwright panel check measures text ranges and fails on the Mynett title on the baseline. The title wraps with the original published wording. |
| VP2 | Publications, 320 × 568 | The sticky section bar obscures the first disclosure and its first link during keyboard navigation. | warning | fixed | Both obstructions were reproduced. Playwright checks immediate focus visibility, including with page scripts disabled, and verifies that Tab and Shift+Tab within the sticky bar preserve the jump position. |
