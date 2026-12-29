import { readFileSync } from "node:fs";
import path from "node:path";
import type { ListeningManifest } from "./listening-data";
import type { SongMap } from "./song-time";

function readData<T extends { version: number }>(file: string): T | null {
  try {
    const data = JSON.parse(readFileSync(path.join(process.cwd(), "src/site/data", file), "utf8")) as T;
    if (data.version !== 1) throw new Error(`Unsupported data version in ${file}`);
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function readListeningManifest(): ListeningManifest | null {
  return readData<ListeningManifest>("listening-examples.json");
}

export function readSongMap(): SongMap | null {
  return readData<SongMap>("song-map.json");
}
