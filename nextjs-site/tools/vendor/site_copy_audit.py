#!/usr/bin/env python3
"""Check copy, navigation, discoverability and declared facts in built website HTML."""

from __future__ import annotations

from collections import Counter, deque
from dataclasses import dataclass
from datetime import date
from functools import cached_property
from itertools import combinations
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree
import json
import re
import sys
import unicodedata

from _site_harness import cli, load_config, parser, repo_file, unique_index

# In design-tools the checkers live below this script. Sites vendor them beside it.
vendor = Path(__file__).resolve().parent / "vendor"
if vendor.is_dir():
    sys.path.insert(0, str(vendor))

import app_copy_check as app  # noqa: E402
import web_page_copy_check as web  # noqa: E402

MONTH = r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
COMPACT_DATE = rf"(?:(?:\d{{1,2}} )?{MONTH}\.? )?\d{{1,4}}(?:[-/.]\d{{1,4}}){{0,2}}"
COMPACT_RANGE = re.compile(
    rf"{COMPACT_DATE}\s*–\s*(?:{COMPACT_DATE}|present)?(?:\s*[,·]\s*[\w -]+)?",
    re.IGNORECASE,
)
PROTECTED_KINDS = {"exact title", "quotation"}
CURRENT_CUES = {"page", "location", "true"}
SITEMAP_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


def route_key(path):
    return web.route_path(path).rstrip("/") or "/"


def normal(text):
    return web.collapse(unicodedata.normalize("NFKC", text))


def language_matches(actual, configured):
    actual, configured = actual.casefold(), configured.casefold()
    return actual == configured or actual.startswith(configured + "-")


@dataclass
class Document:
    file: Path
    page: web.Page
    route: str

    @cached_property
    def tree(self):
        parser = web.PageParser()
        parser.feed(self.file.read_text(encoding="utf-8-sig"))
        parser.close()
        return parser.document

    @cached_property
    def language(self):
        html = next((node for node in web.elements(self.tree) if node.tag == "html"), None)
        return html.attrs.get("lang", "").strip() if html else ""

    @cached_property
    def content(self):
        return web.visible_content([self.tree])

    def select(self, selector):
        test = web.parse_selector(selector).matches
        return sorted((node for node in self.content.spans if test(node)), key=lambda node: node.index)

    def links(self, roots):
        nodes = {node for root in roots for node in web.elements(root, visible=True)
                 if node.tag == "a" and "href" in node.attrs}
        return sorted(nodes, key=lambda node: node.index)

    def text(self, node):
        return web.collapse(self.content.at(node))


class Export:
    def __init__(self, files, root, origin, aliases):
        pages = [web.Page.read(path, root) for path in files]
        self.site = web.Site(pages)
        self.root = root
        if origin:
            self.site.origin = origin
        self.documents = {}
        for file, page in zip(files, pages, strict=True):
            location = urlsplit(self.site.locations[page.path]).path
            self.site.locations[page.path] = self.site.origin + location
            self.documents[page.path] = Document(file, page, route_key(location))
        for alias, target in aliases.items():
            key = route_key(alias)
            page = self.site.routes.get(web.route_path(target))
            if not page or key == "/" or key in self.site.routes or key + "/" in self.site.routes:
                raise ValueError(f"invalid route_aliases entry {alias!r} → {target!r}")
            self.site.routes[key] = self.site.routes[key + "/"] = page

    def at(self, route):
        page = self.site.routes.get(web.route_path(route))
        return self.documents[page.path] if page else None

    def use_published_routes(self, routes):
        declared = {}
        for route in routes:
            if not (document := self.at(route)):
                continue
            previous = declared.setdefault(document.page.path, route)
            if previous != route:
                raise ValueError(f"published routes {previous!r} and {route!r} share one HTML document")
            if document.route != route_key(route):
                document.route = route_key(route)
                self.site.locations[document.page.path] = self.site.origin + web.route_path(route)

    def target(self, document, node):
        key, _ = self.site.destination(document.page, node.attrs["href"].strip())
        return self.documents.get(key[1]) if len(key) == 4 and key[0] == self.site.origin else None


def unresolved_page_link(export, doc, node):
    href = node.attrs["href"].strip()
    key, _ = export.site.destination(doc.page, href)
    if len(key) != 4 or key[0] != export.site.origin:
        return False
    path = key[1]
    suffix = Path(path).suffix.lower()
    return path.endswith("/") or not suffix or suffix in web.HTML_SUFFIXES


class Report:
    def __init__(self):
        self.findings = []
        self.exceptions = []
        self.pages = []
        self.coverage = {}
        self.checked = {}

    def add(self, rule, route, message, *, section, locator="", severity="review", blocking=False,
            state=None, exception=None, evidence=None):
        finding = {"rule": rule, "route": route, "locator": locator, "section": section,
                   "severity": severity, "outcome": "block" if blocking else "advisory", "message": message}
        if state is not None:
            finding["state"] = state
        if evidence is not None:
            finding["evidence"] = evidence
        if exception is None:
            self.findings.append(finding)
        else:
            self.exceptions.append(finding | {"outcome": "excepted", "reason": exception})

    def result(self):
        return {
            "findings": self.findings, "exceptions": self.exceptions, "pages": self.pages,
            "coverage": self.coverage, "checked": self.checked,
            "summary": {"by_rule": dict(Counter(item["rule"] for item in self.findings)),
                        "advisory": sum(item["outcome"] == "advisory" for item in self.findings),
                        "block": sum(item["outcome"] == "block" for item in self.findings),
                        "excepted": len(self.exceptions)},
        }


def audit_navigation(export, settings, report, published):
    unique_index(settings, "name")
    checked = 0
    for setting in settings:
        name = setting["name"]
        current = {route_key(route): route_key(target) for route, target in setting.get("current", {}).items()}
        if current.keys() - {route_key(route) for route in setting["routes"]}:
            raise ValueError(f"navigation {name!r}: current mapping names a route outside the set")
        aliases = {route_key(route): {normal(item).casefold() for item in labels}
                   for route, labels in setting.get("labels", {}).items()}
        if published is not None and aliases.keys() - published:
            raise ValueError(f"navigation {name!r}: labels reference an undeclared public route")
        marker = web.parse_selector(setting["current_selector"]) if "current_selector" in setting else None
        observed = {}
        relative_order = {}
        menus = []
        participating = set()
        for route in setting["routes"]:
            doc = export.at(route)
            roots = doc.select(setting["selector"]) if doc else []
            if len(roots) != 1:
                report.add("nav-missing", route, f"{name}: expected one menu, found {len(roots)}.",
                           section="navigation", locator=setting["selector"])
                continue
            checked += 1
            items = []
            for node in doc.links(roots):
                destination = export.target(doc, node)
                if destination is None and unresolved_page_link(export, doc, node):
                    href = node.attrs["href"].strip()
                    report.add("nav-unresolved-link", route, f"{name}: no exported page for {href!r}.",
                               section="navigation", locator=node.locator, evidence={"href": href})
                if destination is not None and (published is None or destination.route in published):
                    items.append((destination, node))
                    participating.add(destination.route)
            menus.append((route, doc, roots[0], items))
        for route, doc, root, items in menus:
            targets = list(dict.fromkeys(destination.route for destination, _ in items))
            current_targets = set()
            semantic_targets = set()
            for destination, node in items:
                semantic = node.attrs.get("aria-current", "").strip().lower() in CURRENT_CUES
                visual = marker is not None and marker.matches(node)
                if semantic:
                    semantic_targets.add(destination.route)
                marked_current = visual if marker else semantic
                if marked_current:
                    current_targets.add(destination.route)
                if visual and not semantic:
                    report.add("nav-current-visual-only", route,
                               f"{name}: current link to {destination.route} needs an aria-current cue.",
                               section="navigation", locator=node.locator, evidence={"target": destination.route})
            expected = current.get(route_key(route), doc.route if doc.route in participating else None)
            if expected and (current_targets != {expected} or semantic_targets - {expected}):
                report.add("nav-current", route,
                           f"{name}: expected current item {expected}; found {sorted(current_targets)} "
                           f"with {sorted(semantic_targets)} marked by aria-current.",
                           section="navigation", locator=root.locator)

            for before, after in combinations(targets, 2):
                pair = tuple(sorted((before, after)))
                relative_order.setdefault(pair, (before, route))
            for before, after in combinations(targets, 2):
                earlier_before, earlier_route = relative_order[tuple(sorted((before, after)))]
                if before != earlier_before:
                    report.add("nav-order", route, f"{name}: repeated destinations change order since {earlier_route}.",
                               section="navigation", locator=root.locator,
                               evidence={"pair": [before, after], "reference_route": earlier_route})
                    break

            for destination, node in items:
                label = doc.text(node) or web.element_name(node, doc.page.ids)
                folded = normal(label).casefold()
                accepted = aliases.get(destination.route, set())
                h1 = next(iter(destination.select("h1")), None)
                title = destination.page.title
                if suffix := setting.get("title_suffix"):
                    title = title.removesuffix(suffix)
                names = {normal(title).casefold()}
                if h1:
                    names.add(normal(destination.text(h1)).casefold())
                if folded and folded not in accepted | names:
                    report.add("nav-label-destination", route,
                               f"{name}: {label!r} differs from the destination title or first h1.",
                               section="navigation", locator=node.locator,
                               evidence={"target": destination.route, "title": title,
                                         "h1": destination.text(h1) if h1 else ""})
                identity = min(accepted) if folded in accepted else folded
                earlier_route, earlier_label = observed.setdefault(destination.route, (route, identity))
                if identity != earlier_label and earlier_route != route:
                    report.add("nav-label-drift", route,
                               f"{name}: {label!r} differs from {earlier_label!r} on {earlier_route}.",
                               section="navigation", locator=node.locator, evidence={"target": destination.route})
    report.checked["navigation"] = checked


def sitemap_routes(export, names):
    found = set()
    for name in names:
        path = repo_file(export.root, name)
        try:
            sitemap = ElementTree.parse(path).getroot()
        except ElementTree.ParseError as error:
            raise ValueError(f"{path}: {error}") from error
        if sitemap.tag not in {"urlset", SITEMAP_NS + "urlset"}:
            raise ValueError(f"{path}: specify local urlset files, expanding sitemap indexes first")
        ns = SITEMAP_NS if sitemap.tag.startswith("{") else ""
        for entry in sitemap.findall(ns + "url"):
            location = (entry.findtext(ns + "loc") or "").strip()
            parts = urlsplit(urljoin(export.site.origin, location))
            if not location or web.origin(parts.geturl()) != export.site.origin or parts.query or parts.fragment:
                raise ValueError(f"{path}: expected a same-origin page URL, got {location!r}")
            found.add(route_key(parts.path))
    return found


def audit_coverage(export, settings, report):
    entries = {route_key(path) for path in settings["entry"]}
    published = {route_key(path) for path in settings["published"]}
    exceptions = {}
    for path, rules in settings.get("exceptions", {}).items():
        if not rules:
            raise ValueError(f"coverage exception for {path} must name a rule")
        if isinstance(rules, str):
            rules = {"route-unreachable": rules}
        for rule, reason in rules.items():
            key = (route_key(path), rule)
            if key in exceptions:
                raise ValueError(f"duplicate coverage exception for {key[0]} {rule}")
            exceptions[key] = reason
    if (len(published) != len(settings["published"]) or entries - published
            or any(route in entries for route, _ in exceptions)):
        raise ValueError("coverage requires distinct published routes and published, non-excepted entry routes")

    export.use_published_routes(settings["published"])
    # Traverse the public inventory only. An unlisted preview cannot make a page discoverable.
    graph = {route: set() for route in published}
    for route in sorted(published):
        doc = export.at(route)
        if not doc:
            report.add("route-missing-html", route, "Published route has no document in the supplied export.",
                       section="coverage")
            continue
        graph[route] = {target.route for node in doc.links([doc.tree])
                        if (target := export.target(doc, node)) is not None
                        and target.route in published and target.route != route}
    depth = {route: 0 for route in sorted(entries) if export.at(route)}
    queue = deque(depth)
    while queue:
        route = queue.popleft()
        for target in sorted(graph[route] - depth.keys()):
            depth[target] = depth[route] + 1
            queue.append(target)

    if "sitemaps" in settings:
        sitemap = sitemap_routes(export, settings["sitemaps"])
        for rule, routes, message in (
            ("route-missing-sitemap", published - sitemap, "Published route is absent from the sitemap."),
            ("sitemap-unpublished-route", sitemap - published, "Sitemap route is outside the published inventory."),
        ):
            for route in sorted(routes):
                report.add(rule, route, message, section="coverage", exception=exceptions.pop((route, rule), None))
    for route in sorted(published - depth.keys()):
        if export.at(route):
            report.add("route-unreachable", route, "No internal path from a declared public entry route.",
                       section="coverage", exception=exceptions.pop((route, "route-unreachable"), None))
    for route, rule in sorted(exceptions):
        report.add("coverage-exception-unused", route, f"No {rule} finding matched this exception.",
                   section="coverage", evidence={"rule": rule, "reason": exceptions[route, rule]})
    report.coverage = {
        "depth": {route: depth.get(route) for route in sorted(published)},
        "inbound": dict(sorted(Counter(target for edges in graph.values() for target in edges).items())),
        "sitemap_checked": "sitemaps" in settings,
    }
    report.checked["coverage"] = len(published)
    return published


def audit_terms(export, settings, report):
    checked = 0
    for setting in settings:
        variants = web.causal_terms(setting["variants"])
        selectors = [web.parse_selector(value) for value in setting.get("exclude", [])]
        for route in setting["routes"]:
            doc = export.at(route)
            roots = doc.select(setting["selector"]) if doc else []
            if not roots or not language_matches(doc.language, setting["language"]):
                report.add("term-scope-missing", route, "The declared text selector or language did not match.",
                           section="terminology", locator=setting["selector"])
                continue
            checked += 1
            excluded = {node for root in roots for node in web.elements(root, visible=True)
                        if any(selector.matches(node) for selector in selectors)}
            exclusions = {node for root in excluded for node in web.elements(root, visible=True)}
            content = web.visible_content(roots)
            runs = [web.match_form(line) for line in masked_text(content, exclusions, "\n").splitlines()]
            for term, pattern in variants:
                if any(pattern.search(run) for run in runs):
                    approved = setting["policy"] == "approved"
                    report.add("term-policy" if approved else "term-discovery", route,
                               f"Variant {term!r}; approved wording {setting['approved']!r}.",
                               section="terminology", locator=setting["selector"],
                               severity="policy" if approved else "review")
    report.checked["terminology"] = checked


def fact_text(value):
    return web.collapse(unicodedata.normalize("NFC", value))


def fact_values(value):
    return [fact_text(item) for item in (value if isinstance(value, list) else [value])]


def fact_key(kind, value):
    value = fact_text(value).casefold()
    if kind == "doi":
        return re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", value)
    return value


def check_fact_observation(report, field, evidence, selector, found, allowed):
    if found not in allowed:
        report.add("fact-mismatch" if found and all(found) else "fact-field-missing",
                   field["route"], f"{evidence['field']}: observed {found!r}.",
                   section="facts", locator=selector, evidence=evidence)


def audit_facts(export, settings, report):
    checked = 0
    ids = set()
    keys = {}
    for fact in settings:
        identity = (fact["id"], fact["field"], fact["scope"], fact["as_of"])
        if identity in ids:
            raise ValueError(f"duplicate fact receipt {identity}")
        ids.add(identity)
        try:
            as_of = date.fromisoformat(fact["as_of"])
        except ValueError as error:
            raise ValueError(f"{identity}: invalid ISO calendar date") from error
        if as_of > date.today():
            raise ValueError(f"{identity}: as_of cannot be in the future")
        value = fact["value"]
        if isinstance(value, list) and (fact.get("aliases") or fact.get("unique_key")):
            raise ValueError(f"{identity}: aliases and unique keys require a scalar value")
        expected = fact_values(value)
        allowed = [fact_values(alias) for alias in fact.get("aliases", ())] + [expected]
        evidence = {"id": fact["id"], "field": fact["field"], "scope": fact["scope"],
                    "as_of": fact["as_of"], "source": fact["source"], "expected": expected}
        for field in fact["pages"]:
            checked += 1
            doc = export.at(field["route"])
            nodes = doc.select(field["selector"]) if doc else []
            visible = [fact_text(doc.text(node)) for node in nodes]
            attribute = field.get("attribute")
            if attribute:
                if "visible_text" not in field:
                    raise ValueError(f"{identity}: attribute observations require visible_text")
                visible_expected = fact_values(field["visible_text"])
                if len(visible_expected) != len(expected):
                    raise ValueError(f"{identity}: visible_text must match the receipt's selection count")
                found = [fact_text(node.attrs.get(attribute, "")) for node in nodes]
                check_fact_observation(report, field, evidence | {"expected": visible_expected, "aspect": "visible text"},
                                       field["selector"], visible, [visible_expected])
            else:
                if "visible_text" in field:
                    raise ValueError(f"{identity}: visible_text requires an attribute observation")
                found = visible
            check_fact_observation(report, field, evidence, field["selector"], found, allowed)
            if "container_selector" in field or "container_text" in field:
                if not isinstance(value, list) or not {"container_selector", "container_text"} <= field.keys():
                    raise ValueError(f"{identity}: ordered observations need both container_selector and container_text")
                selector = field["container_selector"]
                containers = doc.select(selector) if doc else []
                if len(containers) == 1:
                    descendants = set(web.elements(containers[0], visible=True))
                    if not descendants.issuperset(nodes):
                        raise ValueError(f"{identity}: selected fields must be inside their container")
                container_expected = fact_values(field["container_text"])
                check_fact_observation(report, field, evidence | {"expected": container_expected, "aspect": "container"},
                                       selector, [fact_text(doc.text(node)) for node in containers], [container_expected])
            if (kind := fact.get("unique_key")) and len(found) == 1 and found[0]:
                key = (fact["scope"], fact["field"], kind, fact_key(kind, found[0]))
                earlier = keys.setdefault(key, (fact["id"], field["route"]))
                if earlier[0] != fact["id"]:
                    report.add("fact-duplicate-key", field["route"], f"{kind} also identifies {earlier[0]!r}.",
                               section="facts", locator=field["selector"],
                               evidence=evidence | {"other_route": earlier[1], "key": key[-1]})
    report.checked["facts"] = checked


def masked_text(content, excluded, replacement=" "):
    text = list(content.text)
    for node in excluded & content.spans.keys():
        start, end = content.spans[node]
        text[start:end] = replacement * (end - start)
    return "".join(text)


def report_duplicate_labels(export, document, locators, settings, report):
    content = web.visible_content(document.page.scopes)
    links = document.links(document.page.scopes)
    labels = {node.locator: web.link_label(content.at(node)) for node in links}
    groups = {labels[locator]: [] for locator in locators}
    duplicate_locators = set(locators)
    matches = {}
    for index, setting in enumerate(settings):
        label = web.link_label(setting["label"])
        for node in document.links(document.select(setting["selector"])):
            if node.locator in duplicate_locators:
                matches[node.locator, label] = index
    for node in links:
        label = labels[node.locator]
        if label in groups:
            href = node.attrs["href"].strip()
            key, _ = export.site.destination(document.page, href)
            groups[label].append((node, href, key))
    used = set()
    for label, group in groups.items():
        destinations = {}
        remaining = []
        for node, href, key in group:
            if (index := matches.get((node.locator, label))) is not None:
                used.add(index)
                report.add("duplicate-link-label", document.route, f"Link text {label!r} points to {href!r}.",
                           section="web", locator=node.locator, exception=settings[index]["reason"],
                           evidence={"label": label, "href": href})
            else:
                destinations.setdefault(key, href)
                remaining.append(node)
        if any(node.locator in duplicate_locators for node in remaining):
            targets = list(destinations.values())
            text = web.collapse(content.at(remaining[0]))
            report.add("duplicate-link-label", document.route,
                       f"Link text {text!r} occurs {len(remaining)} times and points to {', '.join(targets)}.",
                       section="web", locator=remaining[0].locator,
                       evidence={"label": label, "occurrences": len(remaining), "destinations": targets})
    for index, setting in enumerate(settings):
        if index not in used:
            report.add("duplicate-exception-unused", document.route,
                       f"No duplicate link matching {setting['label']!r} used this exception.",
                       section="web", locator=setting["selector"], evidence={"reason": setting["reason"]})


def audit_web(export, options, templates, repo, report):
    profiles = {
        template: (setting["language"], web.read_config(repo_file(repo, setting["config"])))
        for template, setting in options.get("page_profiles", {}).items()
    }
    if any(config.app_copy_check for _, config in profiles.values()):
        raise ValueError("copy profiles must leave app_copy_check off; use sentence_html or sentence_records")
    if profiles.keys() - set(templates.values()):
        raise ValueError("page_profiles names a template absent from routes")
    exceptions = {}
    for setting in options.get("duplicate_exceptions", []):
        document = export.at(setting["route"])
        if document is None:
            raise ValueError(f"duplicate_exceptions references missing route {setting['route']!r}")
        exceptions.setdefault(document.route, []).append(setting)
    for document in export.documents.values():
        language, config = profiles.get(templates.get(document.route), ("", web.Config()))
        if language and not language_matches(document.language, language):
            report.add("copy-profile-language", document.route,
                       f"Profile language {language!r} did not match HTML language {document.language!r}.",
                       section="web")
            config = web.Config()
        page = web.audit_page(document.page, export.site, config)
        findings = page.pop("findings")
        report.pages.append(page | {"route": document.route, "language": document.language})
        duplicate_locators = []
        for item in findings:
            rule = item["rule"]
            if rule == "duplicate-link-label":
                duplicate_locators.append(item["locator"])
                continue
            blocking = options.get("validated_export", False) and item["severity"] == "block"
            threshold = rule in {"long-opening", "long-paragraph", "long-heading-gap"}
            message = f"House threshold: {item['message']}" if threshold else item["message"]
            report.add(rule, document.route, message, section="web", locator=item["locator"],
                       severity=item["severity"], blocking=blocking)
        settings = exceptions.get(document.route, [])
        if duplicate_locators or settings:
            report_duplicate_labels(export, document, duplicate_locators, settings, report)
    report.checked["web"] = len(report.pages)


def compact_date_text(text):
    if COMPACT_RANGE.fullmatch(text.strip()):
        # Match positions in the upstream checker remain relative to the source.
        return text.replace("–", " ")
    return text


def audit_sentences(export, options, repo, report):
    checked = 0

    def check(records, route, state, locators=None):
        nonlocal checked
        checked += len(records)
        findings = app.check_records(
            records, check_link_names=True,
            known_abbreviations=options.get("known_abbreviations", ()),
            long_sentence_words=options.get("long_sentence_words", sys.maxsize),
        )
        for finding in findings:
            location = (locators[finding.line] if locators is not None
                        else f"{finding.source}:{finding.line}:{finding.column}")
            message = {
                "APP-DASH-001": "Replace the em dash in public copy. Write date ranges in prose with 'to'.",
                "APP-DASH-002": "Use 'to' for ranges in prose. Reserve en dashes for compact date columns and lists.",
                "APP-A11Y-001": f"House threshold: {finding.message}",
            }.get(finding.rule_id, finding.message)
            report.add(finding.rule_id, route, message, section="sentence", severity=finding.severity,
                       locator=location, state=state,
                       evidence={"kind": finding.kind, "excerpt": finding.excerpt})

    for setting in options.get("sentence_records", []):
        if export.at(setting["route"]) is None:
            raise ValueError(f"sentence_records references missing route {setting['route']!r}")
        path = repo_file(repo, setting["file"])
        if path.suffix not in {".json", ".jsonl"}:
            raise ValueError(f"{path}: expected JSON or JSONL sentence records")
        records = app.load_records(str(path), input_format="auto", literal_text=None,
                                   text_source=None, text_line=1, text_kind="text")
        scoped = [
            app.CopyRecord(record.source, record.line, record.kind, compact_date_text(record.text))
            if app._normalise_kind(record.kind) == "compact date" else record
            for record in records if app._normalise_kind(record.kind) not in PROTECTED_KINDS
        ]
        check(scoped, setting["route"], setting["state"])
    for setting in options.get("sentence_html", []):
        for route in setting["routes"]:
            doc = export.at(route)
            if not doc or not language_matches(doc.language, setting["language"]):
                report.add("sentence-scope-missing", route, "The declared page or language did not match.",
                           section="sentence", state="built HTML")
                continue
            fields = {}
            protected = set(doc.select("q") + doc.select("blockquote"))
            for field in setting["fields"]:
                nodes = doc.select(field["selector"])
                if not nodes:
                    report.add("sentence-scope-missing", route, "The declared field selector matched no elements.",
                               section="sentence", state="built HTML", locator=field["selector"])
                if app._normalise_kind(field["kind"]) in PROTECTED_KINDS:
                    protected.update(nodes)
                else:
                    for node in nodes:
                        fields.setdefault(node, field["kind"])
            for selector in setting.get("protect", []):
                protected.update(doc.select(selector))
            protected = {node for root in protected for node in web.elements(root, visible=True)}
            compact = {node for selector in setting.get("compact_dates", []) for node in doc.select(selector)}
            records = []
            locators = {}
            line = 1
            for node, kind in sorted(fields.items(), key=lambda pair: pair[0].index):
                if node in protected:
                    continue
                content = web.visible_content([node])
                text = masked_text(content, protected)
                # A compact field may also be selected inside a larger UI region.
                for child in compact & content.spans.keys():
                    start, end = content.spans[child]
                    text = text[:start] + compact_date_text(text[start:end]) + text[end:]
                if text.strip():
                    records.append(app.CopyRecord(doc.page.path, line, kind, text))
                    next_line = line + text.count("\n") + 1
                    locators.update(dict.fromkeys(range(line, next_line), node.locator))
                    line = next_line
            if fields and not records:
                report.add("sentence-scope-missing", route, "No text remained in the declared fields.",
                           section="sentence", state="built HTML")
            check(records, route, "built HTML", locators)
    report.checked["sentence_native_records"] = checked


def run(args):
    config = load_config(args.config)
    options = config.get("copy_checks", {})
    repo = args.repo or args.config.parent
    root, files = web.input_files([args.html], args.html)
    export = Export(files, root, config.get("live_url"), options.get("route_aliases", {}))
    report = Report()
    published = audit_coverage(export, options["coverage"], report) if "coverage" in options else None
    audit_navigation(export, options.get("navigation", []), report, published)
    audit_terms(export, options.get("terminology", []), report)
    audit_facts(export, options.get("facts", []), report)
    templates = {}
    for item in config["routes"]:
        path = item["path"]
        if "?" not in path:
            document = export.at(path)
            templates[document.route if document else route_key(path)] = item["template"]
    audit_web(export, options, templates, repo, report)
    audit_sentences(export, options, repo, report)
    result = report.result()
    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    else:
        for finding in result["findings"]:
            print(f"{finding['rule']} [{finding['outcome']}] | {finding['route']} | "
                  f"{finding['locator']} | {finding['message']}")
        print(f"{result['summary']['block']} blocking, {result['summary']['advisory']} advisory, "
              f"{result['summary']['excepted']} excepted.")
    return int(bool(result["summary"]["block"]))


if __name__ == "__main__":
    command = parser(__doc__)
    command.add_argument("--html", required=True, type=Path, help="complete HTML export or local SSR snapshot")
    command.add_argument("--repo", type=Path, help="root for site-owned files (defaults to the config directory)")
    command.add_argument("--json", action="store_true")
    sys.exit(cli(run, command.parse_args()))
