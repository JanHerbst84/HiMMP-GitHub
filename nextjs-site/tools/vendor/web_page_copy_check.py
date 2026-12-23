#!/usr/bin/env python3
"""Measure and check copy in the main content of built HTML pages."""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import posixpath
import re
import sys
import unicodedata
from collections.abc import Iterator
from dataclasses import asdict, dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from statistics import median
from urllib.parse import quote, unquote, urljoin, urlsplit

import app_copy_check


HEADINGS = {f"h{level}" for level in range(1, 7)}
LISTS = {"ul", "ol", "dl"}
BLOCKS = HEADINGS | LISTS | set(
    "address article aside blockquote caption dd details div dt fieldset figcaption figure "
    "footer form header hgroup hr li main nav p pre section summary table td th tr".split()
)
VOID = set("area base br col embed hr img input link meta param source track wbr".split())
INERT = {"script", "style", "noscript", "template"}
METADATA = {"head", "title", "base", "link", "meta"}
WORD = re.compile(r"\b\w+(?:['’\-]\w+)*\b")
WORD_IGNORABLES = str.maketrans("", "", "\u00ad\u200b\u200c\u200d\u2060\ufeff")
# A word character or a combining mark, which belongs to the letter before it.
TERM_WORD_CHAR = r"[\w\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]"
HTML_SUFFIXES = {".html", ".htm"}
INDEX_FILES = {"index.html", "index.htm"}
EXPORT_DIRECTORY_NAMES = {"dist", "out"}
PROJECT_ROOT_MARKERS = (".git", "package.json", "pyproject.toml")
PROJECT_ROOT_DIRECTORIES = ("node_modules", "src")
THRESHOLDS = {"opening_words", "paragraph_words", "heading_gap_words"}
LOCAL_ORIGIN = "https://web-page-copy.invalid"


@dataclass(eq=False)
class Element:
    tag: str
    attrs: dict[str, str]
    index: int
    hidden_ancestor: bool = False
    in_svg: bool = False
    children: list[Element | str] = field(default_factory=list)

    @property
    def locator(self) -> str:
        return f"<{self.tag}> element {self.index}"

    @property
    def hidden(self) -> bool:
        hidden = self.attrs.get("hidden")
        return (
            self.hidden_ancestor or (hidden is not None and hidden.lower() != "until-found")
            or self.attrs.get("aria-hidden", "").strip().lower() == "true"
        )


class PageParser(HTMLParser):
    """Keep source order and the elements needed by the copy checks."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.document = Element("document", {}, 0)
        self.stack = [self.document]
        self.index = 0

    def close_open(self, tags: set[str], within: set[str]) -> None:
        for index in range(len(self.stack) - 1, 0, -1):
            tag = self.stack[index].tag
            if tag in tags:
                del self.stack[index:]
                break
            if tag in within:
                break

    def start(self, tag: str, attrs: list[tuple[str, str | None]], closed: bool) -> None:
        if tag in BLOCKS:
            self.close_open({"p"}, INERT | {"button"})
        if tag == "li":
            self.close_open({"li"}, INERT | {"ul", "ol"})
        if tag in {"dt", "dd"}:
            self.close_open({"dt", "dd"}, INERT | {"dl"})
        if tag == "body":
            self.close_open({"head"}, set())
        self.index += 1
        attributes: dict[str, str] = {}
        for key, value in attrs:
            attributes.setdefault(key, value or "")
        parent = self.stack[-1]
        element = Element(tag, attributes, self.index, parent.hidden, parent.tag == "svg" or parent.in_svg)
        parent.children.append(element)
        if not closed and tag not in VOID:
            self.stack.append(element)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.start(tag, attrs, closed=False)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.start(tag, attrs, closed=True)

    def handle_endtag(self, tag: str) -> None:
        self.close_open({tag}, INERT)

    def handle_data(self, data: str) -> None:
        self.stack[-1].children.append(data)


def elements(root: Element, *, visible: bool = False) -> Iterator[Element]:
    """Walk the document in source order without descending into inert markup."""
    pending = [root]
    while pending:
        node = pending.pop()
        if node.tag in INERT or (visible and (node.hidden or node.tag in METADATA)):
            continue
        yield node
        pending.extend(child for child in reversed(node.children) if isinstance(child, Element))


def collapse(text: str) -> str:
    return " ".join(text.split())


@dataclass
class VisibleContent:
    """Project visible nodes onto text offsets so all metrics share the same text."""

    text: str
    spans: dict[Element, tuple[int, int]]
    runs: list[tuple[Element, str]]

    def at(self, node: Element) -> str:
        start, end = self.spans[node]
        return self.text[start:end]


def visible_content(roots: list[Element]) -> VisibleContent:
    parts: list[str] = []
    spans: dict[Element, tuple[int, int]] = {}
    runs: list[tuple[Element, str]] = []
    run_parts: list[str] = []
    offset = 0

    def flush(owner: Element) -> None:
        joined = collapse("".join(run_parts))
        if joined:
            runs.append((owner, joined))
        run_parts.clear()

    def add(text: str) -> None:
        nonlocal offset
        parts.append(text)
        offset += len(text)
        run_parts.append(text)

    for root in roots:
        # Nested mains are already covered by their enclosing main.
        if root in spans:
            continue
        pending: list[tuple[Element | str, Element, int | None]] = [(root, root, None)]
        while pending:
            node, owner, start = pending.pop()
            if isinstance(node, str):
                add(node)
                continue
            block = node.tag in BLOCKS and node is not root
            if start is not None:
                spans[node] = start, offset
                if block:
                    flush(node)
                    add("\n")
                continue
            if node.tag in INERT or node.hidden or node.tag in METADATA:
                continue
            if block:
                flush(owner)
                add("\n")
            pending.append((node, owner, offset))
            if node.tag == "br":
                add("\n")
            pending.extend((child, node if block else owner, None) for child in reversed(node.children))
        flush(root)
        add("\n")
    return VisibleContent("".join(parts), spans, runs)


def element_name(root: Element, ids: dict[str, Element], *, referenced: bool = False) -> str:
    """Compute a static name using markup and one traversal of label references."""
    include_hidden = referenced and root.hidden
    parts: list[str] = []
    text_parts = 0
    pending: list[tuple[Element | str, int | None]] = [(root, None)]

    def add(text: str) -> None:
        nonlocal text_parts
        parts.append(text)
        text_parts += bool(text.strip())

    while pending:
        node, before_children = pending.pop()
        if isinstance(node, str):
            add(node)
            continue
        if before_children is not None:
            if text_parts == before_children:
                add(" " + node.attrs.get("title", "") + " ")
            if node.tag in BLOCKS:
                add(" ")
            continue
        if node.tag in INERT or (node.hidden and not include_hidden):
            continue
        if node.tag in METADATA and not (node.tag == "title" and node.in_svg):
            continue
        label = ""
        if not referenced:
            refs = dict.fromkeys(node.attrs.get("aria-labelledby", "").split())
            label = collapse(" ".join(
                element_name(ids[ref], ids, referenced=True) for ref in refs if ref in ids
            ))
        label = label or collapse(node.attrs.get("aria-label", ""))
        if not label and (node.tag == "img" or (
            node.tag == "input" and node.attrs.get("type", "").lower() == "image"
        )):
            label = collapse(node.attrs.get("alt", ""))
        if label:
            add(f" {label} ")
            continue
        if node.tag in BLOCKS or node.tag == "br":
            add(" ")
        pending.append((node, text_parts))
        pending.extend((child, None) for child in reversed(node.children))
    return collapse("".join(parts))


IDENT = r"[a-zA-Z_\-][\w\-]*"
TERMS = re.compile(
    rf"(?P<kind>[.#])(?P<name>{IDENT})|"
    rf"\[\s*(?P<attr>{IDENT})(?:\s*(?P<op>\^?=)\s*"
    rf"""(?:"(?P<double>[^"]*)"|'(?P<single>[^']*)'|(?P<bare>[^\s\]'"=<>\x60]+)))?\s*\]"""
)


@dataclass(frozen=True)
class Selector:
    source: str
    tag: str
    terms: tuple[tuple[str, str, str], ...]

    def matches(self, element: Element) -> bool:
        if self.tag and self.tag != element.tag:
            return False
        for op, key, value in self.terms:
            current = element.attrs.get(key)
            if current is None:
                return False
            if op == "." and value not in current.split():
                return False
            if op in {"#", "="} and current != value:
                return False
            if op == "^=" and (not value or not current.startswith(value)):
                return False
        return True


def parse_selector(source: object) -> Selector:
    if not isinstance(source, str) or not source.strip():
        raise ValueError("selectors must be non-empty strings")
    source = source.strip()
    tag = re.match(IDENT, source)
    position = tag.end() if tag else 0
    terms = []
    while position < len(source):
        match = TERMS.match(source, position)
        if not match:
            raise ValueError(f"unsupported selector {source!r}")
        if match["kind"]:
            key = "id" if match["kind"] == "#" else "class"
            terms.append((match["kind"], key, match["name"]))
        else:
            value = match["double"] or match["single"] or match["bare"] or ""
            terms.append((match["op"] or "present", match["attr"].lower(), value))
        position = match.end()
    return Selector(source, tag[0].lower() if tag else "", tuple(terms))


@dataclass
class Config:
    thresholds: dict[str, int] = field(default_factory=dict)
    page_types: dict[str, tuple[Selector, ...]] = field(default_factory=dict)
    allowed_duplicate_link_labels: set[str] = field(default_factory=set)
    allowed_route_collisions: set[str] = field(default_factory=set)
    summary_selector: Selector | None = None
    app_copy_check: bool = False
    causal_review_terms: tuple[tuple[str, re.Pattern[str]], ...] = ()


def config_object(value: object, name: str, allowed: set[str] | None = None) -> dict:
    if not isinstance(value, dict):
        raise ValueError(f"{name} must be an object")
    if allowed is not None and (unknown := value.keys() - allowed):
        raise ValueError(f"unknown {name} key(s): {', '.join(sorted(unknown))}")
    return value


def read_config(path: Path) -> Config:
    def unique_keys(pairs: list[tuple[str, object]]) -> dict:
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate config key {key!r}")
            result[key] = value
        return result

    value = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_keys)
    data = config_object(value, "config", set(Config.__dataclass_fields__))
    caps = config_object(data.get("thresholds", {}), "thresholds", THRESHOLDS)
    for key, cap in caps.items():
        if type(cap) is not int or cap < 0:
            raise ValueError(f"threshold {key!r} must be a non-negative integer")
    page_types = {}
    for glob, selectors in config_object(data.get("page_types", {}), "page_types").items():
        if not glob.strip() or not isinstance(selectors, list):
            raise ValueError("page_types maps non-empty path globs to lists of required selectors")
        page_types[glob] = tuple(parse_selector(selector) for selector in selectors)
    labels = data.get("allowed_duplicate_link_labels", [])
    if not isinstance(labels, list) or not all(isinstance(label, str) and label.strip() for label in labels):
        raise ValueError("allowed_duplicate_link_labels must be a list of non-empty strings")
    routes = data.get("allowed_route_collisions", [])
    if not isinstance(routes, list) or not all(
        isinstance(route, str) and re.fullmatch(r"/(?!/)[^?#\s]*", route) for route in routes
    ):
        raise ValueError("allowed_route_collisions must be a list of site-root routes such as '/about'")
    pass_through = data.get("app_copy_check", False)
    if not isinstance(pass_through, bool):
        raise ValueError("app_copy_check must be true or false")
    summary = parse_selector(data["summary_selector"]) if "summary_selector" in data else None
    terms = data.get("causal_review_terms", [])
    if not isinstance(terms, list) or not all(
        isinstance(term, str) and re.search(r"\w", match_form(term)) for term in terms
    ):
        raise ValueError("causal_review_terms must be a list of strings that each contain a word")
    return Config(
        thresholds=caps,
        page_types=page_types,
        allowed_duplicate_link_labels={link_label(label) for label in labels},
        allowed_route_collisions={route_path(route).rstrip("/") or "/" for route in routes},
        summary_selector=summary,
        app_copy_check=pass_through,
        causal_review_terms=causal_terms(terms),
    )


def causal_terms(terms: list[str]) -> tuple[tuple[str, re.Pattern[str]], ...]:
    """Configured terms in order; a later spelling of the same term is dropped."""
    unique: dict[str, tuple[str, re.Pattern[str]]] = {}
    for term in terms:
        unique.setdefault(match_form(collapse(term)), (collapse(term), term_pattern(term)))
    return tuple(unique.values())


def match_form(text: str) -> str:
    """One Unicode policy for configured terms and page text: NFKC, word-count ignorables removed, casefold."""
    return unicodedata.normalize("NFKC", text.translate(WORD_IGNORABLES)).casefold()


def term_pattern(term: str) -> re.Pattern[str]:
    """Match a configured term in match_form text; a phrase matches across any whitespace.

    A word character at either end of the term must not touch another word character, so
    "cause" misses "because" and "causés". Punctuation at an end is matched literally and needs
    no boundary, so "(causes)" also matches inside "x(causes)". Hyphens and apostrophes separate
    words: "cause" matches in "cause-and-effect" and "cause's".
    """
    form = match_form(term)
    body = r"\s+".join(map(re.escape, form.split()))
    before = rf"(?<!{TERM_WORD_CHAR})" if re.match(r"\w", form) else ""
    after = rf"(?!{TERM_WORD_CHAR})" if re.search(r"\w$", form) else ""
    return re.compile(before + body + after)


def link_label(text: str) -> str:
    return collapse(text).casefold()


def path_matches(path: str, pattern: str) -> bool:
    parts = path.split("/")
    positions = {0}
    for component in pattern.split("/"):
        if not positions:
            return False
        if component == "**":
            positions = set(range(min(positions), len(parts) + 1))
        else:
            positions = {
                index + 1 for index in positions
                if index < len(parts) and fnmatch.fnmatchcase(parts[index], component)
            }
    return len(parts) in positions


@dataclass
class Page:
    path: str
    scopes: list[Element]
    title: str
    ids: dict[str, Element]
    named_anchors: set[str]
    canonical: str
    base: str

    @classmethod
    def read(cls, file: Path, root: Path) -> Page:
        parser = PageParser()
        parser.feed(file.read_text(encoding="utf-8-sig"))
        parser.close()
        document = parser.document
        nodes = list(elements(document))
        ids: dict[str, Element] = {}
        for node in nodes:
            if node.attrs.get("id"):
                ids.setdefault(node.attrs["id"], node)
        named_anchors = {node.attrs["name"] for node in nodes if node.tag == "a" and node.attrs.get("name")}

        title = next((node for node in nodes if node.tag == "title" and not node.in_svg), None)
        title_text = collapse("".join(child for child in title.children if isinstance(child, str))) if title else ""
        canonical = next((
            node.attrs["href"].strip() for node in nodes
            if node.tag == "link" and "canonical" in node.attrs.get("rel", "").lower().split()
            and node.attrs.get("href", "").strip()
        ), "")
        base = next((node.attrs["href"] for node in nodes if node.tag == "base" and "href" in node.attrs), "")
        mains = [node for node in elements(document, visible=True) if node.tag == "main"]
        body = next((node for node in nodes if node.tag == "body"), document)
        return cls(file.relative_to(root).as_posix(), mains or [body], title_text, ids, named_anchors, canonical, base)


def infer_root(files: list[Path]) -> Path:
    parent = Path(os.path.commonpath([path.parent for path in files]))
    for candidate in (parent, *parent.parents):
        if any((candidate / marker).exists() for marker in PROJECT_ROOT_MARKERS) or any(
            (candidate / name).is_dir() for name in PROJECT_ROOT_DIRECTORIES
        ):
            if candidate == parent:
                raise ValueError(f"cannot infer a site root within project directory {parent}; use --root")
            break
        marker = candidate / "index.html"
        # A conventional export directory can contain its own root marker.
        # Stop here even without an index to avoid picking a source index above it.
        if candidate.name in EXPORT_DIRECTORY_NAMES:
            return candidate if marker.is_file() else parent
        # Elsewhere, a lone index might belong to a nested route.
        if not (len(files) == 1 and marker == files[0]) and marker.is_file():
            return candidate
    return parent


def input_files(inputs: list[Path], explicit_root: Path | None) -> tuple[Path, list[Path]]:
    root = Path(os.path.abspath(explicit_root)) if explicit_root is not None else None
    if root is not None and not root.is_dir():
        raise ValueError(f"site root is not a directory: {root}")
    if len(inputs) == 1 and inputs[0].is_dir():
        directory = Path(os.path.abspath(inputs[0]))
        files = [
            path for path in directory.rglob("*")
            if path.suffix.lower() in HTML_SUFFIXES and path.is_file()
        ]
        if not files:
            raise ValueError(f"no HTML files in {directory}")
        root = root or directory
    else:
        for path in inputs:
            if path.suffix.lower() not in HTML_SUFFIXES or not path.is_file():
                raise ValueError(f"expected an HTML file: {path}")
        files = sorted({Path(os.path.abspath(path)) for path in inputs})
        root = root or infer_root(files)
    for file in files:
        if not file.is_relative_to(root):
            raise ValueError(f"HTML file is outside the site root {root}: {file}")
    return root, sorted(files)


def origin(url: str) -> str:
    try:
        parts = urlsplit(url)
        if parts.scheme not in {"http", "https"} or not parts.hostname:
            return ""
        host = parts.hostname
        if ":" in host:
            host = f"[{host}]"
        port = parts.port
        if port is not None and (parts.scheme, port) not in {("http", 80), ("https", 443)}:
            host = f"{host}:{port}"
        return f"{parts.scheme}://{host}"
    except ValueError:
        return ""


def route_path(path: str) -> str:
    path = "/".join(quote(unquote(part), safe="") for part in path.split("/"))
    normal = posixpath.normpath("/" + path.lstrip("/"))
    if path.endswith("/") and normal != "/":
        return normal + "/"
    return normal


class Site:
    """Resolve URLs against the supplied export and its declared site origin."""

    def __init__(self, pages: list[Page]) -> None:
        origins = {host for page in pages if (host := origin(page.canonical))}
        self.origin = origins.pop() if len(origins) == 1 else LOCAL_ORIGIN
        self.locations: dict[str, str] = {}
        self.routes = {route_path("/" + quote(page.path)): page for page in pages}
        self.collisions: dict[str, tuple[str, list[str]]] = {}
        aliases: dict[str, list[tuple[bool, bool, str]]] = {}
        pages_by_path = {page.path: page for page in pages}
        for page in pages:
            parent, _, name = page.path.rpartition("/")
            directory_index = name.lower() in INDEX_FILES
            stem = parent if directory_index else page.path.rsplit(".", 1)[0]
            alias = route_path("/" + quote(stem))
            htm = name.lower().endswith(".htm")
            aliases.setdefault(alias, []).append((not directory_index, htm, page.path))
            self.locations[page.path] = self.origin + route_path("/" + quote(page.path))
        for alias, claimants in aliases.items():
            flat_file, _, winner = min(claimants)
            directory_route = alias.rstrip("/") + "/"
            self.routes.setdefault(alias, pages_by_path[winner])
            self.routes.setdefault(directory_route, pages_by_path[winner])
            primary_route = alias if flat_file else directory_route
            if self.routes[primary_route].path == winner:
                self.locations[winner] = self.origin + primary_route
            if len(claimants) > 1:
                others = sorted(path for _, _, path in claimants if path != winner)
                # The root error document can coexist with the exported /404 route.
                if winner == "404/index.html" and "404.html" in others:
                    others.remove("404.html")
                if others:
                    self.collisions[winner] = alias, others

    def destination(self, page: Page, href: str) -> tuple[tuple[str, ...], bool]:
        """Return a comparison key and whether a local HTML fragment is broken."""
        try:
            location = self.locations[page.path]
            target_url = urljoin(urljoin(location, page.base), href)
            parts = urlsplit(target_url)
        except ValueError:
            return (href,), False
        target_origin = origin(target_url)
        if target_origin != self.origin:
            if target_origin:
                key = (target_origin, parts.path or "/", parts.query, unquote(parts.fragment))
            else:
                key = (target_url,)
            return key, False
        path = route_path(parts.path)
        local = self.routes.get(path)
        raw, separator, directive = parts.fragment.partition(":~:")
        decoded = unquote(raw)
        match = next((
            fragment for fragment in (raw, decoded)
            if local and (fragment in local.ids or fragment in local.named_anchors)
        ), None)
        top = not raw or decoded.lower() == "top"
        fragment_key = match if match is not None else ("" if top else decoded)
        key = (self.origin, local.path if local else path, parts.query, fragment_key + separator + unquote(directive))
        suffix = Path(path).suffix.lower()
        html_target = local is not None or path.endswith("/") or not suffix or suffix in HTML_SUFFIXES
        return key, html_target and not top and match is None


@dataclass(frozen=True)
class Finding:
    severity: str
    rule: str
    page: str
    locator: str
    message: str


def word_count(text: str) -> int:
    return sum(1 for _ in WORD.finditer(text.translate(WORD_IGNORABLES)))


def audit_page(page: Page, site: Site, config: Config) -> dict:
    findings: list[Finding] = []

    def report(severity: str, rule: str, node: Element, message: str) -> None:
        findings.append(Finding(severity, rule, page.path, node.locator, message))

    scope = page.scopes[0]
    if scope.tag != "main":
        report("review", "missing-main", scope, "No visible <main>. Checked the body content.")
    if len(page.scopes) > 1:
        report("review", "multiple-main", page.scopes[1], f"Checked all {len(page.scopes)} visible <main> elements.")
    collision = site.collisions.get(page.path)
    if collision and collision[0] not in config.allowed_route_collisions:
        route, others = collision
        report("review", "route-collision", scope, f"Route {route!r} uses {page.path}. Other claims: {', '.join(others)}.")
    content = visible_content(page.scopes)
    nodes = list(content.spans)
    nodes.sort(key=lambda node: node.index)
    headings = [node for node in nodes if node.tag in HEADINGS]
    outline = []
    gaps = []
    last_heading = scope
    end = 0
    for node in headings:
        start, after_heading = content.spans[node]
        text = collapse(content.at(node))
        name = element_name(node, page.ids)
        outline.append({"level": int(node.tag[1]), "text": text or name})
        if not name:
            report("block", "empty-heading", node, "Heading has no text or static name.")
        gaps.append((word_count(content.text[end:start]), last_heading))
        last_heading = node
        end = after_heading
    gaps.append((word_count(content.text[end:]), last_heading))

    first_heading = headings[0] if headings else None
    summary = next(
        (node for node in nodes if config.summary_selector.matches(node)), None,
    ) if config.summary_selector else None
    opening_boundary = summary or first_heading
    opening_end = content.spans[opening_boundary][0] if opening_boundary else len(content.text)
    opening_words = word_count(content.text[:opening_end])
    paragraphs = [(word_count(content.at(node)), node) for node in nodes if node.tag == "p"]
    counts = [count for count, _ in paragraphs]

    for metric, rule, measures in (
        ("opening_words", "long-opening", [(opening_words, opening_boundary or scope)]),
        ("paragraph_words", "long-paragraph", paragraphs),
        ("heading_gap_words", "long-heading-gap", gaps),
    ):
        limit = config.thresholds.get(metric)
        if limit is not None:
            for count, node in measures:
                if count > limit:
                    report("review", rule, node, f"{count} words exceeds project setting {metric}={limit}.")

    checked_fields = set()
    for pattern, selectors in config.page_types.items():
        if path_matches(page.path, pattern):
            for selector in selectors:
                if selector not in checked_fields and not any(selector.matches(node) for node in nodes):
                    report("review", "missing-required-field", scope, f"Missing required selector {selector.source!r} ({pattern}).")
                checked_fields.add(selector)

    labels: dict[str, set[tuple[str, ...]]] = {}
    for node in nodes:
        if node.tag != "a" or "href" not in node.attrs:
            continue
        text = collapse(content.at(node))
        name = element_name(node, page.ids)
        href = node.attrs["href"].strip()
        if not name:
            report("block", "empty-link-name", node, f"Link to {href!r} has no text or static name.")
        if app_copy_check._normalise_label(text) in app_copy_check.GENERIC_LINK_NAMES:
            report("review", "generic-link-name", node, f"Visible link text {text!r} is generic.")
        destination, broken_fragment = site.destination(page, href)
        if broken_fragment:
            report("block", "broken-fragment", node, f"No fragment target for {href!r} in the supplied HTML.")
        label = link_label(text)
        if label and label not in config.allowed_duplicate_link_labels:
            destinations = labels.setdefault(label, set())
            if destinations and destination not in destinations:
                report("review", "duplicate-link-label", node, f"Link text {text!r} also points to a different destination.")
            destinations.add(destination)

    if config.causal_review_terms:
        for node, text in content.runs:
            form = match_form(text)
            hits = []
            for order, (term, pattern) in enumerate(config.causal_review_terms):
                if found := pattern.search(form):
                    hits.append((found.start(), order, term))
            for _, _, term in sorted(hits):
                report(
                    "review", "causal-wording", node,
                    f"{term!r} can read as a causal claim. Check that the research design supports it, "
                    "or say why it cannot.",
                )

    if config.app_copy_check:
        owners = {node.index + 1: node for node, _ in content.runs}
        records = [
            app_copy_check.CopyRecord(page.path, node.index + 1, "heading" if node.tag in HEADINGS else "text", text)
            for node, text in content.runs
        ]
        for finding in app_copy_check.check_records(records):
            severity = "block" if finding.severity == "BLOCK" else "review"
            report(severity, finding.rule_id, owners[finding.line], f"{finding.message} ({finding.excerpt})")

    return {
        "page": page.path,
        "title": page.title,
        "heading_outline": outline,
        "main_words": word_count(content.text),
        "opening_words": opening_words,
        "paragraph_words": {"median": round(float(median(counts)), 1) if counts else 0.0, "max": max(counts, default=0)},
        "heading_gap_words": max(count for count, _ in gaps),
        "list_count": sum(node.tag in LISTS for node in nodes),
        "findings": [asdict(finding) for finding in findings],
    }


def human_report(root: Path, pages: list[dict], blocks: int, reviews: int) -> str:
    lines = []
    for page in pages:
        paragraphs = page["paragraph_words"]
        lines.append(f'{page["page"]} | {page["title"] or "(untitled)"}')
        lines.append(
            f'  Words {page["main_words"]}, opening {page["opening_words"]}, '
            f'paragraph median {paragraphs["median"]}, max {paragraphs["max"]}, '
            f'longest heading gap {page["heading_gap_words"]}, lists {page["list_count"]}'
        )
        for heading in page["heading_outline"]:
            lines.append(f'  H{heading["level"]} {heading["text"] or "(empty)"}')
        for finding in page["findings"]:
            lines.append(
                f'  {finding["severity"].upper()} {finding["rule"]} '
                f'{finding["locator"]}: {finding["message"]}'
            )
    lines.append(f"Root: {root}")
    lines.append(f"{len(pages)} page(s), {blocks} block finding(s), {reviews} review finding(s).")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("inputs", metavar="HTML", type=Path, nargs="+", help="one export directory or HTML files")
    parser.add_argument("--root", type=Path, help="site root for paths and local links")
    parser.add_argument("--config", type=Path, help="project JSON settings")
    parser.add_argument("--json-output", action="store_true", help="write one JSON report to stdout")
    parser.add_argument("--strict", action="store_true", help="exit 1 on review findings as well")
    args = parser.parse_args(argv)
    try:
        config = read_config(args.config) if args.config else Config()
        root, files = input_files(args.inputs, args.root)
        pages = [Page.read(file, root) for file in files]
        site = Site(pages)
        reports = [audit_page(page, site, config) for page in pages]
        findings = [finding for page in reports for finding in page["findings"]]
        blocks = sum(finding["severity"] == "block" for finding in findings)
        reviews = len(findings) - blocks
        if args.json_output:
            print(json.dumps({
                "root": str(root), "pages": reports,
                "summary": {"pages": len(reports), "block": blocks, "review": reviews},
            }, indent=2))
        else:
            print(human_report(root, reports, blocks, reviews))
    except (OSError, ValueError) as error:
        print(f"{parser.prog}: {error}", file=sys.stderr)
        return 2
    return int(bool(blocks or (args.strict and reviews)))


if __name__ == "__main__":
    sys.exit(main())
