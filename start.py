"""Serve the extracted QueryProof app on loopback, with no internet required."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser


class AppHandler(SimpleHTTPRequestHandler):
    # System MIME mappings vary, particularly for JS modules and WebAssembly.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".wasm": "application/wasm",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0,
                        help="Port to reuse for saved queries (default: random)")
    parser.add_argument("--no-browser", action="store_true",
                        help="Print the URL without opening a browser")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("Choose a port from 1 to 65535, or 0 for a random port.")
    root = Path(__file__).resolve().parent / "dist"
    if not (root / "index.html").is_file():
        parser.error("Missing dist/index.html. Extract the whole project first.")
    app = partial(AppHandler, directory=str(root))
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), app)
    except OSError as exc:
        parser.error(f"Cannot start on loopback ({exc}). Try another --port.")
    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"QueryProof is ready at {url}  Press Ctrl+C to stop.", flush=True)
        if not args.no_browser:
            try:
                webbrowser.open(url)
            except (webbrowser.Error, OSError):
                print("Open the address above in your browser.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
