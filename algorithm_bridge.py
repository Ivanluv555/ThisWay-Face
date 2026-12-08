"""Read-only bridge to the vendored CIDI diversion model.

``face/`` is a self-contained project: it ships a verbatim copy of the upstream
algorithm package under ``vendor/cidi_model/`` (original location
``backend/cidi-model/``, commit recorded in ``vendor/cidi_model/PROVENANCE.md``).
The demo does not re-implement the diversion strategy — it imports
``run_diversion_strategy`` and ``DiversionPolicy`` from the local copy and
feeds the deterministic sample through it. The repository ``backend/`` tree is
never read at runtime.
"""
from __future__ import annotations

import hashlib
import sys
from pathlib import Path
from typing import Any, Dict, List

FACE_DIR = Path(__file__).resolve().parent

# Vendored algorithm package: face/vendor/cidi_model/app/{__init__,models,predictor}.py
MODEL_ROOT = FACE_DIR / "vendor" / "cidi_model"
_PREDICTOR = MODEL_ROOT / "app" / "predictor.py"
# Original upstream location, kept only for provenance reporting.
UPSTREAM_PATH = "backend/cidi-model/app/predictor.py"
VENDORED_PATH = "face/vendor/cidi_model/app/predictor.py"


class RecommendationError(RuntimeError):
    """Raised when the upstream strategy cannot be imported or executed."""


def _load_upstream():
    if not _PREDICTOR.is_file():
        raise RecommendationError(f"Vendored model not found: {_PREDICTOR}")
    model_root = str(MODEL_ROOT)
    if model_root not in sys.path:
        sys.path.insert(0, model_root)
    try:
        from app.models import LocationInfo, FlowBeforeAfter  # noqa: F401
        from app.predictor import (  # noqa: F401
            DiversionPolicy,
            _build_dist_matrix,
            run_diversion_strategy,
        )
    except Exception as exc:  # pragma: no cover - environment dependent
        raise RecommendationError(
            f"Import failed for {_PREDICTOR.name}: {type(exc).__name__}: {exc}"
        ) from exc
    return LocationInfo, FlowBeforeAfter, DiversionPolicy, _build_dist_matrix, run_diversion_strategy


def upstream_fingerprint() -> Dict[str, Any]:
    """Path, commit-pinned sha256 and license of the vendored module."""
    data = _PREDICTOR.read_bytes() if _PREDICTOR.is_file() else b""
    return {
        "repository": "https://github.com/Ivanluv555/ThisWay",
        "path": UPSTREAM_PATH,
        "vendored_path": VENDORED_PATH,
        "absolute_path": str(_PREDICTOR),
        "sha256": hashlib.sha256(data).hexdigest(),
        "license": "Apache-2.0",
    }


def _round(value: float, digits: int) -> float:
    return round(float(value), digits)


def recommend(
    locations: List[Dict[str, Any]],
    predicted_flow: Dict[int, float],
    capacity_map: Dict[int, float],
    source_id: int,
) -> Dict[str, Any]:
    """Run the upstream strategy and return the ranked candidates for ``source_id``."""
    LocationInfo, _FlowBeforeAfter, DiversionPolicy, build_dist, run_strategy = _load_upstream()

    locs = [
        LocationInfo(
            id=int(loc["id"]),
            title=str(loc["title"]),
            latitude=float(loc["latitude"]),
            longitude=float(loc["longitude"]),
        )
        for loc in locations
    ]
    policy = DiversionPolicy()
    flow = {int(k): float(v) for k, v in predicted_flow.items()}
    capacity = {int(k): float(v) for k, v in capacity_map.items()}

    flow_before_after, pairs = run_strategy(locs, flow, capacity, policy)

    fba = {item.spotId: item for item in flow_before_after}
    dist = build_dist(locs)
    safe_flow = {sid: capacity[sid] * (policy.safe_ci / 10.0) for sid in flow}
    titles = {int(loc["id"]): str(loc["title"]) for loc in locations}

    candidates = []
    rank = 0
    for pair in pairs:
        if int(pair["sourceId"]) != int(source_id):
            continue
        rank += 1
        tgt = int(pair["targetId"])
        transfer = float(pair["expectedTransferFlow"])
        candidates.append(
            {
                "rank": rank,
                "id": tgt,
                "title": titles.get(tgt, str(tgt)),
                "coupon": float(pair["coupon"]),
                "final_prob": float(pair["finalProb"]),
                "expected_transfer_flow": transfer,
                "expected_transfer_flow_2dp": _round(transfer, 2),
                "next_hour_flow": flow.get(tgt, 0.0),
                "capacity": capacity.get(tgt, 0.0),
                "ci_before": float(fba[tgt].ciBefore) if tgt in fba else None,
                "ci_after": float(fba[tgt].ciAfter) if tgt in fba else None,
                "flow_after": float(fba[tgt].flowAfter) if tgt in fba else None,
                "safe_flow": _round(safe_flow.get(tgt, 0.0), 4),
                "spare_capacity": _round(max(safe_flow.get(tgt, 0.0) - flow.get(tgt, 0.0), 0.0), 4),
                "distance_km": _round(dist[int(source_id)][tgt], 4),
            }
        )

    source_fba = fba.get(int(source_id))
    return {
        "ok": True,
        "source": {
            "id": int(source_id),
            "title": titles.get(int(source_id), str(source_id)),
            "next_hour_flow": flow.get(int(source_id)),
            "capacity": capacity.get(int(source_id)),
            "safe_flow": _round(safe_flow.get(int(source_id), 0.0), 4),
            "flow_before": float(source_fba.flowBefore) if source_fba else None,
            "flow_after": float(source_fba.flowAfter) if source_fba else None,
            "ci_before": float(source_fba.ciBefore) if source_fba else None,
            "ci_after": float(source_fba.ciAfter) if source_fba else None,
        },
        "policy": {
            "class": "DiversionPolicy()",
            "safe_ci": policy.safe_ci,
            "alpha": policy.alpha,
            "beta": policy.beta,
            "distance_km_limit": policy.distance_km_limit,
            "similarity_scale_km": policy.similarity_scale_km,
            "max_coupon": policy.max_coupon,
            "max_diversion_prob": policy.max_diversion_prob,
        },
        "ranking": [c["title"] for c in candidates],
        "candidates": candidates,
        "flow_before_after": [item.model_dump() for item in flow_before_after],
        "upstream": upstream_fingerprint(),
    }
