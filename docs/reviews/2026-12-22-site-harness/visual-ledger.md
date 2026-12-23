# HiMMP harness adoption visual review

The run reports identify the original `packet-himmp` and the final
`packet2-himmp` review packets.

The PNG names below identify captures in those original review packets.
The repository keeps the dispositions and the Playwright checks for the
fixes. Use the [capture procedure](../../../nextjs-site/README.md#shared-website-harness)
to generate a packet from a checkout. The original pass-2 packet is 124 MB,
so this branch keeps the PNGs with the review evidence.

HiMMP has no CI workflow. The same procedure documents the local ledger
validator command for checking UI changes before pushing.

The packet covers all 27 routes in the production export. Each page has six
fold screenshots and two full-page captures. The automated audit retains the
80-character running-text limit and the 240 px blank-band limit. The
[Playwright baseline](../../../nextjs-site/tests/e2e/site-harness-layout-baseline.json)
records existing counts and maxima while the design findings await review.

| id | page, width | finding | severity | disposition | evidence or reason | owner | review date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V1 | Shared header, 768 px | The horizontal navigation exceeded the content width and squeezed the wordmark. | high | fixed | Before, the document measured 892 px against a 758 px content width. After, both measurements were 758 px. See the home fold at 768 px. | | |
| V2 | Audio, desktop | The comparison band used viewport units that included the scrollbar. | warning | fixed | At 1440 px the document measured 1435 px against a 1430 px content width. After, both measured 1430 px. The comparison band is visible in the Audio 1440 px full-page view. | | |
| V3 | Findings, desktop and mobile | The two lazy-loaded author portraits had zero layout height before loading, so the screenshot tool skipped them. | warning | fixed | Intrinsic dimensions now reserve a box. At 1440 px, before loading, the boxes measure 118 × 89 and 88 × 66 px. See the author section in the full-page Findings view. | | |
| V4 | Team, 1440 px | A long break separates the researcher cards from the producers section. | warning | deferred | `after-004-1440-006.png`, around y=1803. The audit measured a 310 px band. Claude to consider section spacing with the deliberate staggered portrait layout. | integrator | 2027-02-19 |
| V5 | Team, 1440 px | A long break separates the artist cards from the advisory board. | warning | deferred | `after-004-1440-006.png`, around y=3671. The audit measured a 261 px band. Claude to consider the spacing at the section transition. | integrator | 2027-02-19 |
| V6 | Findings, 390 and 768 px | A long break separates the author biographies from the citation and licence. | warning | deferred | `after-006-390-001.png`, around y=8225 between “About the Authors” and “Citation”. The 258 px band remains at 390 and 768 px. Claude to review the section transition. | integrator | 2027-02-19 |
| V7 | About, Approach, Findings, Privacy and other prose pages, desktop | Full-width paragraphs produce long reading lines. | warning | deferred | `after-011-1440-006.png`, around y=590–1050, shows dense Privacy paragraphs. The longest line measured 173 characters on Acknowledgements against the default of 80. Claude to review text measure and the effect of narrowing it on the existing composition. | integrator | 2027-02-19 |
| V8 | Approach, 390 px | The long methodology introduction fills nearly the entire fold. | warning | deferred | `after-003-390-000.png`, from the heading through the bottom of the hero. Claude to review how much of the methodology hero should sit above the fold while preserving the copy. | integrator | 2027-02-19 |

## Pass 2 dispositions

The reviewed baselines are the pass-1 and pass-2 packets. Blind review A
covers the main pages and chapters 1 and 7. Blind review B covers the
remaining chapters and glossary. Image numbers in this table refer to those
blind reviews. PNG names refer to the pass-2 manifest. A live read-only
Chromium check scrolled each reported media item into view and verified
its decoded image width.

| id | page, width | finding | severity | disposition | evidence or reason | owner | review date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V9 | Home, 1440 px | Blank video thumbnail, A003 | high | rejected | The live thumbnail decoded when scrolled into view (1 of 1). The full-page capture leaves this intersection-triggered image offscreen. See `after-001-1440-006.png`. | | |
| V10 | Videos, 390 and 1440 px | Blank thumbnails below the first video, A019/A021 | high | rejected | All 32 images decoded after scrolling at each width. The packet loads native lazy images with a source, while this controller assigns the source only on intersection. See `after-007-390-001.png` and `after-007-1440-006.png`. | | |
| V11 | Team, 390 px | Missing producer portraits, A010 | high | rejected | The refreshed native lazy-image capture displays the portraits in `after-004-390-001.png`. All eight producer images decoded on the live mobile page. | | |
| V12 | Team, 1440 px | Missing artist portraits, A012 | high | rejected | The refreshed capture displays artist portraits in `after-004-1440-006.png`. All six decoded when scrolled into view on the live page. | | |
| V13 | Contact, 390 px | Missing partner logos in the footer, A028/S1 | warning | rejected | The three logos appear above the links in `after-010-390-001.png` and all three decoded when scrolled into view on the live page. Footer spacing is tracked separately. | | |
| V14 | Chapter 11 | The copyright line reads “Â© 2025”, B070/B072 | high | fixed | The exported notice begins with “© 2025”. The UTF-8 smoke and the full visible-text comparison assert the corrected string against the archived baseline with this exact correction. | | |
| V15 | Chapter 13 | The copyright line reads “Â© 2025”, B076/B078 | high | fixed | The same two checks cover chapter 13. The root HTML archive remains byte-identical. | | |
| V16 | All chapters and glossary, 1440 px | The current chapter can start below the scrollable sidebar fold, A039/A042 and B A1 | high | fixed | The sidebar reveals the current chapter the first time it is visible. Playwright covers direct desktop entry, expansion from a compact viewport, and retaining the reader's scroll position after a desktop resize. See chapter 14 in `after-027-1440-005.png` and glossary in `after-015-1440-005.png` for the original reveal. | | |
| V17 | About | The dark AHRC wordmark is hard to read, A004/A006 | high | to-JPH | The wordmark is an unlinked brand mark, and “Arts and Humanities Research Council” appears in the preceding text. Decide whether to use a lighter field for visual legibility. [W3C, Understanding Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html#logos) | | |
| V18 | Team | The linked University of Huddersfield wordmark is hard to read in dark mode, A010/A012 | high | fixed | In dark mode the logo's opaque brand blue `#003876` sits on the paper token. The rendered background measured `#f6eef0` in Chromium for about 10.1:1 contrast. In light mode the image is transparent over the existing pale panel. Playwright verifies both explicit and system theme choices. | | |
| V19 | Publications | Section navigation buttons look like browser defaults, A013–A015 | high | fixed | Theme tokens supply a solid border and mint fill. The active section is underlined to distinguish it without colour and from a hovered button. Playwright checks the style and existing section/accordion interaction. | | |
| V20 | Videos | Section navigation buttons look like browser defaults, A020 | high | fixed | Uses the same shared button treatment and retains the existing active-button navigation test. | | |
| V21 | Audio | The download lines look like plain text, A022–A024 | warning | fixed | All nine existing download links get the site's underlined link treatment. Hover and keyboard focus change the underline colour. Removing the old grey hover background keeps the pale text on the higher-contrast dark pill. Playwright checks that all nine are underlined. | | |
| V22 | Chapters, 768 px | Hero pushes the first body paragraph to around y=638, B A11 | high | to-JPH | Decide how much first-fold reading space to reclaim alongside the title-width discussion. | | |
| V23 | Chapters, 1440 px | Empty zones above and below the bottom navigation, B A2 | high | to-JPH | Review the desktop chapter-ending spacing as one composition. The blind review measures roughly 297 px and 223 px. | | |
| V24 | Chapters, 390 px | Long empty bands surround the stacked bottom navigation, B A16 | high | to-JPH | Review the mobile navigation spacing with the desktop version. The blind review measures about 243 px and 343 px. | | |
| V25 | Chapter 4, 390 px | Heaviness diagram labels are too small, B052 | high | to-JPH | Choose a mobile reading treatment for the existing source diagram. | | |
| V26 | Chapter 10, 390 px | Soundstage labels are too small, B067 | high | to-JPH | Decide on enlargement or a mobile-specific reading treatment. The original figures are available through the chapter figure links. | | |
| V27 | Videos | One column of videos makes the page exceptionally long, A021 | high | to-JPH | Decide whether to retain the current sequence or introduce a denser layout. | | |
| V28 | Findings, 1440 px | The oversized cover postpones chapter navigation, A018 | high | to-JPH | Decide how prominent the cover should be relative to the chapter grid. | | |
| V29 | Chapter endings, 1440 px | Article, citation, resources and callout left edges drift, B A3 | warning | to-JPH | Decide which regions should share a left edge and which should keep their existing inset. | | |
| V30 | Approach | “Further outline of your approach and desired output (impact)” reads like an application prompt, A007/A009 | high | to-JPH | Approve any change to the existing project copy before editing. | | |
| V31 | Shared footer | Empty band ahead of the links, A S1 | warning | deferred | The media itself is verified in V13. Review the remaining band with shared footer spacing in a later design slice. | integrator | 2027-02-19 |
| V32 | Shared footer | The content and rule stop short of the right side, A S2 and B A8 | warning | deferred | Shared footer alignment is outside the approved layout changes. | integrator | 2027-02-19 |
| V33 | Shared viewport | 10 px strip near the right edge, A S3 and B A10/A15/A18 | warning | rejected | The captures show a 1430 px content area at 1440 px and a 758 px content area at 768 px. The strip is the browser scrollbar gutter. | | |
| V34 | Shared hero | Background photography is very dark, A S4 and B A14 | warning | deferred | Keep the current artwork treatment pending a shared hero review. | integrator | 2027-02-19 |
| V35 | Shared navigation | All links underlined and the active route is hard to discern, A S5 and B A9 | warning | deferred | Shared navigation styling is outside the approved fixes. | integrator | 2027-02-19 |
| V36 | Home | Outlined calls to action look faint, A001/A003 | high | to-JPH | HiMMP site maintainers to measure Home button contrast against the hero image in both themes during the Home layout review. | | |
| V37 | Home | Archive cards' buttons end at different heights, A003 | warning | deferred | Review card-height and CTA alignment together. | integrator | 2027-02-19 |
| V38 | Home | Paired information columns put buttons at different heights, A003 | warning | deferred | Review paired-column alignment together. | integrator | 2027-02-19 |
| V39 | Home | “Project Archive & Key Outputs” has unique all-caps styling, A003 | warning | deferred | Typography hierarchy is outside this slice. | integrator | 2027-02-19 |
| V40 | Home | Books heading has similar gaps above and below, A003 | warning | deferred | Review section spacing in a Home layout pass. | integrator | 2027-02-19 |
| V41 | Home | Centre and left alignments alternate, A003 | warning | deferred | Review the section grid as a whole before changing alignment. | integrator | 2027-02-19 |
| V42 | Home | Findings promo band meets the viewport edge, A003 | warning | deferred | The band is an existing full-width section. Review its edge alignment with the Home grid. | integrator | 2027-02-19 |
| V43 | Home, 390 px | 204 px between Project Completed and About, A001 | warning | deferred | Review the mobile Home section transitions together. | integrator | 2027-02-19 |
| V44 | About | Final aim leaves an empty grid cell, A006 | warning | deferred | The grid contains five aims. A different card arrangement would be a new layout decision. | integrator | 2027-02-19 |
| V45 | About | Get in touch card has a smaller preceding gap, A006 | warning | deferred | Review the aim-grid and contact-card rhythm together. | integrator | 2027-02-19 |
| V46 | About | Narrow overview leaves unused space on the right, A006 | warning | deferred | Section width is outside this slice. | integrator | 2027-02-19 |
| V47 | Approach | Dense methodology hero with highlight inside the paragraph, A007–A009 | warning | deferred | See V8. Copy and paragraph structure need author review. | integrator | 2027-02-19 |
| V48 | Approach | Large gaps between body sections, A009 | warning | deferred | Address in a future Approach section-spacing review. | integrator | 2027-02-19 |
| V49 | Approach | Long body lines, A009 | warning | deferred | Same text-measure issue as V7. Keep the regression baseline. | integrator | 2027-02-19 |
| V50 | Approach | Interview introduction looks like a heading, A009 | warning | deferred | Changing the hierarchy is outside the requested copy fix. | integrator | 2027-02-19 |
| V51 | Team | Producer cards are staggered by 32 px, A012 | warning | deferred | This is an existing grid treatment. Review with V4. | integrator | 2027-02-19 |
| V52 | Team | Artists occupy a partly filled, staggered grid, A012 | warning | deferred | The portraits load (V12). Grid balance is a separate layout decision. | integrator | 2027-02-19 |
| V53 | Team | Striped rules run into Producers and Artists headings, A012 | warning | deferred | Review the section-title treatment with Publications. | integrator | 2027-02-19 |
| V54 | Team | Researcher cards end at different heights, A012 | warning | deferred | The cards have different lengths of copy. Review their alignment with the Team grid. | integrator | 2027-02-19 |
| V55 | Team | Advisory Board alignment changes to centred, A012 | warning | deferred | Review the shared section grid before re-aligning this block. | integrator | 2027-02-19 |
| V56 | Publications | Accordions run edge to edge, A015 | high | to-JPH | HiMMP site maintainers to compare accordion insets with the Publications content grid at desktop and phone widths during the Publications layout review. | | |
| V57 | Publications | Year panel ends short of its card, A015 | warning | deferred | Review publication-card padding with the card treatment. | integrator | 2027-02-19 |
| V58 | Publications | Last card rows are partly filled, A015 | warning | deferred | Existing item counts leave spare grid columns. Review together with card layout. | integrator | 2027-02-19 |
| V59 | Publications | Striped rule collides with project outputs heading, A015 | warning | deferred | Review the heading treatment with Team. | integrator | 2027-02-19 |
| V60 | Publications, 768 px | Blank space after the section buttons, A014 | warning | deferred | Review the sticky section bar and following content together. | integrator | 2027-02-19 |
| V61 | Findings | Sparkle appears within the original cover, A018 | warning | deferred | Cover artwork edits are outside this scope. Review with V28. | integrator | 2027-02-19 |
| V62 | Findings | Read Chapter buttons sit at different heights, A018 | warning | deferred | Review chapter-card heights and their CTA alignment. | integrator | 2027-02-19 |
| V63 | Findings | Indented citation with gaps either side, A018 | warning | deferred | See V6. Review the citation spacing with the section transition. | integrator | 2027-02-19 |
| V64 | Findings and chapters | Alternate hero type weight and rule, A017/A018 | warning | deferred | Review typography and divider use across the site together. | integrator | 2027-02-19 |
| V65 | Findings, 768 px | Gap below the title and close introduction paragraphs, A017 | warning | deferred | Review the guide's first fold alongside V28. | integrator | 2027-02-19 |
| V66 | Videos | Hero buttons are indented from the title, A020/A021 | warning | deferred | Hero alignment is outside the approved section-button fix. | integrator | 2027-02-19 |
| V67 | Videos | Introduction callout is 8 px below the hero, A020 | warning | deferred | Review post-hero spacing consistently with Audio. | integrator | 2027-02-19 |
| V68 | Audio | The Key Findings Guide link appears on a line by itself, A022–A024 | high | to-JPH | HiMMP site maintainers to review the introduction's line breaks and link placement alongside the Audio hero in V73. | | |
| V69 | Audio | Context box is 8 px below the hero, A023/A024 | warning | deferred | Review post-hero spacing consistently with Videos. | integrator | 2027-02-19 |
| V70 | Audio | Team download sits inside a card and the producer downloads outside, A024 | warning | deferred | Link styling is fixed in V21. Card placement needs a separate decision. | integrator | 2027-02-19 |
| V71 | Audio | Left edges shift down the page, A024 | warning | deferred | Review the audio sections' alignment in a dedicated layout pass. | integrator | 2027-02-19 |
| V72 | Audio | Mix control wraps to a second row and uses yellow selection, A024 | warning | deferred | Comparison player styling is outside this slice. | integrator | 2027-02-19 |
| V73 | Audio | Hero button precedes the explanation and licence text is relatively small, A024 | warning | deferred | Review hero content order and type scale together. | integrator | 2027-02-19 |
| V74 | FAQ | Long lines, dense question layout and no jump links, A027 | warning | deferred | Review readability and navigation together. The text-measure aspect is tracked in V7. | integrator | 2027-02-19 |
| V75 | FAQ | Long raw share addresses wrap, A025/A027 | warning | deferred | Label changes affect published copy and need approval. | integrator | 2027-02-19 |
| V76 | Contact | When to Contact Us card extends past its content, A030 | warning | deferred | Review the card height alongside the form and existing aside-balance gate. | integrator | 2027-02-19 |
| V77 | Contact | Field outlines and bullets are faint, A029/A030 | warning | fixed | On the baseline export the dark field border measured 1.42:1. Computed against the surrounding card, the new border and bullets measure 6.05:1 in light and 6.42:1 in dark. Keyboard focus outlines measure 18.47:1 in light and 12.47:1 in dark. [Playwright contrast checks](../../../nextjs-site/tests/e2e/accessibility.spec.ts). | | |
| V78 | Contact, 768 px | Name and Email fields are narrow, A029 | warning | deferred | Review the responsive form grid in a Contact slice. | integrator | 2027-02-19 |
| V79 | Privacy | The hero is tall for the short title, A032 | warning | deferred | Review short-title hero heights across the site. | integrator | 2027-02-19 |
| V80 | Privacy | The opening paragraph is bold, A032 | warning | deferred | Opening-copy hierarchy is outside this slice. | integrator | 2027-02-19 |
| V81 | Privacy and Contact | The two heroes reuse a photo, A032 | warning | deferred | Choosing a new image would expand the approved design scope. | integrator | 2027-02-19 |
| V82 | Privacy, 390 px | Very long page without a visible contents list, A031 | warning | deferred | Adding navigation is outside the scope. | integrator | 2027-02-19 |
| V83 | Privacy | Definition list is ragged due to its indentation, A033 | warning | deferred | Review the policy's list hierarchy before adjusting. | integrator | 2027-02-19 |
| V84 | Acknowledgements | “Back to Findings →” arrow points right, A034/A036 | warning | deferred | Copy and navigation direction changes were outside the approved fixes. | integrator | 2027-02-19 |
| V85 | Acknowledgements | “This guide” lacks a clear antecedent, A034–A036 | warning | deferred | Resolve the author-facing copy in a separate content pass. | integrator | 2027-02-19 |
| V86 | Chapters | Sidebar and main content begin at differing left edges, A039/A042 | warning | deferred | Sidebar scrolling is fixed in V16. Its position relative to main content is a wider layout question. | integrator | 2027-02-19 |
| V87 | Chapters | “All Chapters” sits alone below the Explore buttons, A039 and B A4/A17 | warning | to-JPH | Review the resource-button alignment with the chapter endings in V29. | | |
| V88 | Chapters | Consecutive callouts touch and vary in internal spacing, A039 and B A5 | warning | to-JPH | Review callout spacing with the chapter-ending alignment in V29. | | |
| V89 | Chapters | Some callout headings read as template labels, B A6 | warning | deferred | Changing authored labels is outside this scope. | integrator | 2027-02-19 |
| V90 | Chapters | Copyright heading looks close to the citation above, B A7 | warning | deferred | Review the copyright and citation layout with V29. | integrator | 2027-02-19 |
| V91 | Chapters | Dark and light chart frames vary, A042 and B048/B051 | warning | deferred | Figure framing and numbered captions need their own design and copy review. | integrator | 2027-02-19 |
| V92 | Chapter 7 | Mix control style differs from Audio, A042 | warning | deferred | The two audio controls have distinct existing contexts. Assess together before changing. | integrator | 2027-02-19 |
| V93 | Chapters, 768 px | Titles wrap early, including Meta-Instrument, A041 and B A12 | warning | to-JPH | Review title width with the tablet hero-height decision in V22. | | |
| V94 | Chapters, 768 px | Compact chapter bar has a different left inset, A038/A041 and B A13 | warning | deferred | Review the horizontal inset with the broader compact-header grid. | integrator | 2027-02-19 |
| V95 | Glossary | Heading is repeated inside the definitions, B043–B045 | warning | deferred | Removing it would change authored content. | integrator | 2027-02-19 |
| V96 | Glossary | Long, single-column glossary without an index, B043/B045 | high | to-JPH | HiMMP site maintainers to review an alphabetical jump index on phone and desktop in the Glossary navigation pass. | | |
| V97 | Glossary | Final page leaves a vacant next-link slot, B045 | warning | rejected | The glossary is the last route in the guide sequence and has only a preceding chapter. This is the existing terminal paging behavior. | | |
| V98 | Glossary, 390 px | Compact navigation repeats the title and takes two lines, B043/B044 | warning | deferred | The disclosure reports the current page. Review its label with compact navigation. | integrator | 2027-02-19 |
| V99 | Glossary | Definition spacing differs from chapter prose, B044 | warning | deferred | Review glossary list typography in a glossary-specific pass. | integrator | 2027-02-19 |
| V100 | Chapters 2 and 3 | Figure captions are inset and omit inline figure numbers, B048/B051 | warning | deferred | Caption wording and layout require separate content and design review. | integrator | 2027-02-19 |
| V101 | Chapter 2 | Portrait names appear in heading, image and caption, B048 | warning | deferred | Caption and image changes are outside this slice. | integrator | 2027-02-19 |
| V102 | Chapter 2, 390 px | Timeline labels shrink and scrolling is lengthy, B046 | warning | deferred | Review phone figure access alongside V25 and V26. | integrator | 2027-02-19 |
| V103 | Chapter 3, 390 px | The Pro Tools image becomes hard to read, B049 | warning | deferred | Review phone figure access alongside the authorised design decisions for chapters 4 and 10. | integrator | 2027-02-19 |
| V104 | Chapter 4 | Endnotes are framed differently and have a large gap, B054 | warning | deferred | Review the shared endnotes treatment separately. | integrator | 2027-02-19 |
| V105 | Chapter 4 | Intro ends in a colon before the next heading, B053 | warning | deferred | Changing the sentence would require content approval. | integrator | 2027-02-19 |
| V106 | Chapters 5–7 and other chapter quotes | Small photos sit away from their quotes or centre over left-aligned text, A039/A042 and B055/B057 | warning | deferred | Review quote-photo alignment across widths. | integrator | 2027-02-19 |
| V107 | Chapter 6 | Consecutive quotes have uneven spacing, B060 | warning | deferred | Review quote spacing with the shared callout layout. | integrator | 2027-02-19 |
| V108 | Chapter 8 | Audio and callout boxes have different widths, B063 | warning | deferred | The differing widths are outside the chapter-end fixes. | integrator | 2027-02-19 |
| V109 | Chapter 8, 390 px | Long chapter with few visible jump controls, B061 | warning | deferred | Review long-read navigation after inspecting the existing mobile disclosure. | integrator | 2027-02-19 |
| V110 | Chapter 9 | Figures exceed laptop-height reading area, B066 | warning | deferred | Review figure presentation across chapters before changing sizing. | integrator | 2027-02-19 |
| V111 | Chapters 9 and 10 | Callouts and other blocks split up bullet groups, B066/B069 | warning | deferred | V127 repairs the Chapter 10 list structure and preserves the reading order. The wider callout layout remains a separate design decision. | integrator | 2027-02-19 |
| V112 | Chapters 9 and 13 | Additional dataset links duplicate or differ from the final CTA, B066/B078 | warning | deferred | Review action order and wording with the author. | integrator | 2027-02-19 |
| V113 | Chapter 10, 1440 px | Soundstage frames dominate and labels crowd, B069 | warning | deferred | The mobile legibility issue is tracked in V26. Editing source figures requires its own decision. | integrator | 2027-02-19 |
| V114 | Chapter 11 | Call to Action lacks a final full stop, B072 | warning | deferred | The requested copy change covers the copyright notice. | integrator | 2027-02-19 |
| V115 | Chapter 12, 390 px | Table is cramped, B073 | warning | deferred | Review mobile table presentation with the technical content intact. | integrator | 2027-02-19 |
| V116 | Chapter 13 | Intro ends in a colon before the next heading, B077 | warning | deferred | Changing the sentence requires content approval. | integrator | 2027-02-19 |
| V117 | Chapter 14 | Book entries link by DOI without covers or a separate retrieval action, B081 | warning | deferred | The reading list already links to the books. Review bibliography presentation separately. | integrator | 2027-02-19 |
| V118 | Chapter quotations | Curly and straight quotation marks vary, review B comparison | warning | deferred | Preserve wording and typography in the archived transcription. | integrator | 2027-02-19 |
| V119 | Glossary | No citation or Explore the Research block, review B comparison | warning | deferred | Confirm desired chapter-end treatment for the glossary before adding content. | integrator | 2027-02-19 |
| V120 | Chapters, 390 and 768 px | Top previous/next cards disappear and the chapter list collapses, review B comparison | warning | rejected | This is the responsive navigation arrangement. The closed disclosure exposes the chapter list when opened and bottom paging remains available. | | |
| V121 | Chapters 8 and 12 | Table captions have numbers while some cited figures lack them, review B comparison | warning | deferred | Give caption numbering a content review alongside V100. | integrator | 2027-02-19 |
| V122 | End of chapters 11–12 | Sidebar section links can extend below the viewport, B072/B075 | warning | deferred | At 1440×900, one of five section links in chapter 11 and three of five in chapter 12 are initially below the sidebar fold, matching main. V16 reveals the chapter link. The section links remain reachable by scrolling the panel. HiMMP site maintainers to review section-list placement in a separate Findings navigation pass. | integrator | 2027-02-19 |
| V123 | Chapter 12, 390 px | Table text appeared about 5 px wider than the surrounding prose, B073 | warning | deferred | V115 tracks mobile table layout. The Playwright width gates cover document overflow. | integrator | 2027-02-19 |

## Accessibility follow-up

| id | page, width | finding | severity | disposition | evidence or reason |
| --- | --- | --- | --- | --- | --- |
| V124 | Publications | Closed accordions contain keyboard focus stops and their buttons omit the expanded state. | high | fixed | The baseline exposes 50, 35, 19 and 6 focusable links across the four closed panels. The regression test now finds zero in each and Tabs directly between collapsed buttons. A second test checks the exposed expanded state, Enter and Space activation, focus in the open panel and single-panel expansion. A third tries to focus a link while a panel slides shut, and fails when the inert rule is removed. The six-width audit passes with the clipping exception removed. |
| V125 | Team, light theme | Advisory and institutional names have insufficient contrast. | high | fixed | Nine rendered labels using the same class increase from 1.97:1 to a minimum of 5.69:1 in the computed-colour test. Axe also checks the route in both stored themes at both widths. |
| V126 | Shared footer, light theme | The institutional and copyright text has insufficient contrast. | high | fixed | Axe measured 3.05:1 on the baseline. The text now uses the dark footer’s own foreground token with the existing subdued treatment. The route matrix passes in both stored themes, with the contrast rule confirmed to run on every page (V128). |
| V127 | Chapter 10 | The reverb callout is a direct child of a list, breaking its semantics. | warning | fixed | Axe reported an invalid list at both widths in both themes. The callout belongs to the preceding item on controlled ambience and now sits inside it. Text parity and the axe checks pass. The chapter generator now makes the correction, and `npm run ports:check` fails if a generated page and its generator differ. |
| V128 | All pages, axe checks | The contrast rule aborted on the home, Publications and Audio pages, Chapters 7–10 and, in dark, Contact, and it skipped elements on many other pages. The suite still passed. | high | fixed | Axe cannot parse the `none` channels in Chrome's `color-mix()` values. The suite now gives axe the same colours with 0 in their place, fails when a rule aborts, a colour is unread, text matches its background or a single character is too faint, and checks that a low-contrast probe is reported on all 27 pages in both themes. Text over the hero gradients and pseudo-elements remains incomplete in axe and is not measured. |
| V129 | Home, dark theme | Four outlined links, such as “Learn about HiMMP”, have insufficient contrast. | high | fixed | Axe measured 3.05:1 because the dark override never matched. The links now use the intended mint, and the home page passes in the stored dark theme and in the system theme on a dark OS. |
| V130 | Publications, system theme on a dark OS | “Read the Interactive Guide” has light text on mint. | high | fixed | Axe measured 1.82:1. The graphite override now follows the rule that was overriding it, and the page passes. |
| V131 | Publications | Accordion buttons show no keyboard focus. | high | fixed | The page style removed the outline. A 2 px outline now measures 16.08:1 against the section background in both themes. |
| V132 | Publications, JavaScript off or page scripts not loaded | Closed panels cannot be opened and their links are unreachable. | warning | fixed | The panels are now native disclosures, which open without any script. Tests open all four and focus a link in each with JavaScript off and with the Next.js files blocked. Compared with main in full-page screenshots at 1280 and 390 px, the buttons and open panels look the same; the 1 px line under each closed panel is gone. |
| V133 | Publications, section buttons | The buttons for the four accordion sections scrolled the closed panel's own button behind the sticky section bar. | warning | fixed | The scroll target is now the disclosure itself. A test clicks each button with the panels closed and checks that the panel's button sits just below the bar. |
