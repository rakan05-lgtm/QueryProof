# QueryProof · Quality Assurance Report

Last reviewed on December 20, 2026, Amman time.

## Results

All seven automated test suites passed. Actual usage flows were also checked in Chrome. Some examples overlap between suites, so counts are reported separately and do not represent code coverage.

| Test suite | Verification |
| --- | --- |
| `verify.cjs` | 52 join analysis scenarios and 10 rejection cases. Independent Python SQLite executed each file twice and detected all 43 cases in which the original query produced incorrect results. |
| `proof-review.cjs` | 13 additional cases verified using independent SQLite, including rejection of an incorrect key with a correct sum, overlapping names, table definitions and constraints. |
| `lab.cjs` | 123 cases covering SQL execution, dialect parsing, warnings, comparisons and result limits. |
| `runner-review.cjs` | 20 additional cases covering numeric precision, PostgreSQL timestamps, JSON, table-name shadowing, comments, statement limits and invalid text values. |
| `ui-review.cjs` | Six UI behavior groups using mock page elements, simulated delayed responses and real SQLite, covering comparison changes, cancellation, imports, unsaved changes, exports and line numbers. |
| `site-review.cjs` | Six integration tests covering application files, examples, worker messages, errors and preservation of custom tables in the editor. |
| `package_review.py` | File manifest, byte-identical ZIP rebuild in the same environment, preservation of the previous archive after build failure, and simulated local server startup. Embedded worker code was executed in Node to verify SQLite, join analysis and MySQL syntax parsing. |

## Fixed defects and verification

- **False test passes:** Changing comparison order could replace expected rows with actual rows. In the Missing emails example, the expectation `[[2,"Leo"]]` remained unchanged when switching to unordered comparison. The query `email = NULL` failed as intended and passed after changing it to `email IS NULL`.
- **Join duplication:** Verified nullable unique keys and matching numeric key 1 against `'1'` and `'01'` in SQLite. Tests included multiple parent records and unmatched rows. Regression files verified returned values including group keys. Export works with a table named `candidate`.
- **Result precision:** PostgreSQL timestamps preserve microseconds. SQL NULL and JSON null are distinguished. Some large numbers, dates and JSON values are represented as text. Non-finite numbers and expected integers outside JavaScript's safe range are rejected in numeric form. Enter large integers as quoted strings.
- **Data sources:** A temporary table name in a WITH expression does not automatically require demo data. Quoted table names were also tested. Adding generated rows preserved an extra table and an end-of-line comment in Setup. Exceeding limits leaves Setup unchanged.
- **Edits and files:** Responses from cancelled runs or runs superseded by editor changes are not applied. Replacing unsaved edits requires confirmation. Imported test files open for review before execution. If one editor's limit would be exceeded, a JSON export separates Setup and Query.
- **Long results:** 50,000 rows were counted and the first 500 displayed. The comparison engine rejected truncated previews as complete matches. Editor behavior was reviewed for up to 100,000 lines without creating one UI element per line.

## Browser and accessibility checks

- Chrome checks included executing a PostgreSQL stored procedure and reviewing CALL output and the final test; verifying that MySQL mode clearly describes syntax-only checking; cancelling text replacement; tracing a duplication-causing line from Setup; and executing SELECT 42 at the end of 99,989 lines while verifying final line-number alignment.
- The join trace screen was checked in English light mode and Arabic dark mode at widths of 320, 360, 640, 768, 900, 960, 1024 and 1280 pixels. A keyboard accessibility issue with the table at 768 pixels was fixed. After the fix, axe-core 4.14.1 reported no violations across the 16 cases, and the page did not exceed the viewport width. Twelve passing and failing test-result cases in both languages were also checked with no detected violations.
- These are Chrome viewport samples. Not every screen was tested with a screen reader, physical Android or iOS devices, Safari or Firefox.

## Limitations

- SQL executes locally using SQLite and embedded PostgreSQL via PGlite. MySQL, MariaDB, SQL Server, BigQuery, Snowflake, Redshift, Hive, Trino, Db2, Athena and Flink SQL are syntax-only. Server, file and permission commands differ from production environments.
- Automatic fanout analysis assumes each source record contributes once. It uses a generated sample with one parent and non-null values and supports specific SUM and COUNT patterns in SQLite. Passing on the sample does not guarantee correctness for your data. Review the intended rule and define expected results on independent inputs. Automated warnings and demo data selection can be incorrect.
- Each editor supports up to 100,000 text units and 100 statements. Automatic join analysis is limited to 20,000 text units; general execution is attempted when it does not apply. The preview budget allows up to 500 rows per result, 120 columns and 10,000 cells overall. Some long values are shortened. Timeouts and available memory vary by engine and device.
- Production load testing, independent security review and comprehensive compatibility testing across database versions have not been performed.

## Reproduce the checks

Extract the archive and run `node tests/all.cjs` from the project directory. This runs all seven automated suites and stops at the first failure. Browser checks are separate. Node.js 22+ and Python 3.9+ are required. This review used Node.js 24.24.0 and Python 3.12.16 with SQLite 3.55.0.

For browser testing, run `py start.py --port 8000` on Windows or `python3 start.py --port 8000` on Linux and macOS. Select the Missing emails example, change the comparison type, correct the condition and rerun.
