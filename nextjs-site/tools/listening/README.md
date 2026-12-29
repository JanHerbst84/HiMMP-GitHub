# Guide listening assets

Run with Python, NumPy, FFmpeg and FFprobe. The source root is the local Music folder containing the original masters, original stems and loudness-matched masters. Supply an existing scratch folder. Run from the repository root.

```sh
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
python nextjs-site/tools/listening/build_clips.py --source "$SOURCE_MUSIC" --temp "$SCRATCH"
python nextjs-site/tools/listening/build_clips.py --check
python nextjs-site/tools/listening/build_clips.py --check --source "$SOURCE_MUSIC"
TMPDIR="$SCRATCH" python -m unittest discover -s nextjs-site/tools/listening -v
```

The build checks the generated files, including timing against the lossless inputs. A standalone check can use the output report without the lossless collection. Adding the source folder rechecks the source hashes and compares the decoded MP3s against reference excerpts located by independent sample counting from the start of each lossless file. Checks return 1 on a failed constraint. `--output-root` redirects the same relative outputs to a separate build directory.

`spec.json` holds the passage definitions and measured time offsets. Producer offsets chain raw drum waveform matches to original drum stems, the original master where applicable, and then each corresponding website MP3. The pilot session clock has 7.2 seconds before the common first kick. Website offsets give file time minus common time. Negative offsets are valid for files whose opening silence was removed. Map segments are clipped to available file time and to the song form. Scheps's two segments exclude common time 134.4 to 144.0 seconds. The map reports the maximum chained residual across measured windows for each file. Original-stem to master fit diagnostics are also retained in the spec. Printed instrument timing and edit differences stay in the source.

The build uses original PCM with fixed gain, bar boundaries and 100 ms of surrounding audio on each side. The 5 ms fades sit outside the loop. Integrated loudness is measured between the bar lines. True peak covers the entire clip. The report gives true peak conservatively, accounting for FFmpeg's display rounding. If encoding requires more headroom, every clip in the example gets the same additional reduction. The two Nordström sections have one gain and are measured together for the target. The playback example derives its level difference from the two lossless Odeholm masters. In a balance example each producer has one gain across its layers. The stereo and arithmetic mono variants likewise share a gain.

Timing verification compares decoded three-band onset envelopes over the common PCM grid. Where the two files share enough onset structure, the maximum lag itself must be at most 10 ms. Weak direct comparisons between unlike layers use the change relative to their source-pair peak, and the source-enabled check compares each decoded clip against its own independent lossless reference. The receipt separately identifies the drum-grid fit, the source-to-MP3 residual and each pair result. The MP3 file SHA-256 and source SHA-256 values tie those checks to the exact assets. Files in the interview candidates folder are reviewed independently of this build.
