"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ListeningPlayerData } from "./listening-data";
import { decodeClips, ListeningTransport, type ReadClip } from "./listening-transport";
import { claimPlayback, observeNativePlayback, releasePlayback } from "./playback-group";

const levelNotes = {
  matched: "The versions are matched in loudness.",
  balance: "Each producer's own balance between the instruments is kept.",
  playback: "The recording is identical. Only the playback level differs."
};

const reasons = ["Low end", "Attack", "Clarity", "Loudness of the voice", "Width or depth", "Something else"];
const messages = {
  ready: "",
  loading: "Loading",
  playing: "Playing",
  paused: "Paused",
  ended: "Finished",
  error: "The clips could not be played together. Open the plain players to try them individually."
};

type Phase = keyof typeof messages;
type Selection = { version: number; layer: number };

function formatTime(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function BlindChoice({ versions }: Pick<ListeningPlayerData, "versions">) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="listening-blind">
      <fieldset>
        <legend>Choose the one version that feels heaviest to you.</legend>
        <div className="listening-options">
          {[...versions.map((entry) => entry.label), "No preference"].map((label) => (
            <label key={label}><input type="radio" name={id} />{label}</label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>What decided it?</legend>
        <div className="listening-options">
          {reasons.map((label) => (
            <label key={label}><input type="checkbox" />{label}</label>
          ))}
        </div>
      </fieldset>
      <button type="button" aria-expanded={revealed} aria-controls={`${id}-names`} onClick={() => setRevealed(!revealed)}>
        {revealed ? "Hide mix names" : "Show whose mixes these are"}
      </button>
      <div id={`${id}-names`}>
        {revealed && (
          <dl className="listening-names">
            {versions.map(({ label, name }) => (
              <div key={label}><dt>{label}</dt><dd>{name ?? "Name unavailable"}</dd></div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

export function ListeningControls({ data, readClip }: { data: ListeningPlayerData; readClip?: ReadClip }) {
  const { clips, layers, versions, mode, padSeconds } = data;
  const [available, setAvailable] = useState(false);
  const [phase, setPhase] = useState<Phase>("ready");
  const [loop, setLoop] = useState(true);
  const [plainSources, setPlainSources] = useState<string[]>([]);
  const plainLoad = useRef<Promise<void> | null>(null);
  const [selection, setSelection] = useState<Selection>({ version: 0, layer: clips[0].layer });
  const session = useRef({
    phase: "ready" as Phase,
    offset: 0,
    loop: true,
    selection: { version: 0, layer: clips[0].layer },
    context: null as AudioContext | null,
    transport: null as ListeningTransport | null,
    buffers: null as AudioBuffer[] | null,
    request: null as AbortController | null
  }).current;

  function updatePhase(next: Phase) {
    session.phase = next;
    setPhase(next);
  }

  function pause() {
    if (session.phase === "playing") {
      session.offset = session.transport!.position();
      session.transport!.stop();
    }
    session.request?.abort();
    session.request = null;
    releasePlayback(session);
    updatePhase("paused");
  }

  useEffect(() => {
    const supported = (readClip || location.protocol !== "file:") && typeof AudioContext !== "undefined";
    setAvailable(supported);
    const stopObserving = observeNativePlayback();
    return () => {
      stopObserving();
      releasePlayback(session);
      session.request?.abort();
      session.transport?.stop();
      if (session.context) void session.context.close();
    };
  }, [readClip, session]);

  function begin() {
    const { version, layer } = session.selection;
    const indices = clips.flatMap((clip, index) => mode !== "sections" || clip.version === version ? [index] : []);
    const active = indices.findIndex((index) => clips[index].version === version && clips[index].layer === layer);
    const duration = versions[version].duration;
    // Allow up to 10 ms for codec rounding at the end of the decoded clip.
    const buffers = indices.map((index) => session.buffers![index]);
    if (buffers.some((buffer) => buffer.duration < padSeconds + duration - 0.01)) {
      throw new Error("Clip is shorter than the passage");
    }

    session.transport!.start(buffers, active, duration, session.loop, session.offset % duration, () => {
      session.offset = 0;
      session.transport!.stop();
      releasePlayback(session);
      updatePhase("ended");
    });
    updatePhase("playing");
  }

  function fail() {
    session.transport?.stop();
    releasePlayback(session);
    updatePhase("error");
  }

  async function play() {
    claimPlayback(session, pause);
    const request = new AbortController();
    session.request = request;
    try {
      if (!session.context) {
        session.context = new AudioContext();
        session.transport = new ListeningTransport(session.context, padSeconds);
      }
      updatePhase("loading");
      const [, buffers] = await Promise.all([
        session.context.resume(),
        session.buffers ?? decodeClips(session.context, clips, request.signal, readClip)
      ]);
      if (request.signal.aborted) return;
      session.buffers = buffers;
      begin();
    } catch {
      if (!request.signal.aborted) {
        request.abort();
        fail();
      }
    } finally {
      if (session.request === request) session.request = null;
    }
  }

  function select(version: number, preferredLayer: number) {
    const versionClips = clips.filter((clip) => clip.version === version);
    const layer = versionClips.some((clip) => clip.layer === preferredLayer) ? preferredLayer : versionClips[0].layer;
    const restart = mode === "sections" && version !== session.selection.version;
    session.selection = { version, layer };
    setSelection(session.selection);
    if (restart) session.offset = 0;
    if (session.phase !== "playing") return;
    try {
      if (restart) begin();
      else {
        const voices = mode === "sections" ? versionClips : clips;
        session.transport!.select(voices.findIndex((clip) => clip.version === version && clip.layer === layer));
      }
    } catch {
      fail();
    }
  }

  function toggleLoop() {
    session.loop = !session.loop;
    setLoop(session.loop);
    if (session.phase === "playing") {
      session.offset = session.transport!.position();
      try { begin(); } catch { fail(); }
    }
  }

  function loadPlainPlayers(details: HTMLDetailsElement) {
    if (!readClip || !details.open || plainLoad.current) return;
    plainLoad.current = Promise.all(clips.map((clip) => readClip(clip.src)))
      .then((blobs) => setPlainSources(blobs.map((blob) => URL.createObjectURL(blob))))
      .catch(() => {
        plainLoad.current = null;
        updatePhase("error");
      });
  }

  const busy = phase === "loading" || phase === "playing";
  return (
    <>
      <noscript><style>{".listening-example .listening-interactive, .listening-blind button { display: none; }"}</style></noscript>
      <fieldset className="listening-interactive" disabled={!available} aria-label="Listening controls">
        <div className="guide-audio-buttons">
          <button type="button" className="listening-play" onClick={busy ? pause : play}>
            {busy ? "Pause" : "Play"}
          </button>
          <button type="button" role="switch" aria-checked={loop} onClick={toggleLoop}>Loop</button>
        </div>
        {versions.length > 1 && (
          <div className="guide-audio-buttons" role="group" aria-label={mode === "sections" ? "Choose passage" : "Choose version"}>
            {versions.map(({ label }, version) => (
              <button type="button" key={version} aria-pressed={version === selection.version}
                onClick={() => select(version, selection.layer)}>{label}</button>
            ))}
          </div>
        )}
        {layers.length > 1 && (
          <div className="guide-audio-buttons" role="group" aria-label="Choose layer">
            {layers.map((label, layer) => (
              <button type="button" key={layer} aria-pressed={layer === selection.layer}
                disabled={!clips.some((clip) => clip.version === selection.version && clip.layer === layer)}
                onClick={() => select(selection.version, layer)}>{label}</button>
            ))}
          </div>
        )}
        <p className="listening-status" role="status" aria-live="polite" data-state={phase}>{messages[phase]}</p>
      </fieldset>
      <p className="listening-note">{mode === "sections" ? "Both sections use the same playback gain." : levelNotes[data.loudness]}</p>
      <p className="listening-note">From {formatTime(versions[selection.version].songStart)} in the song.</p>
      <details className="listening-plain" onToggle={(event) => loadPlainPlayers(event.currentTarget)}>
        <summary>Plain players</summary>
        {clips.map((clip, index) => (
          <div className="listening-plain-clip" key={`${clip.version}:${clip.layer}`}>
            <span>{clip.label}</span>
            <audio controls preload="none" src={readClip ? plainSources[index] : clip.src} aria-label={clip.label} />
          </div>
        ))}
      </details>
      {mode === "blind" && <BlindChoice versions={versions} />}
    </>
  );
}
