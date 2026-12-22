"""Queue overdue website snapshots through the general-tools reminder ledger."""

import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from _site_harness import cli, load_config, parser
from site_freshness import freshness_args, report_freshness

DEFAULT_SENDER = Path.home() / "github/general-tools/tools/remind_email.py"


def milestones(config, root, rows):
    result = []
    for row in rows:
        if not row["overdue"]:
            continue
        prompt = (f"In {root.resolve()}, read the website freshness configuration and {row['file']}. "
                  f"Refresh {row['name']} using this procedure: {row['refresh']}. "
                  "Check the source date and rerun the site freshness report. Stop before any publish or deploy.")
        key = json.dumps([config["name"], row["name"], row["due"]])
        identity = "website-freshness-" + hashlib.sha256(key.encode()).hexdigest()
        result.append({
            "id": identity,
            "date": row["due"],
            "subject": f"{config['name']} — refresh {row['name']}",
            "note": f"Snapshot dated {row['as_of']}. Owner: {row['owner']}. {row['refresh']}",
            "prompt": prompt,
        })
    return result


def run(args):
    config = load_config(args.config)
    rows = report_freshness(config, args.repo, args.date)
    for row in rows:
        if "error" in row:
            print(f"{row['name']}: {row['error']}", file=sys.stderr)
    due = milestones(config, args.repo, rows)
    if not due:
        print("No overdue snapshot dates.")
        return int(any("error" in row for row in rows))
    with tempfile.TemporaryDirectory(prefix="site-reminders-") as scratch:
        queue = Path(scratch) / "milestones.json"
        queue.write_text(json.dumps(due, ensure_ascii=False), encoding="utf-8")
        cmd = [sys.executable, str(args.sender), "--milestones", str(queue), "--ledger", str(args.ledger),
               "--date", args.date.isoformat()]
        if not args.send:
            cmd.append("--dry-run")
        return subprocess.run(cmd, check=False).returncode or int(any("error" in row for row in rows))


def main(argv=None):
    ap = parser(__doc__)
    freshness_args(ap)
    ap.add_argument("--ledger", required=True, type=Path, help="persistent general-tools receipt ledger")
    ap.add_argument("--sender", type=Path, default=DEFAULT_SENDER)
    ap.add_argument("--send", action="store_true", help="send due email using the existing allowlisted route")
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
