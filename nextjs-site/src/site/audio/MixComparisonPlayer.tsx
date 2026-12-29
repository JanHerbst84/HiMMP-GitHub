"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Waveform } from "@/src/site/components/Waveform";
import { claimPlayback, observeNativePlayback, releasePlayback } from "./playback-group";
import { fileToSong, sectionAt, sectionInFile, songToFile, type SongSection, type SongSegment } from "./song-time";

export type MixEntry = {
  src: string;
  label: string;
  name: string;
};

export type MixComparisonEmbedProps = {
  mixes: MixEntry[];
  note?: string;
  waveformHeights: number[];
};

type PlayerProps = MixComparisonEmbedProps & {
  sections: SongSection[];
  mixSegments: (SongSegment[] | null)[];
  deferPreload?: boolean;
};

type StatusState = "ready" | "loading" | "error";

type PendingSeek = {
  index: number;
  time: number;
  resume: boolean;
};

function loadMetadata(audio: HTMLAudioElement) {
  audio.preload = "metadata";
  audio.load();
}

export function MixComparisonPlayer({ mixes, note, waveformHeights, sections, mixSegments, deferPreload }: PlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const pending = useRef<PendingSeek>(null);
  const selected = useRef(0);
  const [skippedBars, setSkippedBars] = useState(false);
  const [index, setIndex] = useState(0);
  const [state, setState] = useState<StatusState>("ready");
  const [repeat, setRepeat] = useState(false);
  const segments = mixSegments[index];

  const [sectionId, setSectionId] = useState(() => segments ? sectionAt(sections, fileToSong(segments, 0))?.id : undefined);
  const activeMix = mixes[index];

  useEffect(() => {
    const audio = audioRef.current;
    const stopObserving = observeNativePlayback();
    return () => {
      stopObserving();
      if (audio) releasePlayback(audio);
    };
  }, []);

  function seek(audio: HTMLAudioElement, time: number) {
    const limit = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Infinity;
    audio.currentTime = Math.max(0, Math.min(time, limit));
  }

  function selectMix(nextIndex: number) {
    const previousIndex = selected.current;
    const audio = audioRef.current;
    if (!audio || nextIndex === previousIndex) return;

    const fileTime = pending.current?.time ?? (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
    const shouldResume = pending.current?.resume ?? !audio.paused;
    const previous = mixSegments[previousIndex];
    const next = mixSegments[nextIndex];
    const target = previous && next ? songToFile(next, fileToSong(previous, fileTime)) : { time: fileTime, skipped: false };
    pending.current = { index: nextIndex, time: target.time, resume: shouldResume };
    setSkippedBars(target.skipped);
    selected.current = nextIndex;
    setSectionId(next ? sectionAt(sections, fileToSong(next, target.time))?.id : undefined);
    setIndex(nextIndex);
    setState("loading");

    if (shouldResume) {
      claimPlayback(audio, () => {
        if (pending.current) pending.current.resume = false;
        audio.pause();
      });
    }
  }

  useLayoutEffect(() => {
    if (pending.current?.index === index && audioRef.current) loadMetadata(audioRef.current);
  }, [index]);

  function loadedMetadata(audio: HTMLAudioElement) {
    if (selected.current !== index) return;
    const request = pending.current;
    if (request?.index === index) {
      seek(audio, request.time);
      pending.current = null;
      if (request.resume) {
        void audio.play().catch(() => {
          if (selected.current === index && audio.paused) releasePlayback(audio);
        });
      }
    }
    setState("ready");
  }

  function selectSection(section: SongSection) {
    const audio = audioRef.current;
    if (!segments || !audio) return;

    const target = songToFile(segments, section.start);
    setSkippedBars(target.skipped);
    setSectionId(sectionAt(sections, fileToSong(segments, target.time))?.id);
    if (pending.current) {
      pending.current.time = target.time;
    } else if (audio.readyState === 0) {
      pending.current = { index, time: target.time, resume: false };
      setState("loading");
      loadMetadata(audio);
    } else {
      seek(audio, target.time);
      setState("ready");
    }
  }

  function updatePosition(audio: HTMLAudioElement, ended = false) {
    if (!segments || pending.current || selected.current !== index) return;

    const section = sections.find(({ id }) => id === sectionId);
    const range = repeat && section ? sectionInFile(segments, section) : null;
    const loopEnd = Number.isFinite(audio.duration) && audio.duration > 0 && range
      ? Math.min(audio.duration, range.end) : range?.end;
    if (range && loopEnd !== undefined && audio.currentTime >= loopEnd && (!audio.paused || ended)) {
      seek(audio, range.start);
      if (ended) void audio.play().catch(() => releasePlayback(audio));
      return;
    }

    const now = sectionAt(sections, fileToSong(segments, audio.currentTime))?.id;
    if (!repeat || audio.paused) setSectionId(now);
  }

  // `timeupdate` comes only about four times a second, which would let the next section start.
  useEffect(() => {
    if (!repeat) return;
    const timer = setInterval(() => {
      if (audioRef.current && !audioRef.current.paused) updatePosition(audioRef.current);
    }, 40);
    return () => clearInterval(timer);
  });

  const status = state === "error" ? `Audio unavailable: ${activeMix.name}`
    : state === "loading" ? `Loading: ${activeMix.name}`
    : skippedBars ? `${activeMix.name}'s version leaves out these bars, so it continues at the next section.`
    : `Ready: ${activeMix.name}`;

  return (
    <div className="mix-comparison-player" data-mix-comparison-embed="react">
      <div className="currently-playing">
        Now Playing: <span className="current-mix-name">{activeMix.name}</span>
      </div>
      <Waveform heights={waveformHeights} />
      <audio
        ref={audioRef}
        controls
        preload={deferPreload ? "none" : "metadata"}
        src={activeMix.src}
        onLoadedMetadata={(event) => loadedMetadata(event.currentTarget)}
        onError={(event) => {
          if (selected.current !== index) return;
          pending.current = null;
          releasePlayback(event.currentTarget);
          setState("error");
        }}
        onTimeUpdate={(event) => updatePosition(event.currentTarget)}
        onSeeked={(event) => updatePosition(event.currentTarget)}
        onEnded={(event) => updatePosition(event.currentTarget, true)}
        aria-label={`Mix comparison player, ${activeMix.name}`}
      />
      <div className="mix-button-group" role="group" aria-label="Select mix">
        {mixes.map((mix, mixIndex) => (
          <button
            key={mix.src}
            type="button"
            className={`mix-button${mixIndex === index ? " active" : ""}`}
            data-src={mix.src}
            data-name={mix.name}
            aria-pressed={mixIndex === index}
            onClick={() => selectMix(mixIndex)}
          >
            {mix.label}
          </button>
        ))}
      </div>
      {segments && sections.length > 0 && (
        <div className="mix-song-controls" data-audio-interface="">
          <div className="guide-audio-buttons" role="group" aria-label="Song sections">
            {sections.map((section) => (
              <button type="button" key={section.id} aria-pressed={section.id === sectionId}
                onClick={() => selectSection(section)}>{section.label}</button>
            ))}
          </div>
          <button type="button" role="switch" aria-checked={repeat} disabled={!sectionId} onClick={() => setRepeat(!repeat)}>
            Repeat this section
          </button>
        </div>
      )}
      {note ? <div className="embed-note">{note}</div> : null}
      <div className="enhanced-audio-status" data-audio-interface="" role="status" aria-live="polite" data-state={state}
        data-skipped-bars={state === "ready" && skippedBars ? "true" : undefined}>
        {status}
      </div>
    </div>
  );
}
