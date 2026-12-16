"""Exercise the installed CLI from a separate directory against a local HTTP stub."""

import json
import os
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "scripts" / "shortcut_api.py"
BOOK = (ROOT / "evals" / "fixtures" / "sales.xlsx").read_bytes()
FILE_ID = "00000000-0000-4000-8000-000000000001"


class Stub(BaseHTTPRequestHandler):
    def do_GET(self):
        data = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.calls.append((self.command, self.path, data))
        if self.headers.get("Authorization") != "Bearer local-test" or not self.server.replies:
            self.send_error(400)
            return
        reply = self.server.replies.pop(0)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(reply if isinstance(reply, bytes) else json.dumps(reply).encode())

    do_POST = do_GET

    def log_message(self, *args):
        pass


class CliTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.cwd = Path(work.name)
        self.server = HTTPServer(("127.0.0.1", 0), Stub)
        self.addCleanup(self.server.server_close)
        self.server.calls = []
        self.server.replies = []
        thread = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(self.server.shutdown)

    def cli(self, *args, code=0, key="local-test"):
        result = subprocess.run(
            ["uv", "run", str(CLI), *args], cwd=self.cwd, timeout=60,
            env=dict(os.environ, SHORTCUT_API_KEY=key, NO_PROXY="127.0.0.1", no_proxy="127.0.0.1",
                     SHORTCUT_API_BASE=f"http://127.0.0.1:{self.server.server_port}"),
            text=True, capture_output=True,
        )
        self.assertEqual(result.returncode, code, result.stderr)
        self.assertFalse(self.server.replies, "Expected more requests")
        return json.loads(result.stdout) if result.stdout else None

    def test_verify_requires_key_and_hides_secret(self):
        self.cli("verify", key="", code=2)
        self.assertFalse(self.server.calls)
        self.server.replies = [{"success": True, "webhookSecret": "private"}]
        self.assertEqual(self.cli("verify"), {"success": True})

    def test_create_wait_and_download(self):
        self.server.replies = [
            {"runId": "r1", "status": "queued"}, {"status": "finalizing"},
            {"status": "completed", "downloadUrl": "/r1/download", "summary": "Done"}, BOOK,
        ]
        out = self.cli("run", "--prompt", "Create", "--interval", "0", "-o", "out.xlsx")
        self.assertEqual(out["summary"], "Done")
        self.assertEqual((self.cwd / out["output"]).read_bytes(), BOOK)
        self.assertEqual([call[:2] for call in self.server.calls],
                         [("POST", "/"), ("GET", "/r1"), ("GET", "/r1"), ("GET", "/r1/download")])

    def test_ask_upload_and_summary_without_workbook(self):
        (self.cwd / "sales.xlsx").write_bytes(BOOK)
        self.server.replies = [
            {"fileId": FILE_ID}, {"runId": "r2", "status": "running"},
            {"status": "completed", "summary": "Six rows"},
        ]
        out = self.cli("run", "--init-file", "sales.xlsx", "--mode", "ask", "--prompt", "Review")
        self.assertIn(BOOK, self.server.calls[0][2])
        self.assertEqual(json.loads(self.server.calls[1][2]),
                         {"initFile": FILE_ID, "mode": "ask", "prompt": "Review"})
        self.assertIsNone(out["output"])
        self.assertEqual(out["summary"], "Six rows")
        self.assertFalse((self.cwd / "result.xlsx").exists())
        self.assertEqual((self.cwd / "sales.xlsx").read_bytes(), BOOK)

    def test_edit_with_uploaded_input_and_artifact(self):
        (self.cwd / "sales.xlsx").write_bytes(BOOK)
        self.server.replies = [
            {"fileId": FILE_ID}, {"runId": "r4", "status": "running"},
            {"status": "completed", "downloadUrl": "/r4/download", "artifacts": ["audit.csv"]},
            BOOK, b"item,amount\nA,42\n",
        ]
        out = self.cli("run", "--prompt", "Add profit", "--init-file", "sales.xlsx",
                       "--artifacts", "-o", "enriched.xlsx")
        self.assertEqual(json.loads(self.server.calls[1][2])["initFile"], FILE_ID)
        self.assertEqual(out["output"], "enriched.xlsx")
        self.assertEqual((self.cwd / "enriched.xlsx").read_bytes(), BOOK)
        self.assertEqual(self.server.calls[-1][:2], ("GET", "/r4/artifacts/audit.csv"))
        self.assertEqual((self.cwd / out["downloadedArtifacts"][0]).read_bytes(), b"item,amount\nA,42\n")

    def test_cancelled_is_terminal(self):
        self.server.replies = [{"runId": "r3", "status": "cancelled"}]
        out = self.cli("wait", "r3", "--timeout", "0", code=1)
        self.assertEqual(out["status"], "cancelled")
        self.assertEqual(len(self.server.calls), 1)

    def test_async_workflow_reuses_file_id(self):
        (self.cwd / "input.xlsx").write_bytes(BOOK)
        self.server.replies = [{"fileId": FILE_ID}]
        uploaded = self.cli("upload", "input.xlsx")
        self.server.replies = [{"runId": "r5", "status": "queued"}]
        job = self.cli("submit", "--prompt", "Review", "--mode", "ask",
                       "--init-file", uploaded["fileId"])
        self.assertEqual(json.loads(self.server.calls[-1][2])["initFile"], FILE_ID)
        self.server.replies = [{"status": "running"}]
        self.assertEqual(self.cli("status", job["runId"])["status"], "running")
        self.server.replies = [{"status": "completed", "summary": "OK"}]
        self.assertEqual(self.cli("wait", job["runId"])["summary"], "OK")
        self.assertEqual([call[:2] for call in self.server.calls],
                         [("POST", "/upload"), ("POST", "/"), ("GET", "/r5"), ("GET", "/r5")])

    def test_list_and_retrieve_existing_outputs(self):
        self.server.replies = [{"skills": [{"id": "team:test:review"}]}]
        self.assertEqual(self.cli("skills")["skills"][0]["id"], "team:test:review")
        self.server.replies = [{"runs": [{"runId": "r6"}]}]
        job = self.cli("runs", "--limit", "1", "--offset", "3")["runs"][0]["runId"]
        self.server.replies = [BOOK]
        self.cli("download", job, "-o", "result.xlsx")
        self.assertEqual((self.cwd / "result.xlsx").read_bytes(), BOOK)
        self.server.replies = [b"report"]
        self.cli("artifact", job, "notes.txt", "-o", "summary.txt")
        self.assertEqual((self.cwd / "summary.txt").read_bytes(), b"report")
        self.assertEqual([call[1] for call in self.server.calls],
                         ["/skills", "/?limit=1&offset=3", "/r6/download", "/r6/artifacts/notes.txt"])
