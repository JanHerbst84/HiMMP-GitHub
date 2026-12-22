"""Validate dispositions in a website visual-review ledger and require a ledger diff for UI changes."""

import re
from pathlib import Path

from _site_harness import cli, git_changes, load_config, matches, parser, repo_file

HEADERS = ("id", "page, width", "finding", "severity", "disposition", "evidence or reason")
DISPOSITIONS = {"fixed", "rejected", "to-JPH", "deferred"}
BRAND_ONLY = re.compile(r"(?:(?:it|this) )?(?:follows?|(?:as )?per|matches?|consistent with|in line with|according to)"
                        r" (?:the |our )?(?:site s |sites |site )?brand (?:guides?|guidelines?|books?)"
                        r"(?: (?:\d{4}|(?:section|page|p|pp) \d+(?: \d+)*))?")
PLACEHOLDERS = {"tbd", "todo", "fixme", "n a", "na", "none", "pending", "placeholder", "wip", "to do", "tbc"}
PLACEHOLDER_PREFIX = re.compile(r"^\W*(?:todo|to do|tbd|tbc|fixme|placeholder)\b[^\w\s]*\s*[:–—-]", re.IGNORECASE)


def cells(line):
    return tuple(cell.strip().replace(r"\|", "|") for cell in re.split(r"(?<!\\)\|", line.strip().strip("|")))


def check_ledger(path):
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    problems = []
    seen = set()
    found = False
    in_table = False
    fenced = None
    for number, line in enumerate(lines, 1):
        if fence := re.match(r"^\s*(`{3,}|~{3,})", line):
            mark = fence[1]
            if fenced is None:
                fenced = mark
            elif mark[0] == fenced[0] and len(mark) >= len(fenced):
                fenced = None
            in_table = False
            continue
        if fenced:
            continue
        if "|" not in line:
            in_table = False
            continue
        row = cells(line)
        where = f"{path}:{number}"
        if tuple(cell.lower() for cell in row) == HEADERS:
            found = in_table = True
            if number == len(lines) or not all(re.fullmatch(r":?-{3,}:?", item) for item in cells(lines[number])) or len(cells(lines[number])) != len(HEADERS):
                problems.append(f"{where}: missing Markdown table separator")
            continue
        if not in_table or len(row) == len(HEADERS) and all(re.fullmatch(r":?-{3,}:?", item) for item in row):
            continue
        if len(row) != len(HEADERS) or not all(row):
            problems.append(f"{where}: every ledger row needs six populated cells")
            continue
        identity, _, finding, _, disposition, reason = row
        if identity in seen:
            problems.append(f"{where}: duplicate finding id {identity!r}")
        seen.add(identity)
        if disposition not in DISPOSITIONS:
            problems.append(f"{where}: invalid disposition {disposition!r}")
        labels = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", reason)
        prose = " ".join(re.findall(r"\w+", labels.lower()))
        if (not prose or prose in PLACEHOLDERS or PLACEHOLDER_PREFIX.search(labels)
                or (disposition == "rejected" and BRAND_ONLY.fullmatch(prose))):
            problems.append(f"{where}: supply evidence or a specific reason for the disposition")
        if finding.lower() == "no findings":
            packet = re.fullmatch(r"packet:\s*(.+)", reason, re.IGNORECASE)
            if not packet or not (name := re.sub(r"[\W_]+", " ", packet[1]).strip().lower()) or name in PLACEHOLDERS:
                problems.append(f"{where}: a no-findings row must name the review packet (Packet: PATH)")
    if not found:
        problems.append(f"{path}: ledger table header missing")
    elif not seen:
        problems.append(f"{path}: ledger has no review rows")
    return problems


def run(args):
    config = load_config(args.config)
    ledgers = set(args.ledger)
    problems = []
    if args.base:
        directory = repo_file(args.repo, config["ledger_dir"])
        changed = git_changes(args.repo, args.base)
        ui = any(matches(path, glob) for path in changed for glob in config.get("ui_globs", []))
        present = {args.repo / path for path in changed if path.lower().endswith(".md")
                   and (args.repo / path).resolve().is_relative_to(directory) and (args.repo / path).is_file()}
        if ui and not present:
            problems.append("UI changes require a changed Markdown ledger in " + str(directory))
        # The directory may also hold design prose. A changed ledger is recognised by its header.
        actual = {path for path in present if any(tuple(cell.lower() for cell in cells(line)) == HEADERS
                  for line in path.read_text(encoding="utf-8-sig").splitlines())}
        if ui and present and not actual:
            problems.append("Changed Markdown files do not contain a visual-review ledger")
        ledgers.update(actual)
    if not args.base and not args.ledger:
        raise ValueError("provide a ledger path or --base")
    for file in sorted(ledgers):
        problems.extend(check_ledger(file.resolve()))
    for problem in problems:
        print(problem)
    return int(bool(problems))


def main(argv=None):
    ap = parser(__doc__)
    ap.add_argument("ledger", type=Path, nargs="*")
    ap.add_argument("--base", help="Git comparison ref")
    ap.add_argument("--repo", type=Path, default=Path.cwd())
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
