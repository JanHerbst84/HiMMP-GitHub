import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { fileToSong, sectionAt, sectionInFile, segmentsFor, songToFile } from "../src/site/audio/song-time";

const parallelPage = "/findings/05-naturalistic.html";
const blindPage = "/findings/11-subjective.html";
const sectionsPage = "/findings/04-foundations.html";
const layeredPage = "/findings/10-spatial.html";
const wholeSongPage = "/findings/07-meta-instrument.html";
const reference = [{ commonStart: 0, commonEnd: 180, fileStart: 0 }];
const scheps = [
  { commonStart: 0, commonEnd: 134.4, fileStart: 0.25 },
  { commonStart: 144, commonEnd: 180, fileStart: 134.65 }
];

type SourceStart = { when: number; offset: number; loop: boolean; loopStart: number; loopEnd: number };
type PlaybackLog = { starts: SourceStart[]; ramps: number[] };

declare global {
  interface Window {
    listeningTest: PlaybackLog;
  }
}

function silentWav(seconds: number) {
  const rate = 8000;
  const bytes = rate * seconds * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  return wav;
}

async function instrumentPlayback(page: Page) {
  await page.addInitScript(() => {
    window.listeningTest = { starts: [], ramps: [] };
    const source = AudioBufferSourceNode.prototype;
    const start = source.start;
    const ramp = AudioParam.prototype.linearRampToValueAtTime;
    source.start = function (when = 0, offset = 0) {
      window.listeningTest.starts.push({ when, offset, loop: this.loop, loopStart: this.loopStart, loopEnd: this.loopEnd });
      return start.call(this, when, offset);
    };
    AudioParam.prototype.linearRampToValueAtTime = function (value, when) {
      window.listeningTest.ramps.push(value);
      return ramp.call(this, value, when);
    };
  });
}

test("song time maps a two-part Scheps file at both sides of the cut", () => {
  expect(fileToSong(scheps, 0)).toBe(0);
  expect(fileToSong(scheps, 100.25)).toBeCloseTo(100, 7);
  expect(fileToSong(scheps, 134.65)).toBeCloseTo(144, 7);
  expect(fileToSong(scheps, songToFile(scheps, 156).time)).toBeCloseTo(156, 7);
  expect(songToFile(scheps, fileToSong(reference, 140))).toEqual({ time: 134.65, skipped: true });
  expect(songToFile(scheps, 134.4)).toEqual({ time: 134.65, skipped: true });
  expect(songToFile(scheps, 144)).toEqual({ time: 134.65, skipped: false });
  expect(sectionInFile(scheps, { id: "cut", label: "Cut", start: 135, end: 144 })).toBeNull();
  const acrossCut = sectionInFile(scheps, { id: "across", label: "Across", start: 130, end: 150 });
  expect(acrossCut?.start).toBeCloseTo(130.25, 7);
  expect(acrossCut?.end).toBeCloseTo(140.65, 7);
  expect(segmentsFor({ version: 1, sections: [], files: { "assets/audio/Scheps.mp3": { segments: scheps } } },
    "../assets/audio/Scheps.mp3")).toBe(scheps);
  expect(segmentsFor(null, "../assets/audio/Scheps.mp3")).toBeUndefined();
  const sections = [
    { id: "before", label: "Before", start: 0, end: 62.4 },
    { id: "after", label: "After", start: 62.4, end: 76.8 }
  ];
  expect(sectionAt(sections, 62.39999999999999)?.id).toBe("after");
});

test("Play fetches each clip once and starts them at a shared loop point", async ({ page }) => {
  const requests: string[] = [];
  const wav = silentWav(40);
  let release!: () => void;
  const loading = new Promise<void>((resolve) => { release = resolve; });
  await instrumentPlayback(page);
  await page.route("**/assets/audio/examples/ch05-drums/**", async (route) => {
    requests.push(route.request().url());
    await loading;
    await route.fulfill({ contentType: "audio/wav", body: wav });
  });
  try {
    await page.goto(parallelPage);
    const player = page.locator('[data-example="ch05-drums"]');
    const status = player.getByRole("status");
    const play = player.getByRole("button", { name: "Play", exact: true });
    await expect(play).toBeEnabled();
    const readyHeight = (await player.boundingBox())?.height;
    expect(requests).toHaveLength(0);
    const clipCount = await player.locator("audio").count();
    expect(clipCount).toBeGreaterThan(1);
    await play.click();
    await expect(status).toHaveText("Loading");
    expect((await player.boundingBox())?.height).toBe(readyHeight);
    await expect.poll(() => requests.length).toBe(clipCount);
    release();
    await expect(status).toHaveText("Playing");
    const starts = await page.evaluate(() => window.listeningTest.starts);
    expect(starts).toHaveLength(clipCount);
    expect(new Set(starts.map(({ when }) => when)).size).toBe(1);
    for (const start of starts) {
      expect(start.offset).toBeCloseTo(0.1);
      expect(start.loopStart).toBeCloseTo(0.1);
      expect(start.loopEnd).toBeGreaterThan(start.loopStart);
      expect(start.loop).toBe(true);
    }

    const alternate = player.getByRole("group", { name: "Choose version" }).getByRole("button").nth(1);
    await alternate.click();
    await expect(alternate).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => window.listeningTest.starts.length)).toBe(clipCount);
    expect(await page.evaluate(() => window.listeningTest.ramps)).toHaveLength(clipCount);

    const loop = player.getByRole("switch", { name: "Loop" });
    await expect(loop).toBeChecked();
    await loop.click();
    await expect(loop).not.toBeChecked();
    expect(await page.evaluate(() => window.listeningTest.starts.at(-1)?.loop)).toBe(false);

    const nativeClip = player.locator("audio").first();
    await nativeClip.evaluate((element) => (element as HTMLAudioElement).play());
    await expect(status).toHaveText("Paused");
    await play.click();
    await expect(status).toHaveText("Playing");
    expect(await nativeClip.evaluate((element) => (element as HTMLAudioElement).paused)).toBe(true);

    // The capture listener also sees playback from native players outside the example.
    await page.evaluate(() => {
      const video = document.createElement("video");
      Object.defineProperty(video, "paused", { get: () => false });
      document.body.append(video);
    });
    await page.locator("body > video").dispatchEvent("play");
    await expect(status).toHaveText("Paused");
  } finally {
    release();
  }
});

test("choosing a different passage starts at its own first bar", async ({ page }) => {
  await instrumentPlayback(page);
  await page.route("**/assets/audio/examples/ch04-space/**", (route) =>
    route.fulfill({ contentType: "audio/wav", body: silentWav(40) }));
  await page.goto(sectionsPage);
  const player = page.locator('[data-example="ch04-space"]');
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await expect(player.getByRole("status")).toHaveText("Playing");
  const position = player.getByText(/^From .* in the song\.$/);
  const firstPosition = await position.innerText();
  await player.getByRole("group", { name: "Choose passage" }).getByRole("button").nth(1).click();
  await expect(position).not.toHaveText(firstPosition);
  expect(await page.evaluate(() => window.listeningTest.starts.map(({ offset }) => offset))).toEqual([0.1, 0.1]);
});

test("changing the listening layer preserves all running sources", async ({ page }) => {
  await instrumentPlayback(page);
  await page.route("**/assets/audio/**", (route) =>
    route.fulfill({ contentType: "audio/wav", body: silentWav(40) }));
  await page.goto(layeredPage);
  const player = page.locator('[data-example="ch10-depth"]');
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await expect(player.getByRole("status")).toHaveText("Playing");
  const startCount = await page.evaluate(() => window.listeningTest.starts.length);
  const layer = player.getByRole("group", { name: "Choose layer" }).getByRole("button").nth(1);
  await layer.click();
  await expect(layer).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window.listeningTest.starts.length)).toBe(startCount);
  expect(await page.evaluate(() => window.listeningTest.ramps)).toHaveLength(startCount);
});

test("blind preferences and reveal work by keyboard at 390 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(blindPage);
  for (const label of await page.locator(".listening-options label").all()) {
    expect(await label.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(50);
  }
  const player = page.locator('[data-example="ch11-blind"]');
  const versions = player.getByRole("group", { name: "Choose version" }).getByRole("button");
  await expect(versions).toHaveText(["Mix A", "Mix B", "Mix C"]);
  await expect(player.locator(".listening-names")).toHaveCount(0);
  expect(await player.locator("audio").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("src")?.split("/").at(-1)))).toEqual(["a.mp3", "b.mp3", "c.mp3"]);
  await expect(player.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  expect(await player.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await player.getByRole("button").evaluateAll((nodes) =>
    nodes.every((node) => node.getBoundingClientRect().height >= 44))).toBe(true);

  const first = versions.first();
  await first.focus();
  await page.keyboard.press("Tab");
  const second = versions.nth(1);
  await expect(second).toBeFocused();
  expect(await second.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
  await page.keyboard.press("Space");
  await expect(second).toHaveAttribute("aria-pressed", "true");

  const noPreference = player.getByRole("radio", { name: "No preference" });
  await noPreference.focus();
  await page.keyboard.press("Space");
  await expect(noPreference).toBeChecked();
  const clarity = player.getByRole("checkbox", { name: "Clarity" });
  await clarity.focus();
  await page.keyboard.press("Space");
  await expect(clarity).toBeChecked();
  const reveal = player.getByRole("button", { name: "Show whose mixes these are" });
  await reveal.focus();
  await page.keyboard.press("Enter");
  const names = player.locator(".listening-names dd");
  await expect(names).toHaveCount(3);
  expect(await names.allTextContents()).toEqual(expect.arrayContaining([
    "Andrew Scheps", "Jens Bogren", expect.stringMatching(/Getgood/)
  ]));
});

test("a failed file offers the native players", async ({ page }) => {
  await page.route("**/assets/audio/examples/ch05-drums/**", (route) => route.fulfill({ status: 404 }));
  await page.goto(parallelPage);
  const player = page.locator('[data-example="ch05-drums"]');
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await expect(player.getByRole("status")).toContainText("Open the plain players");
  await player.getByText("Plain players", { exact: true }).click();
  await expect(player.locator("audio").first()).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("heading, paragraphs, answer and native audio remain available", async ({ page }) => {
    await page.goto(parallelPage);
    const player = page.locator('[data-example="ch05-drums"]');
    await expect(player.getByRole("heading", { level: 3 })).toBeVisible();
    await expect(player.locator(".listening-question p").first()).toBeVisible();
    await expect(player.getByRole("button", { name: "Play", exact: true })).toHaveCount(0);
    await player.getByText("What we hear", { exact: true }).click();
    await expect(player.locator(".listening-answer p").first()).toBeVisible();
    await player.getByText("Plain players", { exact: true }).click();
    const clips = player.locator('audio[controls][preload="none"][aria-label]');
    await expect(clips.first()).toBeVisible();
    expect(await clips.count()).toBeGreaterThan(1);
  });
});

test("the whole-song player reports a skipped passage and repeats a section", async ({ page }) => {
  await page.addInitScript(() => {
    // Control the streaming playhead deterministically without downloading full mixes.
    const times = new WeakMap<HTMLMediaElement, number>();
    Object.defineProperties(HTMLMediaElement.prototype, {
      currentTime: { configurable: true, get() { return times.get(this) ?? 0; },
        set(time: number) { times.set(this, time); } },
      paused: { configurable: true, get() { return false; } },
      readyState: { configurable: true, get() { return 1; } },
      duration: { configurable: true, get() { return 180; } }
    });
    HTMLMediaElement.prototype.load = function () {
      queueMicrotask(() => this.dispatchEvent(new Event("loadedmetadata")));
    };
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  });
  await page.route("**/assets/audio/**", (route) => route.fulfill({ contentType: "audio/wav", body: silentWav(2) }));
  await page.goto(wholeSongPage);
  const player = page.locator("[data-mix-comparison-embed]").first();
  const audio = player.locator("audio");
  await expect(player.getByRole("group", { name: "Song sections" })).toBeVisible();
  await audio.evaluate((element) => { (element as HTMLAudioElement).currentTime = 140; });
  await player.getByRole("button", { name: "Scheps", exact: true }).click();
  await expect(player.getByRole("status")).toContainText("leaves out these bars");

  const sections = player.getByRole("group", { name: "Song sections" });
  await sections.getByRole("button").first().click();
  const earlier = await audio.evaluate((element) => (element as HTMLAudioElement).currentTime);
  await player.getByRole("switch", { name: "Repeat this section" }).click();
  await audio.evaluate((element) => {
    (element as HTMLAudioElement).currentTime = 100;
    element.dispatchEvent(new Event("timeupdate", { bubbles: true }));
  });
  await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).currentTime)).toBe(earlier);
});

test("opening a chapter by file URL leaves relative native players available", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/assets/audio/examples/")) requests.push(request.url());
  });
  await page.goto(pathToFileURL(path.resolve("out", parallelPage.slice(1))).href);
  const player = page.locator('[data-example="ch05-drums"]');
  await expect(player.locator("button.listening-play")).toBeDisabled();
  await player.getByText("Plain players", { exact: true }).click();
  const audio = player.locator("audio").first();
  await expect(audio).toBeVisible();
  await expect(audio).toHaveAttribute("src", /^\.\.\/assets\/audio\/examples\//);
  expect(requests).toHaveLength(0);
});
