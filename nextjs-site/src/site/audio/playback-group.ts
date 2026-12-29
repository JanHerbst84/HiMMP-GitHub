"use client";

type Playback = { owner: object; stop: () => void };

let current: Playback | undefined;
let subscribers = 0;

export function claimPlayback(owner: object, stop: () => void) {
  const previous = current;
  current = { owner, stop };
  if (previous?.owner !== owner) previous?.stop();

  for (const media of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
    if (media !== owner && !media.paused) media.pause();
  }
}

export function releasePlayback(owner: object) {
  if (current?.owner === owner) current = undefined;
}

function handleNativePlay(event: Event) {
  const media = event.target;
  if (media instanceof HTMLMediaElement && !media.paused && current?.owner !== media) {
    claimPlayback(media, () => media.pause());
  }
}

export function observeNativePlayback() {
  if (subscribers++ === 0) document.addEventListener("play", handleNativePlay, true);
  return () => {
    if (--subscribers === 0) document.removeEventListener("play", handleNativePlay, true);
  };
}
