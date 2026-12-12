"""Alternate local launches to reduce bias from changing Mac load. No idle sampling."""
import csv
from itertools import permutations
import json
from pathlib import Path
import subprocess
import sys
import time


def run(root, out):
    apps = {
        "match-appkit": root / "apps/match-appkit/target/release/match-appkit-bench",
        "match": root / "apps/match/target/release/match-bench",
        "nsh": root / "apps/nsh/run-macos.sh",
    }
    cells = [("app", n) for n in (30, 300, 1000, 3000)] + [("list", n) for n in (10000, 1000000)]
    writer = csv.writer(out)
    writer.writerow(["scenario", "rows", "pair", "framework", "window_ms", "width", "height"])
    for rep, order in enumerate(permutations(apps)):
        for scenario, rows in cells:
            for name in order:
                raw = subprocess.check_output([
                    root / "macos/target/macbench", "0", apps[name],
                    "--scenario", scenario, "--rows", str(rows),
                ], timeout=90)
                m = json.loads(raw)
                if m.get("window_ms") is None or "exited" in m:
                    raise RuntimeError((name, scenario, rows, m))
                writer.writerow([scenario, rows, rep + 1, name, m["window_ms"], m["window_w"], m["window_h"]])
                out.flush()
                time.sleep(0.5)


if __name__ == "__main__":
    run(Path(sys.argv[1]).resolve(), sys.stdout)
