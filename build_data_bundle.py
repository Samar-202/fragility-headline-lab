"""Generate js/trials-data.js directly from data/audited_trials_master.json.

This bundles the verified audit dataset onto window.AUDIT_DATA so the static
web app loads instantaneously both on HTTP servers (Netlify Drop, GitHub Pages)
and offline over file:// without any fetch/CORS failure.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "data" / "audited_trials_master.json"
DST = ROOT / "js" / "trials-data.js"


def main() -> None:
    if not SRC.exists():
        raise FileNotFoundError(f"Missing source dataset: {SRC}")

    data = json.loads(SRC.read_text(encoding="utf-8"))
    n_trials = len(data.get("trials", []))
    n_excluded = len(data.get("excluded_full_text", []))

    DST.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    # Prevent accidental </script> termination if embedded inline in any HTML
    payload = payload.replace("</", "<\\/")

    header = (
        "/* Auto-generated from data/audited_trials_master.json by build_data_bundle.py.\n"
        f" * Included trials: {n_trials} | Excluded full-text: {n_excluded}\n"
        " * Do not hand-edit; re-run `python build_data_bundle.py` after updating data.\n"
        " */\n"
        "(function (root) {\n"
        "  root.AUDIT_DATA = "
    )
    footer = ";\n})(typeof globalThis !== 'undefined' ? globalThis : window);\n"

    DST.write_text(header + payload + footer, encoding="utf-8")
    print(f"Wrote {DST} ({DST.stat().st_size:,} bytes) — {n_trials} trials, {n_excluded} excluded.")


if __name__ == "__main__":
    main()
