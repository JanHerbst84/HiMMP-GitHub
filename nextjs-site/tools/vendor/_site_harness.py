"""Shared configuration, route selection and CLI utilities for the website harness."""

import argparse
import fnmatch
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

from _cdp_browser import QAError, is_loopback_host

SCHEMA = Path(__file__).resolve().parents[1] / "docs" / "site-harness.schema.json"
DIALOG_WIDTHS = (1024, 1440)


def validate(value, spec, where):
    if choices := spec.get("oneOf"):
        matches = 0
        for choice in choices:
            try:
                validate(value, choice, where)
            except ValueError:
                continue
            matches += 1
        if matches != 1:
            raise ValueError(f"{where}: expected exactly one supported source shape")
        return
    if "enum" in spec and value not in spec["enum"]:
        raise ValueError(f"{where}: expected one of {spec['enum']}")
    types = {"object": dict, "array": list, "string": str, "integer": int, "boolean": bool}
    kind = spec.get("type")
    if kind and type(value) is not types[kind]:
        raise ValueError(f"{where}: expected {kind}")
    if kind == "object":
        missing = set(spec.get("required", ())) - value.keys()
        if missing:
            raise ValueError(f"{where}: missing {', '.join(sorted(missing))}")
        for key, item in value.items():
            if not key.strip():
                raise ValueError(f"{where}: blank key")
            rule = spec.get("properties", {}).get(key, spec.get("additionalProperties", False))
            if rule is False:
                raise ValueError(f"{where}: unknown field {key}")
            validate(item, rule, f"{where}.{key}")
    elif kind == "array":
        if len(value) < spec.get("minItems", 0):
            raise ValueError(f"{where}: too few entries")
        for index, item in enumerate(value):
            validate(item, spec["items"], f"{where}[{index}]")
        if spec.get("uniqueItems") and len(set(value)) != len(value):
            raise ValueError(f"{where}: duplicate entries")
    elif kind == "integer":
        if value < spec.get("minimum", 1) or value > spec.get("maximum", float("inf")):
            raise ValueError(f"{where}: value outside permitted range")
    elif kind == "string":
        if not value.strip() or ("pattern" in spec and not re.search(spec["pattern"], value)):
            raise ValueError(f"{where}: invalid value {value!r}")


def parse_origin(url, *, loopback=False):
    if any(ch.isspace() or ord(ch) < 32 for ch in url) or "\\" in url:
        raise ValueError(f"invalid origin {url!r}")
    parts = urlsplit(url)
    scheme = "http" if loopback else "https"
    host = parts.hostname
    if (parts.scheme != scheme or not host or parts.username is not None
            or parts.path not in ("", "/") or "?" in url or "#" in url
            or not 0 < (parts.port if parts.port is not None else 80) <= 65535
            or (loopback and not is_loopback_host(host))):
        raise ValueError(f"expected {'loopback HTTP' if loopback else 'HTTPS'} origin, got {url!r}")
    # Keep one spelling between Chrome, CDP and the relay, including IDNA hosts.
    host = host.encode("idna").decode("ascii").lower()
    return scheme, host, parts.port or (80 if loopback else 443)


def origin_url(origin):
    scheme, host, port = origin
    authority = f"[{host}]" if ":" in host else host
    return f"{scheme}://{authority}" + (f":{port}" if port != (443 if scheme == "https" else 80) else "")


def unique_index(items, field):
    result = {item[field]: item for item in items}
    if len(result) != len(items):
        raise ValueError(f"duplicate {field} entries")
    return result


def load_config(path):
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    config = json.loads(path.read_text(encoding="utf-8-sig"))
    validate(config, schema, "config")
    for key, spec in schema["properties"].items():
        if "default" in spec:
            config.setdefault(key, spec["default"])
    config["base_url"] = origin_url(parse_origin(config["base_url"], loopback=True))
    if "live_url" in config:
        config["live_url"] = origin_url(parse_origin(config["live_url"]))
    routes = unique_index(config["routes"], "path")
    for path in [route for paths in config.get("route_map", {}).values() for route in paths] + [
        dialog["route"] for dialog in config.get("dialogs", {}).values()
    ]:
        if path not in routes:
            raise ValueError(f"route not listed in routes: {path}")
    for host in config.get("analytics_hosts", []):
        if not re.fullmatch(r"[a-zA-Z0-9.-]+", host.strip(".")):
            raise ValueError(f"expected an analytics hostname: {host!r}")
    unique_index(config.get("freshness", []), "name")
    if live := config.get("live_checks"):
        names = unique_index(live["pages"], "path")
        for path, page in names.items():
            if path not in routes:
                raise ValueError(f"live check route not listed in routes: {path}")
            status = page.get("status", 200)
            if status in (204, 205) or 300 <= status < 400:
                raise ValueError(f"live check status must describe a final document response: {path}")
            if status == 200 and not page.get("text"):
                raise ValueError(f"live check page expecting 200 requires text: {path}")
        if "dialog" in live:
            dialog = config.get("dialogs", {}).get(live["dialog"])
            if not dialog or dialog["route"] not in names:
                raise ValueError("live_checks.dialog must name a dialog on a live check page")
            if names[dialog["route"]].get("status", 200) != 200:
                raise ValueError("live_checks.dialog requires a page expecting 200")
    return config


def route_options(config, route, width):
    return {
        "route": route["path"],
        "width": width,
        "selectors": config.get("selectors", {}) | route.get("selectors", {}),
        "fonts": config.get("fonts", {}) | route.get("fonts", {}),
        "measure_max": config["measure_max"],
    }


def blocked_host(host, hosts):
    host = host.lower().rstrip(".")
    return any(host == name or host.endswith("." + name) for name in hosts)


def git_changes(repo, base):
    revision = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", f"{base}^{{commit}}"], cwd=repo, text=True
    ).strip()
    return [name for name in subprocess.check_output(
        ["git", "diff", "--merge-base", "--name-only", "-z", "--no-renames", revision, "--"], cwd=repo
    ).decode("utf-8").split("\0") if name]


def matches(path, pattern):
    # Square brackets are literal path characters, including in Next.js segments.
    escaped = pattern.replace("[", "[[]")
    return fnmatch.fnmatchcase(path, escaped) or (
        pattern.startswith("**/") and matches(path, pattern[3:])
    ) or ("/**/" in pattern and matches(path, pattern.replace("/**/", "/", 1)))


def repo_file(repo, name):
    path = Path(name)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"expected a repository-relative path: {name!r}")
    root = repo.resolve()
    result = (root / path).resolve()
    if not result.is_relative_to(root):
        raise ValueError(f"path outside repository: {name!r}")
    return result


def parser(description, *, browser=False):
    result = argparse.ArgumentParser(description=description)
    result.add_argument("config", type=Path)
    if browser:
        result.add_argument("--chrome", help="Chrome or Chromium executable")
        result.add_argument("--timeout", default=15, type=int, help="per-operation timeout, seconds")
    return result


def emit(findings, *, as_json=False, **extra):
    if as_json:
        print(json.dumps({"findings": findings, **extra}, indent=2, ensure_ascii=False))
    else:
        for item in findings:
            annotation = " [advisory]" if item.get("advisory") else ""
            print(f"{item['code']}{annotation} | {item['route']} @ {item['width']} | {item['element']} | "
                  f"{item['measured']} (limit {item['limit']})")
        failures = sum(not item.get("advisory") for item in findings)
        print(f"{failures} finding(s), {len(findings) - failures} advisory.")
    return int(any(not item.get("advisory") for item in findings))


def cli(run, args):
    try:
        return run(args)
    except (QAError, ValueError, OSError, subprocess.CalledProcessError) as exc:
        print(exc, file=sys.stderr)
        return 2
