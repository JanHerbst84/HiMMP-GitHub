export type ListeningEntry = {
  mode: "parallel" | "sections" | "blind";
  loudness: "matched" | "balance" | "playback";
  songStart: number;
  durationSeconds?: number;
  layers?: { id: string; label: string }[];
  versions: { id: string; label: string; durationSeconds?: number; songStart?: number; clips: Record<string, string> }[];
  reveal?: Record<string, string>;
};

export type ListeningManifest = {
  version: 1;
  padSeconds: number;
  examples: Record<string, ListeningEntry>;
};

export type ListeningClip = {
  src: string;
  label: string;
  version: number;
  layer: number;
};

export function listeningPlayerData(entry: ListeningEntry, padSeconds: number) {
  const layers = entry.layers ?? [{ id: "default", label: "Full mix" }];
  const versions = entry.versions.map((version, index) => {
    const blind = entry.mode === "blind";
    const duration = version.durationSeconds ?? entry.durationSeconds;
    if (duration === undefined || !Number.isFinite(duration) || duration <= 0) {
      throw new Error("Listening examples need a positive duration");
    }
    if (entry.mode !== "sections" && duration !== (entry.versions[0].durationSeconds ?? entry.durationSeconds)) {
      throw new Error("Versions played in parallel must have the same duration");
    }
    return {
      label: blind ? `Mix ${String.fromCharCode(65 + index)}` : version.label,
      duration,
      songStart: version.songStart ?? entry.songStart,
      name: blind ? entry.reveal?.[version.id] : undefined
    };
  });
  const clips = entry.versions.flatMap((version, index) =>
    layers.flatMap((layer, layerIndex): ListeningClip[] => {
      const src = version.clips[layer.id];
      if (!src) return [];
      const label = entry.layers?.length ? `${versions[index].label}, ${layer.label}` : versions[index].label;
      return [{ src: `../${src}`, label, version: index, layer: layerIndex }];
    })
  );
  if (!versions.length || versions.some((_, index) => !clips.some((clip) => clip.version === index))) {
    throw new Error("Each listening example version needs at least one clip");
  }
  return { mode: entry.mode, loudness: entry.loudness, padSeconds,
    versions, layers: layers.map((layer) => layer.label), clips };
}

export type ListeningPlayerData = ReturnType<typeof listeningPlayerData>;
