"""Build a native-size screenshot packet and contact sheet for selected website routes."""

import html
import json
import shutil
import tempfile
from contextlib import closing
from pathlib import Path

from _site_harness import cli, git_changes, load_config, matches, origin_url, parse_origin, parser, route_options
from _site_png import changed_area, decode
from site_audit import WebsiteTab, browser_for

FULL_WIDTHS = (390, 1440)
PROMPT_PATH = Path("playbooks/website-visual-review-prompt.md")


def selected_routes(config, args):
    picked = {}
    known = {route["path"]: route for route in config["routes"]}
    for route in config["routes"]:
        picked.setdefault(route["template"], route["path"])
    reasons = {path: ["template representative"] for path in picked.values()}

    def add(path, reason):
        if path not in known:
            raise ValueError(f"unknown selected route: {path}")
        reasons.setdefault(path, []).append(reason)

    if args.changed:
        raw = args.changed.read_text(encoding="utf-8-sig").strip()
        paths = json.loads(raw) if raw.startswith("[") else [line.strip() for line in raw.splitlines() if line.strip()]
        if not isinstance(paths, list) or not all(isinstance(path, str) for path in paths):
            raise ValueError("--changed requires a JSON array of routes or one route per line")
        for path in dict.fromkeys(paths):
            add(path, "changed")
    if args.base_ref:
        mapping = config.get("route_map")
        if not mapping:
            raise ValueError("--base-ref requires a route_map in the configuration")
        for filename in git_changes(args.repo, args.base_ref):
            for pattern, paths in mapping.items():
                if matches(filename, pattern):
                    for path in paths:
                        if "changed" not in reasons.get(path, []):
                            add(path, "changed")
    if args.audit:
        report = json.loads(args.audit.read_text(encoding="utf-8"))
        if not isinstance(report, dict) or not isinstance(report.get("findings"), list):
            raise ValueError("--audit requires site_audit.py --json output")
        for row in report["findings"]:
            if not isinstance(row, dict) or not isinstance(row.get("route"), str):
                raise ValueError("--audit contains an invalid finding")
            path = row["route"]
            if "audit finding" not in reasons.get(path, []):
                add(path, "audit finding")
    for dialog in config.get("dialogs", {}).values():
        if "dialog example" not in reasons.get(dialog["route"], []):
            add(dialog["route"], "dialog example")
    return [(known[path], why) for path, why in reasons.items()]


def full_shot(tab):
    size = tab.call("Page.getLayoutMetrics")["cssContentSize"]
    clip = {"x": 0, "y": 0, "width": tab.width, "height": size["height"], "scale": 1}
    details = screenshot_details(tab, clip=clip)
    return tab.screenshot_bytes(captureBeyondViewport=True, clip=clip), details


def screenshot_details(tab, *, clip=None):
    return tab.eval(f"""(() => {{
        const clip = {json.dumps(clip)};
        const {{x, y, width, height}} = clip ?? {{x: 0, y: 0, width: innerWidth, height: innerHeight}};
        const dx = clip ? scrollX : 0;
        const dy = clip ? scrollY : 0;
        const undecoded = [];
        const loading = [];
        for (const img of document.images) {{
            // decode() may still be pending when the compositor can already paint the image.
            if (img.complete && img.naturalWidth > 0) continue;
            const box = img.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0 ||
                box.bottom + dy <= y || box.top + dy >= y + height ||
                box.right + dx <= x || box.left + dx >= x + width ||
                !img.checkVisibility({{visibilityProperty: true, opacityProperty: true}})) continue;
            const detail = {{src: img.currentSrc || img.getAttribute('src'), id: img.id, alt: img.alt}};
            (img.complete ? undecoded : loading).push(detail);
        }}
        return {{
            scrollbar_gutter_px: innerWidth - document.documentElement.clientWidth,
            undecoded_images: undecoded,
            loading_images: loading,
        }};
    }})()""")


def capture(args, config, url, selection, dest, prefix):
    result = {}
    is_baseline = prefix == "before"
    with browser_for(args, url, image_hosts=config.get("screenshot_image_hosts", [])) as browser:
        for index, (route, reasons) in enumerate(selection, 1):
            path = route["path"]
            specs = {name: spec for name, spec in config.get("dialogs", {}).items() if spec["route"] == path}
            record = result[path] = {"template": route["template"], "reasons": reasons, "images": {}, "statuses": {},
                                     "notes": [], "screenshot_details": {}}
            for width in sorted(set(config["widths"]) | set(FULL_WIDTHS)):
                with closing(WebsiteTab(browser, width, config["height"])) as tab:
                    tab.open(url + path, route.get("wait") if not is_baseline else None)
                    record["statuses"][str(width)] = tab.status

                    def save(kind, data, details, *, route_index=index, viewport=width,
                             images=record["images"], metadata=record["screenshot_details"]):
                        filename = f"{prefix}-{route_index:03}-{viewport}-{len(images):03}.png"
                        (dest / filename).write_bytes(data)
                        images[f"{viewport} {kind}"] = filename
                        metadata[filename] = details

                    if width in config["widths"]:
                        details = screenshot_details(tab)
                        save("fold", tab.screenshot_bytes(), details)
                    if width not in FULL_WIDTHS:
                        continue
                    tab.load_images()
                    data, details = full_shot(tab)
                    save("full", data, details)
                    for name, spec in specs.items():
                        captures = []
                        details = []

                        def capture_dialog(*, current_tab=tab, samples=details):
                            samples.append(screenshot_details(current_tab))
                            return current_tab.screenshot_bytes()

                        tab.dialog(spec, route_options(config, route, width), captures=captures, capture=capture_dialog)
                        for state, data, detail in zip(("closed", "open"), captures, details, strict=False):
                            save(f"{name} {state}", data, detail)
                        if len(captures) != 2:
                            record["notes"].append(f"{width}: {name} dialog pair unavailable")
        return result, sorted(browser.blocked_images)


def contact_sheet(records, blocked_images):
    esc = html.escape
    sections = []
    for item in records:
        route = esc(item["route"])
        score = item.get("changed_pixels")
        summary = " · ".join(item["reasons"]) + (f" · {score:,} changed pixels" if score is not None else "")
        figures = []
        for pair in item["images"]:
            # Dialog states share a group, so closed/open and before/after stay adjacent.
            links = []
            for label, filename in pair["files"].items():
                links.append(f'<figure><a href="{esc(filename)}"><img loading="lazy" src="{esc(filename)}" alt="{esc(label)}"></a>'
                             f"<figcaption>{esc(label)}</figcaption></figure>")
            figures.append(f"<article><h3>{esc(pair['label'])}</h3><div class='pair'>{''.join(links)}</div></article>")
        notes = "".join(f"<p>{esc(note)}</p>" for note in item["notes"])
        sections.append(f"<section><h2>{route}</h2><p>{esc(summary)}</p>{notes}<div class='grid'>{''.join(figures)}</div></section>")
    blocked = [f"<li>{esc(build.title())}: {esc(url)}</li>" for build, urls in blocked_images.items() for url in urls]
    notice = "<h2>Blocked off-origin images</h2><ul>" + "".join(blocked) + "</ul>" if blocked else ""
    return """<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Website review screenshots</title>
<style>
body{font:16px system-ui;background:#f3f4f6;color:#162035;margin:2rem}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:1rem}
article{background:white;padding:1rem;border:1px solid #cdd4e0}
.pair{display:flex;gap:.5rem} figure{margin:0;flex:1;min-width:0}
img{width:100%;max-height:22rem;object-fit:contain;object-position:top;border:1px solid #cdd4e0}
</style><h1>Website review screenshots</h1>
<p><a href="website-visual-review-prompt.md">Review prompt</a> · <a href="manifest.json">Manifest</a></p>
""" + notice + "\n".join(sections) + "\n</html>\n"


def records_for(candidate, baseline, dest):
    records = []
    for route, record in candidate.items():
        before = baseline.get(route, {})
        old = before.get("images", {})
        grouped = {}
        score = 0
        for name, filename in record["images"].items():
            state = name.rsplit(" ", 1)[-1]
            is_dialog = state in ("closed", "open")
            group = name.rsplit(" ", 1)[0] if is_dialog else name
            files = grouped.setdefault(group, {})
            if name in old:
                files["Before " + state if is_dialog else "Before"] = old[name]
                # Rank by full-page samples. Dialog and fold images remain in the packet for inspection.
                if state == "full":
                    before_png = (dest / old[name]).read_bytes()
                    after_png = (dest / filename).read_bytes()
                    if before_png != after_png:
                        score += changed_area(decode(before_png), decode(after_png))
            files[("After " if baseline else "") + state if is_dialog else ("After" if baseline else "Screenshot")] = filename
        result = dict(route=route, template=record["template"], reasons=record["reasons"],
                      statuses={"after": record["statuses"], "before": before.get("statuses", {})},
                      notes=record["notes"] + ["Before: " + text for text in before.get("notes", [])],
                      screenshot_details=before.get("screenshot_details", {}) | record["screenshot_details"],
                      images=[dict(label=key, files=value) for key, value in grouped.items()])
        if baseline:
            result["changed_pixels"] = score
        records.append(result)
    if baseline:
        records.sort(key=lambda item: -item["changed_pixels"])
    return records


def write_blind_packet(dest, candidate, prompt):
    blind = dest / "blind"
    blind.mkdir()
    views = {}
    for route, record in sorted(candidate.items()):
        for view, filename in record["images"].items():
            name = f"view-{len(views) + 1:03}.png"
            shutil.copyfile(dest / filename, blind / name)
            views[name] = dict(route=route, template=record["template"], view=view,
                               screenshot_details=record["screenshot_details"][filename])
    (blind / PROMPT_PATH.name).write_text(prompt, encoding="utf-8")
    (blind / "manifest.json").write_text(json.dumps(views, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def run(args):
    config = load_config(args.config)
    args.analytics_hosts = config.get("analytics_hosts", [])
    selection = selected_routes(config, args)
    if args.out.exists():
        raise ValueError("--out must name a new directory")
    prompt = args.repo / PROMPT_PATH
    if not prompt.is_file():
        prompt = Path(__file__).resolve().parents[1] / PROMPT_PATH
    if not prompt.is_file():
        raise ValueError(f"missing review prompt: {args.repo / PROMPT_PATH}")
    prompt_text = prompt.read_text(encoding="utf-8")
    if any(line.strip().casefold() == "## calibration" for line in prompt_text.splitlines()):
        raise ValueError(f"review prompt contains a calibration section: {prompt}; vendor the updated prompt")
    base_url = origin_url(parse_origin(args.base_url, loopback=True)) if args.base_url else None
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".site-review-", dir=args.out.parent) as scratch:
        dest = Path(scratch) / "packet"
        dest.mkdir()
        candidate, blocked_after = capture(args, config, config["base_url"], selection, dest, "after")
        baseline, blocked_before = capture(args, config, base_url, selection, dest, "before") if base_url else ({}, [])
        records = records_for(candidate, baseline, dest)
        (dest / PROMPT_PATH.name).write_text(prompt_text, encoding="utf-8")
        write_blind_packet(dest, candidate, prompt_text)
        blocked_images = {"after": blocked_after, "before": blocked_before}
        manifest = dict(site=config["name"], base_url=base_url, candidate_url=config["base_url"],
                        routes=records, blocked_images=blocked_images)
        (dest / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        (dest / "index.html").write_text(contact_sheet(records, blocked_images), encoding="utf-8")
        dest.rename(args.out)
    print(args.out.resolve() / "index.html")
    return int(any(record["notes"] or any(code != 200 for code in record["statuses"]["after"].values()) for record in records))


def main(argv=None):
    ap = parser(__doc__, browser=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--repo", type=Path, default=Path.cwd())
    group = ap.add_mutually_exclusive_group()
    group.add_argument("--changed", type=Path, metavar="ROUTES_FILE", help="explicit routes in JSON or one per line")
    group.add_argument("--base-ref", help="Git ref for route-map selection")
    ap.add_argument("--base-url", help="loopback URL serving the comparison build")
    ap.add_argument("--audit", type=Path, help="JSON report from site_audit.py")
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
