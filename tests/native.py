"""Re-run exported scripts in the independent SQLite bundled with Python."""
import json
import sqlite3
import sys

checks = json.load(sys.stdin)
caught = 0
for check in checks:
    db = sqlite3.connect(":memory:")
    try:
        db.executescript(check["test"])
        db.executescript(check["test"])
        leftover = db.execute(
            "SELECT name FROM sqlite_temp_master "
            "WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        if leftover:
            raise AssertionError(f"Temporary tables left behind: {leftover}")
        try:
            db.executescript(check["original"])
        except sqlite3.IntegrityError as exc:
            if not check["shouldFail"] or "CHECK constraint failed" not in str(exc):
                raise
            caught += 1
        else:
            if check["shouldFail"]:
                raise AssertionError("A known incorrect candidate was accepted")
    finally:
        db.close()
print(f"SQLite {sqlite3.sqlite_version} independently verified {len(checks)} repeatable scripts "
      f"and rejected all {caught} mismatching candidates.")
