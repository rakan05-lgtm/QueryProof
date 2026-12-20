"""Build a reproducible QueryProof.zip, including the local-file worker fallback."""
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
FILES = (
    "README.md", "start.py", "tools/source.py",
    "tests/verify.cjs", "tests/native.py", "tests/lab.cjs",
    "dist/index.html", "dist/app.js", "dist/engine.js", "dist/examples.js",
    "dist/style.css", "dist/icons.js", "dist/lab-ui.js", "dist/lab.js",
    "dist/more.js", "dist/worker.js", "dist/QA.md",
    "tests/all.cjs",
    "tests/proof-review.cjs", "tests/runner-review.cjs", "tests/ui-review.cjs",
    "tests/package_review.py", "tests/site-review.cjs",
)
# Keep the dependency list explicit. A directory glob can pick up local files.
ASSETS = (
    "arabic.woff2", "formatter.js", "inter.woff2", "licenses.txt",
    "logo.svg", "mono.woff2", "parser.js", "sql-asm.js",
)
PG = (
    "chunk-5PTOP5DE.js", "chunk-7O2IVZZB.js", "chunk-AU4IILKL.js",
    "chunk-HBCPSGEM.js", "chunk-NCFQC66Q.js", "chunk-OANWZUZO.js",
    "chunk-PURHYGXJ.js", "chunk-PWZJGQNL.js", "chunk-TJQEADO5.js",
    "index.js", "initdb.js", "initdb.wasm", "package.json",
    "pglite.data", "pglite.js", "pglite.wasm",
)


def inputs():
    names = list(FILES)
    names.extend("dist/assets/" + name for name in ASSETS)
    names.extend("dist/pg/" + name for name in PG)
    files = {}
    for name in names:
        path = ROOT / name
        if path.resolve() != path or not path.is_file():
            raise ValueError(f"Missing or linked release input: {name}")
        files[name] = path.read_bytes()
    return files


def local_index(html):
    # A rebuild from the ZIP already has the local script and no download link.
    html = re.sub(r'\s*<meta name="source-bundle"[^>]+>', '', html)
    script = '<script defer src="offline.js"></script>'
    app = '<script defer src="app.js"></script>'
    if html.count(app) != 1:
        raise ValueError("Expected one app.js entry point in index.html")
    if script not in html:
        html = html.replace(app, script + '\n    ' + app)
    if html.count(script) != 1 or html.index(script) > html.index(app):
        raise ValueError("Expected one offline.js script before app.js")
    return html


def offline_worker(files):
    # A file: URL cannot load worker.js directly. Inline only the classic
    # scripts imported by this worker. PostgreSQL still uses the HTTP server.
    def read(name):
        return files["dist/" + name].decode("utf-8")

    worker = read("worker.js")
    common = ["lab.js"]
    sqlite = ["assets/sql-asm.js", "engine.js"]
    parser = ["assets/parser.js"]
    for group in (common, sqlite, parser):
        call = "importScripts(" + ", ".join(repr(name) for name in group) + ");"
        if worker.count(call) != 1:
            raise ValueError(f"Expected worker dependency: {call}")
        worker = worker.replace(call, "")
    if re.search(r"\bimportScripts\s*\(", worker):
        raise ValueError("Update the offline bundle for new worker dependencies")

    def scripts(names):
        return json.dumps("\n;\n".join(map(read, names)))

    wrapped = "(function () {\n" + worker + "\n})();"
    return f"""if (location.protocol === 'file:') {{
  window.qpLocalWorker = function (dialect) {{
    if (dialect === 'postgresql') throw new Error('Use the local server for PostgreSQL.');
    const code = [
      {scripts(common)},
      dialect === 'sqlite' ? {scripts(sqlite)} : {scripts(parser)},
      {json.dumps(wrapped)}
    ].join('\\n;\\n');
    const url = URL.createObjectURL(new Blob([code], {{ type: 'text/javascript' }}));
    try {{
      return new Worker(url);
    }} finally {{
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }}
  }};
}}
"""


def build():
    files = inputs()
    files["dist/index.html"] = local_index(files["dist/index.html"].decode("utf-8"))
    files["dist/offline.js"] = offline_worker(files)
    target = ROOT / "dist/QueryProof.zip"
    # Keep the last good download intact until every entry has been written.
    with NamedTemporaryFile(dir=ROOT, delete=False) as temp:
        path = Path(temp.name)
    try:
        with ZipFile(path, "w") as archive:
            for name, data in files.items():
                # ZipInfo defaults to a fixed date, independent of checkout times.
                entry = ZipInfo("QueryProof/" + name)
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, data, ZIP_DEFLATED, compresslevel=9)
        path.chmod(0o644)
        path.replace(target)
    finally:
        path.unlink(missing_ok=True)
    print("Bundled", len(files), "files")


if __name__ == "__main__":
    build()
