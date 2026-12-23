#!/usr/bin/env python3
"""Check reusable web/app copy rules without making accessibility claims.

The checker accepts plain text or structured JSON/JSONL records with
``source``, ``line``, ``kind`` and ``text`` fields. Exact em-dash and en-dash
characters are blocking findings. Generic link labels can be blocked when the
caller opts in and supplies link-kind records. Adjacent I openings and runs of
four or more identical opening words are blocking. Three identical openings,
sentence length, directional cues and unexplained abbreviations are advisory.

Exit codes: 0 = no blocking findings (advisories may remain), 1 = blocking
findings, 2 = invalid/incomplete input or tool error. Pure Python stdlib.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import asdict, dataclass
from itertools import groupby
from pathlib import Path
from typing import Any, Iterable

from _manuscript_lex import mask, paragraphs, quotes, sentence_spans


EXIT_CLEAR = 0
EXIT_BLOCKING = 1
EXIT_INVALID = 2

# Public policy contract. The invariant suite verifies that both characters
# remain blocking and aligned with style-guide/app-copy/anti-ai-app-copy.md.
BANNED_DASHES = {
    "\u2014": ("APP-DASH-001", "em dash character (U+2014)"),
    "\u2013": ("APP-DASH-002", "en dash character (U+2013)"),
}

GENERIC_LINK_NAMES = frozenset(
    {
        "click here",
        "find out more",
        "learn more",
        "read more",
    }
)
LINK_KINDS = frozenset({"anchor", "link", "link label", "link name", "link text"})

DEFAULT_KNOWN_ABBREVIATIONS = frozenset(
    {
        "CSS",
        "CANCEL",
        "CLOSE",
        "CSV",
        "DAW",
        "DONE",
        "FAQ",
        "FLAC",
        "GB",
        "HTML",
        "ID",
        "JSON",
        "KB",
        "MB",
        "MP3",
        "NEXT",
        "OK",
        "OPEN",
        "PDF",
        "TB",
        "BACK",
        "FREE",
        "SAVE",
        "START",
        "STOP",
        "UI",
        "UK",
        "URL",
        "US",
        "UX",
        "WAV",
        "API",
    }
)

_WORD_RE = re.compile(r"\b[\w]+(?:['\u2019-][\w]+)*\b", re.UNICODE)
_SENTENCE_RE = re.compile(r"[^.!?\n]+(?:[.!?]+(?:[\"'\u2019\u201d)\]]+)?|(?=\n)|$)")
_QUOTED_SENTENCE_END = re.compile(r"[.!?]+[’”'\"]+$")
OPENING_RULES = {
    "first_person": ("APP-OPEN-001", "BLOCK"),
    "same_word_review": ("APP-OPEN-002", "ADVISORY"),
    "same_word_block": ("APP-OPEN-003", "BLOCK"),
}
_DIRECTIONAL_RE = re.compile(
    r"\b(?:above|below|left-hand|right-hand|on the left|on the right|"
    r"at the top|at the bottom)\b",
    re.IGNORECASE,
)
_ABBREVIATION_RE = re.compile(r"\b[^\W_][\w]{1,7}\b", re.UNICODE)
_LONG_FORM_FIRST_RE = re.compile(
    r"\b((?:[A-Za-z][A-Za-z0-9'\u2019-]*\s+){1,11}"
    r"[A-Za-z][A-Za-z0-9'\u2019-]*)\s*\(([A-Z][A-Z0-9]{1,7})\)"
)
_ABBREVIATION_FIRST_RE = re.compile(
    r"\b([A-Z][A-Z0-9]{1,7})\s*\(([^)\n]{5,100})\)"
)
_INITIALISM_STOPWORDS = frozenset(
    {"a", "an", "and", "for", "in", "of", "on", "relative", "the", "to"}
)
_ALL_CAPS_UI_KINDS = frozenset(
    {"button", "button label", "heading", "label", "link label", "link name", "title"}
)


class InputError(ValueError):
    """Input could not be read as a complete checker request."""


@dataclass(frozen=True)
class CopyRecord:
    source: str
    line: int
    kind: str
    text: str


@dataclass(frozen=True)
class Finding:
    rule_id: str
    severity: str
    source: str
    line: int
    column: int
    kind: str
    message: str
    excerpt: str


def _normalise_kind(kind: str) -> str:
    return " ".join(
        kind.strip().lower().replace("_", "-").replace("-", " ").split()
    )


def _normalise_label(text: str) -> str:
    return " ".join(
        text.strip().casefold().strip(".!?:;,()[]{}\"'\u2019\u201d").split()
    )


def _location(record: CopyRecord, offset: int) -> tuple[int, int]:
    line_offset = record.text.count("\n", 0, offset)
    last_newline = record.text.rfind("\n", 0, offset)
    column = offset + 1 if last_newline < 0 else offset - last_newline
    return record.line + line_offset, column


def _excerpt(text: str, start: int, end: int, radius: int = 35) -> str:
    before = text[max(0, start - radius):start]
    matched = text[start:end]
    after = text[end:min(len(text), end + radius)]
    return " ".join((before + matched + after).split())


def _validate_record(value: Any, context: str) -> CopyRecord:
    if not isinstance(value, dict):
        raise InputError(f"{context}: record must be a JSON object")
    missing = [
        name for name in ("source", "line", "kind", "text") if name not in value
    ]
    if missing:
        raise InputError(f"{context}: record missing required field(s): {', '.join(missing)}")
    source = value["source"]
    line = value["line"]
    kind = value["kind"]
    text = value["text"]
    if not isinstance(source, str) or not source.strip():
        raise InputError(f"{context}: source must be a non-empty string")
    if isinstance(line, bool) or not isinstance(line, int) or line < 1:
        raise InputError(f"{context}: line must be an integer greater than zero")
    if not isinstance(kind, str) or not kind.strip():
        raise InputError(f"{context}: kind must be a non-empty string")
    if not isinstance(text, str):
        raise InputError(f"{context}: text must be a string")
    for field_name, field_value in (("source", source), ("kind", kind), ("text", text)):
        if any(0xD800 <= ord(character) <= 0xDFFF for character in field_value):
            raise InputError(
                f"{context}: {field_name} must contain Unicode scalar values, not lone surrogates"
            )
    return CopyRecord(source=source, line=line, kind=kind, text=text)


def parse_json_records(payload: str, source: str = "<json>") -> list[CopyRecord]:
    try:
        value = json.loads(payload)
    except json.JSONDecodeError as exc:
        raise InputError(
            f"{source}: invalid JSON at line {exc.lineno}, column {exc.colno}: {exc.msg}"
        ) from exc
    except (ValueError, RecursionError) as exc:
        raise InputError(f"{source}: invalid JSON: {exc}") from exc
    if isinstance(value, dict) and "records" in value:
        value = value["records"]
    raw_records = value if isinstance(value, list) else [value]
    records = [
        _validate_record(record, f"{source}: record {index}")
        for index, record in enumerate(raw_records, 1)
    ]
    return _require_content(records, source)


def parse_jsonl_records(payload: str, source: str = "<jsonl>") -> list[CopyRecord]:
    records: list[CopyRecord] = []
    for input_line, raw_line in enumerate(payload.splitlines(), 1):
        if not raw_line.strip():
            continue
        try:
            value = json.loads(raw_line)
        except json.JSONDecodeError as exc:
            raise InputError(
                f"{source}:{input_line}: invalid JSON: {exc.msg}"
            ) from exc
        except (ValueError, RecursionError) as exc:
            raise InputError(f"{source}:{input_line}: invalid JSON: {exc}") from exc
        records.append(_validate_record(value, f"{source}:{input_line}"))
    return _require_content(records, source)


def _require_content(records: list[CopyRecord], source: str) -> list[CopyRecord]:
    if not records:
        raise InputError(f"{source}: input contains no records")
    if not any(record.text.strip() for record in records):
        raise InputError(f"{source}: input contains no copy to check")
    return records


def load_records(
    input_name: str,
    *,
    input_format: str,
    literal_text: str | None,
    text_source: str | None,
    text_line: int,
    text_kind: str,
) -> list[CopyRecord]:
    if literal_text is not None:
        if input_name != "-":
            raise InputError("--text cannot be combined with an input path")
        if input_format not in {"auto", "text"}:
            raise InputError("--text requires --format text or --format auto")
        source = text_source or "<argument>"
        return _require_content([
            _validate_record(
                {"source": source, "line": text_line, "kind": text_kind, "text": literal_text},
                source,
            )
        ], source)

    if input_name == "-":
        source = text_source or "<stdin>"
        try:
            payload = sys.stdin.read()
        except OSError as exc:
            raise InputError(f"{source}: cannot read input: {exc}") from exc
        resolved_format = "text" if input_format == "auto" else input_format
    else:
        path = Path(input_name)
        source = str(path)
        try:
            payload = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError) as exc:
            raise InputError(f"{source}: cannot read UTF-8 input: {exc}") from exc
        if input_format == "auto":
            suffix = path.suffix.lower()
            if suffix == ".jsonl":
                resolved_format = "jsonl"
            elif suffix == ".json":
                resolved_format = "json"
            else:
                resolved_format = "text"
        else:
            resolved_format = input_format

    if resolved_format == "json":
        return parse_json_records(payload, source)
    if resolved_format == "jsonl":
        return parse_jsonl_records(payload, source)
    record_source = text_source or source
    return _require_content([
        _validate_record(
            {"source": record_source, "line": text_line, "kind": text_kind, "text": payload},
            record_source,
        )
    ], record_source)


def _explained_abbreviations(records: Iterable[CopyRecord]) -> dict[str, set[str]]:
    explained: dict[str, set[str]] = {}
    for record in records:
        bucket = explained.setdefault(record.source, set())
        for match in _LONG_FORM_FIRST_RE.finditer(record.text):
            if _long_form_matches(match.group(1), match.group(2)):
                bucket.add(match.group(2))
        for match in _ABBREVIATION_FIRST_RE.finditer(record.text):
            if _long_form_matches(match.group(2), match.group(1)):
                bucket.add(match.group(1))
    return explained


def _long_form_matches(long_form: str, abbreviation: str) -> bool:
    """Return whether a nearby phrase plausibly expands an initialism."""
    words = _WORD_RE.findall(long_form)
    significant = [word for word in words if word.casefold() not in _INITIALISM_STOPWORDS]
    pieces = []
    for word in significant:
        capitals = "".join(character for character in word if character.isupper())
        pieces.append(capitals if len(capitals) > 1 else word[0].upper())
    return any("".join(pieces[start:]) == abbreviation for start in range(len(pieces)))


def _opening_findings(record: CopyRecord) -> Iterable[Finding]:
    for start, end in paragraphs(record.text):
        paragraph = record.text[start:end]
        protected = []
        for left, right in quotes(paragraph):
            # Keep the sentence boundary at the end of a quotation. Internal
            # punctuation belongs to the quotation and cannot start a run.
            ending = _QUOTED_SENTENCE_END.search(paragraph, left, right)
            protected.append((left, ending.start() if ending else right))
        view = mask(paragraph, protected)
        openers = []
        for left, right in sentence_spans(view):
            word = _WORD_RE.search(paragraph, left, right)
            if word and word[0][0].isalpha() and not view[word.start()].isspace():
                openers.append((word[0].casefold(), start + word.start()))
            else:
                openers.append(("", start + left))

        for word, run in groupby(openers, key=lambda opener: opener[0]):
            offsets = [offset for _, offset in run]
            count = len(offsets)
            rules = []
            if word == "i" and count >= 2:
                rules.append(("first_person", 2, "I"))
            if word and count >= 3:
                rule = "same_word_review" if count == 3 else "same_word_block"
                spelling = _WORD_RE.match(record.text, offsets[0])[0]
                rules.append((rule, count, spelling))
            for rule, run_length, spelling in rules:
                offset = offsets[run_length - 1]
                line, column = _location(record, offset)
                rule_id, severity = OPENING_RULES[rule]
                yield Finding(
                    rule_id=rule_id,
                    severity=severity,
                    source=record.source,
                    line=line,
                    column=column,
                    kind=record.kind,
                    message=f'{run_length} consecutive sentences begin with "{spelling}". Vary their openings.',
                    excerpt=_excerpt(record.text, offset, _WORD_RE.match(record.text, offset).end()),
                )


def check_records(
    records: Iterable[CopyRecord],
    *,
    check_link_names: bool = False,
    long_sentence_words: int = 30,
    known_abbreviations: Iterable[str] = (),
) -> list[Finding]:
    if long_sentence_words < 1:
        raise ValueError("long_sentence_words must be greater than zero")
    record_list = list(records)
    explained = _explained_abbreviations(record_list)
    known = DEFAULT_KNOWN_ABBREVIATIONS | {
        item.strip().upper() for item in known_abbreviations if item.strip()
    }
    reported_abbreviations: dict[str, set[str]] = {}
    findings: list[Finding] = []

    for record in record_list:
        for character, (rule_id, name) in BANNED_DASHES.items():
            for match in re.finditer(re.escape(character), record.text):
                line, column = _location(record, match.start())
                findings.append(
                    Finding(
                        rule_id=rule_id,
                        severity="BLOCK",
                        source=record.source,
                        line=line,
                        column=column,
                        kind=record.kind,
                        message=f"Replace the {name}; it is banned in all public web/app copy.",
                        excerpt=_excerpt(record.text, match.start(), match.end()),
                    )
                )

        if (
            check_link_names
            and _normalise_kind(record.kind) in LINK_KINDS
            and _normalise_label(record.text) in GENERIC_LINK_NAMES
        ):
            findings.append(
                Finding(
                    rule_id="APP-LINK-001",
                    severity="BLOCK",
                    source=record.source,
                    line=record.line,
                    column=1,
                    kind=record.kind,
                    message=(
                        "Replace the generic link name with text that identifies "
                        "its destination or action."
                    ),
                    excerpt=" ".join(record.text.split()),
                )
            )

        findings.extend(_opening_findings(record))

        for match in _SENTENCE_RE.finditer(record.text):
            raw_sentence = match.group(0)
            leading_space = len(raw_sentence) - len(raw_sentence.lstrip())
            sentence_start = match.start() + leading_space
            sentence = raw_sentence.strip()
            word_count = len(_WORD_RE.findall(sentence))
            if word_count > long_sentence_words:
                line, column = _location(record, sentence_start)
                findings.append(
                    Finding(
                        rule_id="APP-A11Y-001",
                        severity="ADVISORY",
                        source=record.source,
                        line=line,
                        column=column,
                        kind=record.kind,
                        message=(
                            f"Sentence has {word_count} words (review threshold "
                            f"{long_sentence_words}); check whether its structure "
                            "is easy to follow."
                        ),
                        excerpt=_excerpt(record.text, sentence_start, match.end()),
                    )
                )

        for match in _DIRECTIONAL_RE.finditer(record.text):
            line, column = _location(record, match.start())
            findings.append(
                Finding(
                    rule_id="APP-A11Y-002",
                    severity="ADVISORY",
                    source=record.source,
                    line=line,
                    column=column,
                    kind=record.kind,
                    message=(
                        "Directional cue may depend on visual layout; check that "
                        "the target is also named."
                    ),
                    excerpt=_excerpt(record.text, match.start(), match.end()),
                )
            )

        source_reported = reported_abbreviations.setdefault(record.source, set())
        source_explained = explained.get(record.source, set())
        for match in _ABBREVIATION_RE.finditer(record.text):
            abbreviation = match.group(0)
            if (
                not abbreviation.isascii()
                or not abbreviation.isupper()
                or not any(character.isalpha() for character in abbreviation)
            ):
                continue
            if (
                record.text.strip() == abbreviation
                and _normalise_kind(record.kind) in _ALL_CAPS_UI_KINDS
            ):
                continue
            if (
                abbreviation in known
                or abbreviation in source_explained
                or abbreviation in source_reported
            ):
                continue
            source_reported.add(abbreviation)
            line, column = _location(record, match.start())
            findings.append(
                Finding(
                    rule_id="APP-A11Y-003",
                    severity="ADVISORY",
                    source=record.source,
                    line=line,
                    column=column,
                    kind=record.kind,
                    message=(
                        f"Abbreviation {abbreviation} is not expanded in this source; "
                        "check whether the intended audience will understand it."
                    ),
                    excerpt=_excerpt(record.text, match.start(), match.end()),
                )
            )

    severity_order = {"BLOCK": 0, "ADVISORY": 1}
    return sorted(
        findings,
        key=lambda finding: (
            finding.source,
            finding.line,
            finding.column,
            severity_order[finding.severity],
            finding.rule_id,
        ),
    )


def _render_human(findings: list[Finding], record_count: int) -> str:
    lines: list[str] = []
    for finding in findings:
        lines.append(
            f"{finding.severity} {finding.rule_id} "
            f"{finding.source}:{finding.line}:{finding.column} "
            f"[{finding.kind}] {finding.message}"
        )
        if finding.excerpt:
            lines.append(f"  {finding.excerpt}")
    blocking = sum(finding.severity == "BLOCK" for finding in findings)
    advisory = sum(finding.severity == "ADVISORY" for finding in findings)
    if not findings:
        lines.append("CLEAR: no blocking or advisory findings.")
    lines.append(f"SUMMARY records={record_count} blocking={blocking} advisory={advisory}")
    lines.append(
        "NOTE: advisory heuristics require human review. This copy-only check and "
        "its findings do not establish accessibility, comprehension or WCAG conformance."
    )
    return "\n".join(lines) + "\n"


def _render_json(findings: list[Finding], record_count: int) -> str:
    blocking = sum(finding.severity == "BLOCK" for finding in findings)
    advisory = sum(finding.severity == "ADVISORY" for finding in findings)
    payload = {
        "schema_version": 1,
        "status": "blocking" if blocking else "clear",
        "record_count": record_count,
        "blocking_count": blocking,
        "advisory_count": advisory,
        "scope_note": (
            "Advisory heuristics require human review and do not establish "
            "accessibility, comprehension or WCAG conformance."
        ),
        "findings": [asdict(finding) for finding in findings],
    }
    return json.dumps(payload, ensure_ascii=False, sort_keys=True) + "\n"


def _write_stream(text: str, stream: Any) -> None:
    """Write without leaving a failed buffered flush for interpreter shutdown."""
    try:
        descriptor = stream.fileno()
    except (AttributeError, OSError, ValueError):
        stream.write(text)
        return
    payload = text.encode("utf-8")
    view = memoryview(payload)
    while view:
        written = os.write(descriptor, view)
        if written <= 0:
            raise OSError("output write returned no progress")
        view = view[written:]


def _report_output_failure() -> None:
    try:
        _write_stream("app_copy_check: output could not be encoded or written\n", sys.stderr)
    except (OSError, UnicodeError, ValueError):
        pass


class StableArgumentParser(argparse.ArgumentParser):
    """Keep argparse output and JSON-mode errors on the stable writer path."""

    json_errors = False

    def _print_message(self, message: str, file: Any | None = None) -> None:
        if not message:
            return
        _write_stream(message, file or sys.stderr)

    def error(self, message: str) -> None:
        try:
            if self.json_errors:
                payload = json.dumps(
                    {"schema_version": 1, "status": "invalid", "error": message}
                ) + "\n"
                _write_stream(payload, sys.stdout)
            else:
                _write_stream(self.format_usage(), sys.stderr)
                _write_stream(f"{self.prog}: error: {message}\n", sys.stderr)
        except (OSError, UnicodeError, ValueError):
            _report_output_failure()
        raise SystemExit(EXIT_INVALID)


def build_parser() -> StableArgumentParser:
    parser = StableArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "input",
        nargs="?",
        default="-",
        help="UTF-8 text/JSON/JSONL path, or - for stdin (default: -)",
    )
    parser.add_argument("--text", help="check literal text instead of a file or stdin")
    parser.add_argument(
        "--format",
        choices=("auto", "text", "json", "jsonl"),
        default="auto",
        help="input format; auto uses .json/.jsonl suffixes and otherwise text",
    )
    parser.add_argument("--source", help="source name for plain text input")
    parser.add_argument("--line", type=int, default=1, help="starting line for plain text")
    parser.add_argument("--kind", default="text", help="record kind for plain text")
    parser.add_argument(
        "--check-link-names",
        action="store_true",
        help="block the configured generic names in records whose kind identifies a link",
    )
    parser.add_argument(
        "--long-sentence-words",
        type=int,
        default=30,
        metavar="N",
        help="advisory review threshold (default: 30 words)",
    )
    parser.add_argument(
        "--known-abbreviation",
        action="append",
        default=[],
        metavar="TOKEN[,TOKEN...]",
        help="additional audience-known abbreviation; repeat or comma-separate",
    )
    parser.add_argument("--json-output", action="store_true", help="emit one JSON report")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    raw_args = list(argv) if argv is not None else sys.argv[1:]
    parser.json_errors = any(
        argument.startswith("--")
        and "--json-output".startswith(argument.split("=", 1)[0])
        for argument in raw_args
    )
    try:
        args = parser.parse_args(raw_args)
    except (OSError, UnicodeError, ValueError):
        _report_output_failure()
        return EXIT_INVALID
    if args.line < 1:
        parser.error("--line must be greater than zero")
    if args.long_sentence_words < 1:
        parser.error("--long-sentence-words must be greater than zero")
    known_abbreviations = [
        token
        for value in args.known_abbreviation
        for token in value.split(",")
        if token.strip()
    ]
    try:
        records = load_records(
            args.input,
            input_format=args.format,
            literal_text=args.text,
            text_source=args.source,
            text_line=args.line,
            text_kind=args.kind,
        )
        findings = check_records(
            records,
            check_link_names=args.check_link_names,
            long_sentence_words=args.long_sentence_words,
            known_abbreviations=known_abbreviations,
        )
    except (InputError, OSError, UnicodeError, RecursionError) as exc:
        try:
            if args.json_output:
                invalid_report = json.dumps(
                    {"schema_version": 1, "status": "invalid", "error": str(exc)}
                ) + "\n"
                _write_stream(invalid_report, sys.stdout)
            else:
                _write_stream(f"app_copy_check: invalid input: {exc}\n", sys.stderr)
        except (OSError, UnicodeError, ValueError):
            _report_output_failure()
        return EXIT_INVALID

    try:
        if args.json_output:
            report = _render_json(findings, len(records))
        else:
            report = _render_human(findings, len(records))
        _write_stream(report, sys.stdout)
    except (OSError, UnicodeError, ValueError):
        _report_output_failure()
        return EXIT_INVALID
    return EXIT_BLOCKING if any(finding.severity == "BLOCK" for finding in findings) else EXIT_CLEAR


if __name__ == "__main__":
    raise SystemExit(main())
