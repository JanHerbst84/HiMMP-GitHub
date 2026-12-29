import type { ComponentProps, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ListeningControls } from "../../src/site/audio/ListeningControls";
import { MixComparisonPlayer } from "../../src/site/audio/MixComparisonPlayer";
import { revealCurrentChapter } from "../../src/site/components/FindingsReaderPanel";
import { ThemeToggle } from "../../src/site/components/ThemeToggle";

type MixProps = ComponentProps<typeof MixComparisonPlayer>;
type ListeningProps = ComponentProps<typeof ListeningControls>;

const pages = document.querySelector<HTMLScriptElement>("#offline-guide-data")!;
const players: { mixes: MixProps[]; listening: ListeningProps[] } = JSON.parse(pages.textContent!);

const packs = new Map<string, Promise<void>>();
const clips = new Map<string, Blob>();
const browser = window as Window & { himmpOfflineClipPack?: (source: string, entries: [string, string][]) => void };
browser.himmpOfflineClipPack = (source, entries) => {
  for (const [name, base64] of entries) {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    clips.set(`${source}#${name}`, new Blob([bytes], { type: "audio/mpeg" }));
  }
};

async function readClip(src: string) {
  const url = new URL(src, document.baseURI);
  const key = url.href;
  url.hash = "";
  let loaded = packs.get(url.href);
  if (!loaded) {
    loaded = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url.href;
      script.onload = () => { script.remove(); resolve(); };
      script.onerror = () => { script.remove(); reject(new Error("Clip pack unavailable")); };
      document.head.append(script);
    }).catch((error) => {
      packs.delete(url.href);
      throw error;
    });
    packs.set(url.href, loaded);
  }
  await loaded;
  const clip = clips.get(key);
  if (!clip) throw new Error("Clip unavailable");
  return clip;
}

function mountInPlace(element: Element, component: ReactNode) {
  const container = document.createElement("div");
  container.style.display = "contents";
  element.replaceWith(container);
  container.append(element);
  createRoot(container).render(component);
}

mountInPlace(document.querySelector(".theme-toggle")!, <ThemeToggle />);
for (const panel of document.querySelectorAll<HTMLElement>(".findings-reader-panel")) {
  revealCurrentChapter(panel);
}
for (const player of document.querySelectorAll("[data-mix-comparison-embed]")) {
  const src = player.querySelector("audio")!.getAttribute("src");
  const props = players.mixes.find(({ mixes }) => mixes[0].src === src)!;
  mountInPlace(player, <MixComparisonPlayer {...props} deferPreload />);
}
for (const player of document.querySelectorAll(".listening-example > [data-audio-interface]")) {
  const src = player.querySelector("audio")?.getAttribute("data-offline-clip");
  if (!src) continue;
  const props = players.listening.find(({ data }) => data.clips[0].src === src)!;
  createRoot(player).render(<ListeningControls {...props} readClip={readClip} />);
}
