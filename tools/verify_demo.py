"""Drive the running demo through the Task 8.1 acceptance checks.

    python tools/verify_demo.py                  # against http://127.0.0.1:8770
    python tools/verify_demo.py --base http://127.0.0.1:9000 --json out.json
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from typing import Any, Dict, List, Optional

CHECKS: List[Dict[str, Any]] = []


def call(base: str, path: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    url = base + path
    if payload is None:
        request = urllib.request.Request(url)
    else:
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return json.loads(exc.read().decode("utf-8"))


def record(name: str, ok: bool, detail: str) -> None:
    CHECKS.append({"check": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {detail}")


def wait_for(base: str, predicate, timeout: float = 20.0) -> Dict[str, Any]:
    deadline = time.time() + timeout
    snapshot = call(base, "/api/state")
    while time.time() < deadline:
        if predicate(snapshot):
            return snapshot
        time.sleep(0.3)
        snapshot = call(base, "/api/state")
    return snapshot


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8770")
    parser.add_argument("--json", dest="json_path", default=None)
    args = parser.parse_args()
    base = args.base.rstrip("/")

    call(base, "/api/presenter/reset", {})
    snap = call(base, "/api/state")
    alg = snap["presenter"]["algorithm"]
    pairs = {c["title"]: c for c in alg["candidates"]}

    ok = (
        abs(pairs["Lake Garden"]["expected_transfer_flow_2dp"] - 9.36) < 1e-9
        and abs(pairs["Hill Lookout"]["expected_transfer_flow_2dp"] - 0.57) < 1e-9
    )
    record(
        "algorithm regression",
        ok,
        f"Lake Garden {pairs['Lake Garden']['expected_transfer_flow']} -> "
        f"{pairs['Lake Garden']['expected_transfer_flow_2dp']:.2f}, "
        f"Hill Lookout {pairs['Hill Lookout']['expected_transfer_flow']} -> "
        f"{pairs['Hill Lookout']['expected_transfer_flow_2dp']:.2f}, "
        f"order {alg['ranking']}",
    )

    visitor = snap["visitor"]
    record(
        "queue wait range",
        visitor["queue"]["wait_label"] == "Estimated wait 8–12 min",
        f"{visitor['queue']['wait_label']} for {visitor['queue']['count']} people at {visitor['queue']['rate_label']}; "
        f"{visitor['queue']['last_updated_label']}",
    )
    record(
        "why-Lake-Garden wording",
        visitor["recommendation"]["reason"] == "Lake Garden has more spare capacity and is a 6-minute walk.",
        visitor["recommendation"]["reason"],
    )

    flow_snap = call(base, "/api/presenter/scenario", {"flows": {"2": 60}})
    changed = flow_snap["presenter"]["algorithm"]
    record(
        "flow edit re-runs the model",
        changed["ranking"] != alg["ranking"],
        f"Lake Garden 10 -> 60 people: ranking {alg['ranking']} -> {changed['ranking']}, "
        f"candidates {[c['title'] for c in changed['candidates']]}",
    )
    call(base, "/api/presenter/scenario", {"flows": {"2": 10}})

    stale = call(base, "/api/presenter/scenario", {"queue_stale": True})["visitor"]
    record(
        "stale queue reading",
        stale["queue"]["fresh"] is False
        and stale["queue"]["wait_label"] == "Queue update pending"
        and stale["queue"]["wait_low"] is None,
        f"{stale['queue']['wait_label']}, age {stale['queue']['age_minutes']} min, "
        f"recommendation {stale['recommendation']['status']}, staff notes {len(stale['staff_notes'])}",
    )
    call(base, "/api/presenter/scenario", {"queue_stale": False})

    outage = call(base, "/api/presenter/scenario", {"outage": True})
    record(
        "algorithm outage fallback",
        outage["visitor"]["recommendation"]["status"] == "unavailable"
        and bool(outage["visitor"]["recommendation"]["error"]),
        outage["visitor"]["recommendation"]["error"],
    )
    call(base, "/api/presenter/scenario", {"outage": False})

    # ── guided section: confirm, cancel ────────────────────────────────────
    call(base, "/api/visitor/destination", {"location_id": 2})
    call(base, "/api/visitor/guide", {"action": "start_confirm"})
    call(base, "/api/visitor/guide", {"action": "confirm"})
    moved = wait_for(base, lambda s: s["visitor"]["guide"]["moved_m"] > 5, timeout=10)
    cancelled = call(base, "/api/visitor/guide", {"action": "cancel"})["visitor"]["guide"]
    record(
        "cancel guided section",
        cancelled["status"] == "cancelled" and (cancelled["cancelled_m"] or 0) > 0,
        f"cancelled at {cancelled['cancelled_m']} m of {cancelled['route_m']} m "
        f"(moved {moved['visitor']['guide']['moved_m']} m before cancelling)",
    )

    # ── maintenance pauses a running guided section ───────────────────────
    call(base, "/api/visitor/guide", {"action": "start_confirm"})
    call(base, "/api/visitor/guide", {"action": "confirm"})
    moving = wait_for(base, lambda s: s["visitor"]["guide"]["moved_m"] > 5, timeout=10)
    call(base, "/api/presenter/scenario", {"maintenance": True})
    paused_a = wait_for(base, lambda s: s["visitor"]["guide"]["status"] == "paused", timeout=5)
    time.sleep(1.5)
    paused_b = call(base, "/api/state")
    still = paused_b["visitor"]["guide"]
    record(
        "maintenance pauses movement",
        still["status"] == "paused" and abs(still["moved_m"] - paused_a["visitor"]["guide"]["moved_m"]) < 0.05,
        f"status {still['status']}, moved {moving['visitor']['guide']['moved_m']} m at pause, "
        f"{paused_a['visitor']['guide']['moved_m']} -> {still['moved_m']} m after 1.5 s with maintenance on",
    )
    call(base, "/api/presenter/scenario", {"maintenance": False})
    resumed = wait_for(base, lambda s: s["visitor"]["guide"]["status"] == "arrived", timeout=20)
    record(
        "guidance resumes and arrives",
        resumed["visitor"]["guide"]["status"] == "arrived",
        f"status {resumed['visitor']['guide']['status']}, moved {resumed['visitor']['guide']['moved_m']} m",
    )
    call(base, "/api/presenter/scenario", {"maintenance": True})
    blocked = call(base, "/api/visitor/guide", {"action": "start_confirm"})
    record(
        "maintenance blocks new guidance",
        "error" in blocked,
        blocked.get("error", "no error returned"),
    )
    call(base, "/api/presenter/scenario", {"maintenance": False})
    call(base, "/api/visitor/destination", {"location_id": 2})

    # ── rain and umbrella bay ─────────────────────────────────────────────
    rain = call(base, "/api/presenter/scenario", {"weather": "rain"})["visitor"]["umbrella"]
    record(
        "rain exposes borrow entry",
        rain["raining"] and rain["can_borrow"],
        f"raining={rain['raining']}, stock {rain['stock']}/{rain['capacity']}, can_borrow={rain['can_borrow']}",
    )

    borrow = call(base, "/api/visitor/umbrella", {"action": "borrow"})["visitor"]["umbrella"]
    op = borrow["op"]
    record(
        "borrow assigns an occupied slot",
        op is not None and op["kind"] == "borrow",
        f"slot {op['slot']} assigned, stock still {borrow['stock']} before sensor confirmation",
    )

    early = call(base, "/api/visitor/umbrella/confirm", {"op_id": op["id"]})
    record(
        "confirm before the sensor does not move stock",
        early["visitor"]["umbrella"]["stock"] == borrow["stock"],
        early["visitor"]["umbrella"]["result"]["message"],
    )

    call(base, "/api/presenter/umbrella/sensor", {"op_id": op["id"], "signal": "removed"})
    first = call(base, "/api/visitor/umbrella/confirm", {"op_id": op["id"]})["visitor"]["umbrella"]
    second = call(base, "/api/visitor/umbrella/confirm", {"op_id": op["id"]})["visitor"]["umbrella"]
    record(
        "borrow decrements stock once",
        first["stock"] == borrow["stock"] - 1 and first["held"] == 1,
        f"stock {borrow['stock']} -> {first['stock']}, held {first['held']}, slot {first['result']['slot']}",
    )
    record(
        "repeated confirm is idempotent",
        second["stock"] == first["stock"] and second["result"]["status"] == "duplicate",
        f"{second['result']['message']} (stock {second['stock']})",
    )
    call(base, "/api/visitor/umbrella/finish", {})

    ret = call(base, "/api/visitor/umbrella", {"action": "return"})["visitor"]["umbrella"]
    ret_op = ret["op"]
    call(base, "/api/presenter/umbrella/sensor", {"op_id": ret_op["id"], "signal": "latch"})
    returned = call(base, "/api/visitor/umbrella/confirm", {"op_id": ret_op["id"]})["visitor"]["umbrella"]
    record(
        "return restores stock once",
        returned["stock"] == borrow["stock"] and returned["held"] == 0,
        f"slot {returned['result']['slot']}: stock {first['stock']} -> {returned['stock']}, held {returned['held']}",
    )
    call(base, "/api/visitor/umbrella/finish", {})

    empty = call(base, "/api/presenter/scenario", {"weather": "clear"})["visitor"]["umbrella"]
    record(
        "dry weather hides borrowing",
        empty["can_borrow"] is False,
        "borrow entry hidden while weather is clear (return stays visible for held umbrellas)",
    )

    payload = {
        "base": base,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "checks": CHECKS,
        "all_ok": all(c["ok"] for c in CHECKS),
        "algorithm": alg,
    }
    if args.json_path:
        with open(args.json_path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, ensure_ascii=False)
        print(f"\nreport written to {args.json_path}")

    failed = [c["check"] for c in CHECKS if not c["ok"]]
    print(f"\n{len(CHECKS) - len(failed)}/{len(CHECKS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
