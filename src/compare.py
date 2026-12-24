"""R9, R10 : tableau comparatif de toutes les expériences évaluées -> outputs/comparison.csv"""
import json

import pandas as pd

from src.config import *


def main():
    rows = []
    for mpath in sorted(RUNS_DIR.glob("*/metrics.json")):
        m = json.loads(mpath.read_text())
        c = json.loads((mpath.parent / "config.json").read_text())
        rows.append({"run": mpath.parent.name, "task": c["task"], "arch": c["arch"],
                     "imbalance": c["imbalance"], "preprocess": c["preprocess"],
                     **{k: round(v, 4) for k, v in m["summary"].items()}})
    df = pd.DataFrame(rows)
    df.to_csv(OUT_DIR / "comparison.csv", index=False)
    print(df.to_string(index=False))


if __name__ == "__main__":
    main()
