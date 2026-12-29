import type { ListeningClip } from "./listening-data";

const CROSSFADE_SECONDS = 0.015;

export type ReadClip = (src: string) => Promise<Blob>;

export async function decodeClips(context: AudioContext, clips: ListeningClip[], signal: AbortSignal, readClip?: ReadClip) {
  return Promise.all(clips.map(async (clip) => {
    const source = readClip ? await readClip(clip.src) : await fetch(clip.src, { signal });
    if (signal.aborted || (source instanceof Response && !source.ok)) throw new Error("Clip unavailable");
    return context.decodeAudioData(await source.arrayBuffer());
  }));
}

type Voice = {
  source: AudioBufferSourceNode;
  gain: AudioParam;
  node: GainNode;
  ramp: { from: number; to: number; start: number; end: number };
};

export class ListeningTransport {
  private voices: Voice[] = [];
  private startedAt = 0;
  private offset = 0;
  private duration = 0;
  private looping = true;

  constructor(private context: AudioContext, private pad: number) {}

  position() {
    const seconds = this.offset + Math.max(0, this.context.currentTime - this.startedAt);
    return this.looping ? seconds % this.duration : Math.min(this.duration, seconds);
  }

  start(buffers: AudioBuffer[], active: number, duration: number, looping: boolean, offset: number, ended: () => void) {
    this.stop();
    const context = this.context;
    const when = context.currentTime + 0.02;
    this.startedAt = when;
    this.offset = offset;
    this.duration = duration;
    this.looping = looping;

    this.voices = buffers.map((buffer, index) => {
      const source = context.createBufferSource();
      const node = context.createGain();
      source.buffer = buffer;
      source.loop = looping;
      source.loopStart = this.pad;
      source.loopEnd = this.pad + duration;
      const level = index === active ? 1 : 0;
      node.gain.setValueAtTime(level, when);
      source.connect(node).connect(context.destination);
      return { source, gain: node.gain, node, ramp: { from: level, to: level, start: when, end: when } };
    });
    // Register the voices before starting so an exception can clean them all up.
    for (const { source } of this.voices) {
      source.start(when, this.pad + offset);
      if (!looping) source.stop(when + duration - offset);
    }
    this.voices[0].source.onended = ended;
  }

  select(active: number) {
    const now = Math.max(this.context.currentTime, this.startedAt);
    this.voices.forEach((voice, index) => {
      const { gain, ramp } = voice;
      const from = now >= ramp.end
        ? ramp.to
        : ramp.from + ((now - ramp.start) / (ramp.end - ramp.start)) * (ramp.to - ramp.from);
      const to = index === active ? 1 : 0;
      const end = now + CROSSFADE_SECONDS;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(from, now);
      gain.linearRampToValueAtTime(to, end);
      voice.ramp = { from, to, start: now, end };
    });
  }

  stop() {
    for (const { source, node } of this.voices) {
      source.onended = null;
      source.disconnect();
      node.disconnect();
      // A source that could not be started does not need stopping.
      try { source.stop(); } catch (error) {
        if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
      }
    }
    this.voices = [];
  }
}
