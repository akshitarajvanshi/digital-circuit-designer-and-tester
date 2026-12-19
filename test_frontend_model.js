// Verifies that every bundled gate network is converted to canvas blocks and
// back without changing signal connections. Run: node test_frontend_model.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const source = fs.readFileSync(path.join(__dirname,'static','app.js'),'utf8');
const modelOnly = source.split("$('canvas').addEventListener")[0];
const context = vm.createContext({console});
vm.runInContext(modelOnly, context);
const filenames = fs.readdirSync(path.join(__dirname,'examples')).filter(x=>x.endsWith('.json'));
for (const filename of filenames){
  const original = JSON.parse(fs.readFileSync(path.join(__dirname,'examples',filename),'utf8'));
  const converted = vm.runInContext(`(() => {
    const laidOut = layoutExample(${JSON.stringify(original)});
    state.mode='canvas'; state.nodes=laidOut.nodes; state.edges=laidOut.edges;
    return specFromCanvas();
  })()`,context);
  assert.deepStrictEqual(Array.from(converted.inputs),original.inputs,filename+' inputs');
  assert.deepStrictEqual(Array.from(converted.outputs),original.outputs,filename+' outputs');
  const byOutput = gates => JSON.parse(JSON.stringify(gates)).sort((a,b)=>a.out.localeCompare(b.out));
  assert.deepStrictEqual(byOutput(converted.gates),byOutput(original.gates),filename+' gates');
  for(const output of original.outputs){
    assert.strictEqual(converted.bindings[output],original.bindings?.[output]||output,filename+' output wire');
  }
}
console.log(`PASS: ${filenames.length} examples survive canvas conversion`);
