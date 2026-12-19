"""Local API for combinational digital-circuit verification."""

from __future__ import annotations

import csv
import io
import itertools
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
EXAMPLES = ROOT / "examples"
GATE_ARITY = {"AND": 2, "OR": 2, "XOR": 2, "NAND": 2, "NOR": 2,
              "XNOR": 2, "NOT": 1, "BUF": 1, "CONST0": 0, "CONST1": 0}
NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
app = FastAPI(title="Digital Circuit Designer and Tester")
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


class DesignError(ValueError):
    pass


def _names(value, label, limit):
    if not isinstance(value, list) or not 1 <= len(value) <= limit:
        raise DesignError(f"{label}: provide 1–{limit} names")
    if any(not isinstance(x, str) or not NAME.fullmatch(x) for x in value):
        raise DesignError(f"{label}: use distinct names made of letters, digits, and _")
    if len(set(value)) != len(value):
        raise DesignError(f"{label}: duplicate name")
    return value


def prepare(circuit):
    if not isinstance(circuit, dict):
        raise DesignError("Circuit is missing")
    inputs = _names(circuit.get("inputs"), "Inputs", 8)
    outputs = _names(circuit.get("outputs"), "Outputs", 8)
    if set(inputs) & set(outputs):
        raise DesignError("Input and output labels must differ")
    gates = circuit.get("gates")
    if not isinstance(gates, list) or len(gates) > 100:
        raise DesignError("Provide at most 100 gates")
    producers = {}
    for gate in gates:
        if not isinstance(gate, dict) or gate.get("kind") not in GATE_ARITY:
            raise DesignError("Unsupported gate kind")
        out, ins = gate.get("out"), gate.get("ins")
        if not isinstance(out, str) or not NAME.fullmatch(out):
            raise DesignError("Gate output needs a valid signal name")
        if out in producers or out in inputs:
            raise DesignError(f"Multiple drivers for signal {out}")
        if not isinstance(ins, list) or len(ins) != GATE_ARITY[gate["kind"]]:
            raise DesignError(f"{out}: {gate['kind']} expects {GATE_ARITY[gate['kind']]} connected input(s)")
        if any(not isinstance(x, str) or not x for x in ins):
            raise DesignError(f"{out}: an input pin is unconnected")
        producers[out] = gate
    bindings = circuit.get("bindings")
    if bindings is None:
        bindings = {out: out for out in outputs}
    if not isinstance(bindings, dict) or set(bindings) != set(outputs):
        raise DesignError("Every output needs exactly one wire")
    known = set(inputs) | set(producers)
    for gate in gates:
        for signal in gate["ins"]:
            if signal not in known:
                raise DesignError(f"{gate['out']}: input signal {signal} is unconnected or unknown")
    for out, source in bindings.items():
        if source not in known:
            raise DesignError(f"{out}: output pin is unconnected")
    # A topological sort both detects loops and evaluates gates regardless of
    # the order in which the user drew them.
    pending = dict(producers)
    ordered = []
    available = set(inputs)
    while pending:
        ready = [key for key, gate in pending.items() if set(gate["ins"]) <= available]
        if not ready:
            raise DesignError("Combinational feedback loop detected")
        for key in ready:
            ordered.append(pending.pop(key))
            available.add(key)
    return inputs, outputs, ordered, bindings


def evaluate(prepared, input_bits):
    inputs, outputs, gates, bindings = prepared
    values = dict(zip(inputs, input_bits))
    for gate in gates:
        xs = [values[x] for x in gate["ins"]]
        kind = gate["kind"]
        if kind == "AND": value = xs[0] & xs[1]
        elif kind == "OR": value = xs[0] | xs[1]
        elif kind == "XOR": value = xs[0] ^ xs[1]
        elif kind == "NAND": value = 1 ^ (xs[0] & xs[1])
        elif kind == "NOR": value = 1 ^ (xs[0] | xs[1])
        elif kind == "XNOR": value = 1 ^ (xs[0] ^ xs[1])
        elif kind == "NOT": value = 1 ^ xs[0]
        elif kind == "BUF": value = xs[0]
        else: value = int(kind == "CONST1")
        values[gate["out"]] = value
    actual = {out: values[bindings[out]] for out in outputs}
    return actual, values


def parse_table(table, inputs, outputs):
    if not isinstance(table, list):
        raise DesignError("Truth table is missing")
    seen = {}
    for number, row in enumerate(table, 1):
        if not isinstance(row, dict) or not isinstance(row.get("inputs"), dict) or not isinstance(row.get("expected"), dict):
            raise DesignError(f"Truth table row {number} is malformed")
        x, y = row["inputs"], row["expected"]
        if set(x) != set(inputs) or set(y) != set(outputs):
            raise DesignError(f"Truth table row {number} has missing or extra columns")
        if any(type(v) is not int or v not in (0, 1) for v in list(x.values()) + list(y.values())):
            raise DesignError(f"Truth table row {number}: every bit must be 0 or 1")
        key = tuple(x[name] for name in inputs)
        if key in seen:
            raise DesignError(f"Duplicate truth table input row {''.join(map(str, key))}")
        seen[key] = {name: y[name] for name in outputs}
    expected_count = 1 << len(inputs)
    if len(seen) != expected_count:
        missing = next((key for key in itertools.product((0, 1), repeat=len(inputs)) if key not in seen), None)
        raise DesignError(f"Missing truth table row {''.join(map(str, missing))}; need {expected_count} rows")
    return seen


def check_results(inputs, outputs, expected, actual_by_key, traces=None):
    rows = []
    for bits in itertools.product((0, 1), repeat=len(inputs)):
        actual = actual_by_key[bits]
        target = expected[bits]
        row = {"inputs": dict(zip(inputs, bits)), "expected": target,
               "actual": actual, "pass": actual == target}
        if traces is not None:
            row["trace"] = traces[bits]
        rows.append(row)
    passed = sum(row["pass"] for row in rows)
    return {"total": len(rows), "passed": passed, "failed": len(rows)-passed, "rows": rows}


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/api/examples")
def example_list():
    return [{"id": p.stem, "title": p.stem.replace("_", " ").title()} for p in sorted(EXAMPLES.glob("*.json"))]


@app.get("/api/examples/{example_id}")
def example_get(example_id: str):
    if not NAME.fullmatch(example_id):
        raise HTTPException(404, "Example not found")
    path = EXAMPLES / f"{example_id}.json"
    if not path.exists():
        raise HTTPException(404, "Example not found")
    circuit = json.loads(path.read_text())
    with (EXAMPLES / f"{example_id}.csv").open(newline="") as file:
        records = list(csv.DictReader(file))
    inputs, outputs = circuit["inputs"], circuit["outputs"]
    table = [{"inputs": {k: int(r[k]) for k in inputs},
              "expected": {k: int(r[k]) for k in outputs}} for r in records]
    return {"circuit": circuit, "truth_table": table}


@app.post("/api/verify")
def verify(payload: dict):
    try:
        prepared = prepare(payload.get("circuit"))
        inputs, outputs, _, _ = prepared
        expected = parse_table(payload.get("truth_table"), inputs, outputs)
        actuals, traces = {}, {}
        for bits in itertools.product((0, 1), repeat=len(inputs)):
            actuals[bits], traces[bits] = evaluate(prepared, bits)
        return check_results(inputs, outputs, expected, actuals, traces)
    except DesignError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/verilog/verify")
async def verify_verilog(file: UploadFile = File(...), specification: str = Form(...)):
    try:
        spec = json.loads(specification)
        inputs = _names(spec.get("inputs"), "Inputs", 8)
        outputs = _names(spec.get("outputs"), "Outputs", 8)
        module = spec.get("module")
        if not isinstance(module, str) or not NAME.fullmatch(module):
            raise DesignError("Enter a valid top-level Verilog module name")
        if set(inputs) & set(outputs):
            raise DesignError("Input and output labels must differ")
        expected = parse_table(spec.get("truth_table"), inputs, outputs)
    except (ValueError, TypeError, DesignError) as exc:
        raise HTTPException(422, f"Invalid upload specification: {exc}") from exc
    if not file.filename or not file.filename.lower().endswith((".v", ".sv")):
        raise HTTPException(422, "Upload a .v or .sv file")
    data = await file.read(200_001)
    if len(data) > 200_000:
        raise HTTPException(413, "Verilog file exceeds 200 KB")
    try:
        source = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(422, "Verilog file must be UTF-8 text") from exc
    if not shutil.which("iverilog") or not shutil.which("vvp"):
        raise HTTPException(503, "Verilog upload requires Icarus Verilog (iverilog and vvp) installed locally")
    # A generated testbench exercises the provided module using explicitly
    # named scalar ports. Uploaded source is executed locally: never expose
    # this endpoint publicly to untrusted users without OS isolation.
    port_def = "\n".join(f"reg {x};" for x in inputs) + "\n" + "\n".join(f"wire {x};" for x in outputs)
    connections = ", ".join(f".{x}({x})" for x in inputs+outputs)
    displays = []
    for index, bits in enumerate(itertools.product((0, 1), repeat=len(inputs))):
        assignments = " ".join(f"{name}=1'b{bit};" for name, bit in zip(inputs, bits))
        displays.append(f"{assignments} #1; $display(\"RESULT {index} %b\", {{{','.join(outputs)}}});")
    bench = ("module tb;\n" + port_def + f"\n{module} dut ({connections});\n"
             "initial begin\n" + "\n".join(displays) + "\n$finish; end\nendmodule\n")
    try:
        with tempfile.TemporaryDirectory(prefix="circuit_verify_") as temporary:
            folder = Path(temporary)
            (folder / "design.v").write_text(source)
            (folder / "bench.v").write_text(bench)
            compile_run = subprocess.run(["iverilog", "-g2012", "-s", "tb", "-o", "out", "design.v", "bench.v"],
                cwd=folder, capture_output=True, text=True, timeout=5)
            if compile_run.returncode:
                raise HTTPException(422, "Verilog compile error:\n" + compile_run.stderr[:4000])
            simulation = subprocess.run(["vvp", "out"], cwd=folder, capture_output=True, text=True, timeout=5)
            if simulation.returncode:
                raise HTTPException(422, "Simulation error:\n" + simulation.stderr[:4000])
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(422, "Verilog compilation or simulation timed out") from exc
    output = {}
    count = 1 << len(inputs)
    for line in simulation.stdout.splitlines():
        match = re.fullmatch(r"RESULT (\d+) ([01xXzZ]{" + str(len(outputs)) + r"})", line.strip())
        if not match:
            continue
        index = int(match.group(1))
        if index >= count or index in output:
            raise HTTPException(422, "Unexpected duplicate simulation result")
        values = match.group(2)
        if any(bit not in "01" for bit in values):
            raise HTTPException(422, f"Unknown/high-impedance output on test row {index}: {values}")
        key = tuple(next(itertools.islice(itertools.product((0, 1), repeat=len(inputs)), index, index+1)))
        output[index] = (key, dict(zip(outputs, map(int, values))))
    if len(output) != count:
        raise HTTPException(422, f"Simulation returned {len(output)} of {count} test rows; check scalar port mappings")
    actuals = dict(output[index] for index in range(count))
    return check_results(inputs, outputs, expected, actuals)
