import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const out = path.resolve("out");
const disk = path.resolve("test-results"); // The guide has about 460 MB, and /tmp can be held in memory.
const screenshotDir = process.env.HIMMP_OFFLINE_SCREENSHOTS;
const index = "index.html";
const drums = "chapters/08-drums.html";
const blind = "chapters/11-subjective.html";
let scratch: string;
let target: string;

function build(destination: string, source = out) {
  return spawnSync(process.execPath, ["scripts/build-offline-guide.mjs", source, destination], { encoding: "utf8" });
}

function url(name: string) {
  return pathToFileURL(path.join(target, name)).href;
}

async function open(page: Page, name: string) {
  await page.goto(url(name));
  await expect(page.locator(".theme-toggle")).toBeVisible();
  await page.evaluate(() => Promise.all([...document.images].map((image) => {
    image.loading = "eager";
    return image.decode();
  })));
}

test.use({ launchOptions: { args: ["--mute-audio"] } });
test.describe.configure({ mode: "default" });

test.beforeAll(() => {
  mkdirSync(disk, { recursive: true });
});

test("offline CLI distinguishes an occupied target from an incomplete export", () => {
  const scratch = mkdtempSync(path.join(disk, "himmp-offline-cli-"));
  try {
    const existing = path.join(scratch, "existing");
    mkdirSync(existing);
    expect(build(existing, scratch).status).toBe(2);
    const target = path.join(scratch, "new");
    expect(build(target, scratch).status).toBe(1);
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(existing)).toEqual([]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test.describe("offline guide with audio", () => {
  test.skip(!existsSync(path.join(out, "findings.html")), "Build out/ to test the offline guide");
  test.skip(!existsSync(path.join(out, "assets/audio/HiMMP.mp3")), "The static export has no audio (expected in CI)");

  test.beforeAll(() => {
    scratch = mkdtempSync(path.join(disk, "himmp-offline-test-"));
    target = path.join(scratch, "HiMMP Practical Guide");
    const result = build(target);
    expect(result.status, result.stderr || result.error?.message).toBe(0);
  });

  test.afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  test("all 16 file pages keep their text, alternative text and local assets", async ({ page }) => {
    test.setTimeout(90_000);
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (entry) => {
      if (entry.type() === "error") problems.push(entry.text());
    });
    page.on("requestfailed", (request) => problems.push(`${request.url()} ${request.failure()?.errorText}`));
    page.on("request", (request) => {
      const requested = new URL(request.url());
      if (["data:", "blob:"].includes(requested.protocol)) return;
      if (requested.protocol !== "file:" || !fileURLToPath(requested).startsWith(target + path.sep)) {
        problems.push(requested.href);
      }
    });

    const chapters = readdirSync(path.join(target, "chapters"));
    expect(chapters).toHaveLength(15);
    for (const name of [index, ...chapters.map((file) => `chapters/${file}`)]) {
      await open(page, name);
      const original = name === index ? "findings.html" : name.replace("chapters/", "findings/");
      const html = readFileSync(path.join(out, original), "utf8");
      for (const fieldset of await page.locator(".listening-interactive").all()) {
        await expect(fieldset).toBeEnabled();
      }

      const results = await page.evaluate(async (source) => {
        const website = new DOMParser().parseFromString(source, "text/html");
        function snapshot(doc: Document) {
          const body = doc.body.cloneNode(true) as HTMLElement;
          for (const element of body.querySelectorAll("script, style, noscript, .theme-toggle")) element.remove();
          return {
            text: body.textContent!.replace(/\s+/g, " ").trim(),
            alternatives: [...body.querySelectorAll("img")].map((image) => image.getAttribute("alt")),
            title: doc.title,
            metadata: [...doc.querySelectorAll('meta[name="description"], meta[name^="citation_"], meta[name^="guide-"], link[rel="canonical"]')]
              .map((element) => element.outerHTML)
          };
        }
        await document.fonts.ready;
        return { offline: snapshot(document), website: snapshot(website) };
      }, html);
      expect(results.offline, name).toEqual(results.website);
    }
    expect(problems).toEqual([]);
  });

  test("navigates by keyboard and plays, switches, loops and reveals from file URLs", async ({ page }) => {
    const problems: string[] = [];
    const packs: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (entry) => {
      if (entry.type() === "error") problems.push(entry.text());
    });
    page.on("requestfailed", (request) => {
      // Replacing an actively playing source can cancel its outstanding read.
      if (request.resourceType() === "media" && request.failure()?.errorText === "net::ERR_ABORTED") return;
      problems.push(`${request.url()} ${request.failure()?.errorText}`);
    });
    page.on("request", (request) => {
      if (!/^(file|blob|data):/.test(request.url())) problems.push(request.url());
      if (request.url().endsWith("/ch11-blind.js")) packs.push(request.url());
    });

    await page.addInitScript(() => {
      const starts: { when: number; offset: number; loop: boolean; start: number; end: number }[] = [];
      const ramps: number[] = [];
      Object.assign(window, { offlinePlayback: { starts, ramps } });
      const source = AudioBufferSourceNode.prototype;
      const start = source.start;
      const ramp = AudioParam.prototype.linearRampToValueAtTime;
      source.start = function (when = 0, offset = 0) {
        starts.push({ when, offset, loop: this.loop, start: this.loopStart, end: this.loopEnd });
        return start.call(this, when, offset);
      };
      AudioParam.prototype.linearRampToValueAtTime = function (value, end) {
        ramps.push(value);
        return ramp.call(this, value, end);
      };
    });
    const playback = () => page.evaluate(() => (window as unknown as {
      offlinePlayback: { starts: { when: number; offset: number; loop: boolean; start: number; end: number }[]; ramps: number[] };
    }).offlinePlayback);

    await open(page, index);
    const theme = page.locator(".theme-toggle");
    await theme.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const drumsLink = page.locator('main a[href="chapters/08-drums.html"]').first();
    await drumsLink.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(url(drums));
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    const player = page.locator("[data-mix-comparison-embed]").first();
    const stem = page.locator("[data-mix-comparison-embed]").nth(1);
    const audio = player.locator("audio");
    await audio.evaluate(async (element) => {
      const media = element as HTMLAudioElement;
      media.muted = true;
      await media.play();
    });
    await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(0.05);
    const version = player.getByRole("button", { name: "Scheps", exact: true });
    await version.focus();
    await page.keyboard.press("Space");
    await expect(version).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).paused)).toBe(false);
    await expect(player.getByRole("status")).toHaveText("Ready: Andrew Scheps");

    const section = player.getByRole("group", { name: "Song sections" }).getByRole("button").nth(1);
    await section.click();
    await expect(section).toHaveAttribute("aria-pressed", "true");
    const loop = player.getByRole("switch", { name: "Repeat this section" });
    await loop.click();
    await expect(loop).toBeChecked();
    const earlier = await audio.evaluate((element) => (element as HTMLAudioElement).currentTime);
    await audio.evaluate((element) => {
      (element as HTMLAudioElement).currentTime += 15;
      element.dispatchEvent(new Event("timeupdate", { bubbles: true }));
    });
    await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).currentTime)).toBeLessThan(earlier + 2);

    const stemVersion = stem.getByRole("button", { name: "Bogren", exact: true });
    await stemVersion.click();
    await expect(stem.getByRole("status")).toHaveText("Ready: Jens Bogren");
    await stem.locator("audio").evaluate(async (element) => {
      const media = element as HTMLAudioElement;
      media.muted = true;
      await media.play();
    });
    await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).paused)).toBe(true);

    await open(page, blind);
    const example = page.locator('[data-example="ch11-blind"]');
    await expect(example.locator(".listening-names")).toHaveCount(0);
    expect(packs).toHaveLength(0);
    await example.getByRole("button", { name: "Play", exact: true }).click();
    await expect(example.getByRole("status")).toHaveText("Playing");
    const { starts } = await playback();
    expect(starts).toHaveLength(3);
    expect(new Set(starts.map(({ when }) => when)).size).toBe(1);
    expect(starts.every(({ loop, start, end }) => loop && end > start)).toBe(true);

    const alternate = example.getByRole("button", { name: "Mix B", exact: true });
    await alternate.focus();
    await page.keyboard.press("Space");
    await expect(alternate).toHaveAttribute("aria-pressed", "true");
    expect(await playback()).toEqual({ starts, ramps: [0, 1, 0] });
    const repeat = example.getByRole("switch", { name: "Loop" });
    await repeat.click();
    await expect(repeat).not.toBeChecked();
    expect((await playback()).starts.at(-1)?.loop).toBe(false);
    await repeat.click();
    await expect(repeat).toBeChecked();
    expect((await playback()).starts.at(-1)?.loop).toBe(true);
    await example.getByRole("button", { name: "Show whose mixes these are" }).click();
    await expect(example.locator(".listening-names dd")).toHaveCount(3);

    await example.getByText("Plain players", { exact: true }).click();
    const native = example.locator("audio").first();
    await expect(native).toHaveAttribute("src", /^blob:/);
    await native.evaluate(async (element) => {
      const media = element as HTMLAudioElement;
      media.muted = true;
      await media.play();
    });
    await expect(example.getByRole("status")).toHaveText("Paused");
    expect(packs).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  test("every listening example decodes and plays", async ({ page }) => {
    let played = 0;
    for (const file of readdirSync(path.join(target, "chapters"))) {
      await page.goto(url(`chapters/${file}`));
      for (const example of await page.locator(".listening-example").all()) {
        await example.getByRole("button", { name: "Play", exact: true }).click();
        await expect(example.getByRole("status")).toHaveText("Playing");
        played++;
      }
    }
    expect(played).toBe(11);
  });

  test("fits the index, drums and blind example at both widths and in both themes", async ({ page }) => {
    test.setTimeout(90_000);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate((choice) => {
          if (location.protocol === "file:") localStorage.setItem("himmp-theme", choice);
        }, theme);
        for (const name of [index, drums, blind]) {
          await open(page, name);
          const toggle = page.locator(".theme-toggle");
          for (let click = 0; click < 3 && await toggle.getAttribute("data-theme-choice") !== theme; click++) {
            await toggle.click();
          }
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
          if (width === 390 && name === index) {
            const menu = page.getByRole("button", { name: "Toggle navigation menu" });
            await menu.click();
            await expect(menu).toHaveAttribute("aria-expanded", "true");
            await page.keyboard.press("Escape");
            await expect(menu).toHaveAttribute("aria-expanded", "false");
          }
          if (screenshotDir) {
            mkdirSync(screenshotDir, { recursive: true });
            const id = `${path.basename(name, ".html")}-${width}-${theme}`;
            await page.screenshot({ path: path.join(screenshotDir, `${id}.png`), animations: "disabled" });
            if (name !== index) {
              const player = name === drums ? page.locator("[data-mix-comparison-embed]").first()
                : page.locator('[data-example="ch11-blind"]');
              await player.evaluate((element) => {
                element.scrollIntoView({ block: "start" });
                window.scrollBy(0, -document.querySelector("header")!.offsetHeight - 12);
              });
              await page.screenshot({ path: path.join(screenshotDir, `${id}-player.png`), animations: "disabled" });
            }
          }
        }
      }
    }
  });
});
