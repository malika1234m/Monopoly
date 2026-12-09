#!/usr/bin/env python3
"""Stream a consistent copy of the legacy SQL.js tables to the Go importer."""
import argparse
import json
import sqlite3
from pathlib import Path

TABLES = (
    "users", "matches", "match_players", "chat_messages",
    "user_blocks", "moderation_reports",
)


def export(source: Path) -> None:
    counts = {}
    with sqlite3.connect(f"{source.resolve().as_uri()}?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("SQLite database failed its consistency check")
        for table in TABLES:
            cursor = db.execute(f"SELECT * FROM {table}")
            count = 0
            while rows := cursor.fetchmany(100):
                print(json.dumps({"table": table, "rows": [dict(row) for row in rows]}))
                count += len(rows)
            counts[table] = count
    print(json.dumps({"counts": counts}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    export(parser.parse_args().source)
