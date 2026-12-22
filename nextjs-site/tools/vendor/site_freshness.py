"""Report dates and refresh ownership for website data snapshots."""

import datetime as dt
import json
import re
from pathlib import Path

from _site_harness import cli, load_config, parser, repo_file


def data_at(value, path):
    for key in path:
        if isinstance(value, list) and key.isdecimal():
            value = value[int(key)]
        else:
            value = value[key]
    return value


def date_values(source, root, *, cache):
    file = repo_file(root, source["file"])
    if file not in cache:
        cache[file] = file.read_text(encoding="utf-8-sig")
    text = cache[file]
    if "regex" in source:
        pattern = re.compile(source["regex"], re.MULTILINE)
        if pattern.groups != 1:
            raise ValueError("freshness date regex must have exactly one capture group")
        captures = {match[1] for match in pattern.finditer(text)}
        if len(captures) != 1:
            raise ValueError("freshness date regex must capture one distinct date")
        return [("", captures.pop())]
    parsed = json.loads(text)
    if "metrics" in source:
        metrics = parsed["metrics"]
        return [(key, metrics[key]["as_of"]) for key in source["metrics"]]
    return [("", data_at(parsed, source["key"]))]


def read_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("expected YYYY-MM-DD")
    return dt.date.fromisoformat(value)


def report_freshness(config, root, today):
    rows = []
    cache = {}
    for item in config.get("freshness", []):
        base = {key: item[key] for key in ("name", "owner", "refresh", "max_age_days")}
        base["file"] = item["source"]["file"]
        base.update(as_of=None, display_date=None, due=None, age_days=None, overdue=False)
        try:
            values = date_values(item["source"], root, cache=cache)
        except (OSError, ValueError, re.error, TypeError, KeyError, IndexError) as exc:
            rows.append(dict(base, error=str(exc)))
            continue
        for key, value in values:
            row = dict(base, name=f"{base['name']} / {key}" if key else base["name"])
            try:
                date_format = item["source"].get("date_format")
                if date_format and isinstance(value, str):
                    date = dt.datetime.strptime(value, date_format).date()
                else:
                    date = read_date(value)
                if date > today:
                    raise ValueError("snapshot date is in the future")
                due = date + dt.timedelta(days=item["max_age_days"] + 1)
            except (ValueError, OverflowError) as exc:
                rows.append(dict(row, error=str(exc)))
                continue
            rows.append(dict(row, as_of=date.isoformat(), display_date=value, due=due.isoformat(), age_days=(today - date).days,
                             overdue=today >= due))
    return rows


def run(args):
    config = load_config(args.config)
    rows = report_freshness(config, args.repo, args.date)
    if args.json:
        print(json.dumps({"site": config["name"], "date": args.date.isoformat(), "items": rows}, indent=2))
    else:
        print("Item | As of | Age (days) | Maximum | Status | Owner | Refresh")
        print("--- | --- | --- | --- | --- | --- | ---")
        for row in rows:
            status = "overdue" if row["overdue"] else "current"
            if "error" in row:
                status = f"unavailable ({row['error']})"
            age = row["age_days"] if row["age_days"] is not None else "—"
            print(f"{row['name']} | {row['as_of'] or '—'} | {age} | {row['max_age_days']} | "
                  f"{status} | {row['owner']} | {row['refresh']}")
    return int(args.strict and any(row["overdue"] or "error" in row for row in rows))


def freshness_args(ap):
    ap.add_argument("--repo", type=Path, default=Path.cwd())
    ap.add_argument("--date", type=read_date, default=dt.date.today(), help="reporting date (YYYY-MM-DD)")


def main(argv=None):
    ap = parser(__doc__)
    freshness_args(ap)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true", help="fail on overdue or unavailable dates")
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
