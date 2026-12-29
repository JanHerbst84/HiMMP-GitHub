import { readSongMap } from "@/src/site/audio/guide-audio-data";
import { segmentsFor } from "@/src/site/audio/song-time";
import { MixComparisonPlayer, type MixComparisonEmbedProps } from "@/src/site/audio/MixComparisonPlayer";

export type { MixComparisonEmbedProps, MixEntry } from "@/src/site/audio/MixComparisonPlayer";

export function MixComparisonEmbed(props: MixComparisonEmbedProps) {
  const map = readSongMap();
  const mixSegments = props.mixes.map(({ src }) => segmentsFor(map, src) ?? null);
  return <MixComparisonPlayer {...props} sections={map?.sections ?? []} mixSegments={mixSegments} />;
}
