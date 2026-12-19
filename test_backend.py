"""Run with: python3 -m unittest -v test_backend.py"""

import csv
import json
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import app

ROOT = Path(__file__).parent
CLIENT = TestClient(app)
EXPECTED_FAILURES = {
    "xor_correct": 0, "xor_or_gate_error": 1,
    "mux2_correct": 0, "mux2_select_stuck0": 2,
    "decoder_correct": 0, "decoder_outputs_swapped": 2,
    "full_adder_correct": 0, "full_adder_missing_carry_term": 2,
    "adder4_correct": 0, "adder4_carry_stuck0": 64,
    "mux4_correct": 0, "mux4_select_high_stuck0": 16,
    "comparator2_correct": 0, "comparator2_gt_uses_gte": 4,
}


def fixture(name):
    circuit = json.loads((ROOT / "examples" / f"{name}.json").read_text())
    with (ROOT / "examples" / f"{name}.csv").open(newline="") as file:
        records = list(csv.DictReader(file))
    table = [{"inputs": {k: int(row[k]) for k in circuit["inputs"]},
              "expected": {k: int(row[k]) for k in circuit["outputs"]}} for row in records]
    return {"circuit": circuit, "truth_table": table}


class CircuitAPITests(unittest.TestCase):
    def test_all_fourteen_known_circuits(self):
        total = passed = failed = 0
        for name, failure_count in EXPECTED_FAILURES.items():
            with self.subTest(name=name):
                response = CLIENT.post("/api/verify", json=fixture(name))
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result["failed"], failure_count)
                self.assertEqual(result["total"], len(result["rows"]))
                self.assertEqual(result["passed"] + result["failed"], result["total"])
                total += result["total"]
                passed += result["passed"]
                failed += result["failed"]
        self.assertEqual((total, passed, failed), (720, 629, 91))

    def test_xor_incorrect_row_and_trace(self):
        response = CLIENT.post("/api/verify", json=fixture("xor_or_gate_error"))
        failing = [r for r in response.json()["rows"] if not r["pass"]]
        self.assertEqual(len(failing), 1)
        self.assertEqual(failing[0]["inputs"], {"A": 1, "B": 1})
        self.assertEqual(failing[0]["expected"], {"Y": 0})
        self.assertEqual(failing[0]["actual"], {"Y": 1})
        self.assertEqual(failing[0]["trace"]["Y"], 1)

    def test_gate_order_does_not_change_results(self):
        original = fixture("mux2_correct")
        original["circuit"]["gates"].reverse()
        result = CLIENT.post("/api/verify", json=original)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["failed"], 0)

    def test_disconnected_and_double_driver(self):
        data = fixture("xor_correct")
        data["circuit"]["gates"][0]["ins"][1] = ""
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 422)
        self.assertIn("unconnected", response.json()["detail"])
        data = fixture("xor_correct")
        data["circuit"]["gates"].append({"out": "Y", "kind": "AND", "ins": ["A", "B"]})
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 422)
        self.assertIn("Multiple drivers", response.json()["detail"])

    def test_feedback_loop(self):
        data = fixture("xor_correct")
        data["circuit"]["gates"] = [
            {"out": "Y", "kind": "AND", "ins": ["A", "G"]},
            {"out": "G", "kind": "OR", "ins": ["Y", "B"]},
        ]
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 422)
        self.assertIn("feedback loop", response.json()["detail"])

    def test_missing_duplicate_and_invalid_table_rows(self):
        data = fixture("xor_correct")
        data["truth_table"].pop()
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 422)
        self.assertIn("Missing truth table row", response.json()["detail"])
        data["truth_table"].append(data["truth_table"][0])
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 422)
        self.assertIn("Duplicate", response.json()["detail"])
        data = fixture("xor_correct")
        data["truth_table"][0]["expected"]["Y"] = 2
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 422)
        self.assertIn("0 or 1", response.json()["detail"])

    def test_example_and_frontend_routes(self):
        self.assertEqual(CLIENT.get("/").status_code, 200)
        self.assertEqual(CLIENT.get("/static/app.js").status_code, 200)
        self.assertEqual(len(CLIENT.get("/api/examples").json()), 14)
        example = CLIENT.get("/api/examples/adder4_correct").json()
        self.assertEqual(len(example["truth_table"]), 256)

    def test_canvas_output_binding(self):
        data = fixture("xor_correct")
        data["circuit"]["gates"][0]["out"] = "G1"
        data["circuit"]["bindings"] = {"Y": "G1"}
        response = CLIENT.post("/api/verify", json=data)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["failed"], 0)

    def test_missing_verilog_simulator_explained(self):
        data = fixture("xor_correct")
        spec = {"module": "xor_correct", "inputs": ["A", "B"],
                "outputs": ["Y"], "truth_table": data["truth_table"]}
        with patch("backend.shutil.which", return_value=None):
            response = CLIENT.post("/api/verilog/verify", data={"specification": json.dumps(spec)},
                files={"file": ("xor_correct.v", "module xor_correct(input A, B, output Y); assign Y=A^B; endmodule")})
        self.assertEqual(response.status_code, 503)
        self.assertIn("Icarus Verilog", response.json()["detail"])


if __name__ == "__main__":
    unittest.main()
