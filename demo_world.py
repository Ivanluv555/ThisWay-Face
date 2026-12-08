"""In-memory demo world for the robot panel.

One process hosts both views: the visitor panel and the presenter console.
All scenario switches, the umbrella ledger and the guided-section progress
live here so that repeated clicks cannot double-book an umbrella.
"""
from __future__ import annotations

import copy
import json
import math
import threading
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

import algorithm_bridge

CONFIG_PATH = Path(__file__).resolve().parent / "config" / "demo.json"


def load_config(path: Path = CONFIG_PATH) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def _now() -> datetime:
    return datetime.now()


def _minutes(value: float) -> str:
    return f"{value:.0f}"


class DemoWorld:
    def __init__(self, config: Optional[Dict[str, Any]] = None) -> None:
        self.config = config if config is not None else load_config()
        self._lock = threading.RLock()
        self._algorithm_cache: Optional[Dict[str, Any]] = None
        self._algorithm_key: Optional[tuple] = None
        self.reset()

    # ── lifecycle ────────────────────────────────────────────────────────────
    def reset(self) -> None:
        cfg = self.config
        alg = cfg["algorithm"]
        self.weather = "clear"
        self.maintenance = False
        self.outage = False
        self.queue_count = int(cfg["queue"]["count"])
        self.rate_min = float(cfg["queue"]["service_rate_per_min"][0])
        self.rate_max = float(cfg["queue"]["service_rate_per_min"][1])
        self.queue_updated_at = _now()
        self.queue_flagged_stale = False
        self.flows = {int(loc["id"]): float(loc["next_hour_flow"]) for loc in alg["locations"]}
        self.capacities = {int(loc["id"]): float(loc["capacity"]) for loc in alg["locations"]}
        self.selection: Optional[int] = None
        self.guide = {
            "status": "idle",
            "destination_id": None,
            "moved_m": 0.0,
            "last_tick": None,
            "cancelled_m": None,
        }
        self.umbrella_slots = copy.deepcopy(cfg["umbrella_bay"]["initial_slots"])
        self.umbrella_op: Optional[Dict[str, Any]] = None
        self.umbrella_history: List[Dict[str, Any]] = []
        self.held_umbrellas = 0
        self.umbrella_result: Optional[Dict[str, Any]] = None
        self.events: List[Dict[str, str]] = []
        self._algorithm_cache = None
        self._algorithm_key = None
        self._log("Demo reset to the initial scenario (clear weather, fresh queue reading, bay in service).")

    def _log(self, text: str) -> None:
        self.events.insert(0, {"time": _now().strftime("%H:%M:%S"), "text": text})
        del self.events[40:]

    # ── helpers ──────────────────────────────────────────────────────────────
    @property
    def stock(self) -> int:
        return sum(1 for slot in self.umbrella_slots if slot["umbrella"])

    @property
    def free_slots(self) -> List[Dict[str, Any]]:
        return [slot for slot in self.umbrella_slots if not slot["umbrella"]]

    def _queue_age_minutes(self) -> float:
        return max((_now() - self.queue_updated_at).total_seconds() / 60.0, 0.0)

    def _queue_is_stale(self) -> bool:
        window = float(self.config["queue"]["fresh_window_minutes"])
        return self.queue_flagged_stale or self._queue_age_minutes() > window

    def _wait_range(self) -> Optional[Dict[str, int]]:
        if self._queue_is_stale():
            return None
        low = math.ceil(self.queue_count / self.rate_max) if self.queue_count else 0
        high = math.ceil(self.queue_count / self.rate_min) if self.queue_count else 0
        return {"low": int(low), "high": int(high)}

    def _walking(self, location_id: int) -> Optional[Dict[str, Any]]:
        route = self.config["walking_routes"].get(str(int(location_id)))
        if not route:
            return None
        return {"minutes": int(route["minutes"]), "distance_m": int(route["distance_m"])}

    def _location_config(self, location_id: int) -> Optional[Dict[str, Any]]:
        for loc in self.config["algorithm"]["locations"]:
            if int(loc["id"]) == int(location_id):
                return loc
        return None

    # ── algorithm ────────────────────────────────────────────────────────────
    def algorithm(self) -> Dict[str, Any]:
        key = (
            tuple(sorted(self.flows.items())),
            tuple(sorted(self.capacities.items())),
            self.outage,
        )
        if self._algorithm_key == key and self._algorithm_cache is not None:
            return self._algorithm_cache

        if self.outage:
            result: Dict[str, Any] = {
                "ok": False,
                "error": "Simulated outage: the diversion model call was blocked by the presenter switch.",
                "upstream": algorithm_bridge.upstream_fingerprint(),
            }
        else:
            try:
                result = algorithm_bridge.recommend(
                    self.config["algorithm"]["locations"],
                    self.flows,
                    self.capacities,
                    int(self.config["algorithm"]["source_id"]),
                )
            except Exception as exc:  # service must stay up; the panel reports the error
                result = {
                    "ok": False,
                    "error": f"{type(exc).__name__}: {exc}",
                    "upstream": algorithm_bridge.upstream_fingerprint(),
                }
                self._log(f"Recommendation failed: {result['error']}")
        self._algorithm_key = key
        self._algorithm_cache = result
        return result

    # ── guided section ───────────────────────────────────────────────────────
    def _tick(self) -> None:
        guide = self.guide
        if guide["status"] not in ("moving", "paused"):
            return
        route = float(self.config["guidance"]["route_m"])
        speed = float(self.config["guidance"]["speed_mps"])
        now = _now()

        if self.maintenance:
            if guide["status"] == "moving":
                guide["status"] = "paused"
                self._log("Guidance paused: umbrella bay maintenance is active.")
        elif guide["status"] == "paused":
            guide["status"] = "moving"
            self._log("Guidance resumed after maintenance.")

        if guide["status"] == "moving":
            last = guide["last_tick"]
            if last is not None:
                guide["moved_m"] = min(route, guide["moved_m"] + (now - last).total_seconds() * speed)
            if guide["moved_m"] >= route - 1e-9:
                guide["moved_m"] = route
                guide["status"] = "arrived"
                self._log("Guided section complete at the junction.")
        guide["last_tick"] = now

    # ── mutations: scenario ──────────────────────────────────────────────────
    def set_scenario(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if "weather" in payload:
                weather = str(payload["weather"])
                if weather not in ("clear", "rain"):
                    raise ValueError("weather must be 'clear' or 'rain'")
                if weather != self.weather:
                    self.weather = weather
                    self._log(f"Simulated weather switched to {weather}.")
            if "queue_stale" in payload:
                stale = bool(payload["queue_stale"])
                if stale:
                    window = float(self.config["queue"]["fresh_window_minutes"])
                    self.queue_updated_at = _now() - timedelta(minutes=window + 3)
                else:
                    self.queue_updated_at = _now()
                self.queue_flagged_stale = stale
                self._log("Queue reading marked stale." if stale else "Queue reading refreshed.")
            if "maintenance" in payload:
                self.maintenance = bool(payload["maintenance"])
                self._log(
                    "Umbrella bay maintenance ON (guidance disabled while it runs)."
                    if self.maintenance
                    else "Umbrella bay maintenance OFF."
                )
            if "outage" in payload:
                self.outage = bool(payload["outage"])
                self._log(
                    "Algorithm outage simulated." if self.outage else "Algorithm outage cleared."
                )
            if "queue_count" in payload:
                self.queue_count = max(int(payload["queue_count"]), 0)
                self.queue_updated_at = _now()
                self.queue_flagged_stale = False
                self._log(f"Queue count set to {self.queue_count}.")
            if "rate_min" in payload or "rate_max" in payload:
                low = float(payload.get("rate_min", self.rate_min))
                high = float(payload.get("rate_max", self.rate_max))
                if low <= 0 or high < low:
                    raise ValueError("service rates must satisfy 0 < rate_min <= rate_max")
                self.rate_min, self.rate_max = low, high
                self._log(f"Service rate set to {low:g}-{high:g} people per minute.")
            if "flows" in payload:
                for raw_id, value in payload["flows"].items():
                    self.flows[int(raw_id)] = float(value)
                self._log("Predicted next-hour flows changed; recommendation re-computed.")
            if "capacities" in payload:
                for raw_id, value in payload["capacities"].items():
                    self.capacities[int(raw_id)] = float(value)
                self._log("Capacity inputs changed.")
            self._tick()
            return self.snapshot()

    def refresh_queue(self) -> Dict[str, Any]:
        with self._lock:
            self.queue_updated_at = _now()
            self.queue_flagged_stale = False
            self._log("Queue reading refreshed by the terminal.")
            return self.snapshot()

    # ── mutations: visitor flow ──────────────────────────────────────────────
    def select_destination(self, location_id: int) -> Dict[str, Any]:
        with self._lock:
            loc = self._location_config(location_id)
            if loc is None:
                raise ValueError(f"Unknown destination {location_id}")
            if not loc.get("open", True):
                raise ValueError(f"{loc['title']} is closed and cannot be selected")
            self.selection = int(location_id)
            self.guide = {
                "status": "idle",
                "destination_id": int(location_id),
                "moved_m": 0.0,
                "last_tick": None,
                "cancelled_m": None,
            }
            self._log(f"Visitor selected {loc['title']}.")
            return self.snapshot()

    def stay_at_station(self) -> Dict[str, Any]:
        with self._lock:
            self.selection = None
            self.guide = {
                "status": "idle",
                "destination_id": None,
                "moved_m": 0.0,
                "last_tick": None,
                "cancelled_m": None,
            }
            self._log(f"Visitor chose to stay at {self.config['station']['title']}.")
            return self.snapshot()

    def guide_action(self, action: str) -> Dict[str, Any]:
        with self._lock:
            self._tick()
            guide = self.guide
            if action == "start_confirm":
                if self.selection is None:
                    raise ValueError("Select a destination first")
                if self.maintenance:
                    raise ValueError("Guided section disabled during umbrella bay maintenance")
                guide["status"] = "confirming"
                guide["destination_id"] = int(self.selection)
                guide["moved_m"] = 0.0
                guide["cancelled_m"] = None
                self._log("Guidance confirmation shown.")
            elif action == "confirm":
                if guide["status"] != "confirming":
                    raise ValueError("Nothing to confirm")
                guide["status"] = "moving"
                guide["moved_m"] = 0.0
                guide["last_tick"] = _now()
                self._log("Guided section confirmed; robot moving to the junction.")
            elif action == "cancel":
                if guide["status"] not in ("confirming", "moving", "paused"):
                    raise ValueError("No active guided section to cancel")
                guide["cancelled_m"] = round(guide["moved_m"], 1)
                guide["status"] = "cancelled"
                guide["last_tick"] = None
                self._log(f"Guided section cancelled at {guide['cancelled_m']:.0f} m.")
            elif action == "continue_on_foot":
                if guide["status"] != "arrived":
                    raise ValueError("The guided section has not finished")
                guide["status"] = "on_foot"
                self._log("Visitor continued on foot from the junction.")
            elif action == "dismiss":
                guide = {
                    "status": "idle",
                    "destination_id": None,
                    "moved_m": 0.0,
                    "last_tick": None,
                    "cancelled_m": None,
                }
                self.guide = guide
            else:
                raise ValueError(f"Unknown guide action {action}")
            self._tick()
            return self.snapshot()

    # ── mutations: umbrella bay ─────────────────────────────────────────────
    def umbrella_action(self, action: str) -> Dict[str, Any]:
        with self._lock:
            if action not in ("borrow", "return"):
                raise ValueError(f"Unknown umbrella action {action}")
            if self.maintenance:
                self.umbrella_result = {
                    "status": "blocked",
                    "message": "Bay under maintenance. Please use the staffed counter.",
                }
                return self.snapshot()
            if self.umbrella_op and self.umbrella_op["state"] != "completed":
                return self.snapshot()

            if action == "borrow":
                if self.weather != "rain":
                    self.umbrella_result = {
                        "status": "blocked",
                        "message": "Umbrellas are offered only while it rains.",
                    }
                    return self.snapshot()
                slot = next(
                    (s for s in self.umbrella_slots if s["umbrella"] and s["latch_closed"]), None
                )
                if slot is None:
                    self.umbrella_result = {
                        "status": "unavailable",
                        "message": "No umbrellas available. Staff can help at the counter.",
                    }
                    self._log("Borrow refused: no umbrella in the bay.")
                    return self.snapshot()
                op = {
                    "id": uuid.uuid4().hex[:8],
                    "kind": "borrow",
                    "slot": slot["id"],
                    "state": "awaiting_sensor",
                    "created_at": _now().strftime("%H:%M:%S"),
                }
                self.umbrella_op = op
                self.umbrella_result = None
                self._log(f"Borrow requested: slot {slot['id']} assigned, waiting for sensor.")
            else:
                if self.held_umbrellas <= 0:
                    self.umbrella_result = {
                        "status": "blocked",
                        "message": "You are not holding an umbrella from this bay.",
                    }
                    return self.snapshot()
                slot = next((s for s in self.umbrella_slots if not s["umbrella"]), None)
                if slot is None:
                    self.umbrella_result = {
                        "status": "unavailable",
                        "message": "No free slot. Please return at the staffed counter.",
                    }
                    self._log("Return refused: no free slot in the bay.")
                    return self.snapshot()
                op = {
                    "id": uuid.uuid4().hex[:8],
                    "kind": "return",
                    "slot": slot["id"],
                    "state": "awaiting_sensor",
                    "created_at": _now().strftime("%H:%M:%S"),
                }
                self.umbrella_op = op
                self.umbrella_result = None
                self._log(f"Return requested: slot {slot['id']} assigned, waiting for latch detection.")
            return self.snapshot()

    def umbrella_sensor(self, op_id: str, signal: str) -> Dict[str, Any]:
        """Presenter-side simulator for the slot sensor signals."""
        with self._lock:
            op = self.umbrella_op
            if not op or op["id"] != op_id:
                self.umbrella_result = {
                    "status": "error",
                    "message": "No matching operation. Start a borrow or return first.",
                }
                return self.snapshot()
            if self.maintenance:
                self.umbrella_result = {
                    "status": "blocked",
                    "message": "Bay under maintenance. Sensor signals ignored.",
                }
                return self.snapshot()
            if op["state"] == "completed":
                self.umbrella_result = {
                    "status": "duplicate",
                    "message": "Operation already recorded — sensor signal ignored.",
                }
                return self.snapshot()

            if signal == "timeout":
                op["state"] = "sensor_timeout"
                self._log(f"Sensor timeout on slot {op['slot']}.")
            elif op["kind"] == "borrow" and signal == "removed":
                op["state"] = "sensor_confirmed"
                self._log(f"Slot {op['slot']}: umbrella removal detected.")
            elif op["kind"] == "return" and signal == "latch":
                op["state"] = "sensor_confirmed"
                self._log(f"Slot {op['slot']}: umbrella detected and latch closed.")
            else:
                self.umbrella_result = {
                    "status": "error",
                    "message": f"Signal '{signal}' does not apply to a {op['kind']} operation.",
                }
            return self.snapshot()

    def umbrella_confirm(self, op_id: str) -> Dict[str, Any]:
        """Visitor confirmation. Records the ledger exactly once per operation."""
        with self._lock:
            op = self.umbrella_op
            if not op or op["id"] != op_id:
                self.umbrella_result = {
                    "status": "stale",
                    "message": "This operation is no longer active.",
                }
                return self.snapshot()
            if op["state"] == "completed":
                self.umbrella_result = {
                    "status": "duplicate",
                    "message": "Already recorded — stock unchanged.",
                }
                self._log("Duplicate confirmation ignored (ledger unchanged).")
                return self.snapshot()
            if op["state"] == "sensor_timeout":
                self.umbrella_result = {
                    "status": "blocked",
                    "message": "Sensor did not confirm. Please see staff.",
                }
                return self.snapshot()
            if op["state"] != "sensor_confirmed":
                self.umbrella_result = {
                    "status": "waiting",
                    "message": "Waiting for the slot sensor (presenter triggers it).",
                }
                return self.snapshot()
            if self.maintenance:
                self.umbrella_result = {
                    "status": "blocked",
                    "message": "Bay under maintenance. Confirmation paused.",
                }
                return self.snapshot()

            slot = next(s for s in self.umbrella_slots if s["id"] == op["slot"])
            if op["kind"] == "borrow":
                if not slot["umbrella"]:
                    self.umbrella_result = {
                        "status": "error",
                        "message": f"Slot {slot['id']} is already empty.",
                    }
                    return self.snapshot()
                slot["umbrella"] = False
                slot["latch_closed"] = False
                self.held_umbrellas += 1
                message = f"Umbrella taken from slot {slot['id']}. Stock is now {self.stock} of {len(self.umbrella_slots)}."
            else:
                if slot["umbrella"]:
                    self.umbrella_result = {
                        "status": "error",
                        "message": f"Slot {slot['id']} is already occupied.",
                    }
                    return self.snapshot()
                slot["umbrella"] = True
                slot["latch_closed"] = True
                self.held_umbrellas -= 1
                message = f"Umbrella returned to slot {slot['id']}. Stock is now {self.stock} of {len(self.umbrella_slots)}."

            op["state"] = "completed"
            record = {
                "op_id": op["id"],
                "kind": op["kind"],
                "slot": slot["id"],
                "confirmed_at": _now().strftime("%H:%M:%S"),
                "stock_after": self.stock,
                "held_after": self.held_umbrellas,
            }
            self.umbrella_history.append(record)
            self.umbrella_result = {
                "status": "completed",
                "kind": op["kind"],
                "slot": slot["id"],
                "message": message,
                "stock": self.stock,
                "held": self.held_umbrellas,
            }
            self._log(message)
            return self.snapshot()

    def umbrella_finish(self) -> Dict[str, Any]:
        """Close the finished operation so a new one can start."""
        with self._lock:
            if self.umbrella_op and self.umbrella_op["state"] == "completed":
                self.umbrella_op = None
                self.umbrella_result = None
            return self.snapshot()

    # ── views ────────────────────────────────────────────────────────────────
    def _crowd(self, flow: float, capacity: float) -> Dict[str, Any]:
        pct = round(100.0 * flow / capacity, 0) if capacity else 0.0
        low = float(self.config["queue"]["low_crowd_percent"])
        high = float(self.config["queue"]["high_crowd_percent"])
        if pct < low:
            label = "Low crowd"
        elif pct < high:
            label = "Busy"
        else:
            label = "Very busy"
        return {"percent": pct, "label": label}

    def _destination_view(self, candidate: Dict[str, Any], primary: bool) -> Dict[str, Any]:
        walking = self._walking(candidate["id"]) or {"minutes": None, "distance_m": None}
        crowd = self._crowd(candidate["next_hour_flow"], candidate["capacity"])
        return {
            "id": candidate["id"],
            "title": candidate["title"],
            "walk_minutes": walking["minutes"],
            "walk_distance_m": walking["distance_m"],
            "walk_label": f"{walking['minutes']}-minute walk" if walking["minutes"] else "walk time not configured",
            "crowd": crowd,
            "expected_transfer_flow": candidate["expected_transfer_flow"],
            "expected_transfer_flow_2dp": candidate["expected_transfer_flow_2dp"],
            "spare_capacity": candidate["spare_capacity"],
            "rank": candidate["rank"],
            "primary": primary,
        }

    def _reason(self, primary: Dict[str, Any], others: List[Dict[str, Any]]) -> str:
        """Short, data-derived reason. Wording follows the report example."""
        walk = primary["walk_minutes"]
        walk_text = f"a {walk}-minute walk" if walk else "a short walk"
        if others and primary["spare_capacity"] > max(o["spare_capacity"] for o in others):
            return f"{primary['title']} has more spare capacity and is {walk_text}."
        return f"{primary['title']} still has {primary['spare_capacity']:.0f} spare places and is {walk_text}."

    def _visit_view(self) -> Dict[str, Any]:
        alg = self.algorithm()
        locations = {int(loc["id"]): loc for loc in self.config["algorithm"]["locations"]}
        open_ids = {lid for lid, loc in locations.items() if loc.get("open", True)}

        destinations: List[Dict[str, Any]] = []
        primary = None
        reason = None
        error = alg.get("error")
        if alg.get("ok"):
            candidates = [c for c in alg["candidates"] if c["id"] in open_ids]
            for index, candidate in enumerate(candidates):
                view = self._destination_view(candidate, primary=False)
                destinations.append(view)
            if destinations:
                destinations[0]["primary"] = True
                primary = destinations[0]
                reason = self._reason(primary, destinations[1:])

        wait = self._wait_range()
        age = self._queue_age_minutes()
        stale = wait is None
        long_wait = (
            wait is not None
            and wait["high"] >= float(self.config["queue"]["long_wait_minutes"])
        )
        queue_view = {
            "count": self.queue_count,
            "fresh": not stale,
            "wait_low": wait["low"] if wait else None,
            "wait_high": wait["high"] if wait else None,
            "wait_label": (
                f"Estimated wait {wait['low']}–{wait['high']} min" if wait else "Queue update pending"
            ),
            "last_updated_label": "Last updated " + self.queue_updated_at.strftime("%H:%M"),
            "age_minutes": round(age, 1),
            "fresh_window_minutes": float(self.config["queue"]["fresh_window_minutes"]),
            "long_wait": long_wait,
            "rate_label": f"{self.rate_min:g}–{self.rate_max:g} people/min",
        }

        guide = dict(self.guide)
        destination_id = guide.get("destination_id") or self.selection
        destination = None
        if destination_id:
            loc = locations.get(int(destination_id))
            walking = self._walking(int(destination_id))
            destination = {
                "id": int(destination_id),
                "title": loc["title"] if loc else str(destination_id),
                "walk_minutes": walking["minutes"] if walking else None,
                "walk_distance_m": walking["distance_m"] if walking else None,
            }
        guide_view = {
            "status": guide["status"],
            "destination": destination,
            "moved_m": round(guide["moved_m"], 1),
            "route_m": int(self.config["guidance"]["route_m"]),
            "percent": round(100.0 * guide["moved_m"] / float(self.config["guidance"]["route_m"]), 0),
            "cancelled_m": guide["cancelled_m"],
            "junction_label": self.config["guidance"]["junction_label"],
            "walk_minutes_after_junction": destination["walk_minutes"] if destination else None,
        }

        op = self.umbrella_op
        umbrella_view = {
            "raining": self.weather == "rain",
            "maintenance": self.maintenance,
            "slots": [
                {
                    "id": s["id"],
                    "umbrella": s["umbrella"],
                    "latch_closed": s["latch_closed"],
                    "assigned": bool(op and op["slot"] == s["id"] and op["state"] != "completed"),
                }
                for s in self.umbrella_slots
            ],
            "stock": self.stock,
            "capacity": len(self.umbrella_slots),
            "held": self.held_umbrellas,
            "op": (
                {
                    "id": op["id"],
                    "kind": op["kind"],
                    "slot": op["slot"],
                    "state": op["state"],
                }
                if op
                else None
            ),
            "result": self.umbrella_result,
            "can_borrow": self.weather == "rain" and not self.maintenance and self.stock > 0,
            "can_return": self.held_umbrellas > 0 and not self.maintenance and len(self.free_slots) > 0,
        }

        staff = []
        if self.maintenance:
            staff.append("Umbrella bay maintenance: staff escort available at the blue podium.")
        if stale:
            staff.append("Queue reading is out of date: the station host can check the live queue.")
        if self.weather == "rain":
            staff.append("Rain: staff hand out ponchos at the ticket window.")

        return {
            "station": self.config["station"],
            "map": {
                "source_id": int(self.config["algorithm"]["source_id"]),
                "junction": self.config["guidance"]["junction"],
                "locations": [
                    {
                        "id": lid,
                        "title": loc["title"],
                        "latitude": loc["latitude"],
                        "longitude": loc["longitude"],
                        "open": lid in open_ids,
                    }
                    for lid, loc in locations.items()
                ],
            },
            "screen": self.config["screen"],
            "simulation_label": "Simulation",
            "weather": {
                "mode": self.weather,
                "raining": self.weather == "rain",
                "label": "Simulated weather: Light rain, 18 °C"
                if self.weather == "rain"
                else "Simulated weather: Clear, 21 °C",
            },
            "queue": queue_view,
            "recommendation": {
                "status": "ok" if alg.get("ok") else "unavailable",
                "error": error,
                "reason": reason,
                "primary": primary,
                "alternatives": destinations[1:],
                "source_title": alg.get("source", {}).get("title", self.config["station"]["title"]),
                "source_flow": alg.get("source", {}).get("next_hour_flow"),
                "source_capacity": alg.get("source", {}).get("capacity"),
            },
            "guide": guide_view,
            "umbrella": umbrella_view,
            "staff_notes": staff,
            "selection": self.selection,
        }

    def _presenter_view(self) -> Dict[str, Any]:
        alg = self.algorithm()
        return {
            "scenario": {
                "weather": self.weather,
                "queue_stale": self._queue_is_stale(),
                "queue_flagged_stale": self.queue_flagged_stale,
                "maintenance": self.maintenance,
                "outage": self.outage,
            },
            "queue": {
                "count": self.queue_count,
                "rate_min": self.rate_min,
                "rate_max": self.rate_max,
                "age_minutes": round(self._queue_age_minutes(), 1),
                "fresh_window_minutes": float(self.config["queue"]["fresh_window_minutes"]),
                "updated_at": self.queue_updated_at.strftime("%H:%M:%S"),
                "wait": self._wait_range(),
            },
            "inputs": {
                "source_id": int(self.config["algorithm"]["source_id"]),
                "locations": [
                    {
                        "id": loc["id"],
                        "title": loc["title"],
                        "latitude": loc["latitude"],
                        "longitude": loc["longitude"],
                        "next_hour_flow": self.flows[int(loc["id"])],
                        "capacity": self.capacities[int(loc["id"])],
                        "open": loc.get("open", True),
                    }
                    for loc in self.config["algorithm"]["locations"]
                ],
            },
            "algorithm": alg,
            "guidance": {
                "status": self.guide["status"],
                "destination_id": self.guide["destination_id"],
                "moved_m": round(self.guide["moved_m"], 1),
                "route_m": int(self.config["guidance"]["route_m"]),
                "speed_mps": float(self.config["guidance"]["speed_mps"]),
                "cancelled_m": self.guide["cancelled_m"],
            },
            "umbrella": {
                "slots": self.umbrella_slots,
                "stock": self.stock,
                "held": self.held_umbrellas,
                "op": self.umbrella_op,
                "result": self.umbrella_result,
                "history": self.umbrella_history,
            },
            "events": self.events,
            "config": {
                "walking_routes": self.config["walking_routes"],
                "queue": self.config["queue"],
                "guidance": self.config["guidance"],
                "algorithm": {
                    "source_id": int(self.config["algorithm"]["source_id"]),
                    "regression_reference": self.config["algorithm"].get("regression_reference", {}),
                },
                "umbrella_bay": {"rows": self.config["umbrella_bay"]["rows"], "cols": self.config["umbrella_bay"]["cols"]},
                "upstream": self.config["upstream"],
            },
        }

    def snapshot(self) -> Dict[str, Any]:
        with self._lock:
            self._tick()
            return {
                "now": _now().isoformat(timespec="seconds"),
                "visitor": self._visit_view(),
                "presenter": self._presenter_view(),
            }
