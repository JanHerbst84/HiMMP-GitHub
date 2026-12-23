"""Queue overdue website snapshots and visual reviews through the general-tools reminder ledger."""

import hashlib
import json
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

from _site_harness import cli, load_config, parser
from site_freshness import freshness_args, report_freshness

DEFAULT_SENDER = Path.home() / "github/general-tools/tools/remind_email.py"
VISUAL_RECEIPT = "website-visual-review-"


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


def notified_findings(receipts):
    covered = defaultdict(set)
    unresolved = []
    for identity, receipt in receipts.items():
        if not identity.startswith(VISUAL_RECEIPT) or not isinstance(receipt, dict):
            continue
        status = receipt.get("status")
        if status == "sending":
            unresolved.append(identity)
        if status not in ("sent", "sending"):
            continue
        group = receipt.get("group", "")
        if isinstance(group, str) and group.startswith(VISUAL_RECEIPT):
            scope, _, encoded_findings = group.partition(":")
            members = json.loads(encoded_findings)
            if not isinstance(members, list) or not all(isinstance(member, str) for member in members):
                raise ValueError(f"invalid visual review receipt group for {identity!r}")
            covered[scope].update(members)
    return covered, unresolved


def review_milestones(config, root, reviews, *, covered=None, unresolved=()):
    covered = {} if covered is None else covered
    by_ledger_date = defaultdict(list)
    for review in reviews:
        by_ledger_date[review.path.relative_to(root), review.due.isoformat()].append(review)
    for (path, due), findings in by_ledger_date.items():
        key = json.dumps([config["name"], path.as_posix(), due])
        scope = VISUAL_RECEIPT + hashlib.sha256(key.encode()).hexdigest()
        new_findings = [review for review in findings if review.identity not in covered.get(scope, ())]
        if not new_findings or scope in unresolved:
            continue
        # The sender persists group metadata with its atomic sent/sending receipt.
        # A unique group per batch preserves its normal reminder selection behavior.
        members = sorted({review.identity for review in new_findings})
        group = f"{scope}:{json.dumps(members)}"
        entries = "\n".join(f"- {review.identity} (line {review.line}, owner: {review.owner})" for review in new_findings)
        yield {
            "id": VISUAL_RECEIPT + hashlib.sha256(group.encode()).hexdigest(),
            "group": group,
            "date": due,
            "subject": f"{config['name']} — overdue visual reviews for {due}",
            "note": f"{path}\n\nReview date: {due}\n\n{entries}",
            "prompt": (f"In {root}, read the visual-review ledger {path} and review the deferred findings "
                       f"scheduled for {due} with their recorded owners. Record each agreed disposition or next review date. "
                       "Stop before publishing or deploying."),
        }


def run(args):
    config = load_config(args.config)
    rows = report_freshness(config, args.repo, args.date)
    for row in rows:
        if "error" in row:
            print(f"{row['name']}: {row['error']}", file=sys.stderr)
    due = milestones(config, args.repo, rows)
    problems = int(any("error" in row for row in rows))
    if args.visual_reviews:
        from visual_review_ledger import report_ledgers, summary_ledgers

        reviews = []
        root = args.repo.resolve()
        try:
            ledgers, scan_errors = summary_ledgers(root, config)
            verdict = report_ledgers(ledgers, args.date, summary=True, overdue=reviews, scan_errors=scan_errors)
        except (OSError, ValueError) as exc:
            print(exc, file=sys.stderr)
            verdict = 2
        problems = max(problems, verdict)
        try:
            try:
                receipts = json.loads(args.ledger.read_text(encoding="utf-8"))
            except FileNotFoundError:
                receipts = {}
            if not isinstance(receipts, dict):
                raise ValueError("expected a receipt object")
            covered, unresolved = notified_findings(receipts)
        except (OSError, ValueError) as exc:
            print(f"{args.ledger}: {exc}", file=sys.stderr)
            return 2
        for identity in unresolved:
            print(f"warning: milestone {identity!r} has an unresolved sending receipt; verify delivery", file=sys.stderr)
        if unresolved:
            problems = max(problems, 1)
        due.extend(review_milestones(config, root, reviews, covered=covered, unresolved=unresolved))
    if not due:
        print("No overdue items to email." if args.visual_reviews else "No overdue snapshot dates.")
        return problems
    with tempfile.TemporaryDirectory(prefix="site-reminders-") as scratch:
        queue = Path(scratch) / "milestones.json"
        queue.write_text(json.dumps(due, ensure_ascii=False), encoding="utf-8")
        cmd = [sys.executable, str(args.sender), "--milestones", str(queue), "--ledger", str(args.ledger),
               "--date", args.date.isoformat()]
        if not args.send:
            cmd.append("--dry-run")
        returncode = subprocess.run(cmd, check=False).returncode
        return 2 if problems == 2 else returncode or problems


def main(argv=None):
    ap = parser(__doc__)
    freshness_args(ap)
    ap.add_argument("--ledger", required=True, type=Path, help="persistent general-tools receipt ledger")
    ap.add_argument("--sender", type=Path, default=DEFAULT_SENDER)
    ap.add_argument("--visual-reviews", action="store_true", help="also run the full visual ledger summary and queue overdue reviews")
    ap.add_argument("--send", action="store_true", help="send due email using the existing allowlisted route")
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
