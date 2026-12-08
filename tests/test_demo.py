"""Regression checks for the Task 8.1 demo (no server needed)."""
from __future__ import annotations

import copy
import json
import sys
import time
import unittest
from pathlib import Path

FACE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(FACE))

import algorithm_bridge  # noqa: E402
import demo_world  # noqa: E402

CONFIG = json.loads((FACE / "config" / "demo.json").read_text(encoding="utf-8"))


def make_world(speed_mps: float = 500.0) -> demo_world.DemoWorld:
    config = copy.deepcopy(CONFIG)
    config["guidance"]["speed_mps"] = speed_mps
    return demo_world.DemoWorld(config)


class UpstreamAlgorithmTest(unittest.TestCase):
    def test_nanshan_sample_matches_regression_reference(self):
        result = algorithm_bridge.recommend(
            CONFIG["algorithm"]["locations"],
            {1: 90.0, 2: 10.0, 3: 35.0},
            {1: 100.0, 2: 100.0, 3: 100.0},
            1,
        )
        by_name = {c["title"]: c for c in result["candidates"]}
        self.assertEqual(result["ranking"], ["Main Gate", "Gate 2"])
        self.assertAlmostEqual(by_name["Main Gate"]["expected_transfer_flow"], 8.9809, places=4)
        self.assertAlmostEqual(by_name["Main Gate"]["expected_transfer_flow_2dp"], 8.98, places=2)
        self.assertAlmostEqual(by_name["Gate 2"]["expected_transfer_flow"], 0.8719, places=4)
        self.assertAlmostEqual(by_name["Gate 2"]["expected_transfer_flow_2dp"], 0.87, places=2)
        self.assertEqual(result["policy"]["class"], "DiversionPolicy()")

    def test_changed_flow_changes_the_ranking(self):
        result = algorithm_bridge.recommend(
            CONFIG["algorithm"]["locations"],
            {1: 90.0, 2: 60.0, 3: 35.0},
            {1: 100.0, 2: 100.0, 3: 100.0},
            1,
        )
        self.assertEqual([c["title"] for c in result["candidates"]], ["Gate 2"])


class QueueTerminalTest(unittest.TestCase):
    def test_default_wait_range(self):
        world = make_world()
        queue = world.snapshot()["visitor"]["queue"]
        self.assertEqual(queue["wait_label"], "Estimated wait 8–12 min")
        self.assertTrue(queue["last_updated_label"].startswith("Last updated "))

    def test_stale_reading_hides_the_range(self):
        world = make_world()
        visitor = world.set_scenario({"queue_stale": True})["visitor"]
        self.assertFalse(visitor["queue"]["fresh"])
        self.assertEqual(visitor["queue"]["wait_label"], "Queue update pending")
        self.assertIsNone(visitor["queue"]["wait_low"])
        self.assertTrue(visitor["staff_notes"])
        self.assertEqual(visitor["recommendation"]["status"], "ok")


class DestinationTest(unittest.TestCase):
    def test_closed_locations_are_not_offered(self):
        config = copy.deepcopy(CONFIG)
        config["algorithm"]["locations"][2]["open"] = False
        world = demo_world.DemoWorld(config)
        rec = world.snapshot()["visitor"]["recommendation"]
        self.assertEqual(rec["primary"]["title"], "Main Gate")
        self.assertEqual(rec["alternatives"], [])

    def test_primary_reason_uses_spare_capacity_and_walk(self):
        world = make_world()
        rec = world.snapshot()["visitor"]["recommendation"]
        self.assertEqual(rec["reason"], "Main Gate has more spare capacity and is a 6-minute walk.")

    def test_failed_model_call_keeps_gate_positions_and_demo_availability(self):
        config = copy.deepcopy(CONFIG)
        config["algorithm"]["locations"][2]["open"] = False
        world = demo_world.DemoWorld(config)
        snapshot = world.set_scenario({"outage": True})
        visitor = snapshot["visitor"]
        self.assertEqual(visitor["recommendation"]["status"], "unavailable")
        self.assertIn("outage", visitor["recommendation"]["error"].lower())
        area = visitor["map"]
        gates = [loc for loc in area["locations"] if loc["id"] != area["source_id"]]
        model_inputs = {loc["id"]: loc for loc in snapshot["presenter"]["inputs"]["locations"]}
        self.assertEqual([(gate["title"], gate["open"]) for gate in gates], [("Main Gate", True), ("Gate 2", False)])
        for gate in gates:
            model_input = model_inputs[gate["id"]]
            self.assertEqual((gate["latitude"], gate["longitude"]), (model_input["latitude"], model_input["longitude"]))


class GuidanceTest(unittest.TestCase):
    def test_maintenance_blocks_a_new_guided_section(self):
        world = make_world()
        world.set_scenario({"maintenance": True})
        world.select_destination(2)
        with self.assertRaises(ValueError):
            world.guide_action("start_confirm")

    def test_cancel_records_the_distance_walked(self):
        world = make_world(speed_mps=50.0)
        world.select_destination(2)
        world.guide_action("start_confirm")
        world.guide_action("confirm")
        time.sleep(0.3)
        guide = world.guide_action("cancel")["visitor"]["guide"]
        self.assertEqual(guide["status"], "cancelled")
        self.assertGreater(guide["cancelled_m"], 0)

    def test_maintenance_pauses_and_resumes(self):
        world = make_world(speed_mps=20.0)
        world.select_destination(2)
        world.guide_action("start_confirm")
        world.guide_action("confirm")
        time.sleep(0.2)
        world.snapshot()
        world.set_scenario({"maintenance": True})
        paused = world.snapshot()["visitor"]["guide"]
        time.sleep(0.3)
        still = world.snapshot()["visitor"]["guide"]
        self.assertEqual(still["status"], "paused")
        self.assertAlmostEqual(still["moved_m"], paused["moved_m"], places=2)

        world.set_scenario({"maintenance": False})
        deadline = time.time() + 3
        arrived = world.snapshot()["visitor"]["guide"]
        while arrived["status"] != "arrived" and time.time() < deadline:
            time.sleep(0.02)
            arrived = world.snapshot()["visitor"]["guide"]
        self.assertEqual(arrived["status"], "arrived")
        self.assertEqual(arrived["moved_m"], arrived["route_m"])


class UmbrellaBayTest(unittest.TestCase):
    def setUp(self):
        self.world = make_world()
        self.world.set_scenario({"weather": "rain"})

    def borrow(self):
        return self.world.umbrella_action("borrow")["visitor"]["umbrella"]

    def test_borrow_only_records_after_sensor_and_confirmation(self):
        start = self.borrow()
        op = start["op"]
        self.assertEqual(op["state"], "awaiting_sensor")
        self.assertEqual(start["stock"], 4)

        waiting = self.world.umbrella_confirm(op["id"])["visitor"]["umbrella"]
        self.assertEqual(waiting["stock"], 4)
        self.assertEqual(waiting["result"]["status"], "waiting")

        self.world.umbrella_sensor(op["id"], "removed")
        done = self.world.umbrella_confirm(op["id"])["visitor"]["umbrella"]
        self.assertEqual(done["stock"], 3)
        self.assertEqual(done["held"], 1)
        self.assertEqual(done["result"]["slot"], op["slot"])

        again = self.world.umbrella_confirm(op["id"])["visitor"]["umbrella"]
        self.assertEqual(again["stock"], 3)
        self.assertEqual(again["result"]["status"], "duplicate")

    def test_return_needs_latch_and_restores_stock_once(self):
        op = self.borrow()["op"]
        self.world.umbrella_sensor(op["id"], "removed")
        self.world.umbrella_confirm(op["id"])
        self.world.umbrella_finish()

        ret = self.world.umbrella_action("return")["visitor"]["umbrella"]
        ret_op = ret["op"]
        early = self.world.umbrella_confirm(ret_op["id"])["visitor"]["umbrella"]
        self.assertEqual(early["stock"], 3)

        self.world.umbrella_sensor(ret_op["id"], "latch")
        done = self.world.umbrella_confirm(ret_op["id"])["visitor"]["umbrella"]
        self.assertEqual(done["stock"], 4)
        self.assertEqual(done["held"], 0)

        again = self.world.umbrella_confirm(ret_op["id"])["visitor"]["umbrella"]
        self.assertEqual(again["stock"], 4)
        self.assertEqual(again["result"]["status"], "duplicate")

    def test_no_umbrella_available(self):
        for slot in self.world.umbrella_slots:
            slot["umbrella"] = False
            slot["latch_closed"] = False
        result = self.borrow()
        self.assertIsNone(result["op"])
        self.assertEqual(result["result"]["status"], "unavailable")

    def test_no_free_slot_for_return(self):
        self.world.held_umbrellas = 1
        for slot in self.world.umbrella_slots:
            slot["umbrella"] = True
            slot["latch_closed"] = True
        result = self.world.umbrella_action("return")["visitor"]["umbrella"]
        self.assertIsNone(result["op"])
        self.assertEqual(result["result"]["status"], "unavailable")

    def test_borrow_hidden_when_dry(self):
        world = make_world()
        umbrella = world.snapshot()["visitor"]["umbrella"]
        self.assertFalse(umbrella["raining"])
        self.assertFalse(umbrella["can_borrow"])

    def test_maintenance_blocks_borrowing(self):
        self.world.set_scenario({"maintenance": True})
        result = self.borrow()
        self.assertIsNone(result["op"])
        self.assertEqual(result["result"]["status"], "blocked")


if __name__ == "__main__":
    unittest.main(verbosity=2)
