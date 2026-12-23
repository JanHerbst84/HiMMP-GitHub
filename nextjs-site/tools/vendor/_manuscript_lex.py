"""Conservative Markdown masks shared by advisory manuscript diagnostics.

Offsets and physical line breaks are preserved. This is not a Markdown AST;
malformed quotation marks and lazy blockquote continuation can be ambiguous.
"""
from __future__ import annotations

import re


def blank(text: str) -> str:
    return re.sub(r"[^\n]", " ", text)


def mask(text: str, spans: list[tuple[int, int]]) -> str:
    chars = list(text)
    for a, b in spans:
        chars[a:b] = blank(text[a:b])
    return "".join(chars)


def markup_plain(text: str, *, keep_reprint_years: bool = False) -> str:
    text = re.sub(r"\{[^{}]*\}", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    if keep_reprint_years:
        return re.sub(r"\[\d{4}\]|[*_`\[\]]", lambda m: m[0] if len(m[0]) > 1 else "", text).strip()
    return re.sub(r"[*_`\[\]]", "", text).strip()


def excluded(
    text: str, *, include_inline: bool = True, exclude_headings: bool = True,
) -> list[tuple[int, int]]:
    """Non-prose spans, including references, headings, code and destinations."""
    from figure_table_registry import _mask_front_matter_lists
    contents = _mask_front_matter_lists(text, preserve_offsets=True)
    spans = [(m.start(), m.end()) for m in re.finditer(r"[^\n]+", text)
             if m[0].strip() and not contents[m.start():m.end()].strip()
             and not re.match(r" {0,3}#{1,6}\s", m[0])]
    fence = None
    references = False
    yaml = text.startswith("---\n")
    offset = 0
    lines = text.splitlines(keepends=True)
    for n, line in enumerate(lines):
        heading = re.match(r" {0,3}(#{1,6})\s+(.*)", line)
        title = markup_plain(heading[2] if heading else line)
        setext = (not heading and n + 1 < len(lines)
                  and re.fullmatch(r" {0,3}(?:={3,}|-{3,})\s*", lines[n + 1]))
        if fence is None and (heading or setext) and re.fullmatch(
            r"(?:\d+[.\s]*)?(?:References|Bibliography|Works Cited|Notes and References)", title, re.I
        ):
            references = True
        fm = re.match(r" {0,3}(`{3,}|~{3,})", line)
        in_fence = fence is not None
        if fm:
            if fence is None:
                fence = fm[1]
            elif fm[1][0] == fence[0] and len(fm[1]) >= len(fence) and not line[fm.end():].strip():
                fence = None
        yaml_line = yaml
        if yaml and n > 0 and line.strip() in ("---", "..."):
            yaml = False
        if references or (exclude_headings and heading) or in_fence or fm or yaml_line or re.match(r"^(?: {4}|\t)", line):
            spans.append((offset, offset + len(line)))
        offset += len(line)
    comments = [(m.start(), m.end()) for m in re.finditer(r"<!--[\s\S]*?-->", text)]
    spans.extend(comments)
    view = mask(text, spans)
    if include_inline:
        spans.extend(inline_spans(view))
    for m in re.finditer(r"(?m)^([^\n]+)\n {0,3}(?:={3,}|-{3,})\s*$", view):
        spans.append((m.start(), m.end()))
    return spans


def inline_spans(view: str) -> list[tuple[int, int]]:
    """Locate inline code, images, link destinations and URLs in visible text."""
    return [m.span() for pattern in (
        r"(`+)(?!`)[^`]*?\1(?!`)",
        r"!\[(?:\\.|[^\]])*\]\([^\n]*?\)(?:\{[^}\n]*\})?",
        r"(?<=\])\([^\n)]*\)|https?://[^\s<>]+",
    ) for m in re.finditer(pattern, view)]


_FENCE_OPEN = re.compile(r" {0,3}(`{3,}|~{3,})")


def comment_and_fence_spans(text: str) -> list[tuple[int, int]]:
    """Sorted, non-overlapping spans of HTML comments and fenced code blocks.

    One pass in document order resolves overlap: a fence marker inside an open
    comment is comment text, and ``<!--`` inside an open fence is code. A fence
    opens only at a line start outside a comment and closes on a line holding
    only a marker of the same character that is at least as long. An unclosed
    comment or fence extends to the end of the document. Markdown structure
    (headings, reference lists) is recognised only outside these spans.
    """
    spans: list[tuple[int, int]] = []
    state: str | None = None
    fence = ""
    start = offset = 0
    for line in text.splitlines(keepends=True):
        end = offset + len(line)
        fm = _FENCE_OPEN.match(line)
        if state == "fence":
            if fm and fm[1][0] == fence[0] and len(fm[1]) >= len(fence) and not line[fm.end():].strip():
                spans.append((start, end))
                state = None
            offset = end
            continue
        if state is None and fm and not (fm[1][0] == "`" and "`" in line[fm.end():]):
            state, fence, start = "fence", fm[1], offset
            offset = end
            continue
        i = offset
        while True:
            if state == "comment":
                j = text.find("-->", i, end)
                if j < 0:
                    break
                spans.append((start, j + 3))
                state, i = None, j + 3
            else:
                j = text.find("<!--", i, end)
                if j < 0:
                    break
                state, start, i = "comment", j, j + 4
        offset = end
    if state is not None:
        spans.append((start, len(text)))
    return spans


def quotes(text: str) -> list[tuple[int, int]]:
    """Nested balanced inline quotations and blockquote paragraphs."""
    spans = []
    for m in re.finditer(r"(?m)^ {0,3}>[^\n]*(?:\n(?!\s*\n)[^\n]+)*", text):
        # An attribution following closing punctuation is outside the quoted
        # wording, even when Markdown places it on the same > line. Share this
        # distinction with currency/translation and rolling citation diagnostics.
        tail = re.search(r"[.!?][\s>]+(\((?:[^()\n]*\b\d{4}[a-z]?\s*[,;:]\s*|pp?\.\s*)\d+(?:\s*[–—-]\s*\d+)?[^()\n]*\))[.!?]?\s*$", m[0])
        spans.append((m.start(), m.start() + tail.start(1) if tail else m.end()))
    for left, right in [('“', '”'), ('‘', '’'), ('"', '"'), ("'", "'")]:
        a = rf"(?<![\w\\]){re.escape(left)}"
        b = rf"{re.escape(right)}(?!\w)" if left in ("'", "‘") else re.escape(right)
        spans.extend((m.start(), m.end()) for m in re.finditer(
            a + r"(?:(?!\n[ \t]*\n)[\s\S])*?" + b, text))
    return sorted(set(spans))


def paragraphs(text: str) -> list[tuple[int, int]]:
    return [(m.start(), m.end()) for m in re.finditer(r"\S[^\n]*(?:\n(?!\s*\n)[^\n]+)*", text)]


_ABBREV_END = re.compile(
    r"(?:\b(?:e\.g|i\.e|cf|pp?|vol|nos?|op|c|ca|approx|esp|Jr|Sr|trans|ed|eds|repr|viz|al|etc|vs|ch|fig|Dr|Mr|Ms|St)\.|\b[A-Z]\.)$",
    re.I)
# Longest spelling in _ABBREV_END, including its period.
_MAX_ABBREV_LENGTH = len("approx.")
_SENTENCE_END = re.compile("[.!?][)\\]’”'\"]*\\s+")


def sentence_spans(view: str) -> list[tuple[int, int]]:
    """Sentence (start, end) offsets within paragraphs of an offset-preserving view.

    Conservative: does not split after common abbreviations or initials.
    """
    spans: list[tuple[int, int]] = []
    for para in re.finditer(r"[^\n](?:[^\n]|\n(?![ \t]*\n))*", view):
        text = para.group()
        if not text.strip():
            continue
        pos = 0
        for m in _SENTENCE_END.finditer(text):
            punctuation_end = m.start() + 1
            if _ABBREV_END.search(text, max(0, punctuation_end - _MAX_ABBREV_LENGTH), punctuation_end):
                continue
            if text[pos:m.end()].strip():
                spans.append((para.start() + pos, para.start() + m.end()))
            pos = m.end()
        if text[pos:].strip():
            spans.append((para.start() + pos, para.end()))
    return spans
