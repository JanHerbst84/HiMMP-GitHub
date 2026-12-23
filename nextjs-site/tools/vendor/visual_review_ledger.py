"""Validate dispositions in a website visual-review ledger and require a ledger diff for UI changes."""

import re
import sys
from collections import Counter
from dataclasses import dataclass
from datetime import date
from difflib import SequenceMatcher
from pathlib import Path

from _site_harness import cli, git_changes, load_config, matches, parser, repo_file

HEADERS = ("id", "page, width", "finding", "severity", "disposition", "evidence or reason")
SCHEDULED_HEADERS = HEADERS + ("owner", "review date")
DISPOSITIONS = {"fixed", "rejected", "to-JPH", "deferred"}
OPEN = ("deferred", "to-JPH")
AGES = ("0-7 days", "8-30 days", "31+ days", "unknown")
SEVERITIES = {
    "low": "low", "advisory": "low", "medium": "medium", "warning": "medium",
    "high": "high", "conditional-high": "high", "medium-high": "high",
    "blocker": "high", "severe": "high", "serious": "high", "major": "high", "p1": "high", "error": "high",
    "critical": "critical",
}
MAX_REVIEW_DAYS = 365
BRAND_ONLY = re.compile(r"(?:(?:it|this) )?(?:follows?|(?:as )?per|matches?|consistent with|in line with|according to)"
                        r" (?:the |our )?(?:site s |sites |site )?brand (?:guides?|guidelines?|books?)"
                        r"(?: (?:\d{4}|(?:section|page|p|pp) \d+(?: \d+)*))?")
PLACEHOLDERS = {"tbd", "todo", "fixme", "n a", "na", "none", "pending", "placeholder", "wip", "to do", "tbc"}
PLACEHOLDER_PREFIX = re.compile(r"^\W*(?:todo|to do|tbd|tbc|fixme|placeholder)\b[^\w\s]*\s*[:–—-]", re.IGNORECASE)
OWNER_PLACEHOLDERS = PLACEHOLDERS | {
    "unknown", "unassigned", "someone", "to be decided", "none yet", "not assigned",
    "nobody", "no owner", "team", "not yet assigned", "to be confirmed",
    "no owner yet", "nobody yet", "not assigned yet", "no one",
}
OWNER_PLACEHOLDER_PREFIXES = (
    "tbd ", "tbc ", "todo ", "to do ", "fixme ", "placeholder ", "unknown ", "unassigned ", "someone ",
)
LINK_LABEL = re.compile(r"\[([^\]]+)\]\([^)]+\)")


@dataclass(frozen=True)
class OverdueReview:
    path: Path
    line: int
    identity: str
    owner: str
    due: date

    def diagnostic(self):
        return f"{self.path}:{self.line}: {self.identity}: review date {self.due} is overdue (owner: {self.owner})"


def cells(line):
    parts = re.split(r"(?<!\\)\|", line.strip())
    start = int(parts[0] == "")
    end = -1 if len(parts) > 1 and parts[-1] == "" else None
    return tuple(cell.strip().replace(r"\|", "|") for cell in parts[start:end])


def ledger_lines(path):
    fenced = None
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if fence := re.match(r"^\s*(`{3,}|~{3,})", line):
            mark = fence[1]
            if fenced is None:
                fenced = mark
            elif mark[0] == fenced[0] and len(mark) >= len(fenced):
                fenced = None
            yield ""
        else:
            yield "" if fenced else line


def header(line):
    return tuple(cell.lower() for cell in cells(line))


def resembles_header(row):
    labels = tuple(cell.strip("*_").strip() for cell in row)
    if len(set(SCHEDULED_HEADERS).intersection(labels)) >= 4:
        return True
    # Find ledger-shaped headers even when editors rename several cells.
    return (len(labels) in (len(HEADERS), len(SCHEDULED_HEADERS))
            and labels[0] in {"id", "ref"}
            and labels[1] in {"page", "page, width"}
            and labels[2:4] == ("finding", "severity")
            and labels[5] in {"evidence", "evidence or reason"}
            and (labels[4] == "status" or SequenceMatcher(None, "disposition", labels[4]).ratio() >= 0.8))


def is_ledger(path):
    # Review directories can also contain adjudication tables with ID and Disposition.
    for line in ledger_lines(path):
        row = header(line)
        if resembles_header(row):
            return True
    return False


def is_separator(row, columns):
    return len(row) == columns and all(re.fullmatch(r":?-{3,}:?", item) for item in row)


def iso_date(value):
    if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    return None


def age_bucket(path, today):
    for part in reversed(path.parts):
        if match := re.match(r"([0-9]{4}-[0-9]{2}-[0-9]{2})(?=[-.]|$)", part):
            if opened := iso_date(match[1]):
                days = (today - opened).days
                if days >= 0:
                    return AGES[0 if days <= 7 else 1 if days <= 30 else 2]
                break
    return "unknown"


def deferred_schedule(where, identity, owner, review_date, today):
    row = f"{where}: {identity}:"
    problems = []
    labels = LINK_LABEL.sub(r"\1", owner)
    labels = re.sub(r"\s+\([^()]*\)\s*$", "", labels)
    owner_words = " ".join(re.findall(r"[^\W_]+", labels.casefold()))
    if (not any(char.isalpha() for char in owner_words) or owner_words in OWNER_PLACEHOLDERS
            or owner_words.startswith(OWNER_PLACEHOLDER_PREFIXES)):
        problems.append("a named owner")
    due = iso_date(review_date)
    if due is None:
        problems.append("a valid review date (YYYY-MM-DD)")
    elif (due - today).days > MAX_REVIEW_DAYS:
        problems.append(f"a review date within {MAX_REVIEW_DAYS} days")
    if problems:
        return None, [f"{row} deferred row needs {' and '.join(problems)}"]
    return due, []


def check_ledger(path, *, today=None, open_rows=None, overdue=None):
    today = date.today() if today is None else today
    lines = list(ledger_lines(path))
    problems = []
    seen = set()
    found = False
    columns = 0
    for number, line in enumerate(lines, 1):
        if "|" not in line:
            columns = 0
            continue
        row = cells(line)
        where = f"{path}:{number}"
        headings = tuple(cell.lower() for cell in row)
        if resembles_header(headings) or (len(headings) >= len(HEADERS) and {"id", "disposition"}.issubset(headings)):
            columns = 0
            if headings in (HEADERS, SCHEDULED_HEADERS):
                found = True
                columns = len(row)
                if number == len(lines) or not is_separator(cells(lines[number]), columns):
                    problems.append(f"{where}: missing Markdown table separator")
            else:
                problems.append(f"{where}: unrecognised ledger header")
            continue
        if not columns or is_separator(row, columns):
            continue
        if len(row) != columns or not all(row[:len(HEADERS)]):
            problems.append(f"{where}: expected {columns} cells with the original six populated")
            continue
        identity, _, finding, severity, disposition, reason, *schedule = row
        if identity in seen:
            problems.append(f"{where}: duplicate finding id {identity!r}")
        seen.add(identity)
        if disposition not in DISPOSITIONS:
            problems.append(f"{where}: invalid disposition {disposition!r}")
        if open_rows is not None and disposition in OPEN:
            open_rows[disposition, age_bucket(path, today)] += 1
        no_findings = finding.casefold() == "no findings"
        level = SEVERITIES.get(re.sub(r"[‐‑‒–—−]", "-", severity.strip("*_").casefold()))
        if level is None and not (no_findings and severity == "—" and disposition == "fixed"):
            problems.append(f"{where}: {identity}: unknown severity {severity!r}; use low, medium, high or critical")
        if disposition == "deferred":
            if level in {"high", "critical"}:
                problems.append(f"{where}: {identity}: {severity} findings require disposition to-JPH (owner JPH) to stay open")
            else:
                owner, review_date = schedule or ("", "")
                due, schedule_problems = deferred_schedule(where, identity, owner, review_date, today)
                problems.extend(schedule_problems)
                if level and due is not None and due < today and overdue is not None:
                    review = OverdueReview(path, number, identity, owner, due)
                    overdue.append(review)
                    problems.append(review.diagnostic())
        labels = LINK_LABEL.sub(r"\1", reason)
        prose = " ".join(re.findall(r"\w+", labels.lower()))
        if (not prose or prose in PLACEHOLDERS or PLACEHOLDER_PREFIX.search(labels)
                or (disposition == "rejected" and BRAND_ONLY.fullmatch(prose))):
            problems.append(f"{where}: supply evidence or a specific reason for the disposition")
        if no_findings:
            packet = re.fullmatch(r"packet:\s*(.+)", reason, re.IGNORECASE)
            if not packet or not (name := re.sub(r"[\W_]+", " ", packet[1]).strip().lower()) or name in PLACEHOLDERS:
                problems.append(f"{where}: a no-findings row must name the review packet (Packet: PATH)")
    if not found:
        problems.append(f"{path}: ledger table header missing")
    elif not seen:
        problems.append(f"{path}: ledger has no review rows")
    return problems


def summary_ledgers(repo, config):
    directory = repo_file(repo, config["ledger_dir"])
    if not directory.is_dir():
        raise ValueError(f"ledger directory does not exist: {directory}")
    ledgers, scan_errors = set(), []
    for path in directory.rglob("*"):
        if path.suffix.lower() != ".md":
            continue
        try:
            if path.is_file() and path.resolve().is_relative_to(directory) and is_ledger(path):
                ledgers.add(path.resolve())
        except (OSError, UnicodeError) as exc:
            scan_errors.append(f"{path}: {exc}")
    return ledgers, scan_errors


def report_ledgers(ledgers, today, *, summary=False, overdue=None, scan_errors=()):
    open_rows = Counter() if summary else None
    overdue = [] if summary and overdue is None else overdue
    problems = []
    errors = list(scan_errors)
    for file in sorted(ledgers):
        try:
            problems.extend(check_ledger(file, today=today, open_rows=open_rows, overdue=overdue))
        except (OSError, UnicodeError) as exc:
            errors.append(f"{file}: {exc}")
    if open_rows is not None:
        print(f"Open visual-review findings as of {today} ({len(ledgers)} ledgers)")
        for disposition in OPEN:
            counts = [open_rows[disposition, age] for age in AGES]
            ages = ", ".join(f"{age}: {count}" for age, count in zip(AGES, counts, strict=True))
            print(f"  {disposition}: {sum(counts)} ({ages})")
    for problem in problems:
        print(problem)
    for error in errors:
        print(error, file=sys.stderr)
    return 2 if errors else int(bool(problems))


def run(args):
    config = load_config(args.config)
    ledgers = {path.resolve() for path in args.ledger}
    problems = []
    scan_errors = []
    if args.base:
        directory = repo_file(args.repo, config["ledger_dir"])
        changed = git_changes(args.repo, args.base)
        ui = any(matches(path, glob) for path in changed for glob in config.get("ui_globs", []))
        present = {args.repo / path for path in changed if path.lower().endswith(".md")
                   and (args.repo / path).resolve().is_relative_to(directory) and (args.repo / path).is_file()}
        if ui and not present:
            problems.append("UI changes require a changed Markdown ledger in " + str(directory))
        # The directory may also hold design prose. A changed ledger is recognised by its header.
        actual = {path.resolve() for path in present if is_ledger(path)}
        if ui and present and not actual:
            problems.append("Changed Markdown files do not contain a visual-review ledger")
        ledgers.update(actual)
    if args.summary and not args.ledger:
        discovered, scan_errors = summary_ledgers(args.repo, config)
        ledgers.update(discovered)
    if not (args.base or args.ledger or args.summary):
        raise ValueError("provide a ledger path, --base or --summary")
    result = report_ledgers(ledgers, date.today(), summary=args.summary, scan_errors=scan_errors)
    for problem in problems:
        print(problem)
    return result or int(bool(problems))


def main(argv=None):
    ap = parser(__doc__)
    ap.add_argument("ledger", type=Path, nargs="*")
    ap.add_argument("--base", help="Git comparison ref")
    ap.add_argument("--summary", action="store_true", help="check overdue reviews and report open counts; scan ledger_dir if no paths are given")
    ap.add_argument("--repo", type=Path, default=Path.cwd())
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
