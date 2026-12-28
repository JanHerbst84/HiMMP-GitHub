import { defineConfig, devices } from "@playwright/test";
import siteHarness from "./site-harness.json";

const { base_url: baseURL } = siteHarness;
const { hostname, port } = new URL(baseURL);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true, // CI splits single tests, not whole files, across its browser jobs.
  reporter: "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    ...devices["Desktop Chrome"],
    channel: process.env.HIMMP_PLAYWRIGHT_CHANNEL ?? "chrome"
  },
  webServer: {
    command: `python3 -m http.server ${port} --bind ${hostname} -d out`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    stdout: "pipe",
    stderr: "pipe"
  }
});
