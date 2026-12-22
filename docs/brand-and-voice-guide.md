# HiMMP brand and voice guide

**Approved by JPH, 22 December 2026** (D2, D3). It governs new and changed copy on himmp.net. Points marked *adopted from current
pages* were inferred from the live site and adopted with the guide (D3). Approving this guide also adopts the shared guides it cites.

Sources: **D1, D2, D3** = JPH's decisions of 22 December 2026 (date ranges; this guide; its recommendations and his name), recorded in `docs/jph-decisions-2026-12-22.md`. **OI** = `docs/site-review-open-items-2026-09-26.md`.
**FG2, FG3** = `docs/nextjs-phase-2-far-goal.md`, `docs/nextjs-phase-3-far-goal.md`. **WC, AC, PF, PW** = in
`writing-tools/style-guide/`: `app-copy/web-copy-principles.md`, `app-copy/anti-ai-app-copy.md`, `public-writing/public-prose-flow.md`,
`public-writing/public-writing-principles.md`. Page components are `.tsx` files in `nextjs-site/src/site/components/pages/`; `ChNN` is
`findings/FindingsChapterNN.tsx` within that directory. `SiteFooter` and `ChapterFigure.tsx` are in `nextjs-site/src/site/components/`.
`navigation.ts` and `fonts.ts` are in `nextjs-site/src/site/`. `tokens.css`, `globals.css` and `layout.tsx` are in `nextjs-site/app/`.
*Scope narrowed* marks wording limited to what the cited sources establish.

## Purpose and audiences

- The site is the lasting public home of a completed, AHRC-funded project: its data, findings and publications (`FaqPage:43,49,56`,
  `HomeMain:67`). Outputs are still forthcoming, so that wording stays (JPH, OI:124).
- Readers are metal music and production scholars, producers, artists and others interested in heaviness (`HomeMain:67`). The
  practical guide is written mainly for metal producers, mix engineers and advanced home recordists (`FindingsIndexPage:44`).

## Voice and register

- *Scope narrowed:* Explain essential technical terms at first use (WC §5). Link to the glossary where readers need help with a
  group of terms, as in the practical guide introduction (`FindingsIndexPage:63-67`).
- Relate each paragraph to the one before; do not open successive paragraphs with short subject-first statements (PF:24-32).
- **Stay within the findings.** The evidence is eight producers mixing one song (`Ch03:66-69`). The mixes are not a
  competition, and what works for one producer may not work for another (`Ch03:93`). Put the limit beside the claim (WC §8, PW §§2-3).
- *Adopted from current pages (D3):* "we" and "our" for the project team (`HomeMain:92-107`, `FindingsIndexPage:44`),
  third person in biographies (`TeamPage:101`), "you" in the practical guide (`FindingsIndexPage:44`). Use the past tense
  for completed research (`HomeMain:92-107`).
- *Adopted from current pages (D3):* report results as "our research suggests" (`FindingsIndexPage:52`). Avoid absolutes in new copy,
  such as "will always define metal" (`FindingsIndexPage:148`).

## Headings and capitalisation

- Headings name the topic or answer (WC §3). Navigation labels are lowercase, and the first is "home" (OI:44,74;
  `navigation.ts:7-17`).
- **Sentence case** for page and section headings, table titles and calls to action, as on JPH's other sites (D3). Current title-case
  headings such as "Shared Foundations of Heaviness" are converted; published titles keep their own capitals.
- *Adopted from current pages (D3):* capitals by styling only, for short labels such as statistics (`globals.css:4374-4378`). "//" is a
  house separator (`ApproachPage:152`, `SiteFooter:90`); do not extend it to running prose.

## Links and calls to action

- Standalone calls to action use sentence case and a trailing arrow, no "+", and say where they lead: "Explore the approach →"
  (adopted 26 September 2026 by Claude and Sol, OI:58,73; `HomeMain:109`). The findings pages still use title case ("Read Full Acknowledgements →",
  `FindingsIndexPage:208`).
- Filled mint is for primary actions, outlined mint for secondary ones (`docs/nextjs-phase-3-fresh-eyes-review-todos.md:181-189`,
  FRESH-7; `globals.css:2130-2136,2163-2178`). *Scope narrowed:* Text links in content sections and chapters use a mint underline
  by default and a foreground-colour underline on hover (`globals.css:160-170`).
- Never "Read more", "here" or "Learn more" alone (WC §4). The publications page still uses "here" as link text (`PublicationsPage:702,941`).

## Numbers, dates and units

- Running prose uses no dashes; write ranges with "to": "1 September 2020 to 31 August 2024" (D1; `AboutPage:108-109`). En dashes are allowed
  only in compact date columns and lists (D1). To correct when next edited: "2020–2024" (`FaqPage:49`), "3-5 working days"
  (`ContactPage:108`), "55-125 Hz" (`Ch08:121`). Quotations keep their wording.
- Em dashes are not used in public copy (AC §2).
- *Adopted from current pages (D3):* use dates such as "24 July 2024" (`VideosPage:69`), figures in statistics (`HomeMain:69-74`),
  and a space before units (`Ch07:213`, `Ch08:122`). In prose, write numbers up to ten in words and larger numbers in figures
  (D3). *Scope narrowed:* The home-page example shows a count written in words ("eight producers", `HomeMain:105-106`).

## Terminology

*Adopted from current pages* (both lists, D3), except the guide's card label, "Key Findings: A Practical Guide" (OI:78).

**Used consistently:** HiMMP; *Heaviness in Metal Music Production*; 'In Solitude' (single quotes); subgenre; stems; dataset;
producer; Principal Investigator and Co-Investigator; University of Huddersfield.

| Variants on the site | Suggested form |
|---|---|
| Practical, Interactive or Key Findings Guide; eBook; HTML-based guide | *Heaviness in Metal Music Production: A Practical Guide*, then "the practical guide" |
| multitrack / multi-track | multitrack |
| Naturalistic and Hyperreal "Approach" / "School"; capitals vary | naturalistic approach, hyperreal approach; lowercase in prose |
| "Meta-Instrument" / meta-instrument | meta-instrument, quotation marks at first mention only |
| world-leading / world-class / world-renowned / top producers | "leading metal producers", once per page |
| metal production / metal music production | metal music production at first mention, then metal production |
| -ise / -ize; enquiries / inquiries | British spelling with -ise; enquiries |
| Volume 1 / Volume I | Volume 1 (as on `HomeMain:134`) |
| Jan Herbst / Jan-Peter Herbst | Jan-Peter Herbst (D3); citations stay as published |
| Aaron Stainthorpe / Stainsthorpe | Aaron Stainthorpe (D3), as spelled in the FAQ (`FaqPage:63`) and in the team page's link to Discogs (`TeamPage:312`) |

## Visual identity as implemented

The direction is "dark-academic": a research site that should not look like a band site (`docs/nextjs-phase-2-design-refresh-future.md:16`,
there still a hypothesis; the palette was then accepted by JPH in FG2:5 and 19).

| Token (`tokens.css:16-89`) | Value | Role |
|---|---|---|
| `--color-graphite` | `#111418` | Text in light theme, page in dark theme (`tokens.css:213-222`), text on mint and sulfur |
| `--color-bone` | `#f2efe8` | Page in light theme, text in dark theme (`tokens.css:213-222`) |
| `--color-paper` | `#f6f3ec` (fallback) | Cards and panels in light theme. Modern browsers use a colour mix (`tokens.css:275-278`). |
| `--color-mint` | `#5dc69f` | Accent: rules, underlines, buttons; not text on light surfaces |
| `--color-mint-deep` | `#2e6e55` | *Scope narrowed:* Intended for mint text in light theme only (`tokens.css:32-41`). The explicit-dark ghost CTA override currently fails to match (`globals.css:2190-2193,2921-2924`; `layout.tsx:17-25`). |
| `--color-sulfur` | `#e8c547` | Active audio, audio focus and errors only (`globals.css:1301-1309,1338-1339`) |

- **Colour.** *Scope narrowed:* Use semantic tokens in new component CSS (`--color-bg`, `--color-fg`, `--color-surface`) and
  avoid introducing literal colour values. The stylesheet audit allows only whitelisted literal colours, and legacy inline page styles are tracked separately
  (FG2:17-21,35-36; `tokens.css:45-62,128-132`). In both themes, require at least 4.5:1 for body text and links on the page background,
  pill-button text on mint, and playing-state text on sulfur (FG3:129-131). The broader contrast audit uses 4.5:1 for normal text and
  3:1 for large text (`nextjs-site/tests/contrast-audit-oneoff.spec.ts:68-71`).
- **Type** (`fonts.ts`). Use Fraunces for headings and display numerals, Inter Tight for text and interface, and JetBrains Mono for small
  technical labels (`globals.css:23-51,64-70,1321-1335,4348-4350`). *Scope narrowed:* The `--type-*` tokens define the shared
  scale (`tokens.css:91-98`). Home statistics use a separate `clamp()` size for display numerals (`globals.css:4348-4350`).
- **Themes:** light and dark share type, spacing and layout (FG3:61-62). Dark is the default until a visitor chooses
  (`layout.tsx:10-16`, which supersedes FG3:71).
- **Imagery:** page heroes set text over a darkened photograph (`HomeHero:35`, `globals.css:615-623,754-773,2237-2245,3695-3707`);
  heights are settled (OI:127). The
  waveform strip is decorative, not data (future-scope file, D-6). Chapter figures link to the full-size original
  (`ChapterFigure.tsx:45-59`).
- *Adopted from current pages (D3):* hero photographs are dark and monochrome, showing studio equipment,
  instruments or live performance; other pictures are portraits, book covers and research figures. Alt text names the person or
  describes the figure. The University, HiMMP and AHRC logos stay together in the footer (`SiteFooter:62-81`).

## Out of scope

- Privacy and other legal text, which JPH approves as controller (OI:82,130; `PrivacyPage:179-193`), and the research audio,
  kept at 320 kbps (OI:80,113).
- Empirical values, units and stimuli (workspace `CLAUDE.md`, "Academic and empirical work"); quoted text and published titles.
- HiMMP Learn and JPH's other sites, which have their own voice (design-tools [harness inventory, §7](https://github.com/JanHerbst84/design-tools/blob/0088074fbe3101aa85a5f47b6b0468fdfdbafa9d/docs/reviews/2026-12-22-harness-integration/inventory.md#L135)).
- Wholesale rewriting. Ported text was copied verbatim, and pages under `parity:text` need each visible change mirrored in the archived
  HTML (`README.md`, "What is live and what is archived"; project context, "Content-preservation contract").
