import { expect, type Page } from "@playwright/test";
import { legacyRoutes } from "../src/site/routes";
import { test } from "./site-test";

const legacyPaths = legacyRoutes.map((route) =>
  route.sourceFile === "index.html" ? "/index.html" : `/${route.sourceFile}`
);
const findingsRoutes = legacyRoutes.filter(
  (route) => route.sourceFile === "findings.html" || route.sourceFile.startsWith("findings/")
);
const findingsReaderRoutes = findingsRoutes.filter((route) => route.sourceFile.startsWith("findings/"));
const accessibilityRoutes = legacyPaths;

function findingsHref(sourceFile: string): string {
  return `/${sourceFile}`;
}

function trackUnexpectedFailures(page: Page): string[] {
  const unexpectedFailures: string[] = [];

  page.on("response", (response) => {
    const url = response.url();
    const status = response.status();

    if (status < 400) {
      return;
    }

    const allowedPendingAsset =
      url.includes("/assets/audio/") || url.endsWith("/get-csrf-token.php");

    if (!allowedPendingAsset) {
      unexpectedFailures.push(`${status} ${url}`);
    }
  });

  return unexpectedFailures;
}

async function waitForLocalResponses(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 250);
  });
}

async function stubAudioLoading(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const mediaPrototype = window.HTMLMediaElement.prototype;

    mediaPrototype.load = function load() {
      this.currentTime = 0;
      window.setTimeout(() => {
        this.dispatchEvent(new Event("loadedmetadata"));
      }, 0);
    };

    mediaPrototype.play = function play() {
      return Promise.resolve();
    };
  });

  await page.route("**/assets/audio/**", (route) =>
    route.fulfill({
      contentType: "audio/mpeg",
      body: Buffer.from("")
    })
  );
}

type AccessibilitySmokeIssue = {
  detail: string;
  selector: string;
};

async function accessibilitySmokeIssues(page: Page): Promise<AccessibilitySmokeIssue[]> {
  return page.evaluate(() => {
    const issues: AccessibilitySmokeIssue[] = [];
    const selectorFor = (element: Element): string => {
      if (element.id) {
        return `#${element.id}`;
      }

      const tag = element.tagName.toLowerCase();
      const className = [...element.classList].slice(0, 2).join(".");

      return className ? `${tag}.${className}` : tag;
    };
    const hiddenFromAccessibilityTree = (element: Element): boolean => {
      if (element.closest("[hidden], [aria-hidden='true']")) {
        return true;
      }

      const style = window.getComputedStyle(element);
      return style.display === "none" || style.visibility === "hidden";
    };
    const accessibleDescendantText = (element: Element): string => {
      const texts: string[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();

      while (node) {
        const parent = node.parentElement;
        if (parent && !hiddenFromAccessibilityTree(parent)) {
          const text = node.textContent?.trim();
          if (text) {
            texts.push(text);
          }
        }

        node = walker.nextNode();
      }

      return texts.join(" ");
    };

    const accessibleName = (element: Element): string => {
      const labelledBy = element
        .getAttribute("aria-labelledby")
        ?.split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .filter(Boolean)
        .join(" ");

      return (
        [
          labelledBy,
          element.getAttribute("aria-label"),
          element.getAttribute("title"),
          accessibleDescendantText(element),
          ...[...element.querySelectorAll("img")]
            .filter((image) => !hiddenFromAccessibilityTree(image))
            .map((image) => image.getAttribute("alt")),
          ...[...element.querySelectorAll("svg title")]
            .filter((title) => !hiddenFromAccessibilityTree(title))
            .map((title) => title.textContent)
        ]
          .map((value) => value?.trim() ?? "")
          .find(Boolean) ?? ""
      );
    };

    if (!document.querySelector("a.skip-to-content[href='#main-content']")) {
      issues.push({ detail: "Missing skip-to-content link", selector: "body" });
    }

    if (!document.querySelector("#main-content")) {
      issues.push({ detail: "Missing main content landmark target", selector: "body" });
    }

    const h1Count = document.querySelectorAll("h1").length;
    if (h1Count !== 1) {
      issues.push({ detail: `Expected one page h1, found ${h1Count}`, selector: "body" });
    }

    for (const image of document.querySelectorAll("img")) {
      if (!image.hasAttribute("alt")) {
        issues.push({ detail: "Image missing alt attribute", selector: selectorFor(image) });
      }
    }

    for (const button of document.querySelectorAll("button")) {
      if (!accessibleName(button)) {
        issues.push({ detail: "Button missing accessible name", selector: selectorFor(button) });
      }
    }

    for (const frame of document.querySelectorAll("iframe")) {
      if (!frame.getAttribute("title")?.trim()) {
        issues.push({ detail: "Iframe missing title", selector: selectorFor(frame) });
      }
    }

    for (const region of document.querySelectorAll("[role='status']")) {
      const explicitLiveMode = region.getAttribute("aria-live");
      if (explicitLiveMode && explicitLiveMode !== "polite") {
        issues.push({
          detail: "Status region should not override polite live updates",
          selector: selectorFor(region)
        });
      }
    }

    return issues;
  });
}

test.describe("static export legacy route smoke", () => {
  for (const legacyPath of legacyPaths) {
    test(`${legacyPath} responds and renders the shared shell`, async ({ page }) => {
      const unexpectedFailures = trackUnexpectedFailures(page);
      const response = await page.goto(legacyPath);

      expect(response?.ok()).toBe(true);
      await expect(page.locator(".site-header")).toBeVisible();
      await expect(page.locator(".site-footer")).toBeVisible();
      await expect(page.locator("#main-content")).toBeVisible();
      await waitForLocalResponses();
      expect(unexpectedFailures).toEqual([]);
    });
  }

  test("D-8 within-chapter 'On this page' TOC renders on long chapters", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    // Long chapters (≥ 4 h2 landmarks, endnotes excluded) should render
    // the TOC as SSR HTML — no DOM mutation, no hydration race.
    // Per far-goal criterion 9, this trips if D-8's React component is
    // accidentally removed or its heading-pre-compute pipeline breaks.
    const longChapters = [
      "/findings/02-producers.html",
      "/findings/04-foundations.html",
      "/findings/06-hyperreal.html",
      "/findings/07-meta-instrument.html",
      "/findings/08-drums.html",
      "/findings/11-subjective.html",
      "/findings/12-application.html",
      "/findings/14-recommended-reading.html"
    ];
    for (const route of longChapters) {
      await page.goto(route);
      const toc = page.locator('.findings-reader-panel .findings-reader-sections[aria-label="On this page"]');
      await expect(toc, `${route} should render an on-this-page nav`).toBeVisible();
      const tocLinks = toc.locator("a");
      const linkCount = await tocLinks.count();
      expect(linkCount, `${route} TOC should have ≥ 2 links`).toBeGreaterThanOrEqual(2);
      // Every href should match an actual h2 id in the chapter body.
      const hrefs = await tocLinks.evaluateAll((els) => els.map((a) => (a as HTMLAnchorElement).getAttribute("href")));
      for (const href of hrefs) {
        expect(href, `TOC href on ${route}`).toMatch(/^#[\w-]+$/);
        const id = (href ?? "").slice(1);
        await expect(page.locator(`h2#${id}`), `${route} should have h2 matching TOC #${id}`).toBeVisible();
      }
    }

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("nav 'findings' tab is active on chapter sub-routes (prefix match)", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    // Index — exact match.
    await page.goto("/findings.html");
    await expect(page.locator(".nav-links a.active")).toHaveText("findings");
    await expect(page.locator(".nav-links a.active")).toHaveAttribute("aria-current", "page");

    // Chapter — prefix match. The activePath is "/findings/<slug>"; without
    // prefix matching in SiteHeader, no nav link would carry the active class.
    await page.goto("/findings/01-introduction.html");
    await expect(page.locator(".nav-links a.active")).toHaveText("findings");
    await expect(page.locator(".nav-links a.active")).toHaveAttribute("aria-current", "location");

    // Glossary — same sub-route family, should still highlight findings.
    await page.goto("/findings/glossary.html");
    await expect(page.locator(".nav-links a.active")).toHaveText("findings");
    await expect(page.locator(".nav-links a.active")).toHaveAttribute("aria-current", "location");

    // Home should never match a sub-route — prefix-match guard prevents
    // "/" matching everything.
    await page.goto("/about.html");
    await expect(page.locator(".nav-links a.active")).toHaveText("about");
    await expect(page.locator(".nav-links a.active")).toHaveAttribute("aria-current", "page");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("mobile navigation can open and close", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/about.html");

    const menuToggle = page.locator(".menu-toggle");
    await expect(menuToggle).toHaveAttribute("aria-expanded", "false");
    await menuToggle.click();
    await expect(menuToggle).toHaveAttribute("aria-expanded", "true");
    await page.mouse.click(20, 20);
    await expect(menuToggle).toHaveAttribute("aria-expanded", "false");
    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("Escape from a mobile navigation link returns focus to the menu button", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const menuToggle = page.getByRole("button", { name: "Toggle navigation menu" });
    const firstLink = page.getByRole("navigation", { name: "Main navigation" }).getByRole("link").first();
    await menuToggle.focus();
    await page.keyboard.press("Enter");
    await expect(menuToggle).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(firstLink).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menuToggle).toBeFocused({ timeout: 1000 });
    await expect(menuToggle).toHaveAttribute("aria-expanded", "false");
    await expect(firstLink).toBeHidden();
  });

  test("Escape outside the open mobile navigation leaves page focus in place", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const menuToggle = page.getByRole("button", { name: "Toggle navigation menu" });
    const mainLink = page.getByRole("main").getByRole("link").first();
    await menuToggle.focus();
    await page.keyboard.press("Enter");
    await expect(menuToggle).toHaveAttribute("aria-expanded", "true");
    await mainLink.focus();
    await page.keyboard.press("Escape");
    await expect(menuToggle).toHaveAttribute("aria-expanded", "false");
    await expect(mainLink).toBeFocused();
  });

  test("the About page fits a 320px viewport after the funder logo loads", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/about.html");
    const logo = page.locator(".funder-logo");
    await logo.scrollIntoViewIfNeeded();
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await page.evaluate(() => document.fonts.ready);
    const { width, available, overflow } = await logo.evaluate((image) => ({
      width: image.getBoundingClientRect().width,
      available: image.parentElement!.getBoundingClientRect().width,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }));
    expect(width).toBeLessThanOrEqual(available);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("mobile header keeps logo, theme toggle and hamburger from overlapping", async ({ page }) => {
    // D-9-m regression: the theme toggle sits on the logo row at <=1023px,
    // so the three controls must never intersect, and the collapsed
    // sticky header must stay under 100px on phones (it was 209px).
    const unexpectedFailures = trackUnexpectedFailures(page);

    for (const width of [320, 335, 375, 480, 767, 768, 1023]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/publications.html");

      const boxes = await page.evaluate(() => {
        const rect = (selector: string) => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
        };
        const strip = document.querySelector(".publication-section-nav");
        return {
          header: rect(".site-header"),
          logo: rect(".logo-image"),
          theme: rect(".theme-toggle"),
          menu: rect(".menu-toggle"),
          // Resolved `top` of the sticky strip = the `--site-header-height` token.
          stickyOffset: strip ? parseFloat(getComputedStyle(strip).top) : NaN
        };
      });

      // The sticky section-nav must sit flush under the header: the token
      // it reads has to equal the rendered header height at every width.
      expect(Math.abs(boxes.stickyOffset - (boxes.header!.bottom - boxes.header!.top)), `sticky offset vs header height at ${width}px`).toBeLessThanOrEqual(1);

      const overlaps = (a: { left: number; right: number; top: number; bottom: number } | null, b: typeof a) =>
        !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

      expect(boxes.logo, `logo at ${width}px`).not.toBeNull();
      expect(boxes.theme, `theme toggle rendered at ${width}px`).not.toBeNull();
      expect(boxes.theme!.right - boxes.theme!.left, `theme toggle visible at ${width}px`).toBeGreaterThan(0);
      expect(overlaps(boxes.logo, boxes.theme), `logo/theme overlap at ${width}px`).toBe(false);
      expect(overlaps(boxes.logo, boxes.menu), `logo/menu overlap at ${width}px`).toBe(false);
      expect(overlaps(boxes.theme, boxes.menu), `theme/menu overlap at ${width}px`).toBe(false);
      expect(boxes.header!.bottom - boxes.header!.top, `header height at ${width}px`).toBeLessThan(100);
      expect(boxes.menu!.right, `hamburger inside viewport at ${width}px`).toBeLessThanOrEqual(width);
    }

    // Short landscape viewport: the open header clamps to the viewport
    // and scrolls internally; both toggles are pinned so the close
    // control stays reachable after an internal scroll.
    await page.setViewportSize({ width: 667, height: 375 });
    await page.goto("/publications.html");
    const menuToggle = page.locator(".menu-toggle");
    await menuToggle.click();
    await expect(menuToggle).toHaveAttribute("aria-expanded", "true");
    const landscape = await page.evaluate(() => {
      const header = document.querySelector(".site-header") as HTMLElement;
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const before = { menu: box(".menu-toggle").top, theme: box(".theme-toggle").top };
      header.scrollTop = 150;
      return {
        headerHeight: header.getBoundingClientRect().height,
        headerScrollTop: header.scrollTop,
        before,
        after: { menu: box(".menu-toggle").top, theme: box(".theme-toggle").top },
        menuBottom: box(".menu-toggle").bottom,
        themeBottom: box(".theme-toggle").bottom
      };
    });
    expect(landscape.headerHeight).toBeLessThanOrEqual(375);
    expect(landscape.headerScrollTop).toBeGreaterThan(0);
    // Pinned toggles must not move with the header's internal scroll and
    // must stay on screen (an upper bound alone would also pass when they
    // scroll off the top into negative coordinates).
    expect(Math.abs(landscape.after.menu - landscape.before.menu)).toBeLessThanOrEqual(1);
    expect(Math.abs(landscape.after.theme - landscape.before.theme)).toBeLessThanOrEqual(1);
    expect(landscape.after.menu).toBeGreaterThanOrEqual(0);
    expect(landscape.after.theme).toBeGreaterThanOrEqual(0);
    expect(landscape.menuBottom).toBeLessThanOrEqual(375);
    expect(landscape.themeBottom).toBeLessThanOrEqual(375);
    await menuToggle.click();
    await expect(menuToggle).toHaveAttribute("aria-expanded", "false");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("about body refresh renders redesigned layout primitives", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/about.html");

    await expect(page.locator("[data-page='about']")).toHaveCount(1);
    await expect(page.locator(".aim-item")).toHaveCount(5);
    await expect(page.locator(".aims-grid")).toHaveCSS("display", "grid");
    await expect(page.locator(".aims-grid")).toHaveCSS(
      "grid-template-columns",
      /^\d+(\.\d+)?px \d+(\.\d+)?px$/
    );

    await page.setViewportSize({ width: 600, height: 1200 });
    await expect(page.locator(".aims-grid")).toHaveCSS(
      "grid-template-columns",
      /^\d+(\.\d+)?px$/
    );

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("approach page renders React-owned timeline and feature video", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/approach.html");

    await expect(page.locator("[data-page='approach']")).toHaveCount(1);
    await expect(page.locator(".timeline-item")).toHaveCount(3);
    await expect(
      page.locator(".video-container iframe[data-lazy-youtube-src='https://www.youtube-nocookie.com/embed/s51zs_ZVVoA']")
    ).toHaveCount(1);
    await expect(page.locator("h1.hero-title")).toHaveText("Research approach & methodology");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("team page renders React-owned researcher, producer, artist, and advisory grids", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/team.html");

    await expect(page.locator("[data-page='team']")).toHaveCount(1);
    await expect(page.locator(".team-member.researcher")).toHaveCount(2);
    await expect(page.locator(".team-member.producer")).toHaveCount(8);
    await expect(page.locator(".team-member.artist")).toHaveCount(6);
    await expect(page.locator(".advisor-item")).toHaveCount(6);
    await expect(page.locator(".department-item")).toHaveCount(3);
    await expect(page.locator(".team-photo")).toHaveCount(16);
    await expect(page.locator("h1.hero-title")).toHaveText("Meet the team");

    // Legacy team.html:667 ships the Andrew Scheps card-link with a
    // malformed href (missing closing quote). The original port
    // preserved that byte-for-byte; this follow-up slice repairs the
    // URL to the correct Discogs link with a proper target="_blank".
    // The assertion now verifies the repaired state so the link
    // cannot silently regress to the legacy broken form.
    const schepsCard = page.locator(".team-member.producer").nth(7);
    await expect(schepsCard.locator("h4")).toHaveText("Andrew Scheps");
    const schepsCardLink = schepsCard.locator(".card-link");
    await expect(schepsCardLink).toHaveAttribute(
      "href",
      "https://www.discogs.com/artist/450831-Andrew-Scheps"
    );
    await expect(schepsCardLink).toHaveAttribute("target", "_blank");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("acknowledgements page renders React-owned content", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/acknowledgements.html");

    await expect(page.locator("[data-page='acknowledgements']")).toHaveCount(1);
    await expect(page.locator("h1.hero-title")).toHaveText("Acknowledgements");
    await expect(page.locator(".content-section h2")).toHaveText(
      "Heaviness in Metal Music Production: A Practical Guide was supported by the following:"
    );
    await expect(page.locator(".content-section p")).toHaveCount(3);
    await expect(page.locator("a.read-more")).toHaveText("Back to findings →");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("faq page renders React-owned Q&A sections", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/faq.html");

    await expect(page.locator("[data-page='faq']")).toHaveCount(1);
    await expect(page.locator("h1.hero-title")).toHaveText("Frequently asked questions");
    await expect(page.locator(".content-section h2")).toHaveCount(4);
    await expect(page.locator(".content-section p strong")).toHaveCount(15);

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("privacy page renders React-owned GDPR sections", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/privacy.html");

    await expect(page.locator("[data-page='privacy']")).toHaveCount(1);
    await expect(page.locator("h1.hero-title")).toHaveText("Privacy Policy");
    // Legacy privacy.html has 13 h3 headings (one "Definitions" + 12
    // numbered sections "2." through "13.") and 13 section-divider
    // separators (one between each pair of sections, one before the
    // final section). Note: `grep -c 'section-divider' privacy.html`
    // returns 14, but one match is the CSS rule in the head <style>
    // block — only 13 are actual divider elements in the body.
    await expect(page.locator(".content-section h3")).toHaveCount(13);
    await expect(page.locator(".content-section .section-divider")).toHaveCount(13);

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("publication section navigation and accordions preserve legacy behavior", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/publications.html");

    const mynettNavButton = page.locator(".section-nav-button", {
      hasText: "Mark Mynett Publications"
    });
    await mynettNavButton.click();
    await expect(mynettNavButton).toHaveClass(/active/);
    await expect(mynettNavButton).toHaveCSS("text-decoration-line", "underline");

    const firstAccordion = page.locator("summary.accordion").first();
    const secondAccordion = page.locator("summary.accordion").nth(1);
    const firstPanel = firstAccordion.locator("+ .panel");
    const secondPanel = secondAccordion.locator("+ .panel");
    const disclosures = page.locator(".publications-accordion");

    await firstAccordion.click();
    await expect(disclosures.first()).toHaveAttribute("open");
    await expect(firstPanel).toBeVisible();

    await secondAccordion.click();
    await expect(disclosures.first()).not.toHaveAttribute("open");
    await expect(firstPanel).toBeHidden();
    await expect(disclosures.nth(1)).toHaveAttribute("open");
    await expect(secondPanel).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await mynettNavButton.click();
    await expect.poll(async () => page.locator("#mynett-publications").evaluate((section) => {
      const nav = document.querySelector(".publication-section-nav")!;
      const gap = section.getBoundingClientRect().top - nav.getBoundingClientRect().bottom;
      return gap >= 0 && gap <= 40;
    })).toBe(true);

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("audio comparison buttons switch source, label, and active mix", async ({ page }) => {
    await stubAudioLoading(page);
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/audio.html");

    // The dedicated <AudioComparison> React component owns the audio.html comparison
    // player; the legacy DOM-bound EnhancedAudioController is no longer rendered here.
    await expect(page.locator("[data-audio-comparison='react']")).toHaveCount(1);
    await expect(page.locator("script[src$='audio-player.js']")).toHaveCount(0);

    const comparisonPlayer = page.locator("#comparison-player");
    await expect(comparisonPlayer).toHaveAttribute("src", "assets/audio/HiMMP.mp3");
    await expect(page.locator("#currently-playing")).toHaveText("Now Playing: HiMMP");
    await expect(page.locator(".mix-btn", { hasText: "HiMMP" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".enhanced-audio-status")).toContainText("HiMMP");
    await page.mouse.move(0, 0);
    // D-3-c: state assertions plus a relative-style gate. The
    // .active / aria-pressed class state proves DOM toggling; the
    // computed-style inequality below proves that the .mix-btn.active
    // CSS rule itself resolves to a distinct background — without
    // pinning the rgb() values that would be brittle to scheme +
    // token changes. Together these catch both a class-toggle
    // regression and an accidental drop of the .active CSS rule.
    await expect(page.locator(".mix-btn", { hasText: "Bogren" })).not.toHaveClass(/(^|\s)active(\s|$)/);
    await expect(page.locator(".mix-btn", { hasText: "HiMMP" })).toHaveClass(/(^|\s)active(\s|$)/);
    const inactiveBg = await page
      .locator(".mix-btn", { hasText: "Bogren" })
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    const activeBg = await page
      .locator(".mix-btn", { hasText: "HiMMP" })
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(activeBg).not.toBe(inactiveBg);

    await comparisonPlayer.evaluate((element) => {
      let storedTime = 37;
      Object.defineProperty(element, "currentTime", {
        configurable: true,
        get: () => storedTime,
        set: (value) => {
          storedTime = value;
        }
      });
      Object.defineProperty(element, "paused", {
        configurable: true,
        get: () => true
      });
    });

    const schepsButton = page.locator(".mix-btn", { hasText: "Scheps" });
    await schepsButton.click();

    await expect(schepsButton).toHaveClass(/active/);
    await expect(schepsButton).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".mix-btn", { hasText: "HiMMP" })).not.toHaveClass(/active/);
    await expect(page.locator(".mix-btn", { hasText: "HiMMP" })).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#currently-playing")).toHaveText("Now Playing: Andrew Scheps");
    await expect(comparisonPlayer).toHaveAttribute("src", "assets/audio/Scheps.mp3");
    await expect
      .poll(() => comparisonPlayer.evaluate((element) => (element as HTMLAudioElement).currentTime))
      .toBe(37);
    await expect(page.locator(".enhanced-audio-status")).toContainText("Andrew Scheps");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced audio controller reports unavailable audio without losing selection", async ({ page }) => {
    await stubAudioLoading(page);
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/audio.html");

    const comparisonPlayer = page.locator("#comparison-player");
    const schepsButton = page.locator(".mix-btn", { hasText: "Scheps" });
    await schepsButton.click();
    await comparisonPlayer.evaluate((element) => {
      element.dispatchEvent(new Event("error"));
    });

    await expect(schepsButton).toHaveClass(/active/);
    await expect(page.locator("#currently-playing")).toHaveText("Now Playing: Andrew Scheps");
    await expect(page.locator(".enhanced-audio-status")).toHaveAttribute("data-state", "error");
    await expect(page.locator(".enhanced-audio-status")).toHaveText("Audio unavailable: Andrew Scheps");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("findings chapter mix buttons use the React MixComparisonEmbed", async ({ page }) => {
    await stubAudioLoading(page);
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/findings/07-meta-instrument.html");

    // D-3-b retired EnhancedAudioController; MixComparisonEmbed
    // owns every chapter mix-comparison-player surface. The legacy
    // audio-player.js script must still be filtered out.
    await expect(page.locator("[data-mix-comparison-embed='react']")).toHaveCount(1);
    await expect(page.locator("script[src$='audio-player.js']")).toHaveCount(0);

    const comparisonPlayer = page.locator(".mix-comparison-player").first();
    const audio = comparisonPlayer.locator("audio");
    await expect(comparisonPlayer.locator(".current-mix-name")).toHaveText("HiMMP Team");
    await expect(comparisonPlayer.locator(".mix-button", { hasText: "HiMMP" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(comparisonPlayer.locator(".enhanced-audio-status")).toContainText("HiMMP Team");

    await audio.evaluate((element) => {
      let storedTime = 42;
      Object.defineProperty(element, "currentTime", {
        configurable: true,
        get: () => storedTime,
        set: (value) => {
          storedTime = value;
        }
      });
      Object.defineProperty(element, "paused", {
        configurable: true,
        get: () => true
      });
    });

    const oteroButton = comparisonPlayer.locator(".mix-button", { hasText: "Otero" });
    await oteroButton.click();

    await expect(oteroButton).toHaveClass(/active/);
    await expect(oteroButton).toHaveAttribute("aria-pressed", "true");
    await expect(comparisonPlayer.locator(".mix-button", { hasText: "HiMMP" })).not.toHaveClass(/active/);
    await expect(comparisonPlayer.locator(".mix-button", { hasText: "HiMMP" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    await expect(comparisonPlayer.locator(".current-mix-name")).toHaveText("Dave Otero");
    await expect(audio).toHaveAttribute("src", "../assets/audio/Otero.mp3");
    // The map preserves the song position across the producer files' small offsets.
    await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).currentTime)).toBeCloseTo(42, 1);
    await expect(comparisonPlayer.locator(".enhanced-audio-status")).toContainText("Dave Otero");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced findings guide shell preserves chapter content and paging", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/findings/07-meta-instrument.html");

    const shell = page.locator(".enhanced-findings-shell");
    await expect(shell).toBeVisible();
    await expect(page.locator("#main-content h1")).toHaveText('Chapter 7: The "meta-instrument" concept');
    await expect(page.locator(".findings-reader-panel .findings-reader-panel__nav a[aria-current='page']")).toContainText(
      '7. The "meta-instrument" concept'
    );
    await expect(page.locator(".findings-reader-topbar a[rel='prev']")).toHaveAttribute(
      "aria-label",
      "Previous: 6. The hyperreal approach"
    );
    await expect(page.locator(".findings-reader-topbar a[rel='next']")).toHaveAttribute(
      "aria-label",
      "Next: 8. Drum production"
    );
    await expect(page.locator(".findings-reader-bottombar a[rel='prev']")).toHaveAttribute(
      "aria-label",
      "Previous: 6. The hyperreal approach"
    );
    await expect(page.locator(".findings-reader-bottombar a[rel='next']")).toHaveAttribute(
      "aria-label",
      "Next: 8. Drum production"
    );
    await expect(page.locator(".findings-reader-topbar a[rel='prev'] .findings-reader-paging__title")).toHaveText(
      "6. The hyperreal approach"
    );

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("findings hub renders direct index content without reader shell", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/findings.html");

    await expect(page.locator(".enhanced-findings-shell")).toHaveCount(0);
    await expect(page.locator("#main-content h1")).toContainText("Heaviness in Metal Music Production");
    await expect(page.locator(".chapters-grid .chapter-card")).toHaveCount(15);
    await expect(page.locator(".chapters-grid .chapter-card").first()).toContainText("1. The pursuit of heaviness");

    const figures = page.locator("#main-content .author-bio .figure.portrait");
    await expect(figures).toHaveCount(2);
    for (const figure of await figures.all()) {
      // The bios sit below the lazy-loading threshold on the longer guide home.
      await figure.scrollIntoViewIfNeeded();
      const portrait = figure.locator("img");
      await expect.poll(() => portrait.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
      const { width, height } = await portrait.evaluate((image) => image.getBoundingClientRect());
      expect(width).toBeGreaterThan(0);
      expect(width).toBeLessThanOrEqual(220);
      expect(height).toBeGreaterThan(0);
    }

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced findings shell is enabled across the full guide", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    for (const route of findingsReaderRoutes) {
      await page.goto(findingsHref(route.sourceFile));

      await expect(page.locator(".enhanced-findings-shell")).toBeVisible();
      await expect(page.locator("#main-content")).toBeVisible();
      await expect(page.locator(".findings-reader-panel .findings-reader-panel__nav a[aria-current='page']")).toHaveAttribute(
        "href",
        findingsHref(route.sourceFile)
      );
    }

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced findings paging handles first, middle, and final entries", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    const cases = [
      {
        route: "/findings/01-introduction.html",
        previous: "Previous: Guide home",
        next: "Next: 2. The masters of metal"
      },
      {
        route: "/findings/07-meta-instrument.html",
        previous: "Previous: 6. The hyperreal approach",
        next: "Next: 8. Drum production"
      },
      {
        route: "/findings/glossary.html",
        previous: "Previous: 14. Recommended reading",
        next: null
      }
    ];

    for (const testCase of cases) {
      await page.goto(testCase.route);

      await expect(page.locator(".enhanced-findings-shell")).toBeVisible();
      await expect(page.locator(".findings-reader-topbar a[rel='prev']")).toHaveAttribute(
        "aria-label",
        testCase.previous
      );

      const nextLink = page.locator(".findings-reader-topbar a[rel='next']");
      if (testCase.next) {
        await expect(nextLink).toHaveAttribute("aria-label", testCase.next);
      } else {
        await expect(nextLink).toHaveCount(0);
      }
    }

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced findings layout does not introduce horizontal overflow", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    for (const viewport of [
      { width: 1440, height: 1200 },
      { width: 390, height: 1200 }
    ]) {
      await page.setViewportSize(viewport);

      for (const route of ["/findings.html", "/findings/07-meta-instrument.html", "/findings/glossary.html"]) {
        await page.goto(route);
        // D-9-e-8: index page (/findings.html) no longer wraps in
        // .enhanced-findings-shell — the chapter-reader sidebar +
        // pagination read as visual noise on the list-of-chapters
        // page. Shell still mandatory on chapter routes.
        if (route !== "/findings.html") {
          await expect(page.locator(".enhanced-findings-shell")).toBeVisible();
        }
        await expect(page.locator("#main-content")).toBeVisible();

        const dimensions = await page.evaluate(() => ({
          viewportWidth: window.innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          mainWidth: document.querySelector("#main-content")?.getBoundingClientRect().width ?? 0
        }));
        expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
        expect(dimensions.mainWidth).toBeGreaterThan(0);
      }
    }

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("desktop chapter sidebar reveals the current chapter once without overriding manual scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const route of ["/findings/14-recommended-reading.html", "/findings/glossary.html"]) {
      await page.goto(route);
      const sidebar = page.locator(".findings-reader-panel");
      await expect(sidebar.locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await sidebar.evaluate((panel) => { panel.scrollTop = 0; });
      await expect(sidebar.getByRole("link", { name: "Guide home" })).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width: 1440, height: 890 });
      // Let the browser deliver resize observations before checking the scroll position.
      const scrollTop = await sidebar.evaluate((panel) => new Promise<number>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(panel.scrollTop)));
      }));
      expect(scrollTop).toBe(0);
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("a chapter sidebar first revealed at desktop width scrolls to the current chapter", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/findings/14-recommended-reading.html");
    const sidebar = page.locator(".findings-reader-panel");
    await expect(sidebar).toBeHidden();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(sidebar.locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("chapter copyright notices render as UTF-8", async ({ page }) => {
    for (const route of ["/findings/11-subjective.html", "/findings/13-future.html"]) {
      await page.goto(route);
      await expect(page.locator("#main-content").getByText(/^© 2025, 2026 Jan-Peter Herbst and Mark Mynett\./)).toBeVisible();
    }
  });

  test("section buttons and audio download links use visible site styling", async ({ page }) => {
    for (const route of ["/publications.html", "/videos.html"]) {
      await page.goto(route);
      const sectionButton = page.locator(".section-nav-button").first();
      await expect(sectionButton).toHaveCSS("appearance", "none");
      await expect(sectionButton).toHaveCSS("border-radius", "999px");
    }
    await page.goto("/audio.html");
    const downloads = page.getByRole("link", { name: "Download the hi-res audio and stem files" });
    await expect(downloads).toHaveCount(9);
    for (const download of await downloads.all()) {
      await expect(download).toHaveCSS("text-decoration-line", "underline");
    }
  });

  test("enhanced findings reader polish keeps the legacy content intact", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.setViewportSize({ width: 1440, height: 1200 });
    await page.goto("/findings/07-meta-instrument.html");

    await expect(page.locator("#main-content .chapter-section-nav")).toHaveCount(1);
    await expect(page.locator("#main-content .chapter-section-nav")).toBeHidden();
    await expect(page.locator("#main-content .chapter-nav")).toHaveCount(1);
    await expect(page.locator("#main-content .chapter-nav")).toBeHidden();
    await expect(page.locator("#main-content .chapter-content")).toContainText(
      "The impact of the whole then matters more than the identity of its parts."
    );
    await expect(page.locator(".findings-reader-panel__status")).toHaveText("Chapter 7 of 14");
    await expect(page.getByRole("navigation", { name: "Chapter paging at start" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Chapter paging at end" })).toBeVisible();
    await expect(page.locator(".findings-reader-bottombar")).toBeVisible();

    const readerMetrics = await page.evaluate(() => {
      const chapterContent = document.querySelector("#main-content .chapter-content")?.getBoundingClientRect();
      const figure = document.querySelector("#main-content .figure")?.getBoundingClientRect();
      const bottomBar = document.querySelector(".findings-reader-bottombar")?.getBoundingClientRect();

      return {
        chapterWidth: chapterContent?.width ?? 0,
        figureWidth: figure?.width ?? 0,
        bottomBarWidth: bottomBar?.width ?? 0
      };
    });

    expect(readerMetrics.chapterWidth).toBeGreaterThan(0);
    expect(readerMetrics.chapterWidth).toBeLessThanOrEqual(960);
    expect(readerMetrics.figureWidth).toBeGreaterThan(0);
    expect(readerMetrics.figureWidth).toBeLessThanOrEqual(860);
    expect(readerMetrics.bottomBarWidth).toBeGreaterThan(0);

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced findings media remains loaded in visual-check chapters", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/findings/09-guitars-bass.html");

    const figure93 = page.locator("img[src='Figures/Fig9.3_Asymmetrical_Guitar.png']");
    await expect(figure93).toHaveCount(1);
    await figure93.scrollIntoViewIfNeeded();
    await expect(figure93).toBeVisible();
    await expect
      .poll(() =>
        figure93.evaluate((image) => ({
          complete: (image as HTMLImageElement).complete,
          naturalWidth: (image as HTMLImageElement).naturalWidth,
          naturalHeight: (image as HTMLImageElement).naturalHeight
        }))
      )
      // The <picture> serves the 1600 px WebP derivative (optimize-figures.mjs).
      .toEqual({ complete: true, naturalWidth: 1600, naturalHeight: 1440 });
    expect(await figure93.evaluate((image) => (image as HTMLImageElement).currentSrc)).toMatch(
      /Figures\/web\/Fig9\.3_Asymmetrical_Guitar\.webp$/
    );

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("enhanced findings sticky navigation clears the desktop header", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.setViewportSize({ width: 1440, height: 1200 });
    await page.goto("/findings/07-meta-instrument.html");
    await page.evaluate(() => window.scrollTo(0, 700));

    const positions = await page.evaluate(() => {
      const header = document.querySelector(".site-header")?.getBoundingClientRect();
      const panel = document.querySelector(".findings-reader-panel")?.getBoundingClientRect();

      return {
        headerBottom: header?.bottom ?? 0,
        panelTop: panel?.top ?? 0
      };
    });

    expect(positions.panelTop).toBeGreaterThanOrEqual(positions.headerBottom - 1);
    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("video section navigation preserves active button behavior", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "__himmpScrollCalls", {
        configurable: true,
        value: [] as ScrollToOptions[]
      });

      window.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
        const scrollOptions = typeof options === "object" ? options : { left: options, top: y };
        (window as typeof window & { __himmpScrollCalls: ScrollToOptions[] }).__himmpScrollCalls.push(
          scrollOptions
        );
      };
    });

    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/videos.html");

    const bonusButton = page.locator(".section-nav-button", { hasText: "Bonus content" });
    await bonusButton.click();

    await expect(bonusButton).toHaveClass(/active/);
    await expect(bonusButton).toHaveCSS("text-decoration-line", "underline");
    await expect(page.locator(".section-nav-button", { hasText: "Conceptual interviews" })).not.toHaveClass(
      /active/
    );
    await expect
      .poll(() =>
        page.evaluate(() => (window as typeof window & { __himmpScrollCalls: ScrollToOptions[] }).__himmpScrollCalls)
      )
      .toHaveLength(1);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const calls = (window as typeof window & { __himmpScrollCalls: ScrollToOptions[] }).__himmpScrollCalls;
          return calls[0]?.top;
        })
      )
      .toBeGreaterThan(0);

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("videos body keeps every section and the Bilibili link cards", async ({ page }) => {
    // videos.html is exempt from parity:text (React-extended page); this
    // smoke is the replacement safety net named in check-text-parity.mjs.
    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/videos.html");

    for (const heading of [
      "Conceptual interviews about 'Heaviness'",
      "Mixing 'In Solitude'",
      "Bonus content",
      "User-generated content",
      "Practitioner reuse",
      "Chinese-language republication and reuse (Bilibili)"
    ]) {
      await expect(page.locator("#main-content h3", { hasText: heading }), heading).toHaveCount(1);
    }
    await expect(page.locator(".section-nav-button")).toHaveCount(6);
    await expect(page.locator(".bilibili-videos-section a[href^='https://www.bilibili.com/video/']")).toHaveCount(7);
    await expect(page.locator(".practitioner-reuse-videos-section .video-item")).toHaveCount(10);
    await expect(page.locator("#main-content", { hasText: "Heaviness in Metal Music Production: A Practical Guide" })).toHaveCount(1);

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("video embeds load YouTube only after activation", async ({ page }) => {
    const youtubeRequests: string[] = [];

    await page.route("https://img.youtube.com/**", (route) =>
      route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/ax9Y3sAAAAASUVORK5CYII=",
          "base64"
        )
      })
    );
    await page.route("https://www.youtube-nocookie.com/embed/**", (route) => {
      youtubeRequests.push(route.request().url());
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Stubbed YouTube embed</title>"
      });
    });

    const unexpectedFailures = trackUnexpectedFailures(page);
    await page.goto("/videos.html");

    const frames = page.locator(".video-container iframe[data-lazy-youtube-src]");
    const firstFrame = frames.first();
    await expect(page.locator("[data-enhanced-video-controller='ready']")).toHaveCount(1);
    await expect(frames).toHaveCount(34);
    await expect(page.locator(".lazy-video-trigger")).toHaveCount(34);
    await expect(firstFrame).toHaveAttribute("data-lazy-youtube-src", "https://www.youtube-nocookie.com/embed/TkLQaOkAtlw");
    await expect(firstFrame).not.toHaveAttribute("src", /youtube/);
    expect(youtubeRequests).toEqual([]);

    // Set up the request-fired promise BEFORE the click so the route
    // interception can't race the post-click assertion. Under parallel
    // load the previous form (synchronous read of `youtubeRequests`
    // immediately after the click) would intermittently see the array
    // before the route handler had executed the .push, even though
    // toHaveAttribute("src", ...) had already polled the iframe state.
    const youtubeFetchFired = page.waitForRequest("https://www.youtube-nocookie.com/embed/TkLQaOkAtlw");
    await page.locator(".lazy-video-trigger").first().click();

    await expect(firstFrame).toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/TkLQaOkAtlw");
    await expect(page.locator(".lazy-video-trigger")).toHaveCount(33);
    const youtubeRequest = await youtubeFetchFired;
    expect(youtubeRequest.url()).toBe("https://www.youtube-nocookie.com/embed/TkLQaOkAtlw");

    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  for (const route of accessibilityRoutes) {
    test(`${route} passes accessibility smoke checks`, async ({ page }) => {
      await page.goto(route);

      expect(await accessibilitySmokeIssues(page), route).toEqual([]);
    });
  }

  test("contact form validates fields and submits through the legacy handler contract", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    let submittedCsrfToken = "";
    await page.route("**/get-csrf-token.php", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ token: "test-csrf-token" })
      })
    );
    await page.route("**/contact-handler.php", async (route) => {
      const postData = route.request().postData() ?? "";
      submittedCsrfToken = postData.includes("test-csrf-token") ? "test-csrf-token" : "";

      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ success: true, message: "Message received." })
      });
    });

    await page.goto("/contact.html");

    await page.locator("#name").fill("Test Sender");
    await page.locator("#email").fill("not-an-email");
    await page.locator("#email").blur();
    await expect(page.locator("#email")).toHaveClass(/invalid/);

    await page.locator("#email").fill("sender@example.com");
    await page.locator("#subject").fill("Migration check");
    await page.locator("#message").fill("This verifies that the legacy contact script still submits.");
    await page.locator("#contact-form button[type='submit']").click();

    await expect(page.locator("#status-message")).toContainText("Message received.");
    expect(submittedCsrfToken).toBe("test-csrf-token");
    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("contact form reports unavailable CSRF token", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    await page.route("**/get-csrf-token.php", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "csrf unavailable"
      })
    );

    await page.goto("/contact.html");

    await expect(page.locator("#status-message")).toContainText("Security initialization failed.");
    await page.locator("#name").fill("Test Sender");
    await page.locator("#email").fill("sender@example.com");
    await page.locator("#subject").fill("Migration check");
    await page.locator("#message").fill("This verifies the CSRF failure state.");
    await page.locator("#contact-form button[type='submit']").click();
    await expect(page.locator("#status-message")).toContainText("Security token not available.");
    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  test("contact form reports handler errors without resetting valid input", async ({ page }) => {
    const unexpectedFailures = trackUnexpectedFailures(page);

    await page.route("**/get-csrf-token.php", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ token: "test-csrf-token" })
      })
    );
    await page.route("**/contact-handler.php", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "Submission blocked for test." })
      })
    );

    await page.goto("/contact.html");
    await page.locator("#name").fill("Test Sender");
    await page.locator("#email").fill("sender@example.com");
    await page.locator("#subject").fill("Migration check");
    await page.locator("#message").fill("This verifies the handler failure state.");
    await page.locator("#contact-form button[type='submit']").click();

    await expect(page.locator("#status-message")).toContainText("Submission blocked for test.");
    await expect(page.locator("#name")).toHaveValue("Test Sender");
    await expect(page.locator("#email")).toHaveValue("sender@example.com");
    await expect(page.locator("#subject")).toHaveValue("Migration check");
    await expect(page.locator("#message")).toHaveValue("This verifies the handler failure state.");
    await waitForLocalResponses();
    expect(unexpectedFailures).toEqual([]);
  });

  /*
   * Slice E (Family A) body-smoke. The routes below were dropped from
   * parity:visual when the dark-academic chrome shipped site-wide; this
   * thin test asserts the token chrome is actually applied on each one.
   * See docs/nextjs-phase-2-slice-e-family-a-plan.md.
   */
  const darkAcademicRoutes = [
    "/index.html",
    "/approach.html",
    "/publications.html",
    "/videos.html",
    "/audio.html",
    "/faq.html",
    "/findings.html",
    "/findings/01-introduction.html",
    "/findings/09-guitars-bass.html",
    "/findings/14-recommended-reading.html",
    "/findings/glossary.html"
  ];

  for (const route of darkAcademicRoutes) {
    test(`dark-academic chrome applied on ${route}`, async ({ page }) => {
      const unexpectedFailures = trackUnexpectedFailures(page);
      await page.goto(route);

      const body = page.locator("body");
      await expect(body).toHaveCSS("background-color", "rgb(17, 20, 24)");
      await expect(body).toHaveCSS("color", "rgb(242, 239, 232)");
      const bodyFont = await body.evaluate((el) => getComputedStyle(el).fontFamily);
      expect(bodyFont).toMatch(/Inter Tight/i);

      const h1 = page.locator("h1").first();
      await expect(h1).toBeVisible();
      const h1Font = await h1.evaluate((el) => getComputedStyle(el).fontFamily);
      expect(h1Font).toMatch(/Fraunces/i);

      await waitForLocalResponses();
      expect(unexpectedFailures).toEqual([]);
    });
  }

  test("dark-mode audio page keeps the comparison chrome distinct from body bg", async ({ page }) => {
    // D-3-c verification: the audio-comparison block uses
    // --color-chrome-bg which resolves to a slightly-lifted near-
    // graphite under [data-theme="dark"], distinct from --color-bg
    // (graphite). Without that lift the chrome would blend into
    // the page in dark mode. Ship-blocking if the chrome flattens.
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("himmp-theme", "dark");
      } catch {
        /* swallow */
      }
    });
    await page.goto("/audio.html");

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bodyBg).toBe("rgb(17, 20, 24)");

    const audioChromeBg = await page
      .locator(".audio-comparison")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(audioChromeBg).not.toBe(bodyBg);

    // Strengthen against near-flat regressions: assert a minimum
    // RGB-channel-sum distance between chrome bg and body bg.
    // --color-chrome-bg in dark mode is either `#1a1e23` (rgb 26,
    // 30, 35 — sum-of-channel diff 17 vs graphite rgb 17, 20, 24)
    // or `color-mix(in oklch, graphite 88%, white)` (modern
    // browsers, even larger diff). A threshold of 10 is well above
    // single-channel noise but well below any value worth shipping.
    const channelDelta = (a: string, b: string) => {
      const parse = (rgb: string) => rgb.match(/\d+/g)!.slice(0, 3).map(Number);
      const [ar, ag, ab] = parse(a);
      const [br, bg, bb] = parse(b);
      return Math.abs(ar - br) + Math.abs(ag - bg) + Math.abs(ab - bb);
    };
    expect(channelDelta(audioChromeBg, bodyBg)).toBeGreaterThanOrEqual(10);
  });

  test("D-6 waveform strip renders deterministic server-side bars on audio.html", async ({ page }) => {
    // The audio.html comparison player ships with a Waveform
    // component above it. Bars are rendered server-side as `<span>`
    // with inline `style="height:X%"`. Bar heights are generated
    // by `Waveform.server.ts` (FNV-1a + xorshift32 seeded on the
    // audio src URL) and baked into the static export at SSG time.
    // The generator does NOT ship in the client bundle.
    //
    // Determinism gate: the first three bar heights are pinned to
    // the values the seed (assets/audio/HiMMP.mp3) currently
    // produces. If the hash function ever changes intentionally,
    // update these pins alongside the change.
    await page.goto("/audio.html");

    const bars = page.locator(".audio-comparison .waveform-strip__bar");
    await expect(bars).toHaveCount(72);

    const strip = page.locator(".audio-comparison .waveform-strip");
    await expect(strip).toHaveAttribute("data-waveform", "static");
    await expect(strip).toHaveAttribute("aria-hidden", "true");

    const firstThreeHeights = await bars.evaluateAll((els) =>
      els.slice(0, 3).map((el) => (el as HTMLElement).style.height)
    );
    expect(firstThreeHeights).toEqual(["65%", "59%", "68%"]);
  });

  test("D-6 waveform strip renders on chapter mix-comparison embeds", async ({ page }) => {
    await page.goto("/findings/07-meta-instrument.html");

    const bars = page.locator(".mix-comparison-player .waveform-strip__bar");
    // Chapter 7 has one mix-comparison embed × 48 bars.
    await expect(bars).toHaveCount(48);

    const strip = page.locator(".mix-comparison-player .waveform-strip");
    await expect(strip).toHaveAttribute("data-waveform", "static");
    await expect(strip).toHaveAttribute("aria-hidden", "true");

    // Determinism gate (chapter 7 first mix src).
    const firstThreeHeights = await bars.evaluateAll((els) =>
      els.slice(0, 3).map((el) => (el as HTMLElement).style.height)
    );
    expect(firstThreeHeights).toEqual(["69%", "40%", "59%"]);
  });
});

test.describe("site 404 page", () => {
  test("404.html uses the site shell with one title and noindex", async ({ page }) => {
    await page.goto("/404.html");
    await expect(page).toHaveTitle("Page not found | HiMMP");
    expect(await page.locator("head title").count()).toBe(1);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(1);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator(".site-header")).toHaveCount(1);
    await expect(page.locator("#main-content h1")).toHaveText("Page not found");
    // Served for nested unknown URLs too, so links and assets must be root-absolute.
    const relative = await page.locator("#main-content a").evaluateAll((links) =>
      links.map((link) => link.getAttribute("href") ?? "").filter((href) => !href.startsWith("/"))
    );
    expect(relative).toEqual([]);
  });
});

test.describe("site review 2026-09 slices D-F", () => {
  test("chapter figures reserve their box and link the full-resolution original", async ({ page }) => {
    await page.goto("/findings/07-meta-instrument.html");
    const figures = page.locator("#main-content .figure img");
    const count = await figures.count();
    expect(count).toBeGreaterThan(0);
    const attrs = await figures.evaluateAll((images) =>
      images.map((image) => ({
        width: image.getAttribute("width"),
        height: image.getAttribute("height"),
        link: image.closest("a")?.getAttribute("href") ?? null,
        webp: image.parentElement?.querySelector("source[type='image/webp']")?.getAttribute("srcset") ?? null,
        src: image.getAttribute("src")
      }))
    );
    for (const figure of attrs) {
      expect(Number(figure.width)).toBeGreaterThan(0);
      expect(Number(figure.height)).toBeGreaterThan(0);
      expect(figure.link).toBe(figure.src);
      expect(figure.webp).toMatch(/^Figures\/web\/.+\.webp$/);
    }
    // Portraits are lazy, so React no longer preloads them.
    await expect(page.locator('link[rel="preload"][as="image"][href*="people/"]')).toHaveCount(0);
  });

  test("skip link moves keyboard focus to the main content", async ({ page }) => {
    await page.goto("/about.html");
    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-to-content")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("home, audio and approach embeds are click-to-load", async ({ page }) => {
    for (const route of ["/index.html", "/audio.html", "/approach.html"]) {
      await page.goto(route);
      await expect(page.locator("iframe[src*='youtube']"), route).toHaveCount(0);
      await expect(page.locator(".lazy-video-trigger").first(), route).toBeVisible();
    }
  });

  test("chapter status and section list sit in the reader panel on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/findings/glossary.html");
    await expect(page.locator(".findings-reader-panel__status")).toHaveText("Glossary of technical terms");
    await page.goto("/findings/07-meta-instrument.html");
    await expect(page.locator(".findings-reader-compact")).toBeHidden();
    const sections = page.locator(".findings-reader-panel li:has(a[aria-current='page']) .findings-reader-sections a");
    expect(await sections.count()).toBeGreaterThanOrEqual(2);
  });

  test("narrow screens use a closed compact chapter menu and show the title early", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/findings/07-meta-instrument.html");
    await expect(page.locator(".findings-reader-panel")).toBeHidden();
    const compact = page.locator(".findings-reader-compact");
    await expect(compact).toBeVisible();
    await expect(compact).not.toHaveAttribute("open", "");
    await expect(compact.locator("summary")).toContainText("Chapter 7 of 14");
    const titleTop = await page.locator("#main-content h1").evaluate((h1) => h1.getBoundingClientRect().top);
    expect(titleTop).toBeLessThan(812 * 0.6);
    await compact.locator("summary").click();
    await expect(compact.locator("a[aria-current='page']")).toBeVisible();
    await expect(compact.locator(".findings-reader-sections a").first()).toBeVisible();
  });
});
