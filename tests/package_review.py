"""Test the local release in a disposable directory. Requires Python 3.9+ and Node 22+."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

if not __debug__:
    raise RuntimeError("Run this suite without Python optimization, e.g. python3 -E tests/package_review.py")

ROOT = Path(__file__).resolve().parent.parent

# Capture the actual Blob supplied to Worker, and execute its source in an
# isolated JS context with worker globals. No browser or network is involved.
WORKER_TEST = r"""
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const offline = fs.readFileSync('dist/offline.js', 'utf8');
function load(protocol) {
  const window = {};
  vm.runInNewContext(offline, {
    window, location: { protocol }, Blob,
    URL: { createObjectURL: blob => blob, revokeObjectURL() {} },
    Worker: class { constructor(blob) { this.blob = blob; } }, setTimeout() {},
  });
  return window.qpLocalWorker;
}
async function run(input) {
  const worker = load('file:')(input.dialect);
  const messages = [];
  const ctx = {
    console, performance, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    location: { href: 'blob:null/mock' },
    importScripts() { throw Error('Unexpected file import'); },
    postMessage(msg) { messages.push(msg); },
  };
  ctx.self = ctx;
  vm.runInNewContext(await worker.blob.text(), ctx);
  await ctx.onmessage({ data: input });
  assert.equal(messages[0]?.type, 'ready', messages[0]?.error?.message);
  const { result, error } = messages[1];
  assert.ok(result, error?.message);
  return result;
}
(async () => {
  assert.equal(load('http:'), undefined);
  assert.throws(() => load('file:')('postgresql'), /server/);
  const sqlite = await run({ dialect: 'sqlite', query: 'SELECT 40+2' });
  assert.equal(sqlite.steps[0].rows[0][0], 42);
  const proof = await run({ dialect: 'sqlite', query: require('./dist/examples.js')[0].sql });
  assert.equal(proof.kind, 'proof');
  assert.equal((await run({ dialect: 'MySQL', query: 'SELECT 1' })).syntax, true);
})().catch(e => { console.error(e); process.exitCode = 1; });
"""


def check_launcher(project):
    # Simulate the server and browser so this check never binds a real socket.
    for args, port in (([], 0), (["--no-browser", "--port", "8000"], 8000)):
        with patch("http.server.ThreadingHTTPServer") as server, patch("webbrowser.open") as browser:
            server.return_value.server_port = port or 51982
            output = StringIO()
            with patch.object(sys, "argv", ["start.py", *args]), redirect_stdout(output):
                runpy.run_path(str(project / "start.py"), run_name="__main__")
            address, handler = server.call_args.args
            assert address == ("127.0.0.1", port)
            assert Path(handler.keywords["directory"]) == project.resolve() / "dist"
            assert handler.func.extensions_map[".wasm"] == "application/wasm"
            assert handler.func.extensions_map[".js"] == "text/javascript"
            server.return_value.serve_forever.assert_called_once()
            url = f"http://127.0.0.1:{port or 51982}/"
            assert url in output.getvalue()
            if args:
                browser.assert_not_called()
            else:
                browser.assert_called_once_with(url)


def build(directory):
    subprocess.run([sys.executable, "tools/source.py"], cwd=directory, check=True)
    return directory / "dist/QueryProof.zip"


def review(tmp):
    suites = ("all.cjs", "package_review.py", "site-review.cjs", "proof-review.cjs",
              "runner-review.cjs", "ui-review.cjs")
    present = {f"tests/{name}" for name in suites if (ROOT / "tests" / name).exists()}
    inputs = runpy.run_path(str(ROOT / "tools/source.py"))["inputs"]()
    assert present <= inputs.keys()
    staged = tmp / "source"
    for name, data in inputs.items():
        path = staged / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    for name in ("dist/assets/.env", "dist/pg/extra.js", "tests/private.cjs", "dist/QueryProof.zip"):
        (staged / name).write_text("exclude me", encoding="utf-8")
    release = build(staged)
    with ZipFile(release) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names))
        assert set(names) == {"QueryProof/" + name for name in [*inputs, "dist/offline.js"]}
        archive.extractall(tmp)
    project = tmp / "QueryProof"
    html = (project / "dist/index.html").read_text(encoding="utf-8")
    assert "source-bundle" not in html
    assert html.count('src="offline.js"') == 1
    assert html.index('src="offline.js"') < html.index('src="app.js"')
    check_launcher(project)
    subprocess.run(["node", "-e", WORKER_TEST], cwd=project, check=True, timeout=30)
    rebuilt = build(project)
    assert release.read_bytes() == rebuilt.read_bytes()
    # A failed build must preserve the previous working archive.
    (project / "dist/pg/initdb.wasm").unlink()
    failure = subprocess.run([sys.executable, "tools/source.py"], cwd=project, capture_output=True)
    assert failure.returncode and b"initdb.wasm" in failure.stderr
    assert release.read_bytes() == rebuilt.read_bytes()
    print("Verified release contents, loopback launcher, offline workers and byte-identical rebuild.")


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        review(Path(directory))
