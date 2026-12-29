"""Local PCM, waveform correlation and loudness tools for the guide."""

import errno
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np

RATE = 44100
ALIGN_RATE = 8000
PAD = 0.1
FADE = 0.005
PEAK = -1.0
TOLERANCE = 0.010


def run(command, data=None):
    result = subprocess.run(command, input=data, capture_output=True, check=False)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip())
    return result


def ffmpeg(*args, data=None):
    return run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-filter_threads",
            "1",
            "-threads",
            "1",
            *args,
        ],
        data,
    )


def decode(path, rate=RATE, channels=2, band=None):
    filters = ["-af", band] if band else []
    result = ffmpeg(
        "-v",
        "error",
        "-i",
        str(path),
        "-map",
        "0:a:0",
        *filters,
        "-ar",
        str(rate),
        "-ac",
        str(channels),
        "-f",
        "f32le",
        "-",
    )
    pcm = np.frombuffer(result.stdout, "<f4").reshape(-1, channels)
    if not len(pcm) or not np.isfinite(pcm).all():
        raise ValueError(f"Invalid PCM in {path}")
    return pcm


def spectrum_match(search, query):
    """Return Pearson correlations for all complete placements of query in search."""
    if not len(query) or len(search) < len(query):
        raise ValueError("Incomplete correlation window")
    query = query.astype("float64") - query.mean(dtype="float64")
    search = search.astype("float64")
    fft_len = 1 << (len(search) + len(query) - 2).bit_length()
    corr = np.fft.irfft(
        np.fft.rfft(search, fft_len) * np.fft.rfft(query, fft_len).conj(), fft_len
    )[: len(search) - len(query) + 1]
    cumulative = np.r_[0.0, np.cumsum(search)]
    squared = np.r_[0.0, np.cumsum(search**2)]
    sums = cumulative[len(query) :] - cumulative[: -len(query)]
    power = squared[len(query) :] - squared[: -len(query)] - sums**2 / len(query)
    denom = np.sqrt(np.maximum(power, 0) * np.dot(query, query))
    return np.divide(corr, denom, out=np.zeros_like(corr), where=denom > 1e-9)


def placement(reference, search, time, offset, radius, width=3, rate=ALIGN_RATE):
    """Locate a waveform window. Return search time minus reference time and |r|."""
    start = round(time * rate)
    size = round(width * rate)
    centre = start + round(offset * rate)
    margin = round(radius * rate)
    left = max(0, centre - margin)
    query = reference[start : start + size]
    target = search[left : centre + margin + size]
    if start < 0 or len(query) != size or len(target) < size:
        return None
    scores = np.abs(spectrum_match(target, query))
    best = int(scores.argmax())
    return (left + best - start) / rate, float(scores[best])


def onsets(pcm):
    """Positive log-energy changes on a 1 ms grid, in three bands."""
    mono = pcm.mean(axis=1)
    mono = mono / max(float(np.max(np.abs(mono))), 1e-12)
    spectrum = np.fft.rfft(mono)
    freq = np.fft.rfftfreq(len(mono), 1 / RATE)
    edges = np.rint(np.arange(len(mono) * 1000 // RATE + 1) * RATE / 1000).astype(int)
    result = []
    for low, high in [(45, 180), (180, 1800), (1800, 9000)]:
        filtered = np.fft.irfft(spectrum * ((freq >= low) & (freq < high)), len(mono))
        energy = np.add.reduceat(filtered**2, edges[:-1])[:-1] / np.diff(edges)[:-1]
        attacks = np.maximum(np.diff(np.log(np.sqrt(energy) + 4e-5)), 0)
        result.append(
            np.convolve(attacks, np.array([1, 2, 3, 4, 3, 2, 1]) / 16, mode="same")
        )
    return np.array(result)


def onset_lag(reference, other, margin=70):
    """Measure decoded onset lag in seconds. Score each band and combine equally."""
    size = min(reference.shape[1], other.shape[1])
    start = max(150, margin)
    end = size - max(150, margin)
    if end <= start:
        raise ValueError("Clip too short for onset comparison")
    scores = np.mean(
        [
            spectrum_match(target[start - margin : end + margin], query[start:end])
            for query, target in zip(reference, other, strict=True)
        ],
        axis=0,
    )
    hit = int(scores.argmax())
    return (hit - margin) / 1000, float(scores[hit])


def measure(pcm):
    result = ffmpeg(
        "-v",
        "info",
        "-f",
        "f32le",
        "-ar",
        str(RATE),
        "-ac",
        "2",
        "-i",
        "-",
        "-af",
        "ebur128=metadata=1:peak=true,ametadata=mode=print:file=-",
        "-f",
        "null",
        "-",
        data=np.asarray(pcm, dtype="<f4").tobytes(),
    )
    metadata = result.stdout.decode()
    loudness = re.findall(r"lavfi\.r128\.I=([\d.+-]+)", metadata)
    true_peaks = re.findall(r"lavfi\.r128\.true_peak=([\d.+-]+)", metadata)
    if not loudness or not true_peaks:
        raise ValueError("Loudness measurement has no complete 100 ms frame")
    # FFmpeg's metadata rounds linear peak amplitude to 0.001. Add half a
    # step so that the ceiling check remains conservative.
    summary = result.stderr.decode().rsplit("Summary:", 1)[-1]
    rounded_peak = float(re.search(r"Peak:\s+([\d.+-]+) dBFS", summary)[1])
    peak = max(20 * np.log10(max(map(float, true_peaks)) + 0.0005), rounded_peak + 0.05)
    return {"lufs": float(loudness[-1]), "dbtp": round(float(peak), 3)}


def probe(path, *args):
    return json.loads(
        run(["ffprobe", "-v", "error", *args, "-of", "json", str(path)]).stdout
    )


def encode(pcm, path, temp):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=temp) as folder:
        staged = Path(folder) / path.name
        ffmpeg(
            "-v",
            "error",
            "-f",
            "f32le",
            "-ar",
            str(RATE),
            "-ac",
            "2",
            "-i",
            "-",
            "-map_metadata",
            "-1",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "320k",
            "-write_id3v1",
            "0",
            "-fflags",
            "+bitexact",
            "-metadata",
            "title=Listening example",
            str(staged),
            data=np.asarray(pcm, dtype="<f4").tobytes(),
        )
        publish(staged, path)


def sha(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def write_json(path, payload, temp):
    with tempfile.TemporaryDirectory(dir=temp) as folder:
        staged = Path(folder) / path.name
        staged.write_text(
            json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        publish(staged, path)


def publish(staged, path):
    """Use an atomic rename when the requested scratch volume permits it."""
    try:
        os.replace(staged, path)
    except OSError as error:
        if error.errno != errno.EXDEV:
            raise
        shutil.copyfile(staged, path)
