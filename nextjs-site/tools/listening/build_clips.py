#!/usr/bin/env python3
"""Build and verify the HiMMP guide listening assets from local lossless files."""

import argparse
import itertools
import json
import sys
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
from audio import (
    FADE,
    PAD,
    PEAK,
    RATE,
    TOLERANCE,
    decode,
    encode,
    ffmpeg,
    measure,
    onset_lag,
    onsets,
    probe,
    sha,
    write_json,
)

TOOLS = Path(__file__).resolve().parent
REPO = TOOLS.parents[2]
AUDIO = Path("assets/audio/examples")
DATA = Path("nextjs-site/src/site/data")
REPORT = Path("nextjs-site/tools/listening/clips-report.json")
LU_TOLERANCE = 0.2
PAD_FRAMES = round(PAD * RATE)


def bar(number):
    """Seconds on the common song clock, from the first kick."""
    if number <= 129:
        return round((number - 1) * 1.2, 6)
    if number <= 207:
        return round(153.6 + number - 129, 6)
    return round(231.6 + (number - 207) * 1.2, 6)


def seconds(bars):
    start, end = map(bar, bars)
    if end <= start:
        raise ValueError(f"Empty bar range: {bars}")
    return start, end


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def song_map(spec):
    sections = []
    for key, label, first, last in spec["sections"]:
        start, end = seconds([first, last])
        sections.append({"id": key, "label": label, "start": start, "end": end})
    files = {}
    for producer in spec["sources"].values():
        for alignment in producer["alignments"]:
            for website in alignment["website"].values():
                offset = website["offset"]
                start = max(alignment["commonStart"], -offset)
                end = min(alignment["commonEnd"], website["duration"] - offset)
                residual = website["waveformResidualMs"]
                path = website["path"]
                if start >= end or residual > TOLERANCE * 1000:
                    raise ValueError(
                        f"Invalid map segment for {path}: {start}, {end}, {residual} ms"
                    )
                record = files.setdefault(
                    path, {"segments": [], "alignmentResidualMs": 0}
                )
                record["alignmentResidualMs"] = max(
                    record["alignmentResidualMs"], residual
                )
                record["segments"].append(
                    {
                        "commonStart": round(start, 6),
                        "commonEnd": round(end, 6),
                        "fileStart": round(start + offset, 6),
                    }
                )
    return {"version": 1, "sections": sections, "files": files}


def paths_and_manifest(spec):
    origin = spec["sources"]["himmp"]["alignments"][0]["website"]["master"]["offset"]
    manifest = {"version": 1, "padSeconds": PAD, "examples": {}}
    paths = {}
    for name, example in spec["examples"].items():
        start, end = seconds(example["bars"])
        mode = example["mode"]
        loudness = {
            "balance": "balance",
            "shared": "balance",
            "playback": "playback",
        }.get(example["level"], "matched")
        entry = {
            "mode": mode,
            "loudness": loudness,
            "bars": example["bars"],
            "songStart": round(origin + start, 6),
            "durationSeconds": round(end - start, 6),
            "versions": [],
        }
        if mode == "sections":
            del entry["durationSeconds"]
        if "layers" in example:
            entry["layers"] = example["layers"]
        manifest["examples"][name] = entry
        for version in example["versions"]:
            producer = version["producer"]
            key = version.get("id", producer)
            label = spec["sources"][producer]["label"]
            item = {"id": key, "label": version.get("partLabel", label), "clips": {}}
            entry["versions"].append(item)
            if mode == "blind":
                entry.setdefault("reveal", {})[key] = label
            if mode == "sections":
                left, right = seconds(version["bars"])
                item.update(
                    durationSeconds=round(right - left, 6),
                    songStart=round(origin + left, 6),
                )
            for layer in version["clips"]:
                stem = key if layer == "default" else f"{key}-{layer}"
                path = (AUDIO / name / f"{stem}.mp3").as_posix()
                if path in paths:
                    raise ValueError(f"Duplicate clip path: {path}")
                item["clips"][layer] = path
                paths[path] = (name, key, layer)
    return manifest, paths


def segment(path, offset, frames, *, seek=True):
    """Decode a bounded lossless interval to the encoder's PCM clock."""
    if offset < 0:
        raise ValueError(f"Unavailable leading pad in {path.name}")
    start = 0 if seek else round(offset * RATE)
    seek_args = ["-ss", f"{offset:.9f}"] if seek else []
    filters = f"aresample={RATE},atrim=start_sample={start}:end_sample={start + frames},asetpts=PTS-STARTPTS"
    result = ffmpeg(
        "-v",
        "error",
        *seek_args,
        "-i",
        str(path),
        "-map",
        "0:a:0",
        "-af",
        filters,
        "-t",
        f"{frames / RATE + 0.1:.9f}",
        "-ac",
        "2",
        "-f",
        "f32le",
        "-",
    )
    pcm = np.frombuffer(result.stdout, "<f4").reshape(-1, 2)
    if len(pcm) != frames or not np.isfinite(pcm).all():
        raise ValueError(
            f"{path.name}: needed {frames} real frames, decoded {len(pcm)}"
        )
    return pcm


def passage(pcm):
    return pcm[PAD_FRAMES:-PAD_FRAMES]


def clip_measure(pcm):
    whole = measure(pcm)
    core = measure(passage(pcm))
    return {"lufs": core["lufs"], "dbtp": whole["dbtp"]}


@dataclass
class Clip:
    path: str
    version: str
    layer: str
    bars: list
    source_paths: list
    source_starts: list
    source_alignment_ms: float
    pcm: np.ndarray
    raw: dict


def prepare_example(example, manifest, sources, source_root, *, seek=True):
    result = []

    @lru_cache(maxsize=32)
    def read_part(path, offset, frames):
        return segment(path, offset, frames, seek=seek)

    for version, display in zip(example["versions"], manifest["versions"], strict=True):
        producer = sources[version["producer"]]
        bars = version.get("bars", example["bars"])
        start, end = seconds(bars)
        frames = round(end * RATE) - round(start * RATE) + 2 * PAD_FRAMES
        alignment = next(
            (
                a
                for a in producer["alignments"]
                if a["commonStart"] <= start - PAD and end + PAD <= a["commonEnd"]
            ),
            None,
        )
        if alignment is None:
            raise ValueError(f"{version['producer']} does not have padded bars {bars}")
        for layer, keys in version["clips"].items():
            paths = [source_root / producer["originals"][key] for key in keys]
            offsets = [
                alignment["masterOffset" if key == "master" else "stemsOffset"]
                for key in keys
            ]
            starts = [round((start - PAD + offset) * RATE) / RATE for offset in offsets]
            pcm = read_part(paths[0], starts[0], frames).copy()
            for path, left in zip(paths[1:], starts[1:], strict=True):
                pcm += read_part(path, left, frames)
            if layer == "mono":
                pcm[:] = pcm.mean(axis=1, keepdims=True)
            fade = np.linspace(0, 1, round(FADE * RATE), dtype="float32")[:, None]
            pcm[: len(fade)] *= fade
            pcm[-len(fade) :] *= fade[::-1]
            timing = alignment["rawDrumsResidualMs"]
            if keys == ["master"]:
                timing += alignment["masterMinusStems"]["drums"]["residualMs"]
            result.append(
                Clip(
                    display["clips"][layer],
                    display["id"],
                    layer,
                    bars,
                    paths,
                    starts,
                    timing,
                    pcm,
                    clip_measure(pcm),
                )
            )
    return result


def level_plan(example, clips, originals, source_root, source_hash):
    """Return nominal per-file gains, before a single example-wide reduction."""
    level = example["level"]
    if level == "matched":
        return [-16 - clip.raw["lufs"] for clip in clips], {}
    if level == "shared":
        combined = np.concatenate([passage(clip.pcm) for clip in clips])
        original = measure(combined)["lufs"]
        return [-16 - original] * len(clips), {
            "combinedSourceLufs": original,
            "combinedTargetLufs": -16,
        }
    if level == "playback":
        sources = originals[example["versions"][0]["producer"]]["originals"]
        original_path = source_root / sources["master"]
        matched_path = source_root / sources["matchedMaster"]
        original = measure(decode(original_path))["lufs"]
        matched = measure(decode(matched_path))["lufs"]
        difference = round(original - matched, 3)
        if len(clips) != 2 or not 0 < difference < 10:
            raise ValueError(f"Invalid playback loudness difference: {difference}")
        gain = -21 - clips[0].raw["lufs"]
        return [gain, gain + difference], {
            "originalMasterLufs": original,
            "matchedMasterLufs": matched,
            "levelDifferenceDb": difference,
            "levelMeasurementInputs": [
                {
                    "filename": path.relative_to(source_root).as_posix(),
                    "sha256": source_hash(path),
                }
                for path in (original_path, matched_path)
            ],
        }
    anchor = "stereo" if level == "stereo-matched" else example["anchor"]
    gains = {
        clip.version: -16 - clip.raw["lufs"] for clip in clips if clip.layer == anchor
    }
    return [gains[clip.version] for clip in clips], {}


def pairs(example, envelopes):
    groups = (
        itertools.combinations(envelopes, 2) if example["mode"] != "sections" else ()
    )
    return [
        {
            "first": first,
            "second": second,
            "lagMs": round(1000 * lag, 3),
            "correlation": round(score, 4),
        }
        for first, second in groups
        for lag, score in [onset_lag(envelopes[first], envelopes[second])]
    ]


def pair_residual(reference_lag, reference_score, decoded_lag, decoded_score):
    """Check absolute lag for shared onsets and encoding drift for unlike signals."""
    error = abs(reference_lag - decoded_lag)
    if min(reference_score, decoded_score) >= 0.1:
        error = max(error, abs(decoded_lag))
    return round(error, 3)


def build_example(example, manifest, sources, output, source_root, temp, source_hash):
    clips = prepare_example(example, manifest, sources, source_root)
    gains, details = level_plan(example, clips, sources, source_root, source_hash)
    guard_peak = PEAK - 0.1
    reduction = max(
        0,
        max(
            clip.raw["dbtp"] + gain - guard_peak
            for clip, gain in zip(clips, gains, strict=True)
        ),
    )
    corrections = {clip.path: 0 for clip in clips}
    references = {clip.path: onsets(clip.pcm) for clip in clips}
    expected_pairs = pairs(example, references)

    for _ in range(6):
        measurements = {}
        envelopes = {}
        decoded_cores = []
        for clip, nominal in zip(clips, gains, strict=True):
            gain = nominal - reduction + corrections[clip.path]
            pcm = clip.pcm * 10 ** (gain / 20)
            path = output / clip.path
            encode(pcm, path, temp)
            decoded = decode(path)
            if example["level"] == "shared":
                decoded_cores.append(passage(decoded))
            envelopes[clip.path] = onsets(decoded)
            encoding_lag, correlation = onset_lag(
                references[clip.path], envelopes[clip.path]
            )
            if abs(encoding_lag) > TOLERANCE or correlation < 0.7:
                raise ValueError(
                    f"Source/MP3 onset mismatch in {clip.path}: {encoding_lag:.3f} s, r={correlation:.3f}"
                )
            measurements[clip.path] = {
                "bars": clip.bars,
                "gainDb": round(gain, 4),
                "source": clip.raw,
                "before": clip_measure(pcm),
                "after": clip_measure(decoded),
                "targetLufs": round(clip.raw["lufs"] + nominal - reduction, 4),
                "pcmFrames": len(clip.pcm),
                "bytes": path.stat().st_size,
                "sha256": sha(path),
                "drumGridResidualMs": clip.source_alignment_ms,
                "encodingResidualMs": round(1000 * abs(encoding_lag), 3),
                "inputs": [
                    {
                        "filename": source.relative_to(source_root).as_posix(),
                        "sha256": source_hash(source),
                        "fileStart": offset,
                    }
                    for source, offset in zip(
                        clip.source_paths, clip.source_starts, strict=True
                    )
                ],
            }
        level = example["level"]
        if level == "shared":
            error = -16 - reduction - measure(np.concatenate(decoded_cores))["lufs"]
            errors = dict.fromkeys(corrections, error)
        elif level == "playback":
            quiet = measurements[clips[0].path]
            errors = dict.fromkeys(
                corrections, quiet["targetLufs"] - quiet["after"]["lufs"]
            )
        else:
            anchor = "stereo" if level == "stereo-matched" else example.get("anchor")
            anchors = {
                clip.version: measurements[clip.path]["targetLufs"]
                - measurements[clip.path]["after"]["lufs"]
                for clip in clips
                if clip.layer == anchor
            }
            errors = {
                clip.path: (
                    anchors[clip.version]
                    if anchor
                    else measurements[clip.path]["targetLufs"]
                    - measurements[clip.path]["after"]["lufs"]
                )
                for clip in clips
            }
        if (
            anchor_level_needs_adjustment := max(
                abs(error) for error in errors.values()
            )
            > LU_TOLERANCE / 2
        ):
            corrections = {
                path: correction + errors[path]
                for path, correction in corrections.items()
            }
        else:
            errors = dict.fromkeys(corrections, 0)
        overshoot = (
            max(
                max(m["after"]["dbtp"], m["before"]["dbtp"]) + errors[path]
                for path, m in measurements.items()
            )
            - guard_peak
        )
        if overshoot <= 1e-8 and not anchor_level_needs_adjustment:
            break
        if overshoot > 1e-8:
            reduction += overshoot + 0.025
    else:
        raise ValueError("MP3 loudness and true-peak adjustment did not converge")

    comparisons = []
    for intended, found in zip(expected_pairs, pairs(example, envelopes), strict=True):
        residual = pair_residual(
            intended["lagMs"],
            intended["correlation"],
            found["lagMs"],
            found["correlation"],
        )
        if residual > TOLERANCE * 1000:
            raise ValueError(
                f"Pair onset residual {residual} ms for {found['first']} and {found['second']}"
            )
        found.update(
            sourceLagMs=intended["lagMs"],
            sourceCorrelation=intended["correlation"],
            residualMs=residual,
        )
        comparisons.append(found)
    if "combinedTargetLufs" in details:
        details["combinedTargetLufs"] -= reduction
    return dict(
        level=example["level"],
        targetReductionDb=round(reduction, 4),
        **details,
        clips=measurements,
        onsetPairs=comparisons,
    )


def verify_mp3(path):
    metadata = probe(
        path,
        "-show_streams",
        "-show_format",
        "-show_packets",
        "-show_entries",
        "stream=codec_name,channels,sample_rate:format_tags:stream_tags:packet=size",
    )
    streams = metadata["streams"]
    packets = metadata["packets"]
    tags = metadata["format"].get("tags", {})
    return (
        len(streams) == 1
        and (
            streams[0].get("codec_name"),
            streams[0].get("sample_rate"),
            streams[0].get("channels"),
        )
        == ("mp3", str(RATE), 2)
        and set(streams[0].get("tags", {})) <= {"encoder"}
        and bool(packets)
        and all(int(packet["size"]) in {1044, 1045} for packet in packets)
        and tags == {"title": "Listening example"}
    )


def check(output, spec, report, manifest, expected, source_root=None):
    issues = []
    expected_paths = set(expected)
    actual_paths = {
        path.relative_to(output).as_posix()
        for path in (output / AUDIO).rglob("*")
        if path.is_file()
    }
    for missing in sorted(expected_paths - actual_paths):
        issues.append(f"Missing {missing}")
    for extra in sorted(actual_paths - expected_paths):
        issues.append(f"Unexpected file {extra}")
    if manifest != read_json(output / DATA / "listening-examples.json"):
        issues.append("Listening manifest differs from spec")
    if song_map(spec) != read_json(output / DATA / "song-map.json"):
        issues.append("Song map differs from spec")
    if set(report["examples"]) != set(spec["examples"]):
        issues.append("Report example inventory differs from spec")
    source_hash = lru_cache(maxsize=None)(sha)
    for name, example in spec["examples"].items():
        record = report["examples"][name]
        measurements = record["clips"]
        expected_group = {path for path, (key, _, _) in expected.items() if key == name}
        if expected_group != set(measurements):
            issues.append(f"{name}: report clip inventory differs from spec")
        envelopes = {}
        decoded = {}
        actual_loudness = {}
        for clip in sorted(expected_group & actual_paths):
            receipt = measurements[clip]
            path = output / clip
            try:
                if sha(path) != receipt["sha256"]:
                    issues.append(f"{clip}: SHA-256 differs from receipt")
                if not verify_mp3(path):
                    issues.append(
                        f"{clip}: expected stereo 44.1 kHz 320 kbps CBR MP3 and only the neutral title"
                    )
                pcm = decode(path)
                envelopes[clip] = onsets(pcm)
                version = next(
                    v
                    for v in example["versions"]
                    if v.get("id", v["producer"]) == expected[clip][1]
                )
                start, end = seconds(version.get("bars", example["bars"]))
                expected_frames = (
                    round(end * RATE) - round(start * RATE) + 2 * PAD_FRAMES
                )
                if len(pcm) != expected_frames or len(pcm) != receipt["pcmFrames"]:
                    issues.append(
                        f"{clip}: decoded {len(pcm)} frames, expected {expected_frames}"
                    )
                fresh = clip_measure(pcm)
                actual_loudness[clip] = fresh["lufs"]
                layer = expected[clip][2]
                level = example["level"]
                anchor = (
                    "stereo" if level == "stereo-matched" else example.get("anchor")
                )
                if (
                    (not anchor or layer == anchor)
                    and level != "shared"
                    and (
                        abs(fresh["lufs"] - receipt["targetLufs"]) > LU_TOLERANCE + 1e-8
                    )
                ):
                    issues.append(
                        f"{clip}: loudness {fresh['lufs']:.1f}, target {receipt['targetLufs']:.2f} LUFS"
                    )
                if fresh["dbtp"] > PEAK:
                    issues.append(
                        f"{clip}: true peak {fresh['dbtp']:.1f} dBTP exceeds {PEAK:.1f}"
                    )
                if example["level"] == "shared":
                    decoded[clip] = pcm
            except (OSError, ValueError, KeyError, IndexError) as error:
                issues.append(f"{clip}: {error}")
        expected_pairs = (
            {frozenset(pair) for pair in itertools.combinations(expected_group, 2)}
            if example["mode"] != "sections"
            else set()
        )
        measured_pairs = {
            frozenset((pair["first"], pair["second"])) for pair in record["onsetPairs"]
        }
        if expected_pairs != measured_pairs or len(measured_pairs) != len(
            record["onsetPairs"]
        ):
            issues.append(f"{name}: report onset comparisons differ from spec")
        for comparison in record["onsetPairs"]:
            first, second = comparison["first"], comparison["second"]
            if first in envelopes and second in envelopes:
                lag, score = onset_lag(envelopes[first], envelopes[second])
                residual = pair_residual(
                    comparison["sourceLagMs"],
                    comparison["sourceCorrelation"],
                    lag * 1000,
                    score,
                )
                if residual > TOLERANCE * 1000:
                    issues.append(
                        f"{first} / {second}: onset alignment residual {residual:.1f} ms"
                    )
        if actual_loudness.keys() == expected_group:
            issues.extend(
                check_levels(name, example, record, actual_loudness, decoded, expected)
            )
        if source_root is not None:
            sources = prepare_example(
                example,
                manifest["examples"][name],
                spec["sources"],
                source_root,
                seek=False,
            )
            for source in sources:
                inputs = measurements[source.path]["inputs"]
                provenance = [
                    (path.relative_to(source_root).as_posix(), source_hash(path), start)
                    for path, start in zip(
                        source.source_paths, source.source_starts, strict=True
                    )
                ]
                if [
                    (row["filename"], row["sha256"], row["fileStart"]) for row in inputs
                ] != provenance:
                    issues.append(
                        f"{source.path}: lossless source or cut position differs from receipt"
                    )
                if source.path in envelopes:
                    lag, correlation = onset_lag(
                        onsets(source.pcm), envelopes[source.path]
                    )
                    if abs(lag) > TOLERANCE or correlation < 0.7:
                        issues.append(
                            f"{source.path}: source/MP3 onset mismatch ({1000 * lag:.1f} ms, r={correlation:.3f})"
                        )
    return issues


def check_levels(name, example, record, values, decoded, expected):
    """Check the intended relationship as well as each file's measured level."""
    level = example["level"]
    reduction = record["targetReductionDb"]
    tolerance = LU_TOLERANCE + 1e-8
    clips = record["clips"]
    if level == "shared":
        ordered = [
            path
            for version in example["versions"]
            for path in values
            if expected[path][1] == version["id"]
        ]
        joined = measure(np.concatenate([passage(decoded[path]) for path in ordered]))[
            "lufs"
        ]
        if (
            abs(joined - (-16 - reduction)) > tolerance
            or len({clip["gainDb"] for clip in clips.values()}) != 1
        ):
            return [f"{name}: incorrect joined loudness or common gain"]
    elif level == "playback":
        quiet, loud = [
            next(path for path in values if expected[path][1] == version["id"])
            for version in example["versions"]
        ]
        if (
            abs(values[quiet] - (-21 - reduction)) > tolerance
            or abs(values[loud] - values[quiet] - record["levelDifferenceDb"])
            > tolerance
        ):
            return [f"{name}: incorrect paired playback levels"]
    else:
        anchor = "stereo" if level == "stereo-matched" else example.get("anchor")
        selected = [
            value
            for path, value in values.items()
            if not anchor or expected[path][2] == anchor
        ]
        if (
            any(abs(value - (-16 - reduction)) > tolerance for value in selected)
            or max(selected) - min(selected) > tolerance
        ):
            return [f"{name}: anchor levels differ from the group target or each other"]
        if anchor:
            for version in {expected[path][1] for path in values}:
                gains = {
                    clips[path]["gainDb"]
                    for path in values
                    if expected[path][1] == version
                }
                if len(gains) != 1:
                    return [f"{name}: inconsistent common gain for {version}"]
    return []


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", type=Path, default=TOOLS / "spec.json")
    parser.add_argument(
        "--source",
        type=Path,
        help="Folder holding the original lossless source collections",
    )
    parser.add_argument("--output-root", type=Path, default=REPO)
    parser.add_argument(
        "--temp", type=Path, help="Existing scratch folder for temporary output"
    )
    parser.add_argument(
        "--check", action="store_true", help="Re-measure and verify the generated files"
    )
    args = parser.parse_args(argv)
    if not args.check and (args.temp is None or args.source is None):
        parser.error("Building requires --source and --temp")
    try:
        spec = read_json(args.spec)
        if spec["version"] != 1:
            raise ValueError("Unsupported listening spec version")
        output = args.output_root
        manifest, expected = paths_and_manifest(spec)
        if args.check:
            report = read_json(output / REPORT)
            if report["specSha256"] != sha(args.spec):
                raise ValueError("Spec SHA-256 differs from receipt")
        else:
            for path in [REPORT, DATA / "song-map.json"]:
                (output / path).parent.mkdir(parents=True, exist_ok=True)
            report = {"version": 1, "specSha256": sha(args.spec), "examples": {}}
            source_hash = lru_cache(maxsize=None)(sha)
            for name, example in spec["examples"].items():
                report["examples"][name] = build_example(
                    example,
                    manifest["examples"][name],
                    spec["sources"],
                    output,
                    args.source,
                    args.temp,
                    source_hash,
                )
                print(f"Built {name}", flush=True)
                write_json(output / REPORT, report, args.temp)
            write_json(output / DATA / "listening-examples.json", manifest, args.temp)
            write_json(output / DATA / "song-map.json", song_map(spec), args.temp)
        issues = check(output, spec, report, manifest, expected, args.source)
    except (OSError, ValueError, TypeError, KeyError, IndexError) as error:
        print(error, file=sys.stderr)
        return 1
    if issues:
        print("\n".join(issues), file=sys.stderr)
        return 1
    print(f"Verified {len(expected)} clips across {len(spec['examples'])} examples")
    return 0


if __name__ == "__main__":
    sys.exit(main())
