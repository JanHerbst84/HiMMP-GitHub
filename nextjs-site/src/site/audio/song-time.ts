export type SongSegment = {
  commonStart: number;
  commonEnd: number;
  fileStart: number;
};

export type SongSection = {
  id: string;
  label: string;
  start: number;
  end: number;
};

export type SongMap = {
  version: 1;
  sections: SongSection[];
  files: Record<string, { segments: SongSegment[] }>;
};

export function sectionAt(sections: SongSection[], time: number): SongSection | undefined {
  // File-to-song arithmetic can land fractionally below a section's first bar.
  const seconds = time + 0.000001;
  return sections.find(({ start, end }) => seconds >= start && seconds < end);
}

function fileEnd(segment: SongSegment): number {
  return segment.fileStart + (segment.commonEnd - segment.commonStart);
}

export function fileToSong(segments: SongSegment[], time: number): number {
  // Work backwards so the file-time boundary of a cut belongs to the next bar.
  const segment = segments.find((_, index) => time < (segments[index + 1]?.fileStart ?? Infinity));
  if (!segment || time < segment.fileStart) return segments[0].commonStart;
  return segment.commonStart + (Math.min(time, fileEnd(segment)) - segment.fileStart);
}

export function songToFile(segments: SongSegment[], time: number) {
  const segment = segments.find((entry) => time < entry.commonEnd);
  if (!segment) {
    const last = segments[segments.length - 1];
    return { time: fileEnd(last), skipped: false };
  }

  const start = Math.max(time, segment.commonStart);
  return { time: segment.fileStart + (start - segment.commonStart), skipped: start > time };
}

export function sectionInFile(segments: SongSegment[], section: SongSection) {
  const audible = segments.filter((entry) => entry.commonStart < section.end && entry.commonEnd > section.start);
  if (!audible.length) return null;

  const first = audible[0];
  const last = audible[audible.length - 1];
  return {
    start: first.fileStart + (Math.max(first.commonStart, section.start) - first.commonStart),
    end: last.fileStart + (Math.min(last.commonEnd, section.end) - last.commonStart)
  };
}

export function segmentsFor(map: SongMap | null, src: string): SongSegment[] | undefined {
  const segments = map?.files[src.replace(/^(?:\.\.\/|\.\/|\/)+/, "")]?.segments;
  return segments?.length ? segments : undefined;
}
