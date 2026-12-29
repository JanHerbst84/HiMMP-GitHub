import axe from "axe-core";
import { expect, test, type BrowserContext } from "@playwright/test";
import config from "../../site-harness.json";
import { makeColoursReadable } from "../axe-colours";
import {
  auditBrowserMatrix,
  smokeSiteWebKit,
  type BrowserConfig
} from "../../tools/vendor/site_browser_checks.mjs";

const site: BrowserConfig = config as BrowserConfig;
const origin = new URL(site.base_url).origin;
const matrixRoutes = new Set(["/team.html", "/contact.html", ...config.states.map(({ route }) => route)]);

async function prepareContext(context: BrowserContext) {
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || !["GET", "HEAD"].includes(request.method()) || request.resourceType() === "media") {
      await route.abort();
    } else if (url.pathname === "/get-csrf-token.php") {
      await route.fulfill({ json: { token: "harness-test-token" } });
    } else {
      await route.continue();
    }
  });
}

test("shared Chromium browser probes", async ({ playwright, channel }, testInfo) => {
  test.setTimeout(180_000);
  const routes = site.routes.filter(({ path }) => matrixRoutes.has(path));
  const chromium = await playwright.chromium.launch({ channel });
  try {
    const report = await auditBrowserMatrix(chromium, { ...site, routes }, {
      axeSource: axe.source,
      layout: false, // The six-width layout gate covers all 27 routes separately.
      prepareContext: async (context) => {
        await prepareContext(context);
        await context.addInitScript(makeColoursReadable);
      }
    });
    await testInfo.attach("chromium-matrix", {
      body: JSON.stringify(report, null, 2), contentType: "application/json"
    });
    const expected = config.themes.length * (routes.length + config.states.length);
    expect.soft(report.coverage).toHaveLength(expected);
    expect.soft(report.findings.filter(({ code }) => code === "keyboard-budget")).toEqual([]);
    expect.soft(report.findings.filter(({ advisory }) => !advisory)).toEqual([]);
  } finally {
    await chromium.close();
  }
});

test("shared WebKit smoke", async ({ playwright }, testInfo) => {
  test.setTimeout(180_000);
  const smoke = await smokeSiteWebKit(playwright.webkit, site, { prepareContext, webkitLaunch: { channel: undefined } });
  await testInfo.attach("webkit-smoke", {
    body: JSON.stringify(smoke, null, 2), contentType: "application/json"
  });
  expect(smoke.coverage).toHaveLength(new Set(site.routes.map(({ template }) => template)).size + 1);
  expect(smoke.findings).toEqual([]);
});
