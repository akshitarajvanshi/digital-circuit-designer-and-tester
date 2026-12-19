# Digital Circuit Designer and Tester

A local, software-only digital electronics project. Draw combinational logic
gates, enter an independent truth table, and verify every input combination.
You can also upload a Verilog module if Icarus Verilog is installed.

## Start

Use Python 3.10 or newer. From this folder:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 -m uvicorn backend:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000` in your browser. On Windows, activate the venv
with `.venv\Scripts\activate` instead. The visual editor does not need Node
or a frontend build command.

For Verilog upload, also install **Icarus Verilog** (`iverilog` and `vvp`) and
make both commands available in your PATH. If they are missing, the app shows
a clear error; visual editing and verification still work.

## How to use

1. Select a built-in example and click **Verify all inputs** to see a complete
   working demonstration.
2. For your own circuit, click **New**, add at least one input and one output,
   and place gates. Click the right-hand pin of a source and the left-hand pin
   of a destination to create a wire. A destination pin accepts one wire.
3. Enter every expected output in the truth table, or import a CSV whose
   headers match the current input and output labels. The application never
   derives these expected values from the circuit under test.
4. Verify and select a result row to see signal values. For failed rows, the
   upstream path of each incorrect output is highlighted. This is evidence
   for debugging, not a proof of the unique faulty component.
5. Save/Open project uses a JSON download/upload. CSV export saves the
   independent truth table.

In Upload Verilog mode, choose a `.v`/`.sv` file, enter the top-level module,
and specify its comma-separated **scalar one-bit port names**. Set ports,
enter/import the truth table, then verify. This feature compiles and runs
uploaded source in local subprocesses with five-second timeouts. Use this
app on your own computer; exposing arbitrary uploaded HDL compilation to
untrusted public users requires a separate operating-system sandbox.

The first version supports 1–8 input bits, 1–8 output bits, at most 100
gates, and combinational circuits only. A 4-bit adder's ports are the scalar
bits `A0`–`A3`, `B0`–`B3`, and `S0`–`S4` (`0` denotes the least significant
bit). Counters, clocks, arbitrary vector ports, and schematic-image parsing
are outside this first version.

## Tests

```bash
python3 -m unittest -v test_backend.py
node test_frontend_model.js
```

The backend tests run all 14 reference circuits over 720 input combinations,
including deliberately faulty designs. They also check input validation,
loops, duplicate drivers, and routes. The Node test verifies that the 14
sample circuits survive conversion to canvas blocks and wires. Example JSON/CSV pairs are stored in
`examples/`. A separate test pack has manual acceptance steps for visual
editing and Verilog upload; those steps need a browser and Icarus Verilog,
respectively.
