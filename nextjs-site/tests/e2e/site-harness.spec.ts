import { expect, test } from "@playwright/test";
import config from "../../site-harness.json";
import { legacyRoutes } from "../../src/site/routes";
import layoutBaseline from "./site-harness-layout-baseline.json";
import {
  auditSiteDialog,
  auditSiteMetadata,
  auditSitePage,
  watchSiteDiagnostics,
  type SiteDialog,
  type SiteFinding,
  type SiteMetadata,
  type SiteOptions,
  type SiteSelectors
} from "../../tools/vendor/site_audit.mjs";

test.describe.configure({ mode: "parallel", timeout: 120_000 });
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const origin = new URL(config.base_url).origin;
const routes: Array<{
  path: string;
  wait: string;
  selectors?: SiteSelectors;
  fonts?: Record<string, string>;
}> = config.routes;
test.beforeEach(async ({ context }) => {
  // The standard local export omits audio and PHP. The separate
  // audio-inclusive CLI audit exercises those requests.
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.resourceType() === "media") {
      await route.abort("aborted");
    } else if (url.pathname === "/get-csrf-token.php") {
      await route.fulfill({ json: { token: "harness-test-token" } });
    } else {
      await route.continue();
    }
  });
});

const dialogs: Array<SiteDialog & { route: string }> = Object.values(config.dialogs);
const existingLayout: Record<string, Record<string, Record<number, { count: number; max: number }>>> =
  layoutBaseline;
const reviewCodes = ["measure", "blank-band"];

test("the harness covers the public export inventory", () => {
  const publicPaths = legacyRoutes.map(({ sourceFile }) => sourceFile === "index.html" ? "/" : `/${sourceFile}`);
  expect(routes.map(({ path }) => path).sort()).toEqual(publicPaths.sort());
});

test("a missing contact aside is detected", async ({ page }) => {
  const contact = routes.find(({ path }) => path === "/contact.html")!;
  await page.setViewportSize({ width: 1440, height: config.height });
  await page.goto(contact.path);
  await page.locator('[data-harness="aside"]').evaluate((aside) => aside.removeAttribute("data-harness"));
  const result = await auditSitePage(page, { selectors: contact.selectors });
  expect(result.findings).toContainEqual(expect.objectContaining({
    code: "aside-balance",
    limit: "visible pairs required"
  }));
});

for (const width of config.widths) {
  test(`audits HiMMP at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: config.height });

    const findings: SiteFinding[] = [];
    const metadata: SiteMetadata[] = [];
    for (const route of routes) {
      await test.step(route.path, async () => {
        const diagnostics = watchSiteDiagnostics(page, origin);
        try {
          const response = await page.goto(route.path);
          expect(response?.status()).toBe(200);
          const options: SiteOptions = {
            route: route.path,
            width,
            wait: route.wait,
            selectors: { ...config.selectors, ...route.selectors },
            fonts: { ...config.fonts, ...route.fonts },
            measure_max: config.measure_max
          };
          const result = await auditSitePage(page, options);
          metadata.push(result);
          findings.push(...result.findings);

          if (width === 1024 || width === 1440) {
            for (const dialog of dialogs.filter((item) => item.route === route.path)) {
              findings.push(...await auditSiteDialog(page, dialog, options));
            }
          }
          findings.push(...diagnostics.findings(route.path, width));
        } finally {
          diagnostics.dispose();
        }
      });
    }
    findings.push(...await auditSiteMetadata(page, metadata));
    const failures = findings.filter((finding) => !finding.advisory);
    expect(failures.filter((finding) => !reviewCodes.includes(finding.code))).toEqual([]);

    // Enforce the adopted layout baseline until the visual review settles
    // the existing text measures and section spacing.
    for (const { path } of routes) {
      for (const code of reviewCodes) {
        const rows = failures.filter((finding) => finding.route === path && finding.code === code);
        const accepted = existingLayout[path]?.[code]?.[width] ?? { count: 0, max: 0 };
        const peak = Math.max(0, ...rows.map((finding) => Number(finding.measured)));
        expect.soft(rows.length, `${path} ${code} count`).toBeLessThanOrEqual(accepted.count);
        expect.soft(peak, `${path} ${code} maximum`).toBeLessThanOrEqual(accepted.max);
      }
    }
  });
}
