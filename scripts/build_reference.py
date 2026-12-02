"""Build docs/data/fifa_ffwc2024.json (per-player totals) from the reference CSV.

The same player can come out of OCR with slightly different spellings in
different matches ("MAREcO Damian" / "MARECO Damian"), so players are keyed by
team + normalised name and near-identical names within a team are merged.

usage: python scripts/build_reference.py
"""
from __future__ import annotations

import csv
import difflib
import json
import pathlib
import re
from collections import Counter, defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "reference" / "fifa_ffwc2024_players.csv"
OUT = ROOT / "docs" / "data" / "fifa_ffwc2024.json"
METRICS = ("minutes", "goals", "shots", "passes")


def norm(name: str) -> str:
    return re.sub(r"[^A-Z]", "", name.upper())


def main() -> None:
    rows = list(csv.DictReader(SRC.open(encoding="utf-8")))
    by_team: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by_team[r["team"]].append(r)

    players = []
    for team, team_rows in sorted(by_team.items()):
        groups: list[dict] = []  # each: {"key", "rows"}
        for r in team_rows:
            key = norm(r["player"])
            best = max(groups, key=lambda g: difflib.SequenceMatcher(None, g["key"], key).ratio(), default=None)
            if best and difflib.SequenceMatcher(None, best["key"], key).ratio() >= 0.85:
                best["rows"].append(r)
            else:
                groups.append({"key": key, "rows": [r]})
        for g in groups:
            rs = g["rows"]
            players.append({
                "name": Counter(r["player"] for r in rs).most_common(1)[0][0],
                "team": team,
                "pos": Counter(r["position"] for r in rs).most_common(1)[0][0],
                "games": len({r["match"] for r in rs}),
                **{m: sum(int(r[m]) for r in rs) for m in METRICS},
            })

    OUT.write_text(json.dumps({
        "source": "FIFA Futsal World Cup Uzbekistan 2024 — post-match summary reports (FIFA Training Centre)",
        "matches": len({r["match"] for r in rows}),
        "players": players,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: {len(players)} jogadores de {len(by_team)} seleções")


if __name__ == "__main__":
    main()
