import { test as base } from "@playwright/test";
import { analytics_hosts as analyticsHosts } from "../site-harness.json";

export const test = base.extend({
  context: async ({ context }, use) => {
    // An unresponsive analytics script can hold the page's load event open.
    await context.route((url) => analyticsHosts.includes(url.hostname), (route) => route.abort());
    await use(context);
  }
});
