// Per-dialog state only. The show is replaced once, on Done.
import { assessment, choicesFor, combineSections, editMembers, groupTitle, members } from "./designer.js";
import { accents, numbers, outputs, track } from "./geometry.js";
import { gestures, nearest, project } from "./scene.js";
import { bulbRanges } from "./show_zones.js";

export const selectionStyles = `
  .members {display:grid;gap:10px;margin:8px 0}
  .members h3 {font-size:.94rem;margin:4px 0}
  .members ul {list-style:none;padding:0;margin:0}
  .members li {display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:9px;align-items:baseline;padding:7px 0;border-bottom:1px solid var(--line)}
  .members small {color:var(--muted)}
  .members .inline {justify-content:space-between}
  .members .assessment {margin-top:7px;font-size:.87rem}
  .members .warning {color:var(--error-color,#ad3834)}
  .members .supported {color:var(--success-color,#087166)}
  .bulb-dialog.selection-editor {width:min(96vw,860px);height:min(94dvh,850px);padding:12px;
    max-height:96dvh;overflow:hidden;border-radius:18px}
  .selection-editor[open] {display:flex;flex-direction:column;gap:9px}
  .selection-editor button {border:1px solid var(--line);padding:6px;min-width:0}
  .selection-editor button.primary {border:none}
  .selection-editor select {margin:0}
  .elevation-panel {position:relative;background:linear-gradient(165deg,#0d1f33,#163a50);border-radius:12px;
    height:clamp(212px,38dvh,360px);flex:none;overflow:hidden}
  .elevation-panel canvas {position:absolute;inset:47px 0 55px;width:100%;height:calc(100% - 102px);touch-action:none}
  .elevation-panel .wall-controls {position:absolute;inset:4px 5px auto;display:flex;justify-content:end;gap:3px;align-items:center}
  .selection-editor .wall-controls select {flex:1;min-width:0;max-width:340px;margin-right:auto;border:0;padding:5px;color:white;background:#203e55;color-scheme:dark}
  .selection-editor .elevation-panel button {background:transparent;color:#d9f4ff;min-width:42px;border-color:transparent}
  .elevation-panel .walls {position:absolute;inset:auto 5px 5px;display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
  .walls button {display:flex;gap:4px;justify-content:center;flex-wrap:wrap;line-height:1.05;font-size:.87rem}
  .walls button small {font-variant-numeric:tabular-nums}
  .selection-editor .walls [aria-pressed=true] {background:#c4f6ec;color:#0c3545}
  .pick-tabs,.selection-editor .editor-footer {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
  .pick-tabs button {font-size:.89rem}
  .pick-list {overflow:auto;overscroll-behavior:contain;min-height:0;flex:1;padding:1px 2px}
  .pick-list .candidate {display:flex;gap:4px;align-items:center;padding:2px 6px;border:1px solid var(--line);border-radius:10px;min-width:0}
  .selection-editor .candidate label.check {padding:3px;flex:1;border:none;min-width:0;overflow-wrap:anywhere;gap:7px}
  .pick-list .candidate:has(:checked) {border-color:#159c94;background:color-mix(in srgb,#159c94 10%,transparent)}
  .pick-list .candidate small {display:block;color:var(--muted);font-size:.76rem}
  .pick-list .candidate button {font-size:.8rem;padding:4px;min-width:54px}
  .pick-list .guide {padding:10px 0}
  .pick-list .pattern-values {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
  .pick-list output {display:block;margin-block:4px;color:var(--muted)}
  .selection-editor [role=alert]:not(:empty) {color:var(--error-color,#ad3834);margin:0;font-size:.87rem;max-height:15dvh;overflow:auto}
  .selection-editor .range-actions {display:flex;align-items:end;gap:6px}
  .selection-editor .range-actions label {flex:1;min-width:0}
  .selection-editor .range-actions input {margin-bottom:0}
  .selection-editor .legend {display:flex;gap:10px;flex-wrap:wrap;font-size:.75rem;justify-content:center;color:var(--muted)}
  .selection-editor .legend i {display:inline-block;width:9px;height:9px;margin-right:3px;border-radius:50%;box-shadow:0 0 0 1px #455a7088}
  .selection-editor .legend .locked {border-radius:2px}
  @media(max-width:480px){
    .bulb-dialog.selection-editor {padding:8px;width:98vw;max-width:98vw;height:96dvh}
    .selection-editor .walls button {flex-direction:column;gap:2px}
    .selection-editor .pick-tabs button {font-size:.83rem;padding:5px 3px}
    .selection-editor .legend {gap:6px;font-size:.7rem}
  }
  @media(max-height:555px) {
    .bulb-dialog.selection-editor[open] {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto 1fr auto auto;gap:5px}
    .selection-editor .elevation-panel {grid-area:1/1/4/2;height:100%}
    .selection-editor .legend {grid-area:4/1}
    .selection-editor .pick-tabs,.selection-editor .pick-list,.selection-editor .editor-footer,.selection-editor [role=alert] {grid-column:2}
    .selection-editor .editor-footer {grid-row:4}
    .selection-editor .pick-list {grid-row:2}
    .selection-editor [role=alert] {grid-row:3}
    .selection-editor .walls button {font-size:.75rem}
    .selection-editor:has(.elevation-panel[hidden]) > * {grid-column:1/-1}
  }
`;

const captions = {zone:"Show Zones", section:"Track Sections", bulbs:"Individual Bulbs"};
const labels = {zone:"Show Zone", section:"Track Section", bulbs:"Bulbs"};
const walls = ["Left","Front","Right","Rear"];
const count = n => n + (n===1 ? " bulb" : " bulbs");
const hues = {free:"#5de5dc", active:"#ffd05d", locked:"#c59aff", other:"#8493a5"};
const text = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const tag = s => s.kind==="bulbs" ? bulbRanges(s.bulbs) : s.name;

function verdict(row,active) {
  const {choices,targets,other,total,issue} = row;
  const names = targets?.map(t=>choices.native[t.zone].name).join(", ");
  const slots = targets ? `${total}/4 slots · ${targets.length} here + ${other} elsewhere`
    : `${other}/4 slots in other groups`;
  const legacy = active && targets?.length>1 ? "Saved split sequence. Changes need one zone per controller." : "";
  return [issue, names && `${active?"Using":"Would use"} ${names}`,slots,legacy].filter(Boolean).join(" · ");
}

export function membershipSummary(group,report,showController) {
  const {rows,problem} = report;
  const details = rows.map(row=>`<div>
    ${showController ? `<h3>${text(row.choices.device?.name ?? "Missing controller")}</h3>` : ""}
    <ul>${row.members.map(s=>`<li><small>${labels[s.kind]}</small><span>${text(tag(s))}</span><small>${count(s.bulbs.length)}</small></li>`).join("")}</ul>
    <p class="assessment ${row.issue?"warning":""}">${text(verdict(row,group.animation))}</p></div>`).join("");
  return `<div class="members">${details}
    <div class="inline"><strong class="${problem?"warning":"supported"}">${!rows.length?"Choose zones or bulbs":problem?"Animation unavailable":"Animation supported"}</strong>
    <button class="primary" data-action="editMembers" aria-haspopup="dialog">Edit</button></div></div>`;
}

function review(dialog, plan, previous, choice, data, accept) {
  const {groups,selected,changes,empty} = plan;
  const moved = changes.some(c=>c.index!==previous.selected);
  const box = document.createElement("dialog");
  box.className="bulb-dialog transfer";
  box.setAttribute("aria-label","Review selections");
  const status = assessment(groups,selected,data);
  box.innerHTML=`<h2>${moved?"Move bulbs to this group?":"Replace overlapping selections?"}</h2>
    <p>${text(choice.name)} · ${count(choice.bulbs.length)}</p>
    ${changes.map(({index,source,taken,left})=>`<div class="impact">
      <strong>${text(groupTitle(previous.groups[index],index))}</strong>
      <div>${text(source.name)} · ${count(taken.length)} overlap</div>
      ${left.length?`<small>Keep ${count(left.length)} as individual bulbs · ${text(bulbRanges(left))}</small>`:""}
      </div>`).join("")}
    ${empty.map(name=>`<p>${text(name)} will be empty and removed.</p>`).join("")}
    ${status.rows.map(row=>`<p>${text(row.choices.device?.name)} · ${text(verdict(row,groups[selected].animation))}</p>`).join("")}
    <small>Colour order and animation timing may restart.</small>
    <div class="actions"><button>Cancel</button><button class="primary">${moved?"Move &amp; add":"Replace"}</button></div>`;
  box.querySelector("button").onclick=()=>box.close();
  box.querySelector(".primary").onclick=()=>{box.close();accept();};
  dialog.append(box);
  box.onclose=()=>box.remove();
  box.showModal();
}

export function editSelection(root, data, groups, selected, start, save) {
  const dialog=document.createElement("dialog");
  dialog.className="bulb-dialog selection-editor";
  dialog.setAttribute("aria-label","Edit zones and bulbs");
  dialog.innerHTML=`<div class="elevation-panel">
    <canvas aria-label="Elevation selection"></canvas>
    <div class="wall-controls"><select aria-label="Controller"></select>
    <button aria-label="Zoom out">−</button><button aria-label="Zoom in">+</button><button>Fit</button></div>
    <div class="walls">${walls.map(w=>`<button>${w}<small></small></button>`).join("")}</div></div>
    <div class="legend">${Object.entries({free:"Available",active:"Selected",locked:"Other tab",other:"Other group"}).map(([k,label])=>
      `<span><i class="${k}" style="background:${hues[k]}"></i>${label}</span>`).join("")}</div>
    <div class="pick-tabs" role="group" aria-label="Selection method">${Object.entries(captions).map(([key,value])=>`<button data-method="${key}">${value}</button>`).join("")}</div>
    <div class="pick-list"></div><div role="alert"></div>
    <div class="editor-footer"><button>Undo</button><button>Cancel</button><button class="primary">Done</button></div>`;
  const one = selector=>dialog.querySelector(selector);
  const picker=one("select"), canvas=one("canvas"), list=one(".pick-list"), alert=one("[role=alert]");
  const [minus,plus,fit]=dialog.querySelectorAll(".wall-controls button");
  const [undo,cancel,done]=dialog.querySelectorAll(".editor-footer button");
  const sideButtons=dialog.querySelectorAll(".walls button"), tabs=dialog.querySelectorAll("[data-method]");
  const favourites=new Set(), patterns=new Map(), history=[], camera={angle:0,wall:true,zoom:1};
  let state={groups,selected}, key=start, side="Front", method, choices, points, view=[], selectedItems, loose, own, other;
  const group=()=>state.groups[state.selected];
  const controllers=Object.keys(data.controllers);
  for (const id of controllers) picker.add(new Option(data.controllers[id].name,id));
  picker.hidden=controllers.length<2;
  const warn=message=>{alert.textContent=message;};
  const reset=()=>Object.assign(camera,{zoom:1,panX:0,panY:0});
  function loadController(id) {
    key=picker.value=id;
    choices=choicesFor(data,key);
    points=choices.runs.flatMap((run,index)=>!run.side ? [] : track(run).map(p=>({...p,index,side:run.side})));
    side=points.some(p=>p.side==="Front") ? "Front" : walls.find(w=>points.some(p=>p.side===w));
    method ??= choices.zones.length ? "zone" : choices.sections.length ? "section" : "bulbs";
    one(".legend").hidden=!points.length;
    one(".elevation-panel").hidden=!points.length && picker.hidden;
    one(".elevation-panel").style.height=points.length ? "" : "54px";
    for(const el of [canvas,one(".walls"),minus,plus,fit]) el.hidden=!points.length;
    reset();
  }
  function draw() {
    if (!points.length || !canvas.clientWidth) return;
    canvas.width=2*canvas.clientWidth;
    canvas.height=2*canvas.clientHeight;
    view=project(canvas,points.filter(p=>p.side===side),camera,side);
    const ctx=canvas.getContext("2d");
    const r=Math.max(4,Math.min(14,canvas.width/view.length*camera.zoom*.36));
    for (const {n,u,v} of view) {
      const mode=other.has(n)?"other":!own.has(n)?"free":own.get(n).kind===method?"active":"locked";
      ctx.fillStyle=hues[mode];
      ctx.beginPath();
      if (mode==="locked") ctx.rect(u-r,v-r,2*r,2*r);
      else ctx.arc(u,v,mode==="active"?r+1:r,0,2*Math.PI);
      ctx.fill();
      if (mode==="active") {ctx.strokeStyle="#fff";ctx.lineWidth=1.5;ctx.stroke();}
      if (mode==="other") {ctx.fillStyle="#102b40";ctx.fillRect(u-r/2,v-1,r,2);}
    }
  }

  function update(choice,remove=false) {
    let plan;
    try {plan=editMembers(state.groups,state.selected,key,choice,data,remove,true);}
    catch(error){warn(error.message);return;}
    const apply=()=>{
      history.push({state,key,side,method});
      if(history.length>50)history.shift();
      state={groups:plan.groups, selected:plan.selected};
      render();
    };
    if (plan.changes.length) review(dialog,plan,state,choice,data,apply);
    else apply();
  }

  function changeIndividual(ids) {
    update({kind:"bulbs",name:"Individual bulbs",bulbs:ids});
  }
  function tap(x,y) {
    if (method==="zone") return;
    const hit=nearest(view,canvas,x,y);
    if (!hit || pending()) return;
    const source=own.get(hit.n);
    if (source && source.kind!==method) {
      warn(`Bulb ${hit.n} belongs to ${labels[source.kind]} “${source.name}”. Edit it under ${captions[source.kind]}.`);
      return;
    }
    if (method==="section") {
      const run=choices.sections.find(s=>s.index===hit.index);
      if (run) update(run,selectedItems.includes(run));
    } else changeIndividual(source?loose.filter(n=>n!==hit.n):[...loose,hit.n]);
  }

  function options() {
    const options=method==="zone"?choices.zones:choices.sections;
    if (!options.length) {
      list.textContent=method==="zone"?"Create a Show Zone in Setup → Show Zones.":"Add sections in Setup → Track Sections.";
      return;
    }
    const grid=document.createElement("div");
    grid.className="zone-runs";
    if (method==="zone" && options.some(z=>z.favourite)) {
      const filter=document.createElement("label");
      filter.className="check";
      filter.innerHTML='<input type="checkbox">Favourites only';
      const toggle=filter.querySelector("input");
      toggle.checked=favourites.has(key);
      toggle.onchange=()=>{
        if (toggle.checked) favourites.add(key);
        else favourites.delete(key);
        render(true);
      };
      list.append(filter);
    }
    for(const source of options) {
      if (method==="zone" && favourites.has(key) && !source.favourite) continue;
      const checked=selectedItems.includes(source);
      const taken=source.bulbs.filter(n=>own.has(n)||other.has(n));
      const conflict=!checked && taken.length>0;
      const ownerNames=[...new Set(taken.map(n=>own.get(n)?.name ?? other.get(n)))];
      const row=document.createElement("div");
      row.className="candidate";
      const detail=[count(source.bulbs.length),source.app?"Gemstone":source.link?.status,
        conflict?`${taken.length} in ${ownerNames.join(", ")}`:""].filter(Boolean).join(" · ");
      row.innerHTML=`<label class="check"><input type="checkbox" ${checked?"checked":""} ${conflict?"disabled":""}>
        <span>${source.favourite?"★ ":""}${text(source.name)}<small>${text(detail)}</small></span></label>
        ${conflict?`<button aria-label="Review ${text(source.name)}">Review</button>`:""}`;
      const box=row.querySelector("input");
      box.onchange=()=>{box.checked=checked;update(source,checked);};
      if(conflict)row.querySelector("button").onclick=()=>update(source);
      grid.append(row);
    }
    list.append(grid);
  }


  function pending() {
    const input=one(".range-actions input");
    if (!input || input.value===input.defaultValue) return false;
    warn("Apply your bulb numbers first, or use Undo.");
    input.focus();
    return true;
  }

  function individual() {
    const {device,hidden,sections,zones}=choices;
    const size=device.counts.reduce((a,b)=>a+b,0);
    const areas=[...zones,...sections,...outputs(device.counts).map(({index,start,end})=>({
      name:"Output "+index, bulbs:Array.from({length:end-start+1},(_,i)=>start+i).filter(n=>!hidden.has(n))
    }))].filter(a=>a.bulbs.length);
    list.innerHTML=`<div class="range-actions">
      <label>Bulb ranges<input placeholder="1–5, 8, 12" value="${bulbRanges(loose)}"></label>
      <button>Apply</button></div>
      ${hidden.size?`<small>Hidden bulbs · ${bulbRanges([...hidden].sort((a,b)=>a-b))}</small>`:""}
      <details class="guide" ${areas.length?"":"hidden"}><summary>Spacing and symmetry</summary>
      <label>Pattern area<select>${areas.map((area,i)=>`<option value="${i}">${labels[area.kind]??""} ${text(area.name)}</option>`).join("")}</select></label>
      <label>Pattern origin<select><option value="ends">Both ends inward</option><option value="start">Start</option>
        <option value="centre">Centre outward</option><option value="reflect">Mirror selected bulbs</option></select></label>
      <div class="pattern-values">${["Spacing","Group size","Offset"].map((title,i)=>
        `<label>${title}<input type="number" required min="${i===2?0:1}" max="${size}" value="${[4,1,0][i]}"></label>`).join("")}</div>
      <output aria-live="polite"></output>
      <div class="actions"><button>Use pattern</button><button>Add to selection</button></div></details>`;
    const input=list.querySelector("input"), apply=list.querySelector("button");
    input.oninput=()=>{undo.disabled=!history.length && input.value===input.defaultValue;warn("");};
    input.onkeydown=e=>{if(e.key==="Enter")apply.click();};
    apply.onclick=()=>{
      try {
        const ids=numbers(input.value,size);
        if (ids.join()===loose.join()) {input.value=input.defaultValue;input.oninput();return;}
        changeIndividual(ids);
      } catch(error){warn(error.message);}
    };
    if (!areas.length) return;
    const guide=one(".guide"), [area,origin]=guide.querySelectorAll("select");
    const fields=[...guide.querySelectorAll("input")];
    const [use,add]=guide.querySelectorAll("button");
    const last=patterns.get(key);
    if (last) {
      area.value=last.area;
      origin.value=last.origin;
      fields.forEach((field,i)=>field.value=last.values[i]);
    }
    function preview() {
      const output=guide.querySelector("output"), ids=areas[area.value].bulbs;
      const reflect=origin.value==="reflect";
      one(".pattern-values").hidden=reflect;
      try {
        if (!reflect && fields.some(f=>!f.validity.valid)) throw Error("Check spacing, group size and offset.");
        patterns.set(key,{area:area.value,origin:origin.value,values:fields.map(f=>f.value)});
        const [spacing,width,offset]=fields.map(f=>f.valueAsNumber);
        const picks=accents(ids,{anchor:origin.value,spacing,width,offset},loose);
        output.textContent=`${picks.length} of ${ids.length} bulbs · ${bulbRanges(picks)}`;
        use.disabled=add.disabled=!picks.length;
        return picks;
      } catch(err){output.textContent=err.message;use.disabled=add.disabled=true;}
    }
    guide.oninput=preview;
    use.onclick=()=>{if(!pending())changeIndividual(preview());};
    add.onclick=()=>{if(!pending())changeIndividual([...new Set([...loose,...preview()])]);};
    preview();
  }

  function render(resetScroll=false) {
    warn("");
    selectedItems=members(group(),key,choices);
    loose=selectedItems.find(s=>s.kind==="bulbs")?.bulbs ?? [];
    own=new Map(selectedItems.flatMap(s=>s.bulbs.map(n=>[n,s])));
    other=new Map();
    state.groups.forEach((g,i)=>{
      if (g===group()) return;
      for (const t of g.targets) if (t.controller===key)
        for (const n of t.bulbs) other.set(n,groupTitle(g,i));
    });
    sideButtons.forEach((button,i)=>{
      const ids=points.filter(p=>p.side===walls[i]).map(p=>p.n);
      button.disabled=!ids.length;
      button.setAttribute("aria-pressed",String(side===walls[i]));
      button.querySelector("small").textContent=ids.filter(n=>own.has(n)).length+"/"+ids.filter(n=>!other.has(n)).length;
    });
    for (const tab of tabs) tab.setAttribute("aria-pressed",String(tab.dataset.method===method));
    const scroll=resetScroll?0:list.scrollTop;
    list.replaceChildren();
    if (method==="bulbs") individual();
    else options();
    list.scrollTop=scroll;
    if (group().animation && history.length) warn(assessment(state.groups,state.selected,data).problem);
    undo.disabled=!history.length;
    draw();
  }
  picker.onchange=()=>{
    if(pending()){picker.value=key;return;}
    loadController(picker.value);
    render(true);
  };
  tabs.forEach(tab=>tab.onclick=()=>{
    if (pending() || method===tab.dataset.method) return;
    method=tab.dataset.method;
    render(true);
  });
  sideButtons.forEach((button,i)=>button.onclick=()=>{
    side=walls[i];
    sideButtons.forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
    reset();
    draw();
  });
  minus.onclick=()=>{camera.zoom=Math.max(.5,camera.zoom/1.5);draw();};
  plus.onclick=()=>{camera.zoom=Math.min(20,camera.zoom*1.5);draw();};
  fit.onclick=()=>{reset();draw();};
  gestures(canvas,camera,draw,tap);
  undo.onclick=()=>{
    const field=one(".range-actions input");
    if(field && field.value!==field.defaultValue){render();return;}
    const last=history.pop();
    state=last.state;
    loadController(last.key);
    side=last.side;
    method=last.method;
    render();
  };
  cancel.onclick=()=>dialog.close();
  done.onclick=()=>{
    const field=one(".range-actions input");
    if(field && field.value!==field.defaultValue) {
      one(".range-actions button").click();
      if(field.value!==field.defaultValue && field.isConnected) return;
    }
    if (state.groups===groups) {dialog.close();return;}
    if (group().animation) {
      const {problem}=assessment(state.groups,state.selected,data);
      if (problem) {warn(problem);return;}
    }
    const next=state.groups.slice();
    next[state.selected]=combineSections(group(),data);
    dialog.close();
    save(next,state.selected,key);
  };
  loadController(controllers.includes(start)?start:controllers[0]);
  const observer=new ResizeObserver(draw);
  dialog.onclose=()=>{observer.disconnect();dialog.remove();};
  root.append(dialog);
  render();
  dialog.showModal();
  observer.observe(canvas);
}
