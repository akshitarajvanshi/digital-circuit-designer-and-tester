/* Local visual editor and API client. No frontend build step is required. */
const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const arity = {AND:2,OR:2,XOR:2,NAND:2,NOR:2,XNOR:2,NOT:1,BUF:1,CONST0:0,CONST1:0};
const namePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const state = {mode:'canvas',nodes:[],edges:[],truth:{},results:null,selected:null,source:null,connectMode:false,
               selectedRow:null,sequence:1,hdlSource:'',hdlFilename:'',hdlInputs:['A','B'],hdlOutputs:['Y']};
let drag = null;
let suppressCanvasClick = false;
let view = {x:0,y:0,w:1100,h:600};

function status(message, error=false){$('status').textContent=message;$('status').classList.toggle('error',error)}
function escapeHTML(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function inputNodes(){return state.nodes.filter(n=>n.type==='input')}
function outputNodes(){return state.nodes.filter(n=>n.type==='output')}
function inputNames(){return state.mode==='canvas'?inputNodes().map(n=>n.name):state.hdlInputs}
function outputNames(){return state.mode==='canvas'?outputNodes().map(n=>n.name):state.hdlOutputs}
function key(bits){return bits.join('')}
function combinations(count){return Array.from({length:2**count},(_,n)=>Array.from({length:count},(_,i)=>(n>>(count-i-1))&1))}
function nextId(prefix){let id;do{id=prefix+(state.sequence++)}while(state.nodes.some(n=>n.id===id));return id}
function clearResult(){state.results=null;state.selectedRow=null;document.querySelector('.results').hidden=true;document.querySelector('main').classList.remove('results-visible');renderResults();draw()}
function tableRows(){const names=inputNames(), outputs=outputNames();if(!names.length||!outputs.length)return [];
  return combinations(names.length).map(bits=>({bits,expected:state.truth[key(bits)]||{}}))}
function updateTruth(){const outs=outputNames();for(const [k,v] of Object.entries(state.truth)){
  for(const field of Object.keys(v))if(!outs.includes(field))delete v[field]}
  renderTable();clearResult()}
function renderTable(){const names=inputNames(), outs=outputNames();$('row-count').textContent=names.length&&outs.length?`${2**names.length} combinations`:'Add an input and output';
  const table=$('truth-table');table.replaceChildren();if(!names.length||!outs.length)return;
  const head=document.createElement('thead'), hr=document.createElement('tr');
  for(const label of names.concat(outs)){const th=document.createElement('th');th.textContent=label;if(outs.includes(label))th.className='expected';hr.appendChild(th)}
  head.appendChild(hr);table.appendChild(head);const body=document.createElement('tbody');
  for(const {bits,expected} of tableRows()){
    const tr=document.createElement('tr'), id=key(bits);tr.dataset.key=id;
    if(state.results){const match=state.results.rows.find(r=>names.map(n=>r.inputs[n]).join('')===id);if(match)tr.classList.add(match.pass?'passed':'failed')}
    if(state.selectedRow===id)tr.classList.add('active');
    for(const bit of bits){const td=document.createElement('td');td.textContent=bit;tr.appendChild(td)}
    for(const out of outs){const td=document.createElement('td'), select=document.createElement('select');select.setAttribute('aria-label',`Expected ${out} for input ${id}`);
      for(const [value,label] of [['','—'],['0','0'],['1','1']]){const option=document.createElement('option');option.value=value;option.textContent=label;select.appendChild(option)}
      select.value=expected[out]===0||expected[out]===1?String(expected[out]):'';
      select.onchange=()=>{state.truth[id]??={};if(select.value==='')delete state.truth[id][out];else state.truth[id][out]=Number(select.value);clearResult()};
      td.appendChild(select);tr.appendChild(td)}body.appendChild(tr)}table.appendChild(body)}

function nodeById(id){return state.nodes.find(n=>n.id===id)}
function size(node){return node.type==='gate'?{w:120,h:64}:{w:100,h:46}}
function pin(node,direction,port=0){const {w,h}=size(node);if(direction==='out')return {x:node.x+w,y:node.y+h/2};
  const count=node.type==='gate'?arity[node.kind]:1;
  return {x:node.x,y:node.y+(count===2?(port===0?19:45):h/2)}}
function svg(tag,attrs={}){const el=document.createElementNS(SVG_NS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));return el}
function pointerPosition(e){const point=$('canvas').createSVGPoint();point.x=e.clientX;point.y=e.clientY;return point.matrixTransform($('canvas').getScreenCTM().inverse())}
function signalTrace(){if(!state.results||state.selectedRow===null||state.mode!=='canvas')return null;
  const row=state.results.rows.find(r=>inputNames().map(n=>r.inputs[n]).join('')===state.selectedRow);return row?.trace||null}
function highlighted(){const marked=new Set(),trace=signalTrace();if(!trace||!state.results)return marked;
  const row=state.results.rows.find(r=>inputNames().map(n=>r.inputs[n]).join('')===state.selectedRow);
  const incorrect=outputNodes().filter(n=>row.expected[n.name]!==row.actual[n.name]);
  function traceBack(id){if(marked.has(id))return;marked.add(id);for(const edge of state.edges.filter(e=>e.to===id))traceBack(edge.from)}
  incorrect.forEach(n=>traceBack(n.id));return marked}
function draw(){if(state.mode!=='canvas')return;const area=$('canvas');area.setAttribute('viewBox',`${view.x} ${view.y} ${view.w} ${view.h}`);area.replaceChildren();
  const trace=signalTrace(), active=highlighted();
  for(const edge of state.edges){const from=nodeById(edge.from),to=nodeById(edge.to);if(!from||!to)continue;
    const a=pin(from,'out'),b=pin(to,'in',edge.port),dx=Math.max(45,Math.abs(b.x-a.x)/2);
    const path=svg('path',{d:`M ${a.x} ${a.y} C ${a.x+dx} ${a.y}, ${b.x-dx} ${b.y}, ${b.x} ${b.y}`,
      class:`wire${state.selected?.type==='edge'&&state.selected.id===edge.id?' selected':''}${active.has(from.id)&&active.has(to.id)?' alert':''}`});
    path.addEventListener('click',e=>{e.stopPropagation();state.selected={type:'edge',id:edge.id};state.source=null;syncNodeName();updateConnectionControls()});area.appendChild(path)}
  for(const n of state.nodes){const {w,h}=size(n);const group=svg('g',{class:`node ${n.type}${state.selected?.type==='node'&&state.selected.id===n.id?' selected':''}${state.source===n.id?' source-selected':''}${state.connectMode&&state.source!==n.id&&n.type!=='input'?' connect-target':''}${active.has(n.id)?' alert':''}`});
    const rect=svg('rect',{x:n.x,y:n.y,width:w,height:h,rx:9});rect.addEventListener('click',e=>e.stopPropagation());rect.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;e.stopPropagation();state.selected={type:'node',id:n.id};if(!state.connectMode||state.source===n.id)state.source=null;syncNodeName();updateConnectionControls();
      const pt=pointerPosition(e);drag={id:n.id,dx:pt.x-n.x,dy:pt.y-n.y,startX:pt.x,startY:pt.y,moved:false};area.setPointerCapture(e.pointerId);draw()});group.appendChild(rect);
    const label=svg('text',{x:n.x+w/2,y:n.y+h/2-1,'text-anchor':'middle'});label.textContent=n.type==='gate'?n.kind:n.name;group.appendChild(label);
    if(n.type==='gate'){const sub=svg('text',{x:n.x+w/2,y:n.y+h/2+16,'text-anchor':'middle',class:'sub'});sub.textContent=n.id;group.appendChild(sub)}
    if(trace){const value=n.type==='output'?state.results.rows.find(r=>inputNames().map(v=>r.inputs[v]).join('')===state.selectedRow)?.actual[n.name]:trace[n.id]??trace[n.name];
      if(value===0||value===1){const badge=svg('text',{x:n.x+w-5,y:n.y-6,'text-anchor':'end',class:'sub'});badge.textContent=`=${value}`;group.appendChild(badge)}}
    if(n.type!=='output'){const p=pin(n,'out'),circle=svg('circle',{cx:p.x,cy:p.y,r:8,class:`pin source-pin${state.connectMode?' available':''}${state.source===n.id?' from-active':''}`});
      circle.addEventListener('click',e=>{e.stopPropagation();state.source=n.id;state.selected=null;syncNodeName();updateConnectionControls();status(`Source ${n.type==='input'?n.name:n.id} selected. Now click a dot on the left edge of the target.`);draw()});group.appendChild(circle)}
    if(n.type!=='input'){const count=n.type==='gate'?arity[n.kind]:1;
      for(let i=0;i<count;i++){const p=pin(n,'in',i),connected=state.edges.some(edge=>edge.to===n.id&&edge.port===i),circle=svg('circle',{cx:p.x,cy:p.y,r:8,class:`pin target-pin${state.connectMode&&!connected?' available':''}${connected?' connected':''}`});
        circle.addEventListener('click',e=>{e.stopPropagation();connect(n,i)});group.appendChild(circle)}}area.appendChild(group)}
}
function connect(target,port){if(!state.source){status('Select a source pin on the right first.',true);return}
  if(state.source===target.id){status('A block cannot connect to itself.',true);return}
  const existing=state.edges.find(e=>e.to===target.id&&e.port===port);
  if(existing){status('This target pin already has a driver. Remove its wire first.',true);return}
  state.edges.push({id:nextId('W'),from:state.source,to:target.id,port});state.source=null;state.selected=null;clearResult();updateConnectionControls();status(state.connectMode?'Wire connected. Click another source dot to continue, or turn off Connect wires.':'Wire connected.')}
function connectBlock(id){const target=nodeById(id);if(!target)return;
  if(!state.source){if(target.type==='output'){status('An output cannot be a source. Click an input or gate block first.',true);return}
    state.source=target.id;state.selected=null;updateConnectionControls();status('Source selected. Click the destination gate or output block.');return}
  if(target.type==='input'){status('An input block cannot be a destination. Choose a gate or output block.',true);return}
  if(target.id===state.source){status('Choose a different destination block.',true);return}
  const ports=target.type==='gate'?Array.from({length:arity[target.kind]},(_,i)=>i):[0];
  const port=ports.find(i=>!state.edges.some(edge=>edge.to===target.id&&edge.port===i));
  if(port===undefined){status('That block has no free input. Remove an existing wire or choose another block.',true);return}
  connect(target,port)}
function updateConnectionControls(){const button=$('connect-mode'),cancel=$('cancel-connection');if(!button)return;
  button.classList.toggle('active',state.connectMode);button.setAttribute('aria-pressed',String(state.connectMode));
  button.textContent=state.connectMode?'Connecting: click dots':'Connect wires';cancel.hidden=!state.source;
  $('canvas-wrap').classList.toggle('connect-mode',state.connectMode);
  $('wire-help').textContent=state.source?'Source selected. Click a destination gate or output block, or one of its left-side dots.':state.connectMode?'Click the source block, then its destination. You can also connect right-side dots to left-side dots.':'Turn on Connect wires, then click the source block followed by its destination.';
  draw()}
function fit(){if(!state.nodes.length){view={x:0,y:0,w:1100,h:600};draw();return}
  const left=Math.min(...state.nodes.map(n=>n.x)),top=Math.min(...state.nodes.map(n=>n.y));
  const right=Math.max(...state.nodes.map(n=>n.x+size(n).w)),bottom=Math.max(...state.nodes.map(n=>n.y+size(n).h));
  view={x:left-70,y:top-70,w:Math.max(350,right-left+140),h:Math.max(260,bottom-top+140)};draw()}
function addNode(type,kind=''){if(state.mode!=='canvas')return;
  const same=state.nodes.filter(n=>n.type===type),defaultName=type==='input'?`I${same.length}`:`Y${same.length}`;
  if(type!=='gate'&&same.length>=8){status('Limit: eight input pins and eight output pins.',true);return}
  if(type==='gate'&&state.nodes.filter(n=>n.type==='gate').length>=100){status('Limit: 100 gates.',true);return}
  let name=defaultName,suffix=1;while(type!=='gate'&&state.nodes.some(n=>n.name===name))name=`${defaultName}${suffix++}`;
  const node={id:nextId(type==='gate'?'G':type==='input'?'I':'O'),type,kind,name:type==='gate'?'':name,x:type==='input'?35:type==='output'?740:350+same.length%3*140,y:60+same.length*80};
  state.nodes.push(node);if(type!=='gate')updateTruth();else clearResult();state.selected={type:'node',id:node.id};state.source=null;fit();syncNodeName();updateConnectionControls();status(`${type==='gate'?kind:type} added.`)}
function syncNodeName(){const field=$('node-name');if(!field)return;const node=state.selected?.type==='node'?nodeById(state.selected.id):null;
  field.disabled=!node||node.type==='gate';field.value=node&&node.type!=='gate'?node.name:'';field.placeholder=node?.type==='gate'?'Gates use automatic names':'Select an input or output'}
function renameSelected(value){const node=state.selected?.type==='node'?nodeById(state.selected.id):null;if(!node||node.type==='gate')return;const name=value.trim();
  if(!namePattern.test(name)||state.nodes.some(n=>n!==node&&n.name===name)){status('Use a unique name starting with a letter or underscore.',true);syncNodeName();return}
  const previous=node.name;node.name=name;if(previous!==name){for(const expected of Object.values(state.truth))if(Object.hasOwn(expected,previous)){expected[name]=expected[previous];delete expected[previous]}renderTable();clearResult()}draw();status(`Renamed to ${name}.`)}
function removeSelected(){if(!state.selected)return;const s=state.selected;
  if(s.type==='node'){const n=nodeById(s.id);state.nodes=state.nodes.filter(x=>x.id!==s.id);state.edges=state.edges.filter(e=>e.from!==s.id&&e.to!==s.id);if(n?.type!=='gate')updateTruth()}
  else state.edges=state.edges.filter(e=>e.id!==s.id);
  state.selected=null;state.source=null;syncNodeName();clearResult();updateConnectionControls();status('Selection deleted.')}
function specFromCanvas(){const inputs=inputNames(),outputs=outputNames(),gates=[],bindings={};
  for(const n of state.nodes.filter(n=>n.type==='gate')){const ins=[];for(let port=0;port<arity[n.kind];port++){
    const edges=state.edges.filter(e=>e.to===n.id&&e.port===port);if(edges.length!==1)throw new Error(`${n.id}: ${edges.length?'multiple wires':'input pin unconnected'}`);
    const source=nodeById(edges[0].from);if(!source||source.type==='output')throw new Error(`${n.id}: invalid input source`);ins.push(source.type==='input'?source.name:source.id)}
    gates.push({out:n.id,kind:n.kind,ins})}
  for(const n of outputNodes()){const edges=state.edges.filter(e=>e.to===n.id);if(edges.length!==1)throw new Error(`${n.name}: output pin needs exactly one wire`);
    const source=nodeById(edges[0].from);if(!source||source.type==='output')throw new Error(`${n.name}: invalid source`);bindings[n.name]=source.type==='input'?source.name:source.id}
  return {inputs,outputs,gates,bindings}}

function truthPayload(){const inputs=inputNames(),outputs=outputNames();if(!inputs.length||!outputs.length)throw new Error('Add input and output pins first.');
  return tableRows().map(({bits,expected})=>({inputs:Object.fromEntries(inputs.map((x,i)=>[x,bits[i]])),
    expected:Object.fromEntries(outputs.filter(x=>expected[x]===0||expected[x]===1).map(x=>[x,expected[x]]))}))}
async function verify(){try{status('Checking all input combinations…');let response;
    if(state.mode==='canvas'){response=await fetch('/api/verify',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({circuit:specFromCanvas(),truth_table:truthPayload()})})}
    else{if(!state.hdlSource)throw new Error('Choose a Verilog file first.');const data=new FormData();
      data.append('file',new Blob([state.hdlSource],{type:'text/plain'}),state.hdlFilename||'design.v');
      data.append('specification',JSON.stringify({module:$('module-name').value.trim(),inputs:state.hdlInputs,outputs:state.hdlOutputs,truth_table:truthPayload()}));
      response=await fetch('/api/verilog/verify',{method:'POST',body:data})}
    const result=await response.json().catch(()=>({detail:`Server returned an invalid response (${response.status}). Check the server output for details.`}));
    if(!response.ok)throw new Error(typeof result.detail==='string'?result.detail:'Verification failed');
    state.results=result;state.selectedRow=null;document.querySelector('.results').hidden=false;document.querySelector('main').classList.add('results-visible');renderResults();renderTable();draw();status(`${result.passed}/${result.total} rows passed; ${result.failed} failed.`,result.failed>0)
  }catch(err){clearResult();status(err.message,true);$('summary').textContent=err.message}}
function renderResults(){const box=$('summary'),list=$('result-list');list.replaceChildren();$('inspection').replaceChildren();
  if(!state.results){box.textContent='Run verification to compare your design with the table.';box.className='empty';return}
  const result=state.results;box.className=`summary-card ${result.failed?'bad':'good'}`;
  box.innerHTML=`<strong>${result.passed}/${result.total} passed</strong>${result.failed} failing input combination${result.failed===1?'':'s'}`;
  const rows=$('fail-only').checked?result.rows.filter(r=>!r.pass):result.rows;
  for(const row of rows){const b=document.createElement('button');b.className=`result-row ${row.pass?'pass':'fail'}`;
    const bits=inputNames().map(n=>row.inputs[n]).join(''),expected=outputNames().map(n=>row.expected[n]).join(''),actual=outputNames().map(n=>row.actual[n]).join('');
    b.textContent=`${bits} → ${actual} (expected ${expected})`;const bold=document.createElement('b');bold.textContent=row.pass?'PASS':'FAIL';b.appendChild(bold);
    b.onclick=()=>{state.selectedRow=bits;renderTable();draw();$('inspection').innerHTML=`<strong>Input ${escapeHTML(bits)}:</strong><br>Expected ${escapeHTML(expected)} · Actual ${escapeHTML(actual)}<br>${row.pass?'Outputs agree.':'Highlighted canvas path leads to the failing output; inspect gate values to locate the mistake.'}`;
      $('truth-table').querySelector(`tr[data-key="${bits}"]`)?.scrollIntoView({block:'nearest'});};list.appendChild(b)}}

function layoutExample(spec){const nodes=[],edges=[],depth={};
  spec.inputs.forEach((name,i)=>{nodes.push({id:name,type:'input',name,x:25,y:55+i*95});depth[name]=0});
  const pending=[...spec.gates],placed=new Set(spec.inputs),levels={};
  while(pending.length){const ready=pending.filter(g=>g.ins.every(x=>placed.has(x)));
    if(!ready.length)throw new Error('Example has an invalid circuit');
    for(const gate of ready){const d=1+Math.max(0,...gate.ins.map(x=>depth[x]));depth[gate.out]=d;
      levels[d]??=0;nodes.push({id:gate.out,type:'gate',kind:gate.kind,name:'',x:50+d*190,y:55+levels[d]++*95});
      gate.ins.forEach((from,port)=>edges.push({id:`W${edges.length}`,from,to:gate.out,port}));placed.add(gate.out);
      pending.splice(pending.indexOf(gate),1)}}
  const maxDepth=Math.max(0,...Object.values(depth));
  spec.outputs.forEach((name,i)=>{const source=spec.bindings?.[name]||name,id=`output_${name}`;
    nodes.push({id,type:'output',name,x:50+(maxDepth+1)*190,y:55+i*95});edges.push({id:`W${edges.length}`,from:source,to:id,port:0})});
  return {nodes,edges}}
async function loadExample(id){if(!id)return;try{const response=await fetch(`/api/examples/${encodeURIComponent(id)}`);
    if(!response.ok)throw new Error('Example could not be loaded');const {circuit,truth_table}=await response.json();
    const drawn=layoutExample(circuit);state.mode='canvas';state.nodes=drawn.nodes;state.edges=drawn.edges;
    state.truth={};for(const row of truth_table)state.truth[inputNames().map(n=>row.inputs[n]).join('')]=row.expected;
    state.sequence=1000;setMode('canvas',false);renderTable();clearResult();fit();status(`${id.replaceAll('_',' ')} loaded. Click Verify.`)
  }catch(err){status(err.message,true)}}
function setMode(mode,clear=true){state.mode=mode;state.source=null;state.selected=null;state.connectMode=false;syncNodeName();updateConnectionControls();
  $('hdl-mode').textContent=mode==='canvas'?'Upload Verilog':'Back to visual circuit';
  $('visual-tools').hidden=mode!=='canvas';$('verilog-tools').hidden=mode!=='verilog';
  $('canvas-wrap').hidden=mode!=='canvas';$('hdl-view').hidden=mode!=='verilog';
  $('workspace-title').textContent=mode==='canvas'?'Circuit canvas':'Verilog source';
  $('workspace-subtitle').textContent=mode==='canvas'?'Connect blocks by clicking a right pin, then a left pin.':'Choose a file and enter its module and port names.';
  if(clear){state.truth={};updateTruth()}else{renderTable();draw()}}
function setPorts(){try{const split=id=>$(id).value.split(',').map(x=>x.trim());const inputs=split('input-ports'),outputs=split('output-ports');
    if(!inputs.length||!outputs.length||inputs.length>8||outputs.length>8||[...inputs,...outputs].some(x=>!namePattern.test(x))||new Set([...inputs,...outputs]).size!==inputs.length+outputs.length)throw new Error('Use 1–8 distinct scalar names for each port list.');
    state.hdlInputs=inputs;state.hdlOutputs=outputs;state.truth={};updateTruth();status('Ports set. Fill or import the truth table.')
  }catch(err){status(err.message,true)}}
function parseCSV(text){const rows=[],row=[];let field='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++}else quoted=!quoted}
    else if(c===','&&!quoted){row.push(field);field=''}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;
      row.push(field);if(row.some(x=>x!==''))rows.push([...row]);row.length=0;field=''}else field+=c}
  if(quoted)throw new Error('CSV has an unclosed quoted value');row.push(field);if(row.some(x=>x!==''))rows.push(row);return rows}
async function importCSV(file){try{const rows=parseCSV(await file.text());const names=inputNames(),outs=outputNames(),header=rows.shift()?.map(x=>x.trim());
    if(!header||header.length!==names.length+outs.length||new Set(header).size!==header.length||[...names,...outs].some(x=>!header.includes(x)))throw new Error(`CSV must have columns: ${[...names,...outs].join(', ')}`);
    const truth={};for(const row of rows){if(row.length!==header.length)throw new Error('A CSV row has the wrong number of cells');
      const values=Object.fromEntries(header.map((h,i)=>[h,row[i].trim()]));
      if([...names,...outs].some(x=>!['0','1'].includes(values[x])))throw new Error('CSV values must be 0 or 1');
      const bits=names.map(x=>values[x]).join('');if(truth[bits])throw new Error(`Duplicate input row ${bits}`);
      truth[bits]=Object.fromEntries(outs.map(x=>[x,Number(values[x])]))}
    if(Object.keys(truth).length!==2**names.length)throw new Error(`CSV is missing input rows; expected ${2**names.length}`);
    state.truth=truth;renderTable();clearResult();status(`Imported ${rows.length} expected truth-table rows.`)
  }catch(err){status(err.message,true)}}
function download(filename,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function project(){return {format:'digital-circuit-project-v1',mode:state.mode,nodes:state.nodes,edges:state.edges,truth:state.truth,
  hdlSource:state.hdlSource,hdlFilename:state.hdlFilename,hdlInputs:state.hdlInputs,hdlOutputs:state.hdlOutputs,module:$('module-name').value}}
function loadProject(data){if(data.format!=='digital-circuit-project-v1'||!Array.isArray(data.nodes)||!Array.isArray(data.edges)||typeof data.truth!=='object'||!data.truth)throw new Error('Invalid project format');
  if(data.nodes.some(n=>!namePattern.test(n.id)||!['input','output','gate'].includes(n.type)||n.type==='gate'&&!Object.hasOwn(arity,n.kind)||n.type!=='gate'&&!namePattern.test(n.name)||!Number.isFinite(n.x)||!Number.isFinite(n.y)))throw new Error('Project has invalid nodes');
  if(data.edges.some(e=>!namePattern.test(e.from)||!namePattern.test(e.to)||!Number.isInteger(e.port)||e.port<0||e.port>1))throw new Error('Project has invalid wires');
  state.nodes=data.nodes;state.edges=data.edges;state.truth=data.truth;state.hdlSource=typeof data.hdlSource==='string'?data.hdlSource:'';
  state.hdlFilename=data.hdlFilename||'';state.hdlInputs=data.hdlInputs||['A','B'];state.hdlOutputs=data.hdlOutputs||['Y'];
  state.sequence=10000;$('module-name').value=data.module||'design';$('input-ports').value=state.hdlInputs.join(',');$('output-ports').value=state.hdlOutputs.join(',');
  $('hdl-source').textContent=state.hdlSource;$('hdl-description').textContent=state.hdlFilename||'No Verilog file loaded.';
  setMode(data.mode==='verilog'?'verilog':'canvas',false);clearResult();fit();status('Project opened. Run Verify to recalculate results.')}

$('canvas').addEventListener('pointermove',e=>{if(!drag)return;const pt=pointerPosition(e),n=nodeById(drag.id);if(!n)return;
  if(Math.hypot(pt.x-drag.startX,pt.y-drag.startY)>5)drag.moved=true;
  n.x=Math.round((pt.x-drag.dx)/10)*10;n.y=Math.round((pt.y-drag.dy)/10)*10;draw()});
$('canvas').addEventListener('pointerup',()=>{if(!drag)return;const finished=drag;drag=null;suppressCanvasClick=true;
  if(!finished.moved&&state.connectMode)connectBlock(finished.id)});
$('canvas').addEventListener('click',()=>{if(suppressCanvasClick){suppressCanvasClick=false;return}state.selected=null;state.source=null;syncNodeName();updateConnectionControls()});
$('canvas').addEventListener('wheel',e=>{e.preventDefault();const pt=pointerPosition(e),factor=e.deltaY>0?1.13:0.885;
  const w=Math.max(250,Math.min(6000,view.w*factor)),h=Math.max(160,Math.min(5000,view.h*factor));
  view={x:pt.x-(pt.x-view.x)*w/view.w,y:pt.y-(pt.y-view.y)*h/view.h,w,h};draw()},{passive:false});
document.addEventListener('keydown',e=>{if(e.key==='Delete'&&!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))removeSelected()});
$('new').onclick=()=>{state.nodes=[];state.edges=[];state.truth={};state.hdlSource='';state.hdlFilename='';$('hdl-source').textContent='';state.sequence=1;setMode('canvas',false);updateTruth();fit();status('New project ready.')};
$('save').onclick=()=>{download('digital-circuit-project.json',JSON.stringify(project(),null,2),'application/json');status('Project downloaded.')};
$('open').onclick=()=>$('project-file').click();$('project-file').onchange=async e=>{try{loadProject(JSON.parse(await e.target.files[0].text()))}catch(err){status(err.message,true)}e.target.value=''};
$('hdl-mode').onclick=()=>setMode(state.mode==='canvas'?'verilog':'canvas');$('node-name').onchange=e=>renameSelected(e.target.value);
$('connect-mode').onclick=()=>{state.connectMode=!state.connectMode;if(!state.connectMode)state.source=null;updateConnectionControls();status(state.connectMode?'Connection mode on. Choose a source dot, then a destination dot.':'Connection mode off.')};
$('cancel-connection').onclick=()=>{state.source=null;updateConnectionControls();status('Connection cancelled. Choose another source dot when ready.')};
$('add-input').onclick=()=>addNode('input');$('add-output').onclick=()=>addNode('output');$('add-gate').onclick=()=>addNode('gate',$('gate-kind').value);
$('remove-selected').onclick=removeSelected;$('fit').onclick=fit;$('verify').onclick=verify;
$('examples').onchange=e=>loadExample(e.target.value);
$('csv-import').onclick=()=>$('csv-file').click();$('csv-file').onchange=async e=>{if(e.target.files[0])await importCSV(e.target.files[0]);e.target.value=''};
$('csv-export').onclick=()=>{const names=inputNames(),outs=outputNames();if(!names.length||!outs.length){status('Add inputs and outputs first.',true);return}
  const lines=[[...names,...outs].join(',')];for(const {bits,expected} of tableRows())lines.push([...bits,...outs.map(x=>expected[x]??'')].join(','));
  download('expected-truth-table.csv',lines.join('\n')+'\n','text/csv');status('Truth table downloaded.')};
$('verilog-file').onchange=async e=>{const file=e.target.files[0];if(!file)return;state.hdlSource=await file.text();state.hdlFilename=file.name;
  $('hdl-source').textContent=state.hdlSource;$('hdl-description').textContent=file.name;$('module-name').value=file.name.replace(/\.(sv|v)$/i,'');clearResult();status(`${file.name} loaded. Check module and port names.`)};
$('set-ports').onclick=setPorts;$('fail-only').onchange=renderResults;
async function init(){renderTable();draw();try{const r=await fetch('/api/examples');const examples=await r.json();
    for(const example of examples){if(Array.from($('examples').options).some(option=>option.value===example.id))continue;
      const option=document.createElement('option');option.value=example.id;option.textContent=example.title;$('examples').appendChild(option)}
    if(!$('examples').value){await loadExample('xor_correct');$('examples').value='xor_correct'}
  }catch(err){status(`Could not load examples: ${err.message}`,true)}}init();
