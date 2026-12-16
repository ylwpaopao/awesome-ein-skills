#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "requests==2.32.5",
# ]
# ///
"""CLI for the Shortcut AI Spreadsheets API (https://api.shortcut.ai/api/spreadsheets).

Reads the API key from the SHORTCUT_API_KEY environment variable.

Commands:
  verify                       Check the API key (webhook secret hidden by default)
  upload FILE                  Upload a file, print its fileId
  submit --prompt ...          Submit a job (auto-uploads local files), print runId
  status RUN_ID                One-shot job status check
  wait RUN_ID                  Poll until the job reaches a terminal state
  download RUN_ID [-o FILE]    Download the result .xlsx of a completed job
  artifact RUN_ID NAME [-o F]  Download one artifact produced by a job
  runs [--limit N --offset N]  List past runs
  skills                       List available skill IDs usable with submit --skill
  run --prompt ...             Submit, wait, download the workbook if present

Progress goes to stderr. Parse the entire stdout as a single JSON object.
"""

import argparse
import json
import os
import re
import sys
import time
import uuid
from pathlib import Path

import requests

BASE_URL = os.environ.get(
    "SHORTCUT_API_BASE", "https://api.shortcut.ai/api/spreadsheets"
).rstrip("/")

TERMINAL_STATUSES = {"completed", "failed", "error", "cancelled"}

MISSING_KEY_MSG = """\
ERROR: SHORTCUT_API_KEY environment variable is not set.

Create a key at https://shortcut.ai/?openSettings=api-keys and supply it
through the process environment. Keep it out of chat and shell history.
"""


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def emit(obj: dict) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def die(msg: str, code: int = 1) -> None:
    log(f"ERROR: {msg}")
    sys.exit(code)


def get_session() -> requests.Session:
    key = os.environ.get("SHORTCUT_API_KEY")
    if not key:
        print(MISSING_KEY_MSG, file=sys.stderr)
        sys.exit(2)
    s = requests.Session()
    s.headers["Authorization"] = f"Bearer {key}"
    return s


def check_response(resp: requests.Response, context: str) -> None:
    """Exit with a friendly message on API errors."""
    if resp.ok:
        return
    try:
        body = resp.json()
        detail = body.get("message") or body.get("error") or resp.text
    except ValueError:
        detail = resp.text[:500]
    hints = {
        401: "Invalid or expired API key. Check SHORTCUT_API_KEY.",
        402: "Insufficient credits. Top up at https://shortcut.ai",
        403: "This run belongs to a different API key.",
        404: "Not found — check the runId / filename.",
        409: "Result not ready — the job has not completed yet.",
        413: "File too large.",
        429: "Rate limited. Wait before retrying.",
    }
    hint = hints.get(resp.status_code, "")
    die(f"{context}: HTTP {resp.status_code} — {detail}" + (f" ({hint})" if hint else ""))


def is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------- commands


def cmd_verify(args: argparse.Namespace) -> None:
    s = get_session()
    resp = s.get(f"{BASE_URL}/verify", timeout=30)
    check_response(resp, "verify")
    body = resp.json()
    log("API key is valid.")
    if not args.show_secret:
        body.pop("webhookSecret", None)
    emit(body)


def upload_file(s: requests.Session, path: Path) -> str:
    if not path.is_file():
        die(f"File not found: {path}")
    log(f"Uploading {path.name} ({path.stat().st_size} bytes)...")
    with path.open("rb") as fh:
        resp = s.post(f"{BASE_URL}/upload", files={"file": (path.name, fh)}, timeout=300)
    check_response(resp, f"upload {path.name}")
    file_id = resp.json()["fileId"]
    log(f"Uploaded {path.name} -> fileId {file_id}")
    return file_id


def cmd_upload(args: argparse.Namespace) -> None:
    s = get_session()
    file_id = upload_file(s, Path(args.file))
    emit({"fileId": file_id})


def resolve_file_ref(s: requests.Session, ref: str) -> str:
    """Accept either an already-uploaded fileId (UUID) or a local path to upload."""
    if is_uuid(ref):
        return ref
    return upload_file(s, Path(ref))


def submit_job(s: requests.Session, args: argparse.Namespace) -> str:
    payload: dict = {"prompt": args.prompt}
    if args.init_file:
        payload["initFile"] = resolve_file_ref(s, args.init_file)
    if args.context_file:
        if len(args.context_file) > 5:
            die("At most 5 context files are allowed.")
        payload["contextFiles"] = [resolve_file_ref(s, f) for f in args.context_file]
    if args.mode != "action":
        payload["mode"] = args.mode
    if args.timeout_ms:
        payload["timeoutMs"] = args.timeout_ms
    if args.webhook_url:
        payload["webhookUrl"] = args.webhook_url
    if args.skill:
        payload["skills"] = args.skill

    log("Submitting job...")
    resp = s.post(BASE_URL, json=payload, timeout=60)
    check_response(resp, "submit")
    body = resp.json()
    log(f"Job submitted: runId={body['runId']} status={body['status']}")
    return body["runId"]


def cmd_submit(args: argparse.Namespace) -> None:
    s = get_session()
    run_id = submit_job(s, args)
    emit({"runId": run_id})


def fetch_status(s: requests.Session, run_id: str) -> dict:
    resp = s.get(f"{BASE_URL}/{run_id}", timeout=30)
    check_response(resp, "status")
    return resp.json()


def cmd_status(args: argparse.Namespace) -> None:
    s = get_session()
    emit(fetch_status(s, args.run_id))


def wait_for_completion(s: requests.Session, run_id: str, interval: float, timeout: float) -> dict:
    start = time.monotonic()
    while True:
        body = fetch_status(s, run_id)
        status = body["status"]
        elapsed = int(time.monotonic() - start)
        if status in TERMINAL_STATUSES:
            log(f"Job {run_id} finished with status '{status}' after {elapsed}s.")
            return body
        log(f"[{elapsed}s] status={status}, polling again in {interval:.0f}s...")
        if time.monotonic() - start > timeout:
            die(f"Timed out after {timeout:.0f}s waiting for job {run_id} "
                f"(still '{status}'). Re-run: shortcut_api.py wait {run_id}")
        time.sleep(interval)


def cmd_wait(args: argparse.Namespace) -> None:
    s = get_session()
    body = wait_for_completion(s, args.run_id, args.interval, args.timeout)
    emit(body)
    if body["status"] != "completed":
        sys.exit(1)


def download_result(s: requests.Session, run_id: str, out: Path) -> None:
    log(f"Downloading result of {run_id}...")
    resp = s.get(f"{BASE_URL}/{run_id}/download", timeout=300)
    check_response(resp, "download")
    out.write_bytes(resp.content)
    log(f"Saved {len(resp.content)} bytes to {out}")


def cmd_download(args: argparse.Namespace) -> None:
    s = get_session()
    out = Path(args.output)
    download_result(s, args.run_id, out)
    emit({"runId": args.run_id, "output": str(out)})


def cmd_artifact(args: argparse.Namespace) -> None:
    s = get_session()
    out = Path(args.output or args.filename)
    resp = s.get(f"{BASE_URL}/{args.run_id}/artifacts/{args.filename}", timeout=300)
    check_response(resp, f"artifact {args.filename}")
    out.write_bytes(resp.content)
    log(f"Saved artifact {args.filename} ({len(resp.content)} bytes) to {out}")
    emit({"runId": args.run_id, "artifact": args.filename, "output": str(out)})


def cmd_runs(args: argparse.Namespace) -> None:
    s = get_session()
    resp = s.get(BASE_URL, params={"limit": args.limit, "offset": args.offset}, timeout=30)
    check_response(resp, "list runs")
    emit(resp.json())


def cmd_skills(args: argparse.Namespace) -> None:
    s = get_session()
    resp = s.get(f"{BASE_URL}/skills", timeout=30)
    check_response(resp, "list skills")
    emit(resp.json())


def cmd_run(args: argparse.Namespace) -> None:
    s = get_session()
    run_id = submit_job(s, args)
    body = wait_for_completion(s, run_id, args.interval, args.timeout)

    if body["status"] != "completed":
        emit(body)
        detail = f": {body['error']}" if body.get("error") else ""
        die(f"Job {run_id} ended with status '{body['status']}'{detail}")

    # A completed run can return only a summary or additional artifacts.
    output = None
    if body.get("downloadUrl"):
        download_result(s, run_id, Path(args.output))
        output = args.output

    artifacts = body.get("artifacts") or []
    downloaded = []
    if args.artifacts and artifacts:
        art_dir = Path(args.artifacts_dir)
        art_dir.mkdir(parents=True, exist_ok=True)
        for name in artifacts:
            # Guard against path traversal in server-provided filenames
            safe = art_dir / Path(name).name
            resp = s.get(f"{BASE_URL}/{run_id}/artifacts/{name}", timeout=300)
            check_response(resp, f"artifact {name}")
            safe.write_bytes(resp.content)
            log(f"Saved artifact {name} -> {safe}")
            downloaded.append(str(safe))

    emit({
        "runId": run_id,
        "status": "completed",
        "output": output,
        "summary": body.get("summary"),
        "artifacts": artifacts,
        "downloadedArtifacts": downloaded,
    })


# ---------------------------------------------------------------- parser


def add_submit_options(p: argparse.ArgumentParser) -> None:
    p.add_argument("--prompt", required=True, help="Natural language task description")
    p.add_argument("--init-file", metavar="PATH_OR_ID",
                   help="Initial Excel file: local path (auto-uploaded) or existing fileId")
    p.add_argument("--context-file", metavar="PATH_OR_ID", action="append", default=[],
                   help="Context file (repeatable, max 5): local path or fileId")
    p.add_argument("--mode", choices=["action", "ask"], default="action",
                   help="'action' edits the spreadsheet; 'ask' is read-only analysis")
    p.add_argument("--timeout-ms", type=int,
                   help="Server-side job timeout in ms")
    p.add_argument("--webhook-url", help="URL to POST when the job completes/fails")
    p.add_argument("--skill", action="append", default=[],
                   help="Skill ID from the 'skills' command (repeatable; one recommended)")


def add_poll_options(p: argparse.ArgumentParser) -> None:
    p.add_argument("--interval", type=float, default=10,
                   help="Polling interval in seconds (default 10)")
    p.add_argument("--timeout", type=float, default=1900,
                   help="Client-side max wait in seconds (default 1900)")


def main() -> None:
    ap = argparse.ArgumentParser(
        prog="shortcut_api.py",
        description="Shortcut AI Spreadsheets API client (key from $SHORTCUT_API_KEY)")
    sub = ap.add_subparsers(dest="command", required=True)

    p = sub.add_parser("verify", help="Verify the API key")
    p.add_argument("--show-secret", action="store_true",
                   help="Include the webhook HMAC secret in the output")
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("upload", help="Upload a file, print its fileId")
    p.add_argument("file")
    p.set_defaults(func=cmd_upload)

    p = sub.add_parser("submit", help="Submit a job, print runId (does not wait)")
    add_submit_options(p)
    p.set_defaults(func=cmd_submit)

    p = sub.add_parser("status", help="One-shot status check")
    p.add_argument("run_id")
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("wait", help="Poll a job until it finishes")
    p.add_argument("run_id")
    add_poll_options(p)
    p.set_defaults(func=cmd_wait)

    p = sub.add_parser("download", help="Download the result .xlsx")
    p.add_argument("run_id")
    p.add_argument("-o", "--output", default="result.xlsx")
    p.set_defaults(func=cmd_download)

    p = sub.add_parser("artifact", help="Download one artifact of a job")
    p.add_argument("run_id")
    p.add_argument("filename")
    p.add_argument("-o", "--output")
    p.set_defaults(func=cmd_artifact)

    p = sub.add_parser("runs", help="List past runs")
    p.add_argument("--limit", type=int, default=50)
    p.add_argument("--offset", type=int, default=0)
    p.set_defaults(func=cmd_runs)

    p = sub.add_parser("skills", help="List available skill IDs")
    p.set_defaults(func=cmd_skills)

    p = sub.add_parser("run", help="Submit, wait and download the workbook if present")
    add_submit_options(p)
    add_poll_options(p)
    p.add_argument("-o", "--output", default="result.xlsx")
    p.add_argument("--artifacts", action="store_true",
                   help="Also download all artifacts the job produced")
    p.add_argument("--artifacts-dir", default="artifacts",
                   help="Directory for downloaded artifacts (default ./artifacts)")
    p.set_defaults(func=cmd_run)

    args = ap.parse_args()
    try:
        args.func(args)
    except requests.ConnectionError as e:
        die(f"Network error talking to {BASE_URL}: {e}")
    except requests.Timeout:
        die("Request timed out. Check your network and retry.")
    except KeyboardInterrupt:
        die("Interrupted.", code=130)


if __name__ == "__main__":
    main()
