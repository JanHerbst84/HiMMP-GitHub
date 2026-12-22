"""Verify deployed website content, release identity, fonts and one dialog over read-only HTTPS."""

import datetime as dt
from contextlib import closing
from pathlib import Path

from _site_harness import DIALOG_WIDTHS, cli, emit, load_config, parser, route_options, unique_index
from site_audit import WebsiteTab, browser_for, make_finding
from site_freshness import report_freshness


def verify_live(config, args):
    if "live_url" not in config or "live_checks" not in config:
        raise ValueError("live check requires live_url and live_checks")
    spec = config["live_checks"]
    release_header = spec.get("release_header")
    if args.expect_release and not release_header:
        raise ValueError("--expect-release requires live_checks.release_header")
    args.analytics_hosts = config.get("analytics_hosts", [])
    routes = unique_index(config["routes"], "path")
    dialog = config.get("dialogs", {}).get(spec.get("dialog"))
    fresh = {row["name"]: row for row in report_freshness(config, args.repo, dt.date.today())}
    findings = []
    with browser_for(args, config["live_url"]) as browser:
        for page in spec["pages"]:
            path = page["path"]
            route = routes[path]
            expected_status = page.get("status", 200)
            test_dialog = dialog and dialog["route"] == path
            for width in DIALOG_WIDTHS if test_dialog else (1440,):
                with closing(WebsiteTab(browser, width, config["height"])) as tab:
                    tab.open(config["live_url"] + path, route.get("wait") if expected_status == 200 else None)
                    def add(code, element, measured, limit, *, route_path=path, viewport=width):
                        findings.append(make_finding(code, route_path, viewport, element, measured, limit))

                    if tab.status != expected_status:
                        add("page-status", "document", tab.status, expected_status)
                        continue
                    if expected_status != 200:
                        continue
                    options = route_options(config, route, width)
                    if args.expect_release and tab.headers.get(release_header.lower()) != args.expect_release:
                        add("release-header", release_header, tab.headers.get(release_header.lower()), args.expect_release)
                    text = tab.eval("document.body.innerText.replace(/\\s+/g, ' ').trim()").casefold()
                    for expected in page["text"]:
                        if " ".join(expected.split()).casefold() not in text:
                            add("expected-text", "body", "missing", expected)
                    for name in page.get("freshness", []):
                        item = fresh.get(name)
                        if not item:
                            raise ValueError(f"unknown displayed freshness item: {name}")
                        date = item["as_of"]
                        if not date or not any(value and " ".join(value.split()).casefold() in text for value in (date, item["display_date"])):
                            add("freshness-date", name, "missing on page or in repo", date or "snapshot date")
                    findings.extend(tab.collect_fonts(path, options["fonts"]))
                    if test_dialog:
                        findings.extend(tab.dialog(dialog, options))
                    findings.extend(tab.diagnostics(path))
        return findings, sorted(set(browser.blocked))


def run(args):
    findings, blocked = verify_live(load_config(args.config), args)
    return emit(findings, as_json=args.json, blocked_requests=blocked)


def main(argv=None):
    ap = parser(__doc__, browser=True)
    ap.add_argument("--repo", type=Path, default=Path.cwd())
    ap.add_argument("--expect-release")
    ap.add_argument("--json", action="store_true")
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
