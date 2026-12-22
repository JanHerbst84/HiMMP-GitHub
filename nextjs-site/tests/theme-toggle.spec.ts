/*
 * D-9-d theme-toggle Playwright suite.
 *
 * Verifies the three user paths the Phase 3 far-goal §6 names:
 *
 *  1. Clicking the toggle cycles light → dark → system; the
 *     `<html data-theme>` attribute flips accordingly; the
 *     `localStorage` `himmp-theme` value persists across reloads.
 *  2. With no `localStorage` set, the early init script activates
 *     the site's dark default before first paint.
 *  3. An explicit "light" choice in localStorage wins over a
 *     dark-OS system preference.
 */

import { test, expect } from "@playwright/test";

test.describe("D-9-d theme toggle", () => {
  test("click cycles light → dark → system and persists across reload", async ({ page, context }) => {
    // Seed a choice that differs from the server-rendered button so its
    // label can confirm hydration before the first click.
    await context.addInitScript(() => {
      if (!sessionStorage.getItem("theme-test-seeded")) {
        localStorage.setItem("himmp-theme", "light");
        sessionStorage.setItem("theme-test-seeded", "1");
      }
    });
    // The theme attribute is set by the synchronous early-init script in
    // app/layout.tsx, so DOMContentLoaded is sufficient; waiting for the
    // full load event also waits on the third-party Matomo script and
    // times out under parallel-worker load.
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const toggle = page.locator("button.theme-toggle");
    await expect(toggle).toHaveAttribute("data-theme-choice", "light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    // Light → dark
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Dark → system (attribute removed)
    await toggle.click();
    const themeAttr = await page.locator("html").getAttribute("data-theme");
    expect(themeAttr).toBeNull();

    // Cycle back to dark and reload — should persist
    await toggle.click(); // → light
    await toggle.click(); // → dark
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Cleanup so subsequent tests start from clean state.
    await page.evaluate(() => localStorage.removeItem("himmp-theme"));
  });

  test("no explicit choice activates dark default before first paint", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "dark" });
    const page = await ctx.newPage();
    await page.goto("/");
    // Confirm no localStorage value — the early-init script should
    // set the site's intended dark default when no explicit user
    // choice exists.
    const storedTheme = await page.evaluate(() => localStorage.getItem("himmp-theme"));
    expect(storedTheme).toBeNull();
    const themeAttr = await page.locator("html").getAttribute("data-theme");
    expect(themeAttr).toBe("dark");
    // Body bg should resolve to graphite via data-theme="dark".
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bodyBg).toBe("rgb(17, 20, 24)");
    await ctx.close();
  });

  test("explicit 'light' choice overrides dark-OS preference", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "dark" });
    const page = await ctx.newPage();
    // Set localStorage before navigating so the early-init script
    // reads it. Use page.addInitScript to inject before any page
    // script runs.
    await ctx.addInitScript(() => {
      try {
        window.localStorage.setItem("himmp-theme", "light");
      } catch {
        /* swallow */
      }
    });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    // Body bg should resolve to bone.
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bodyBg).toBe("rgb(242, 239, 232)");
    await ctx.close();
  });

  test("the Team university logo has a light backing only in dark mode", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => localStorage.setItem("himmp-theme", "light"));
    await page.goto("/team.html", { waitUntil: "domcontentloaded" });

    const toggle = page.locator("button.theme-toggle");
    const logo = page.locator(".university-logo-container img");
    const paper = await page.evaluate(() => {
      const swatch = document.createElement("span");
      swatch.style.backgroundColor = "var(--color-paper)";
      document.body.append(swatch);
      const color = getComputedStyle(swatch).backgroundColor;
      swatch.remove();
      return color;
    });
    await expect(toggle).toHaveAttribute("data-theme-choice", "light");
    await expect(logo).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

    await page.emulateMedia({ colorScheme: "light" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("data-theme-choice", "dark");
    await expect(logo).toHaveCSS("background-color", paper);

    await toggle.click();
    await expect(toggle).toHaveAttribute("data-theme-choice", "system");
    await expect(logo).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(logo).toHaveCSS("background-color", paper);
  });
});
