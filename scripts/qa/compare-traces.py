"""Compare two --trace directories produced by qa-stage10-ui.py on the same Chromium."""
import argparse
from hashlib import sha256
import json
from pathlib import Path


def compare(old, new):
    before, after = [json.loads((folder / "report.json").read_text(encoding="utf-8")) for folder in (old, new)]
    if before["chromium"] != after["chromium"]:
        raise ValueError("Use one Chromium version for both runs")
    if not before["results"] or before["results"].keys() != after["results"].keys():
        raise ValueError("Missing or mismatched viewports")

    report = dict(builds=[before["sha256"], after["sha256"]], chromium=before["chromium"],
                  checks=0, screenshots=0, images={})
    for size, reference in before["results"].items():
        candidate = after["results"][size]
        if reference["errors"] or candidate["errors"] or not reference["checks"]:
            raise AssertionError(f"{size}: invalid QA run")
        for n, (left, right) in enumerate(zip(reference["checks"], candidate["checks"], strict=True)):
            label = left["label"]
            if not left.get("trace") or left != right:
                fields = [k for k in left.keys() | right.keys() if left.get(k) != right.get(k)]
                raise AssertionError(f"{size} #{n} {label}: check --trace output and {fields}")
            report["checks"] += 1
            if left["screenshot"]:
                image = f"{size}/{label}.png"
                previous = (old / image).read_bytes()
                if previous != (new / image).read_bytes():
                    raise AssertionError(f"{image}: different PNG")
                report["images"][image] = sha256(previous).hexdigest()
        if reference != candidate:
            raise AssertionError(f"{size}: actions, battle outcomes or console messages differ")
    report["screenshots"] = len(report["images"])
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old", type=Path)
    parser.add_argument("new", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(args.old, args.new), indent=2))
