#!/usr/bin/env python3
"""Copy files between local repositories and verify vendored copies offline.

Exit codes: 0 in step or updated, 1 drift or local edit, 2 usage or I/O error.
"""

from __future__ import annotations

import argparse
from contextlib import ExitStack
from dataclasses import asdict, dataclass, field
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from tempfile import NamedTemporaryFile


@dataclass(frozen=True)
class Expansion:
    file: str
    key: str
    base: str
    dest_dir: str

    @classmethod
    def parse(cls, raw):
        return cls(
            relative(raw["file"]), nonempty(raw["key"]),
            relative(raw["base"], directory=True), relative(raw["dest_dir"], directory=True),
        )

    def pair(self, value):
        path = Path(relative(value))
        return (Path(self.dest_dir) / path.name).as_posix(), (Path(self.base) / path).as_posix()

    def matches(self, dest, source):
        path = Path(source)
        base = Path(self.base)
        return path != base and path.is_relative_to(base) and dest == (Path(self.dest_dir) / path.name).as_posix()


@dataclass(frozen=True)
class Entry:
    source_repo: str
    files: dict[str, str]
    expansion: Expansion | None

    def sources(self, repo):
        if self.expansion is None:
            return self.files
        mapping = read_object(source_path(repo, self.expansion.file))[self.expansion.key]
        if not isinstance(mapping, dict) or not mapping:
            raise ValueError(f"{self.expansion.file}: {self.expansion.key!r} must be a nonempty mapping")
        return unique_pairs(self.expansion.pair(value) for value in mapping.values())


@dataclass(frozen=True)
class LockedFile:
    source: str
    source_commit: str | None
    sha256: str
    source_dirty: bool = False


@dataclass(frozen=True)
class LockedEntry:
    source_repo: str
    expansion: Expansion | None
    files: dict[str, LockedFile]


@dataclass
class Report:
    changes: list[str] = field(default_factory=list)
    drift: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    error: str | None = None


def nonempty(value):
    if not isinstance(value, str) or not value.strip() or "\0" in value:
        raise ValueError(f"expected a nonempty string, got {value!r}")
    return value


def relative(value, *, directory=False):
    path = Path(nonempty(value))
    if path.is_absolute() or ".." in path.parts or (not directory and not path.parts):
        raise ValueError(f"expected a repository-relative path without '..', got {value!r}")
    return path.as_posix()


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate name or destination {key!r}")
        result[key] = value
    return result


def read_object(path, data=None):
    try:
        if data is None:
            data = path.read_bytes()
        result = json.loads(data.decode("utf-8"), object_pairs_hook=unique_pairs)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc
    if not isinstance(result, dict):
        raise ValueError(f"{path}: expected a JSON object")
    return result


def schema(path, data=None):
    data = read_object(path, data)
    version = data.get("schema_version")
    if type(version) is not int or version != 1:
        raise ValueError(f"{path}: expected schema_version 1")
    return data["entries"]


def manifest_entries(path):
    def parse(raw):
        if not isinstance(raw, dict):
            raise ValueError("expected a manifest entry object")
        if ("files" in raw) == ("from_json" in raw):
            raise ValueError(f"{raw['name']!r}: specify exactly one of files or from_json")
        if "from_json" in raw:
            entry = Entry(nonempty(raw["source_repo"]), {}, Expansion.parse(raw["from_json"]))
            return nonempty(raw["name"]), entry
        if not isinstance(raw["files"], list):
            raise ValueError(f"{raw['name']!r}: files must be an array")
        files = unique_pairs((relative(row["dest"]), relative(row["source"])) for row in raw["files"])
        if not files:
            raise ValueError(f"{raw['name']!r}: files must be nonempty")
        return nonempty(raw["name"]), Entry(nonempty(raw["source_repo"]), files, None)

    rows = schema(path)
    if not isinstance(rows, list):
        raise ValueError(f"{path}: entries must be an array")
    return unique_pairs(parse(raw) for raw in rows)


def lock_entries(path, data):
    rows = schema(path, data)
    if not isinstance(rows, dict):
        raise ValueError(f"{path}: entries must be an object")
    result = {}
    for name, raw in rows.items():
        files = {}
        if not isinstance(raw["files"], dict):
            raise ValueError(f"{name}: locked files must be an object")
        for dest, record in raw["files"].items():
            digest = nonempty(record["sha256"])
            commit = record["source_commit"]
            dirty = record.get("source_dirty", False)
            if not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise ValueError(f"{dest}: invalid sha256")
            if commit is not None and not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", nonempty(commit)):
                raise ValueError(f"{dest}: invalid source_commit")
            if not isinstance(dirty, bool):
                raise ValueError(f"{dest}: source_dirty must be a boolean")
            normalized = relative(dest)
            if normalized != dest:
                raise ValueError(f"{dest}: noncanonical lock destination")
            files[dest] = LockedFile(relative(record["source"]), commit, digest, dirty)
        expansion = Expansion.parse(raw["from_json"]) if "from_json" in raw else None
        result[nonempty(name)] = LockedEntry(nonempty(raw["source_repo"]), expansion, files)
    return result


def lock_bytes(entries):
    rows = {}
    for name, entry in entries.items():
        files = {}
        for dest, file in entry.files.items():
            record = asdict(file)
            if not file.source_dirty:
                del record["source_dirty"]
            files[dest] = record
        row = {"source_repo": entry.source_repo, "files": files}
        if entry.expansion is not None:
            row["from_json"] = asdict(entry.expansion)
        rows[name] = row
    return (json.dumps({"schema_version": 1, "entries": rows}, indent=2, sort_keys=True) + "\n").encode()


def git(repo, *args):
    environment = os.environ.copy()
    for name in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"):
        environment.pop(name, None)
    return subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, text=True, errors="surrogateescape", check=False,
        env=environment,
    )


def source_dirty(repo, path):
    """True if the bytes vendored from PATH may differ from HEAD.

    Checks the file actually read (symlinks resolved) and, for a symlink, the link itself.
    Ignored files count as dirty: HEAD does not contain them.
    """
    target = (repo / path).resolve().relative_to(repo).as_posix()
    paths = [target]
    if target != Path(path).as_posix() and (repo / path).is_symlink():
        paths.append(Path(path).as_posix())
    result = git(repo, "--literal-pathspecs", "status", "--porcelain=v1", "-z", "--untracked-files=all",
                 "--ignored=matching", "--", *paths)
    if result.returncode:
        raise ValueError(f"{repo / path}: git status failed ({result.stderr.strip()})")
    return bool(result.stdout)


def consumer_mode(root, path):
    """Validate every component and return the file mode, or None if missing."""
    parts = path.relative_to(root).parts
    if not parts or any(part.casefold() == ".git" for part in parts):
        raise ValueError(f"{path}: expected a file path outside .git")
    current = root
    for i, part in enumerate(parts):
        current /= part
        try:
            mode = current.lstat().st_mode
        except FileNotFoundError:
            return None
        expected = stat.S_ISREG if i == len(parts) - 1 else stat.S_ISDIR
        if not expected(mode):
            required = "regular file" if i == len(parts) - 1 else "directory"
            raise ValueError(f"{current}: expected a {required}; symlinks are refused")
    return mode


def destinations(root, reserved, groups):
    owners = unique_pairs((dest, name) for name, files in groups.items() for dest in files)
    paths = {root / dest for dest in owners}
    if paths.intersection(reserved):
        raise ValueError("a destination conflicts with the manifest or lock")
    paths.update(reserved)
    for path in sorted(paths):
        if paths.intersection(path.parents):
            raise ValueError(f"{path}: a destination conflicts with a parent file path")
        consumer_mode(root, path)


def read_consumer(root, path):
    mode = consumer_mode(root, path)
    return (path.read_bytes(), stat.S_IMODE(mode)) if mode is not None else (None, None)


def source_repo(manifest, entry):
    return (manifest.parent / Path(entry.source_repo).expanduser()).resolve()


def source_path(repo, rel):
    path = (repo / rel).resolve()
    if not path.is_relative_to(repo) or not stat.S_ISREG(path.stat().st_mode):
        raise ValueError(f"{path}: expected a regular file within {repo}")
    return path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def compare_files(expected, recorded, report, label, hint):
    for dest in sorted(expected.keys() | recorded.keys()):
        if dest not in expected or dest not in recorded or expected[dest] != recorded[dest].source:
            report.drift.append(f"{label}: {dest} differs from the lock; {hint}")


def check(root, manifest, entries, locked, offline, report):
    for record in locked.values():
        for dest, file in record.files.items():
            if file.source_dirty:
                report.notes.append(f"warning: {dest}: lock records a dirty source")
            data, _ = read_consumer(root, root / dest)
            if data is None:
                report.drift.append(f"{dest}: destination missing")
            elif sha(data) != file.sha256:
                report.drift.append(f"{dest}: destination differs from the lock")

    for name in sorted(entries.keys() | locked.keys()):
        if name not in entries or name not in locked:
            report.drift.append(f"{name}: entry missing from {'manifest' if name in locked else 'lock'}")
    for name, entry in entries.items():
        record = locked.get(name)
        if record is not None:
            if (entry.source_repo, entry.expansion) != (record.source_repo, record.expansion):
                report.drift.append(f"{name}: entry configuration differs from the lock")
            if entry.expansion is None:
                compare_files(entry.files, record.files, report, name, "run update")
            elif not record.files or any(
                not entry.expansion.matches(dest, file.source)
                for dest, file in record.files.items()
            ):
                report.drift.append(f"{name}: locked files do not match the expansion paths")
        if offline:
            continue
        repo = source_repo(manifest, entry)
        try:
            mode = repo.stat().st_mode
        except FileNotFoundError:
            report.notes.append(f"{name}: source repo missing at {repo}; skipped source comparison")
            continue
        if not stat.S_ISDIR(mode):
            raise ValueError(f"{repo}: expected a source directory")
        try:
            expected = entry.sources(repo)
        except FileNotFoundError:
            report.drift.append(f"{name}: {entry.expansion.file} missing; source changed; run update")
            continue
        except KeyError as exc:
            report.drift.append(f"{name}: {entry.expansion.file}: missing key {exc.args[0]!r}; "
                                "source changed; run update")
            continue
        recorded = record.files if record is not None else {}
        if entry.expansion is not None:
            compare_files(expected, recorded, report, name, "source changed; run update")
        for dest, source in expected.items():
            try:
                digest = sha(source_path(repo, source).read_bytes())
            except FileNotFoundError:
                report.drift.append(f"{name}: {source} missing; source changed; run update")
                continue
            if dest in recorded and digest != recorded[dest].sha256:
                report.drift.append(f"{name}: {source}: source changed; run update")


@dataclass(frozen=True)
class Change:
    path: Path
    original: tuple[bytes | None, int | None]
    payload: bytes
    mode: int


def replace_changes(root, changes, report):
    with ExitStack() as cleanup:
        staged = []
        for change in changes:
            consumer_mode(root, change.path)
            change.path.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=change.path.parent, prefix=".vendor-sync-", suffix=".tmp",
                                    delete=False) as handle:
                temporary = Path(handle.name)
                cleanup.callback(temporary.unlink, missing_ok=True)
                handle.write(change.payload)
                handle.flush()
                os.fchmod(handle.fileno(), change.mode)
                os.fsync(handle.fileno())
            staged.append((change, temporary))
        for change, temporary in staged:
            if read_consumer(root, change.path) != change.original:
                raise ValueError(f"{change.path}: changed during update")
            os.replace(temporary, change.path)
            report.changes.append(f"updated {change.path.relative_to(root)}")


def update(root, manifest, lock, lock_original, entries, locked, args, report):
    if args.entry is not None and args.entry not in entries:
        raise ValueError(f"unknown entry {args.entry!r}")
    selected = entries if args.entry is None else {args.entry: entries[args.entry]}
    updated = {} if args.entry is None else {name: row for name, row in locked.items() if name != args.entry}
    planned = {}
    repos = {}
    for name, entry in selected.items():
        repo = source_repo(manifest, entry)
        if not repo.is_dir():
            raise ValueError(f"{name}: source repo missing or not a directory at {repo}")
        repos[name] = repo
        planned[name] = entry.sources(repo)
    untouched = {name: row.files for name, row in updated.items()}
    destinations(root, {manifest, lock}, planned | untouched)
    if args.entry is not None:
        declared = {name: entry.files for name, entry in entries.items()}
        destinations(root, {manifest, lock}, declared | planned)

    old_files = {dest: file for row in locked.values() for dest, file in row.files.items()}
    changes = []
    for name, files in planned.items():
        repo = repos[name]
        expansion = entries[name].expansion
        top = git(repo, "rev-parse", "--show-toplevel")
        is_checkout = top.returncode == 0 and Path(top.stdout.rstrip("\n")) == repo
        commit = None
        if is_checkout:
            revision = git(repo, "rev-parse", "--verify", "HEAD")
            if revision.returncode == 0:
                commit = revision.stdout.strip()
        catalogue_dirty = is_checkout and expansion is not None and source_dirty(repo, expansion.file)
        records = {}
        for dest, source in files.items():
            master = source_path(repo, source)
            payload = master.read_bytes()
            digest = sha(payload)
            path = root / dest
            original = read_consumer(root, path)
            previous = old_files.get(dest)
            expected_hash = previous.sha256 if previous is not None else digest
            if (not args.force and original[0] is not None
                    and sha(original[0]) not in (expected_hash, digest)):
                report.drift.append(f"{dest}: locally edited or untracked destination; use --force to replace")
            mode = 0o755 if master.stat().st_mode & 0o111 else 0o644
            if original != (payload, mode):
                changes.append(Change(path, original, payload, mode))
            dirty = is_checkout and source_dirty(repo, source)
            records[dest] = LockedFile(source, commit, digest, dirty or catalogue_dirty)
        updated[name] = LockedEntry(entries[name].source_repo, expansion, records)

    if report.drift:
        return
    payload = lock_bytes(updated)
    if lock_original[0] != payload:
        mode = lock_original[1] if lock_original[1] is not None else 0o644
        changes.append(Change(lock, lock_original, payload, mode))
    if read_consumer(root, lock) != lock_original:
        raise ValueError(f"{lock}: changed during update")
    replace_changes(root, changes, report)
    for name in planned:
        for dest, file in updated[name].files.items():
            if file.source_dirty:
                report.notes.append(f"{dest}: recorded a dirty source in the lock")
    for dest in sorted(old_files.keys() - {dest for row in updated.values() for dest in row.files}):
        report.notes.append(f"{dest}: removed from lock; destination left in place")


def run(args, report):
    manifest = args.manifest.parent.resolve() / args.manifest.name
    lock = manifest.with_suffix(".lock.json")
    if manifest == lock:
        raise ValueError("manifest and lock must be distinct paths")
    result = git(manifest.parent, "rev-parse", "--show-toplevel")
    if result.returncode:
        raise ValueError(f"{manifest.parent}: expected a Git worktree ({result.stderr.strip()})")
    root = Path(result.stdout.rstrip("\n")).resolve()
    manifest_mode = consumer_mode(root, manifest)
    if manifest_mode is None:
        raise ValueError(f"{manifest}: manifest missing")
    entries = manifest_entries(manifest)
    lock_original = read_consumer(root, lock)
    locked = lock_entries(lock, lock_original[0]) if lock_original[0] is not None else {}
    reserved = {manifest, lock}
    destinations(root, reserved, {name: entry.files for name, entry in entries.items()})
    destinations(root, reserved, {name: entry.files for name, entry in locked.items()})
    if args.command == "check":
        if lock_original[0] is None:
            report.drift.append(f"{lock.name}: lock missing; run update")
        check(root, manifest, entries, locked, args.offline, report)
    else:
        update(root, manifest, lock, lock_original, entries, locked, args, report)


class ArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    parser = ArgumentParser(description=__doc__.splitlines()[0], allow_abbrev=False)
    parser.add_argument("command", choices=["check", "update"])
    parser.add_argument("manifest", nargs="?", default="vendor.json", type=Path)
    parser.add_argument("--offline", action="store_true", help="check destination files only")
    parser.add_argument("--entry", metavar="NAME", help="update only the named entry")
    parser.add_argument("--force", action="store_true", help="allow update to replace local edits")
    parser.add_argument("--json", action="store_true", help="emit a JSON report")
    report = Report()
    try:
        args = parser.parse_intermixed_args(argv)
        if args.command == "check" and (args.entry is not None or args.force):
            parser.error("--entry and --force require update")
        if args.command == "update" and args.offline:
            parser.error("--offline requires check")
        run(args, report)
    except KeyError as exc:
        report.error = f"missing key {exc.args[0]!r}"
    except (OSError, ValueError, TypeError, RuntimeError) as exc:
        report.error = str(exc)
    code = 2 if report.error is not None else int(bool(report.drift))
    if "--json" in argv:
        print(json.dumps({"exit_code": code, **asdict(report)}, sort_keys=True))
    else:
        for line in report.changes:
            print(line)
        for line in report.notes:
            print(line if line.startswith("warning: ") else f"note: {line}")
        for line in report.drift:
            print(f"DRIFT {line}")
        if report.error is not None:
            print(f"error: {report.error}", file=sys.stderr)
        elif code == 0 and not report.changes:
            print("vendored files in step")
    return code


if __name__ == "__main__":
    sys.exit(main())
