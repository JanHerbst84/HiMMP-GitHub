import AxeBuilder from "@axe-core/playwright";
import type { Result } from "axe-core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import config from "../../site-harness.json";

const themes = ["light", "dark"] as const;
type Theme = (typeof themes)[number];
const wcagTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.describe.configure({ mode: "parallel" });

test.beforeEach(async ({ context }) => {
  const origin = new URL(config.base_url).origin;
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.resourceType() === "media") {
      await route.abort();
    } else if (url.pathname === "/get-csrf-token.php") {
      await route.fulfill({ json: { token: "accessibility-test-token" } });
    } else {
      await route.continue();
    }
  });
});

async function visit(page: Page, path: string, theme: Theme, width = 1280) {
  await page.setViewportSize({ width, height: config.height });
  await page.addInitScript((storedTheme) => {
    localStorage.setItem("himmp-theme", storedTheme);
  }, theme);
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

// Chrome serialises color-mix() results with `none` channels, which axe cannot
// parse: it then drops the node, or the whole color-contrast rule. CSS renders a
// missing channel as 0, so give axe the same colour with 0 in its place.
async function makeColoursReadable(page: Page) {
  await page.evaluate(() => {
    const original = window.getComputedStyle;
    const readable = (value: unknown) => typeof value === "string"
      ? value.replace(/\b(?:oklch|oklab|lch|lab|color)\([^()]*\)/g, (colour) => colour.replace(/\bnone\b/g, "0"))
      : value;
    window.getComputedStyle = (element, pseudo) => new Proxy(original.call(window, element, pseudo), {
      get(style, property) {
        const value = Reflect.get(style, property, style);
        return typeof value === "function"
          ? (...args: unknown[]) => readable(value.apply(style, args))
          : readable(value);
      }
    });
  });
}

async function runAxe(page: Page, selector?: string) {
  await makeColoursReadable(page);
  const scan = new AxeBuilder({ page }).withTags(wcagTags);
  if (selector) scan.include(selector);
  return scan.analyze();
}

// An aborted rule or an unread colour means the check did not run. Axe also files
// text in exactly its background colour, and single characters below the required
// ratio, under incomplete.
function hiddenFailures(incomplete: Result[]) {
  return incomplete.flatMap(({ id, nodes }) => nodes.flatMap(({ target, any, all, none }) =>
    [...any, ...all, ...none]
      .filter(({ id: check, data }) => check === "error-occurred" || data?.colorParse
        || ["equalRatio", "shortTextContent"].includes(data?.messageKey))
      .map(({ data }) => ({ id, target, data }))
  ));
}

async function scanWithAxe(page: Page, label: string, selector?: string) {
  const { violations, incomplete, passes } = await runAxe(page, selector);
  const counts = incomplete.map(({ id, nodes }) => `${id}=${nodes.length}`);
  console.log(`[axe] ${label}: ${incomplete.length} incomplete rules (${counts.join(", ") || "none"})`);
  expect.soft(hiddenFailures(incomplete), `${label}: failures axe files as incomplete`).toEqual([]);
  expect.soft([...passes, ...violations].map(({ id }) => id), `${label}: contrast evaluated`).toContain("color-contrast");
  expect.soft(violations.map(({ id, nodes }) => ({
    id,
    nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary }))
  })), label).toEqual([]);
}

for (const width of [1280, 390]) {
  for (const theme of themes) {
    for (const { path, wait } of config.routes) {
      test(`axe ${path} at ${width}px in ${theme}`, async ({ page }) => {
        await visit(page, path, theme, width);
        await page.locator(wait).waitFor();
        await page.evaluate(() => document.fonts.ready);

        const label = `${path} ${width}px ${theme}`;
        await scanWithAxe(page, label);
        if (path === "/publications.html") {
          await page.emulateMedia({ reducedMotion: "reduce" });
          // The state appears once the accordion has hydrated and can respond.
          await expect(page.locator("button.accordion[aria-expanded]")).toHaveCount(4);
          for (const button of await page.locator("button.accordion").all()) {
            await button.click();
            await expect(button).toHaveAttribute("aria-expanded", "true");
            const id = await button.getAttribute("aria-controls");
            await scanWithAxe(page, `${label} ${id}`, `[id="${id}"]`);
          }
        }
      });
    }
  }
}

// The toggle's "system" choice removes data-theme and leaves the media query in charge.
for (const { path, wait } of config.routes) {
  test(`axe ${path} with the system theme on a dark OS`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await visit(page, path, "dark");
    await page.locator(wait).waitFor();
    await page.getByRole("button", { name: "Switch theme (currently dark)" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    await scanWithAxe(page, `${path} system dark`);
  });
}

for (const theme of themes) {
  for (const { path, wait } of config.routes) {
    test(`axe reports low-contrast text on ${path} in ${theme}`, async ({ page }) => {
      await visit(page, path, theme);
      await page.locator(wait).evaluate((main, color) => {
        const probe = document.createElement("p");
        probe.id = "contrast-probe";
        probe.textContent = "Low contrast probe";
        probe.style.setProperty("color", color, "important");
        main.append(probe);
      }, theme === "light" ? "#ddd" : "#444");
      const { violations } = await runAxe(page);
      const targets = violations.filter(({ id }) => id === "color-contrast")
        .flatMap(({ nodes }) => nodes.map(({ target }) => target.join(" ")));
      expect(targets).toContain("#contrast-probe");
    });
  }
}

for (const [messageKey, color, text] of [["equalRatio", "#111418", "Same colour"], ["shortTextContent", "#333", "1"]]) {
  test(`axe ${messageKey} results count as contrast failures`, async ({ page }) => {
    await visit(page, "/", "light");
    await page.locator(".footer-info p").first().evaluate((element, probe) => {
      element.textContent = probe.text;
      element.style.setProperty("color", probe.color, "important");
      element.style.setProperty("background", "#111418", "important");
    }, { color, text });
    const { incomplete } = await runAxe(page);
    expect(hiddenFailures(incomplete)).toContainEqual(expect.objectContaining({
      id: "color-contrast",
      data: expect.objectContaining({ messageKey })
    }));
  });
}

for (const theme of [...themes, "system dark"] as const) {
  test(`Home outlined links meet 4.5:1 on hover in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme === "system dark" ? "dark" : "light", reducedMotion: "reduce" });
    await visit(page, "/", theme === "light" ? "light" : "dark");
    if (theme === "system dark") {
      await page.getByRole("button", { name: "Switch theme (currently dark)" }).click();
      await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    }
    const links = page.locator("a.read-more--ghost");
    await expect(links).toHaveCount(4);
    for (const link of await links.all()) {
      await link.hover();
      await expect.poll(() => contrast(link, "color")).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test("closed Publications accordion panels keep their links out of keyboard focus", async ({ page }) => {
  await visit(page, "/publications.html", "dark");
  const buttons = page.locator("button.accordion");
  await expect(buttons).toHaveCount(4);
  const panels = page.locator(".accordion + .panel");
  await expect(panels).toHaveCount(4);

  const focusable = await panels.evaluateAll((elements) => elements.map((panel) => {
    const descendants = [...panel.querySelectorAll<HTMLElement>(
      "a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]"
    )];
    return descendants.filter((element) => {
      element.focus();
      return document.activeElement === element;
    }).length;
  }));
  expect(focusable).toEqual([0, 0, 0, 0]);

  await buttons.first().focus();
  await page.keyboard.press("Tab");
  await expect(buttons.nth(1)).toBeFocused();
});

test("Publications accordion buttons expose and toggle their expanded state", async ({ page }) => {
  await visit(page, "/publications.html", "dark");
  const buttons = page.locator("button.accordion");
  await expect(buttons).toHaveCount(4);
  for (const button of await buttons.all()) {
    await expect(button).toHaveAttribute("aria-expanded", "false");
    const panel = button.locator("+ .panel");
    const id = await button.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    await expect(panel).toHaveAttribute("id", id!);
    await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
  }

  const first = buttons.first();
  const second = buttons.nth(1);
  await first.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(first.locator("+ .panel a[href]").first()).toBeFocused();

  await second.press("Space");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(second).toHaveAttribute("aria-expanded", "true");
  await second.press("Space");
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await second.locator("+ .panel a[href]").first().evaluate((link) => (link as HTMLElement).focus());
  await expect(second).toBeFocused();
});

for (const theme of themes) {
  test(`Publications accordion keyboard focus meets 3:1 in ${theme}`, async ({ page }) => {
    await visit(page, "/publications.html", theme);
    const buttons = page.locator("button.accordion");
    await expect(buttons).toHaveCount(4);
    const outlines: number[] = [];
    for (const button of await buttons.all()) {
      await button.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(button).toBeFocused();
      await expect(button).toHaveCSS("outline-style", "solid");
      await expect(button).toHaveCSS("outline-width", "2px");
      await expect(button).toHaveCSS("outline-offset", "2px");
      outlines.push(await contrast(button, "outline-color"));
    }
    console.log(`[contrast] Publications ${theme} minimum accordion focus outline: ${Math.min(...outlines).toFixed(2)}:1`);
    expect(Math.min(...outlines), "keyboard focus outline").toBeGreaterThanOrEqual(3);
  });
}

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("Publications panels are open and their links take keyboard focus", async ({ page }) => {
    await page.goto("/publications.html");
    const panels = page.locator(".accordion + .panel");
    await expect(panels).toHaveCount(4);
    await expect(page.locator("button.accordion[aria-expanded]")).toHaveCount(0);
    for (const panel of await panels.all()) {
      await expect(panel).not.toHaveAttribute("inert");
      const link = panel.locator("a[href]").first();
      await expect(link).toBeVisible();
      await link.focus();
      await expect(link).toBeFocused();
    }
  });
});

type Paint = "color" | "border-top-color" | "outline-color" | "bullet";

async function contrast(element: Locator, paint: Paint) {
  return element.evaluate((node, property) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;

    function drawBackground(ancestor: Element | null) {
      if (!ancestor) return;
      drawBackground(ancestor.parentElement);
      const style = getComputedStyle(ancestor);
      if (style.backgroundImage !== "none") {
        throw new Error("Cannot measure contrast against a background image");
      }
      context.fillStyle = style.backgroundColor;
      context.fillRect(0, 0, 1, 1);
    }

    function luminance() {
      const rgba = context.getImageData(0, 0, 1, 1).data;
      const [r, g, b] = [...rgba.slice(0, 3)].map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    context.fillStyle = "white";
    context.fillRect(0, 0, 1, 1);
    const isText = property === "color" || property === "bullet";
    drawBackground(isText ? node : node.parentElement);
    const background = luminance();
    const style = getComputedStyle(node);
    if (property === "border-top-color" && style.backgroundClip === "border-box") {
      context.fillStyle = style.backgroundColor;
      context.fillRect(0, 0, 1, 1);
    }
    context.fillStyle = property === "bullet"
      ? getComputedStyle(node, "::before").color
      : style.getPropertyValue(property);
    context.fillRect(0, 0, 1, 1);
    const foreground = luminance();
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  }, paint);
}

for (const theme of themes) {
  test(`Contact field borders and form keyboard focus meet 3:1 in ${theme}`, async ({ page }) => {
    await visit(page, "/contact.html", theme);
    const fields = page.locator("#contact-form :is(input, textarea, select)").filter({ visible: true });
    await expect(fields).toHaveCount(4);
    const controls = await fields.all();
    const borders = await Promise.all(controls.map(async (field) => {
      await expect(field).toHaveCSS("border-top-style", "solid");
      expect(Number.parseFloat(await field.evaluate((el) => getComputedStyle(el).borderTopWidth))).toBeGreaterThan(0);
      return contrast(field, "border-top-color");
    }));
    console.log(`[contrast] Contact ${theme} minimum border: ${Math.min(...borders).toFixed(2)}:1`);
    expect.soft(Math.min(...borders), "field border").toBeGreaterThanOrEqual(3);

    const outlines: number[] = [];
    const submit = page.getByRole("button", { name: "Send Message" });
    for (const control of [...controls, submit]) {
      await control.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(control).toBeFocused();
      const outline = await control.evaluate((el) => {
        const style = getComputedStyle(el);
        return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
      });
      expect.soft(outline.style, "keyboard focus outline style").toBe("solid");
      expect.soft(outline.width, "keyboard focus outline width").toBeGreaterThan(0);
      outlines.push(await contrast(control, "outline-color"));
      await control.blur();
    }
    console.log(`[contrast] Contact ${theme} minimum focus outline: ${Math.min(...outlines).toFixed(2)}:1`);
    expect.soft(Math.min(...outlines), "keyboard focus outline").toBeGreaterThanOrEqual(3);

    const bullets = page.locator(".contact-list li");
    await expect(bullets).toHaveCount(9);
    const bulletRatios = await Promise.all((await bullets.all()).map((bullet) => contrast(bullet, "bullet")));
    console.log(`[contrast] Contact ${theme} minimum list bullet: ${Math.min(...bulletRatios).toFixed(2)}:1`);
    expect(Math.min(...bulletRatios), "list bullet").toBeGreaterThanOrEqual(3);
  });
}

test("Team advisory board names meet 4.5:1 in light", async ({ page }) => {
  await visit(page, "/team.html", "light");
  const names = page.locator(".advisory-board-section .advisor-name");
  await expect(names).toHaveCount(9);
  const ratios = await Promise.all((await names.all()).map((name) => contrast(name, "color")));
  console.log(`[contrast] Team light minimum across ${ratios.length} adviser and institutional names: ${Math.min(...ratios).toFixed(2)}:1`);
  expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
});
