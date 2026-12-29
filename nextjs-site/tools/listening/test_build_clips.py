"""Synthetic end-to-end build and deliberate timing failure checks."""

import contextlib
import io
import os
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np
from audio import RATE, decode, encode, sha, write_json
from build_clips import AUDIO, REPORT, bar, main, read_json, song_map


def write_wave(path, pcm):
    with wave.open(str(path), "wb") as output:
        output.setparams((2, 2, RATE, 0, "NONE", ""))
        stereo = np.column_stack([pcm, 0.8 * pcm])
        output.writeframes(np.round(32767 * stereo).astype("<i2").tobytes())


class BuildClipsTest(unittest.TestCase):
    def setUp(self):
        temp = os.environ.get("TMPDIR")
        if not temp:
            self.fail("Set TMPDIR to the designated scratch directory for this run")
        self.directory = tempfile.TemporaryDirectory(dir=temp)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.spec = self.root / "spec.json"
        pcm = np.zeros(6 * RATE)
        rng = np.random.default_rng(108)
        for position in np.arange(0.35, 5.9, 0.073):
            start = round(position * RATE)
            length = round(rng.uniform(0.019, 0.047) * RATE)
            pcm[start : start + length] = (
                rng.normal(size=length) * np.hanning(length) * 0.06
            )
        for key, scale in [("himmp", 0.5), ("other", 0.9)]:
            write_wave(self.root / f"{key}.wav", pcm * scale)

        def producer(key, label):
            def alignment(start, end, offset):
                return {
                    "commonStart": start,
                    "commonEnd": end,
                    "masterOffset": offset,
                    "stemsOffset": offset,
                    "rawDrumsResidualMs": 0,
                    "masterMinusStems": {"drums": {"residualMs": 0}},
                    "website": {
                        "master": {
                            "path": f"assets/audio/{key}.mp3",
                            "offset": offset,
                            "waveformResidualMs": 0,
                            "duration": 6,
                        }
                    },
                }

            alignments = (
                [alignment(0, 5, 0.1)]
                if key == "himmp"
                else [alignment(0, 4, 0.1), alignment(4.5, 5, -0.4)]
            )
            return {
                "label": label,
                "originals": {"master": f"{key}.wav"},
                "alignments": alignments,
            }

        self.data = {
            "version": 1,
            "sections": [["verse", "Verse", 2, 4]],
            "sources": {key: producer(key, key.title()) for key in ("himmp", "other")},
            "examples": {
                "test": {
                    "bars": [2, 4],
                    "mode": "parallel",
                    "level": "matched",
                    "versions": [
                        {"producer": key, "clips": {"default": ["master"]}}
                        for key in ("himmp", "other")
                    ],
                }
            },
        }
        write_json(self.spec, self.data, self.root)
        self.args = ["--spec", str(self.spec), "--output-root", str(self.root)]
        self.source_args = ["--source", str(self.root), "--temp", str(self.root)]

    def cli(self, *args):
        log = io.StringIO()
        with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
            status = main([*self.args, *args])
        return status, log.getvalue()

    def test_build_and_check(self):
        status, log = self.cli(*self.source_args)
        self.assertEqual(status, 0, log)
        status, log = self.cli("--check")
        self.assertEqual(status, 0, log)
        other = song_map(self.data)["files"]["assets/audio/other.mp3"]["segments"]
        self.assertEqual(
            [(s["commonStart"], s["commonEnd"]) for s in other], [(0, 4), (4.5, 5)]
        )
        self.assertAlmostEqual(other[1]["fileStart"], 4.1)
        self.assertEqual(
            [bar(k) for k in [5, 113, 121, 129, 207, 255]],
            [4.8, 134.4, 144, 153.6, 231.6, 289.2],
        )

    def test_shifted_mp3_fails_without_hash_difference(self):
        status, log = self.cli(*self.source_args)
        self.assertEqual(status, 0, log)
        clip = AUDIO / "test" / "other.mp3"
        path = self.root / clip
        pcm = decode(path)
        lag = round(0.030 * RATE)
        shifted = np.vstack([np.zeros((lag, 2)), pcm[:-lag]])
        encode(shifted, path, self.root)
        report_path = self.root / REPORT
        report = read_json(report_path)
        report["examples"]["test"]["clips"][clip.as_posix()]["sha256"] = sha(path)
        write_json(report_path, report, self.root)
        status, log = self.cli("--check")
        self.assertEqual(status, 1, log)
        self.assertIn("onset alignment residual", log)
        self.assertNotIn("SHA-256", log)

    def test_wrong_cut_in_spec_is_rejected(self):
        self.data["sources"]["other"]["alignments"][0]["masterOffset"] += 0.030
        write_json(self.spec, self.data, self.root)
        status, log = self.cli(*self.source_args)
        self.assertEqual(status, 1, log)
        self.assertIn("Pair onset residual", log)

    def test_missing_and_extra(self):
        status, log = self.cli(*self.source_args)
        self.assertEqual(status, 0, log)
        folder = self.root / AUDIO / "test"
        (folder / "other.mp3").rename(folder / "extra.mp3")
        status, log = self.cli("--check")
        self.assertEqual(status, 1, log)
        self.assertIn("Missing assets/audio/examples/test/other.mp3", log)
        self.assertIn("Unexpected file assets/audio/examples/test/extra.mp3", log)

    def test_shared_gains_and_neutral_blind_paths(self):
        examples = self.data["examples"]
        self.data["sources"]["other"]["originals"]["matchedMaster"] = "himmp.wav"
        examples["playback"] = {
            "bars": [2, 4],
            "mode": "parallel",
            "level": "playback",
            "versions": [
                {"producer": "other", "id": key, "clips": {"default": ["master"]}}
                for key in ("quiet", "loud")
            ],
        }
        examples["sections"] = {
            "bars": [2, 4],
            "mode": "sections",
            "level": "shared",
            "versions": [
                {
                    "producer": "himmp",
                    "id": key,
                    "bars": bars,
                    "clips": {"default": ["master"]},
                }
                for key, bars in [("first", [2, 3]), ("second", [3, 4])]
            ],
        }
        examples["depth"] = {
            "bars": [2, 4],
            "mode": "parallel",
            "level": "stereo-matched",
            "versions": [
                {
                    "producer": "himmp",
                    "clips": {"stereo": ["master"], "mono": ["master"]},
                }
            ],
        }
        examples["test"]["mode"] = "blind"
        for key, version in zip(("a", "b"), examples["test"]["versions"], strict=True):
            version["id"] = key
            version["partLabel"] = f"Mix {key.upper()}"
        write_json(self.spec, self.data, self.root)
        status, log = self.cli(*self.source_args)
        self.assertEqual(status, 0, log)
        report = read_json(self.root / REPORT)["examples"]
        self.assertEqual(
            len({c["gainDb"] for c in report["sections"]["clips"].values()}), 1
        )
        self.assertEqual(
            len({c["gainDb"] for c in report["depth"]["clips"].values()}), 1
        )
        self.assertAlmostEqual(report["playback"]["levelDifferenceDb"], 5.106, places=2)
        self.assertEqual(
            {path.name for path in (self.root / AUDIO / "test").glob("*.mp3")},
            {"a.mp3", "b.mp3"},
        )


if __name__ == "__main__":
    unittest.main()
