# QueryProof

A tool for running SQL, testing results, and tracing aggregation errors caused by table joins. Extract the release archive, then run `py start.py --port 8000` on Windows or `python3 start.py --port 8000` on Linux and macOS. Switch languages at the top of the page and select the engine below the editor. Run `node tests/all.cjs` for automated checks. The QA report is in `dist/QA.md`.

[Open QueryProof online](https://rakan05-lgtm.github.io/QueryProof/).

## Run locally

Use Python 3.9 or newer. The launcher serves the extracted `dist` folder only on the local loopback interface and opens your browser. No package installation or external database is needed.

- Run `python3 start.py` or `py start.py` on Windows. The default port is random. Use `--port 8000` to keep the same browser origin, so saved queries remain available across restarts. Add `--no-browser` to print the address without opening a tab.
- Opening the extracted `dist/index.html` directly can also run SQLite and syntax checks in browsers that allow local Blob workers. Use the launcher for PostgreSQL and for consistent browser storage.
- Saved queries use localStorage. Downloaded SQL, CSV and JSON files contain plain text. Review files before running or sharing them. The app runs scripts in a fresh browser worker, with no connection to your production database.

## Use the workspace

1. Select a dialect. **SQLite** and **PostgreSQL** (PGlite) run in a temporary database. The other 11 choices parse syntax only. The parser cannot verify table existence or exact server compatibility.
2. Add schema and seed data in **Setup**. Blank Setup can provide the built-in customers, orders, tickets, users and products for common read queries. This detection is heuristic. For a general execution with no demo tables, put a comment in Setup. Add explicit rows to test a specific dataset.
3. Use **Run analysis** or Ctrl/Cmd+Enter. Multi-statement scripts have individual result tabs. A write count describes that statement even when a later rollback undoes it.
4. For supported SQLite joins, inspect **Row trace**, **Fixed SQL**, **Test data** and **Regression test**. Two payments of 40 joined to three tickets produce a sum of 240 in the opening example. The suggested SQL returns 80 under the assumption that each source row contributes once. Check that rule against your requirements. The sample uses a single parent with non-null generated values. Use exported regression SQL in an empty SQLite test database.
5. For ordinary executions, **Add test** checks the final statement. Compare returned or affected row counts, exact JSON rows or rows in any order. Duplicates remain significant. Review the suggested expectation independently. A passing result applies only to the tested data. In the Missing emails example, change `email = NULL` to `email IS NULL` to get the expected row.
6. Write large integers outside JavaScript’s safe range as strings. PostgreSQL date, timestamp, numeric and JSON values can be text. For example, `[[null,"null"]]` represents SQL NULL and a JSON null value. Exact tests do not pass on truncated previews.
7. Use **Test file** to download a JSON snapshot with both editors, the selected engine and the expectation. If a combined SQL export exceeds one editor’s limits, a JSON download also appears without a test. Reopen files from the folder icon, inspect the script, then run it. A plain SQL file contains no expectation.

## Development and verification

The app ships its dependencies. The proof engine is `dist/engine.js`. SQL execution uses `dist/lab.js` and `dist/worker.js`. Controllers live in `dist/app.js` and `dist/lab-ui.js`. Fixtures are in `dist/examples.js` and `dist/more.js`. Third-party licenses are in `dist/assets/licenses.txt`.

Run `node tests/all.cjs` with Node 22+ and Python 3.9+ for all seven automated suites. Set `PYTHON` to the path of a Python executable if needed. The suite checks app syntax, real engine results, exported scripts using Python's SQLite, UI state transitions, worker messages and packaging. It does not launch a browser. See `dist/QA.md` for the separate Chrome checks and limits.

Run `python3 tools/source.py` to rebuild `dist/QueryProof.zip` from its release manifest. The ZIP contains a local worker fallback and omits the nested ZIP download link. No private credentials or user queries are needed for a build.
