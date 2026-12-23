# Keyboard focus contrast

| id | page, width | finding | severity | disposition | evidence or reason |
| --- | --- | --- | --- | --- | --- |
| F1 | Site header at 390 and 1280 px, light theme | The menu and theme toggles used mint against bone at 1.82:1. | high | fixed | Mint-deep raises the outline to 5.26:1. The dark theme retains mint at 8.83:1 against graphite. |
| F2 | Findings chapters 7 to 10, light theme | The mix buttons used mint against the light panel at 1.83:1. | high | fixed | Mint-deep reaches 5.29:1 on the measured panel. The dark theme retains mint and the dark audio band retains sulfur in both themes. |
| F3 | Site-wide links and section navigation, including 390 and 1280 px | Chromium's default dark outline reached 1.03:1 on graphite. This affected dark-theme surfaces and the footer in both themes. | high | fixed | Links and section buttons use the theme foreground. Hero and footer links use bone on their dark surfaces. The Playwright spec samples the painted ring over hero and promo backgrounds. |
| F4 | Findings figure links and compact chapter navigation, dark theme | The fixed grey outlines measured 1.46:1 on graphite and 1.13:1 on the compact panel. | high | fixed | Both outlines follow the theme foreground. The chapter tests cover the figure link and mobile summary in both themes. |
| F5 | Home and video library, 390 and 1280 px | The inset grey video outline fell to 1.42:1 on the thumbnail fallback. | high | fixed | The outline is on the video container, outside the thumbnail. Playwright compares the painted outline to adjacent pixels for the trigger and for the focused iframe host after activation. |

The [Playwright accessibility spec](../../../nextjs-site/tests/e2e/accessibility.spec.ts) checks the 3:1 minimum in both stored themes and tests the system dark fallback. The light-theme hamburger assertion fails at the old 1.82:1 value.
