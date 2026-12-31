import { bulbs, numbers, outputs, seam, span, track } from "./geometry.js";
import { bulbRanges } from "./show_zones.js";

export const sides = ["Front", "Right", "Rear", "Left"];
export const sectionName = (run, index) => run.name?.trim() || `Section ${index + 1}`;

export function coverage(layout) {
  const used = new Set(layout.runs.flatMap(span));
  const free = outputs(layout.counts).flatMap(span).filter((n) => !used.has(n));
  return { used: used.size, free };
}

export function distanceScale(layout) {
  const measure = layout.measure;
  return measure ? measure.spacing / (measure.unit === "ft" ? 12 : 100) : 1;
}

export function profile(run) {
  const intervals = bulbs(run).length - 1;
  const low = intervals > 0 ? Math.min(run.height, run.finish) : run.height;
  const change = run.finish - run.height;
  const shape = intervals < 1 ? "Level" : run.peak ? "Gable"
    : change > 0 ? "Uphill" : change < 0 ? "Downhill" : "Level";
  const rise = shape === "Gable" ? 2 * run.peak : Math.abs(change);
  // Some legacy heights exceed the wire length. They have no real pitch.
  const angle = shape === "Level" ? 0 : rise > intervals || (shape === "Gable" && rise === intervals)
    ? null : Math.asin(rise / intervals) * 180 / Math.PI;
  return { low, shape, angle };
}

// Changing the base alone translates even an asymmetric legacy roof intact.
export function setLow(run, value) {
  if (value < 0) throw Error("Height cannot be negative.");
  const delta = value - profile(run).low;
  run.height = Math.max(0, run.height + delta);
  run.finish = Math.max(0, run.finish + delta);
}

export function setSlope(run, shape, angle) {
  if (shape !== "Level" && (!Number.isFinite(angle) || angle <= 0 || angle > 90))
    throw Error("Choose a slope above 0° and up to 90°.");
  if (shape === "Gable" && angle === 90) throw Error("Use less than 90° for a gable.");
  const { low } = profile(run);
  const rise = (bulbs(run).length - 1) * Math.sin(angle * Math.PI / 180);
  run.height = low + (shape === "Downhill" ? rise : 0);
  run.finish = low + (shape === "Uphill" ? rise : 0);
  run.peak = shape === "Gable" ? rise / 2 : 0;
  delete run.stride;
}

const directions = [2, 0, 6, 4];
const axes = [[1,0], [0,1], [-1,0], [0,-1]];

// Side distances start at the clockwise corner. Insets point into the
// building. Only automatic runs move when the estimated footprint changes.
function footprint(runs) {
  const lengths = sides.map(() => 0);
  const offsets = new Map();
  for (const run of runs) {
    const side = sides.indexOf(run.side);
    if (side < 0 || run.hidden) continue;
    const [dx, dy] = axes[side];
    const last = track(run).at(-1);
    offsets.set(run, lengths[side]);
    const length = Math.abs((last.x - run.x) * dx + (last.y - run.y) * dy);
    lengths[side] += length + 1;
  }
  const width = Math.max(1, lengths[0], lengths[2]);
  const depth = Math.max(1, lengths[1], lengths[3]);
  return { corners: [[0,0], [width,0], [width,depth], [0,depth]], offsets };
}

export function sideOffsets(runs, run) {
  const side = sides.indexOf(run.side);
  const [x, y] = footprint(runs).corners[side];
  const [dx, dy] = axes[side];
  return { along: (run.x - x) * dx + (run.y - y) * dy,
    inset: (run.y - y) * dx - (run.x - x) * dy };
}

export function placeOnSide(runs, run, { along, inset }, frame = footprint(runs)) {
  const side = sides.indexOf(run.side);
  const [x, y] = frame.corners[side];
  const [dx, dy] = axes[side];
  run.x = x + dx * along - dy * inset;
  run.y = y + dy * along + dx * inset;
}

// Use one fixed viewpoint for each wall, even on a return or a reversed run.
// A legacy section with no wall yet still has its own elevation.
export function elevation(runs, selected) {
  const run = runs[selected];
  if (!run.side) return { wall: [run], angle: run.direction * 45 - 90, index: 0 };
  const wall = runs.filter((r) => r.side === run.side && !r.hidden);
  return { wall, angle: -90 * sides.indexOf(run.side), index: wall.indexOf(run) };
}

// Keep the entered side offsets stable as the section's projected length changes.
export function reshape(runs, run, change) {
  const offsets = run.side && !run.join && !run.automatic ? sideOffsets(runs, run) : null;
  change();
  if (offsets) placeOnSide(runs, run, offsets);
  arrange(runs);
}

export function heightLimited(runs, run) {
  const source = runs.find((r) => r.end === run.join.end);
  return seam(run, true).height - seam(source, false).height > 0.001;
}

export function arrange(runs) {
  for (const run of runs) {
    if (run.automatic && run.side && !run.hidden) {
      run.direction = directions[sides.indexOf(run.side)];
      delete run.stride;
    }
  }
  const frame = footprint(runs);
  const previous = new Map();
  for (const run of runs) {
    if (run.hidden) continue;
    if (run.automatic && run.side) {
      placeOnSide(runs, run, { along: frame.offsets.get(run), inset: 0 }, frame);
    } else if (run.join) {
      const source = previous.get(run.join.end);
      if (!source) throw Error("Choose an earlier visible section to connect to.");
      const target = seam(source, false), start = seam(run, true);
      run.x += target.x - start.x;
      run.y += target.y - start.y;
      if (run.join.height) {
        const low = profile(run).low + target.height - start.height;
        setLow(run, Math.max(0, low));
      }
    }
    previous.set(run.end, run);
  }
}

// A connection uses a unique end address, never the editable description.
// When an anchor disappears its followers retain their last resolved positions.
export function retarget(runs, oldEnd, replacement) {
  for (const run of runs) {
    if (run.join?.end !== oldEnd) continue;
    if (replacement && !replacement.hidden) run.join.end = replacement.end;
    else delete run.join;
  }
}

export function splitSection(run, first) {
  const ids = span(run);
  const at = ids.indexOf(first);
  if (at < 1 || [first, ids[at - 1]].some((n) => run.skip.includes(n)))
    throw Error("Choose two adjacent, included bulbs for the split.");
  const points = new Map(track(run).map((p) => [p.n, p]));
  return [ids.slice(0, at), ids.slice(at)].map((part, i) => {
    const start = part[0], end = part.at(-1);
    const members = new Set(part);
    const piece = { ...run, name: i ? "" : run.name, start, end, skip: run.skip.filter((n) => members.has(n)) };
    if (i) delete piece.join;
    if (!run.hidden) {
      const { x, y, height } = points.get(start);
      Object.assign(piece, { x, y, height, finish: points.get(end).height, peak: 0 });
    }
    return piece;
  });
}

export function validateRange(run, layout, original) {
  const low = Math.min(run.start, run.end), high = Math.max(run.start, run.end);
  if (![low, high].every(Number.isInteger)
    || !outputs(layout.counts).some((r) => low >= r.start && high <= r.end))
    throw Error("Choose first and last bulbs on the same output.");
  const clash = layout.runs.findIndex((r) => r !== original &&
    Math.min(r.start, r.end) <= high && Math.max(r.start, r.end) >= low);
  if (clash >= 0) throw Error(`Already assigned to ${sectionName(layout.runs[clash], clash)}.`);
  if (run.skip.some((n) => n <= low || n >= high))
    throw Error("Exclude only bulbs between the first and last.");
}

// A dialog has its own unsaved copy and its own session token. Coalesce
// rapid edits, never race a Stop with a write, and never resume after expiry.
export function editBulbs(editor, original) {
  const { layout, device } = editor;
  const first = original?.start ?? coverage(layout).free[0];
  if (!first || (!original && layout.runs.length >= 512))
    throw Error("No more sections can be added.");
  const draft = original ? { ...original } : {
    name: "", start: first, end: first, skip: [], x: 0, y: 0,
    direction: 2, height: 0, finish: 0, peak: 0, automatic: true,
  };
  const dialog = document.createElement("dialog");
  dialog.className = "bulb-dialog";
  dialog.setAttribute("aria-labelledby", "edit-heading");
  const counter = (key, label, value) => `<div class="counter ${key}">
    <label for="${key}">${label}</label>
    <button aria-label="Decrease ${label}" data-for="${key}" data-step="-1">−</button>
    <input id="${key}" type="number" inputmode="numeric" min="1" value="${value}" required>
    <button aria-label="Increase ${label}" data-for="${key}" data-step="1">+</button></div>`;
  dialog.innerHTML = `<h2 id="edit-heading">${original ? "Edit bulbs" : "Add section"}</h2>
    <p class="help" data-title></p>
    <div class="limits">${counter("first", "First bulb", draft.start)}${counter("last", "Last bulb", draft.end)}</div>
    <label>Side<select required id="wall"><option value="">Choose side</option>${sides.map((s) => `<option>${s}</option>`).join("")}</select></label>
    <label class="check"><input id="hide" type="checkbox">Hidden section</label>
    <label id="skip-field">Excluded bulbs<input id="skip" placeholder="e.g. 4, 7-9"></label>
    <p class="help" id="wire"></p>
    <div class="identify-card">
      <button id="identify" class="primary">Identify live</button>
      <p id="identify-help"></p>
      <p class="help">Whole controller · 90 s idle limit</p>
    </div>
    <p role="alert"></p>
    <div class="actions"><button id="discard">Cancel</button><button class="primary" id="done">Done</button></div>`;
  editor.main.append(dialog);
  const get = (selector) => dialog.querySelector(selector);
  const wall = get("#wall"), hidden = get("#hide"), skip = get("#skip");
  const live = get("#identify"), alert = get("[role=alert]");
  const size = layout.counts.reduce((a, b) => a + b, 0);
  get("[data-title]").textContent = editor.data.controllers[device].name + " · " +
    outputs(layout.counts).map((r) => `Output ${r.index} · ${r.start}–${r.end}`).join(" / ");
  wall.value = draft.side ?? "";
  skip.value = bulbRanges(draft.skip);
  hidden.checked = !!draft.hidden;
  let token, timer, pending, closing = false, last;
  const owns = () => token && editor.data.session?.token === token && editor.data.session.mine;
  function read() {
    get("#skip-field").hidden = hidden.checked;
    const start = get("#first").valueAsNumber, end = get("#last").valueAsNumber;
    const value = { controller: device, counts: layout.counts, start, end,
      hidden: hidden.checked, skip: hidden.checked ? [] : numbers(skip.value, size) };
    validateRange(value, layout, original);
    return value;
  }

  function sync() {
    const session = editor.data.session;
    if (token && !owns()) {
      clearTimeout(timer);
      token = null;
      alert.textContent = editor.data.notice || "Identification ended.";
    }
    live.textContent = owns() ? session.restoring ? "Retry restore" : "Stop identification"
      : pending ? "Starting…" : "Identify live";
    live.classList.toggle("active", !!owns());
    live.disabled = closing || (!!session && !owns()) || (!token && !!pending);
    if (session && !owns()) alert.textContent = "Stop the active Studio session before identifying.";
    if (owns() && session.restoring) alert.textContent = "Restoration pending. Check the controller and retry.";
  }

  async function send(value) {
    if (closing || pending || !dialog.isConnected) return;
    if (token && (!owns() || editor.data.session.restoring)) return;
    const request = { op: "identify", value, ...(token ? { token } : {}) };
    last = JSON.stringify(value);
    pending = editor.request(request);
    sync();
    let success = false;
    try {
      const result = await pending;
      if (!dialog.isConnected) return;
      editor.data.session = result.session;
      token = result.session.token;
      success = true;
    } catch (error) {
      alert.textContent = error.message || "Identification failed. Check playback.";
      clearTimeout(timer);
      try {
        const result = await editor.request({ op: "status" });
        if (dialog.isConnected) editor.data.session = result.session;
      } catch { /* The server still enforces the idle limit. */ }
    } finally {
      pending = null;
      if (dialog.isConnected) {
        editor.updateBanner();
        if (success && !closing) changed();
      }
    }
  }

  function changed() {
    clearTimeout(timer);
    get("#wire").textContent = "";
    try {
      const value = read();
      const count = Math.abs(value.start - value.end) + 1;
      get("#wire").textContent = value.skip.length ? `${count - value.skip.length} visible · ${value.skip.length} hidden` : "";
      get("#identify-help").textContent = count === 1 ? "One bulb alternates green and red." : "";
      alert.textContent = "";
      sync();
      if (owns() && !pending && !editor.data.session.restoring && JSON.stringify(value) !== last)
        timer = setTimeout(() => { if (owns()) send(value); }, 300);
    } catch (error) {
      alert.textContent = error.message;
    }
  }

  async function finish(mode) {
    if (closing) return;
    let value;
    if (mode === "done") {
      try {
        value = read();
        if (!wall.value) throw Error("Choose the building side as you face the front.");
      } catch (error) {
        alert.textContent = error.message;
        return;
      }
    }
    closing = true;
    clearTimeout(timer);
    dialog.inert = true;
    try {
      if (pending) await pending.catch(() => {});
      if (!dialog.isConnected) return;
      if (owns()) {
        await editor.command({ op: "stop", token });
        if (editor.data.session?.token === token) throw Error("Restoration pending. Retry before leaving.");
        token = null;
      }
      if (mode === "stop") {
        alert.textContent = "";
        return;
      }
      if (value) {
        const { start, end, skip, hidden } = value;
        Object.assign(draft, { start, end, skip, side: wall.value });
        if (hidden) draft.hidden = true;
        else delete draft.hidden;
        if (original) {
          if (hidden) delete draft.join;
          else if (!original.hidden && bulbs(draft).length !== bulbs(original).length) {
            const { low, shape, angle } = profile(original);
            if (bulbs(draft).length === 1) {
              setSlope(draft, "Level", 0);
              setLow(draft, low);
            } else if (angle !== null) setSlope(draft, shape, angle);
          }
          retarget(layout.runs, original.end, draft);
          layout.runs[editor.selected] = draft;
        } else editor.selected = layout.runs.push(draft) - 1;
        arrange(layout.runs);
        editor.markEdited();
      }
      dialog.close();
      dialog.remove();
      editor.bulbEditor = null;
      editor.render();
    } catch (error) {
      alert.textContent = error.message;
    } finally {
      closing = false;
      dialog.inert = false;
      if (dialog.isConnected) sync();
    }
  }

  dialog.addEventListener("input", changed);
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish("cancel"); });
  dialog.addEventListener("click", (event) => {
    const { dataset, id } = event.target;
    if (dataset.step) {
      const input = get("#" + dataset.for);
      input.value = Math.min(size, Math.max(1, (input.valueAsNumber || 0) + Number(dataset.step)));
      changed();
    } else if (id === "identify") {
      if (owns()) finish("stop");
      else {
        try { send(read()); } catch (error) { alert.textContent = error.message; }
      }
    } else if (id === "discard" || id === "done") finish(id);
  });
  editor.bulbEditor = { sync, get busy() { return !!pending || closing; }, dispose: () => { clearTimeout(timer); dialog.remove(); } };
  changed();
  dialog.showModal();
}

export const setupStyles = `
  nav [data-arg="Setup"] {margin-left:auto}
  nav button {min-width:44px}
  #help:not(:empty) ~ * {display:none}
  #help {overflow-wrap:anywhere;scroll-padding-top:0}
  :host:has(#help:not(:empty)) {scroll-padding-top:0}
  #help details {margin:0;padding:0 14px}
  #help details + details {margin-top:8px}
  #help summary {padding:14px 0;font-weight:600}
  #help p {margin-bottom:14px}
  #help p + p {margin-top:-4px}
  #help details[open] summary {color:var(--primary-color,#00697b)}
  nav .glyph {width:21px;height:21px}
  .setup-tools {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin-bottom:10px}
  .setup-tools label,.setup-tools select {margin:0}
  .setup-tools button {min-width:44px;gap:6px}
  .setup-top {margin-bottom:12px;overflow:hidden;border-radius:16px;
    background:linear-gradient(160deg,#10243b,#153c51);color:white}
  .setup-top canvas {width:100%;height:clamp(112px,18dvh,195px);background:none}
  .setup-camera {display:flex;align-items:center;padding:0 14px 6px 7px;gap:10px}
  .setup-top .unmapped {padding:4px 9px;gap:6px;min-height:38px;
    font-size:.84rem;color:#ffda86;background:#091828e6}
  .unmapped .glyph {width:16px}
  .gaps h3 {margin:16px 0 5px}
  .gaps p {user-select:text;line-height:1.65}
  .setup-top label {display:flex;flex:1;min-width:68px;align-items:center;margin:0 0 0 5px}
  .setup-top input {min-width:0;flex:1;margin:0;padding:0;height:38px;min-height:38px;accent-color:#76ebd4}
  .section-choice {display:flex;gap:6px;align-items:center}
  .section-choice .scope-bar {flex:1;min-width:0;margin:0}
  .section-choice > button {width:44px;font-size:1.4rem;line-height:1}
  .setup-tabs {display:flex;gap:5px;margin:-6px 0 14px}
  .setup-tabs button {padding-inline:6px;line-height:1.1}
  .setup-tabs .glyph {width:19px;height:19px}
  @media(max-width:730px) { .setup-tabs span {display:none} }
  @media(max-width:610px) {nav {justify-content:space-between} nav [data-arg="Setup"] {margin-left:0}}
  .setup-tabs button {flex:1;border:1px solid var(--line)}
  .visually-hidden {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .zone-status:empty,.bulb-dialog #wire:empty {display:none}
  .section-line {display:flex;gap:6px;align-items:center;margin:10px 0}
  .section-line > label {min-width:0;flex:1;margin:0}
  .section-line select {margin:0;padding:5px}
  .section-line .rename {padding:0;width:44px;border:1px solid var(--line)}
  .range-summary {flex:1.3;min-width:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 6px;border:1px solid var(--line);align-items:center;padding:5px;min-height:45px}
  .range-summary small {grid-column:1/-1;color:var(--muted);font-weight:500;font-size:.8rem}
  .range-summary span {min-width:0;font-weight:650;border-radius:6px;line-height:32px}
  .range-summary span:first-child,.counter.first input {background:#d5f6e5;color:#075437;border-color:#48ad85}
  .range-summary span:nth-child(2),.counter.last input {background:#ffe1e2;color:#942532;border-color:#d88086}
  .geometry-panes {display:grid;gap:16px;margin:16px 0 4px}
  .geometry-panes > div {min-width:0}
  .geometry-title {display:flex;align-items:center;justify-content:space-between;min-height:44px}
  .geometry-panes .geometry-title h3 {margin:0}
  .geometry-title button {font-size:.86rem;gap:6px;padding:4px 6px}
  .geometry-panes .form {grid-template-columns:repeat(2,minmax(0,1fr))}
  .geometry-panes .actions {margin:0}
  .geometry-panes canvas {aspect-ratio:2.4}
  .bulb-dialog {border:1px solid var(--line);border-radius:20px;background:var(--card-background-color,#fff);
    color:inherit;padding:20px;width:min(440px,94vw);max-height:92dvh;overscroll-behavior:contain}
  .bulb-dialog::backdrop {background:#06172ba8}
  .bulb-dialog .actions {margin-bottom:0}
  .bulb-dialog .actions button {flex:1}
  .bulb-dialog [role=alert]:not(:empty) {margin-top:10px;color:var(--error-color,#ad3834)}
  .bulb-dialog .limits {display:flex;flex-wrap:wrap;gap:10px}
  .counter {flex:1 1 160px;display:grid;grid-template-columns:44px minmax(62px,1fr) 44px;gap:4px}
  .counter label {grid-column:1/-1;margin:0}
  .counter input {margin:0;text-align:center;appearance:textfield;font-weight:650;padding:4px}
  .counter input::-webkit-inner-spin-button {appearance:none}
  .counter button {border:1px solid var(--line);font-size:1.3rem}
  .identify-card {border-top:1px solid var(--line);padding:12px 0 0;font-size:.91rem}
  .identify-card button {width:100%;margin-bottom:10px}
  .identify-card button.active {background:#a63240}
  .section-choice .run-label {padding:6px 24px 6px 8px;font-size:.95rem}
  @media(max-width:380px) {
    .section-choice,.section-choice .scope-bar {gap:3px}
    .section-choice .run-label {font-size:.87rem;padding:6px 19px 6px 5px}
    .section-choice .scope-menu .glyph {right:3px;width:16px}
    .bulb-dialog {padding:14px}
  }
  @media(min-width:680px) {
    .geometry-panes {grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
  }
  @media(max-width:679px) {
    .setup-tools button span {display:none}
    .setup-tabs button {padding:6px 4px}
  }
  @media(max-width:610px) { nav button .nav-title {display:none} }
  @media(max-width:510px) {
    nav button {flex:none}
    .range-summary {font-size:.85rem}
  }

`;

export const helpPage = `<h1>Help</h1>
  <details class="paper"><summary>Home and playback</summary>
    <p>Power starts the current schedule under Home Assistant control. Choose a show or schedule and press Play to take manual control. Press Power to turn off the lights Studio still controls.</p>
    <p>Tap a count to open its list. Controllers opens connection status. The mapping total includes hidden sections and excluded bulbs.</p>
  </details>
  <details class="paper"><summary>Map a section</summary>
    <p>In Setup, choose a controller and add a section for each straight run or gable. Start and end on the same output, in either order. They can be the same bulb.</p>
    <p>Choose Front, Right, Rear or Left as you face the building. Tap the pencil to name a section. Tap the green and red numbers to edit the wiring.</p>
    <p>Done keeps your edits in the open map. Save stores it for your account. Existing maps keep their positions when you assign a side.</p>
  </details>
  <details class="paper"><summary>Find bulbs outside</summary>
    <p>In Edit bulbs, Identify live replaces playback on the selected controller. The first bulb is green, the last red and the ones between cool white. A single bulb alternates green and red. Excluded bulbs are amber.</p>
    <p>Valid changes update the lights. Stop identification, Done or Cancel restores playback. Studio also stops after 90 seconds without a range change. If another control takes over, Studio leaves its setting in place.</p>
  </details>
  <details class="paper"><summary>Hidden bulbs and complete maps</summary>
    <p>Use Excluded bulbs for gaps inside a section, such as 4, 7-9. Choose Hidden section for a whole concealed length. Both count towards coverage. These addresses cannot belong to another section, a Show Zone or a show group.</p>
    <p>Tap the warning on the 3D view to see unassigned bulb ranges by output. When all are assigned, use Split section to divide a range. Review the slopes if you split a gable.</p>
  </details>
  <details class="paper"><summary>Layout and elevation</summary>
    <p>Layout shows the controller from above. Elevation faces the selected side from outside. The current section is gold. Assign a side to include an older section in that view.</p>
    <p>Automatic placement follows the building clockwise from the front left. For a side offset, measure along the side from its starting corner. A positive inset moves the section inward. Custom angles turn clockwise from the rear direction (0°).</p>
    <p>Choose an earlier section under Start at to join its end. Match height follows the join as you edit. Turn it off to set an independent height.</p>
    <p>Use the ruler to enter the distance between bulbs for feet or metres. Otherwise, one unit is one bulb spacing. Set the lowest bulb and choose the slope in wiring order. A gable rises and falls at the same angle.</p>
    <p>Mirror another run appears when two sections have equal visible counts and the destination is manually positioned.</p>
  </details>
  <details class="paper"><summary>Buildings</summary>
    <p>In Setup → Buildings, assign controllers that share map coordinates to the same building. Place other buildings relative to one already saved. Choose Front faces for each building. Use Custom for an exact angle. Set the gap between the mapped edges. Left and right are as you face the front. Use measured spacing on the map or set the fallback on the building.</p>
  </details>
  <details class="paper"><summary>Show Zones and visual selection</summary>
    <p>Star a Show Zone and save the map. Favourites come first, followed by other zones in name order. In the designer, filter the Show Zones list by Favourites only.</p>
    <p>In the designer, choose Zones &amp; bulbs → Edit. Each side shows the number selected over the number available to this group. Hidden bulbs and bulbs held by other groups are excluded from the available count. Pinch to zoom and drag to pan.</p>
    <p>Check Show Zones in the list. Under Track Sections, tap a section to toggle the entire run. Under Individual Bulbs, tap a bulb, enter ranges or use Spacing and symmetry. Apply typed ranges before switching tabs.</p>
    <p>Gold marks selections on this tab, teal marks free bulbs, violet squares belong to another tab and grey bulbs belong to another group. Done recognises a complete set of sections that matches one Show Zone.</p>
    <p>Under Setup, open Show Zones. Review suggestions from Gemstone or combine sections. For individual bulbs open Advanced and edit Bulb ranges. A dash marks a partly selected section. Hidden bulbs rule out a native zone that contains them.</p>
    <p>Static colours follow your selection order. Effects require an exact match on the controller. Create any missing zone in the Gemstone app using the displayed numbers, then tap the refresh icon beside the link status. Names can differ.</p>
  </details>
  <details class="paper"><summary>Design and preview a show</summary>
    <p>Add shared categories in Setup → Show Categories. Choose one on the Show tab. Collapse categories or filter them in Shows. A category has no effect on playback or schedules.</p>
    <p>Search Shows by name, group, effect or schedule. Choose a schedule to see its shows, or Unscheduled to find shows outside every schedule. Tap a row to edit. Preview opens the on-screen 3D view without operating the lights.</p>
    <p>Both tabs save the whole show. Save show adds it to Shows. Save private draft keeps it in your account. Use Save draft to continue working privately or Add to Shows to make a draft available for schedules.</p>
    <p>For a shared show, Save changes updates the library. Save private copy leaves the shared version alone. During playback, Save only keeps the lights unchanged. Save &amp; restart applies your edits now and keeps the next change time.</p>
    <p>When a draft matches one shared title, choose whether to update that show in its schedules or create a separate copy.</p>
    <p>Set master brightness and Home Assistant permissions on Show. Tap a group or open Groups to return to your last group. Use the arrows, group name or + to switch or add groups. Drag the grip to reorder colours. Tap the colour to edit it.</p>
    <p>Use Static to choose individual bulbs and their levels. Stationary → Motionless repeats a fixed palette across a complete native zone. Accent leaves gaps. Neither needs a speed.</p>
    <p>Use Review for overlaps. Replace keeps the uncovered bulbs as individual selections. Move &amp; add can also transfer bulbs from other groups. Check the remaining bulbs and any groups that will be removed. Undo reverses one step. Cancel discards the session. Done returns to the designer.</p>
    <p>One continuous chase across two slopes needs a single matching Gemstone zone. For separate starts, create separate groups. The summary shows the matching zones and animation slots.</p>
    <p>Tap a static bulb in Editing or use the bulb icon. Pick a number, include or exclude it and set its brightness. A dot marks an override. Use group level clears it. Choose Done to keep your edits.</p>
    <p>Tap a colour to edit it. Drag its handle or use the arrows to reorder it. Colour brightness scales with group and master brightness. A static bulb override replaces the group level for that bulb. Expand Advanced for the four channels.</p>
    <p>Tap the star to save a colour to your private favourites. Tap a swatch to reuse it. Tap a filled star to remove it. White controls the dedicated white channel (0–255). On-screen colours are approximate.</p>
    <p>Open ⋮ on a show or draft and choose Duplicate show or Duplicate draft to make a separate copy. Copying a group reuses its appearance. Choose new bulbs for the copy.</p>
    <p>Stationary and Moving use one native zone per controller in each group, up to four groups per controller. Editing shows each mapped side of the group. Full 3D includes all groups. On-screen effects always run at medium speed. Use Preview live to check your chosen speed on the lights.</p>
    <p>Expand for a larger view. Drag to rotate, pinch to zoom and drag while zoomed to pan. Pause affects only the screen. Preview live sends the whole show. Edits reach the lights on Apply &amp; restart. Stop restores playback, as does 15 minutes of inactivity.</p>
  </details>
  <details class="paper"><summary>Schedules and custom attributes</summary>
    <p>Choose one Default schedule for dates with no unique match. Leave its dates blank for year-round use. A timed rotation changes shows after a set interval. Profiles and stages keep one profile until stopped. Each schedule has its own stages.</p>
    <p>A rotation or profile controls the buildings used by any of its shows. If a show skips a controller, Studio turns it off for that show. Controllers outside the rotation or selected profile stay untouched.</p>
    <p>In Setup → Custom Attributes, add a name, a permanent lowercase key and a type. Set a default if needed. Expand Home Assistant Integration on the Show tab or in a schedule. Choose Inherit or leave the value unchecked to use the next level. Show values take priority over schedule values, then Setup defaults.</p>
    <p>Preview as compares values for a shared show. Standalone uses no schedule. Choose a schedule or open the show with the pencil beside a saved rotation entry or profile stage. Changing this view leaves playback and saved values alone.</p>
    <p>Clear Automatic selection and activation in a schedule to keep it manual. Dates alone never start the lights.</p>
  </details>
  <details class="paper"><summary>Profiles and the Studio switch</summary>
    <p>In Schedules, open a schedule with Profiles and stages. Use Edit profiles and stages to name and order the signals shared by that schedule’s profiles. The first stage starts the lights. Adding a stage copies the last choice in each profile.</p>
    <p>Add a profile and choose a show for each stage. To dim the same bulbs, keep the show and change brightness. To change bulbs or effects, choose another show. Enable overrides on the Show tab to set brightness or animation speed. Leave either blank to use the starting override or saved value. Choose No change to ignore a later signal.</p>
    <p>Choose one profile, pick randomly or advance in order on each start. Home Assistant controls timing with Set lighting stage. Send the stage name or its HA ID. The ID stays the same if you rename a stage. Unknown values leave the lights alone.</p>
    <p>Power starts the matching schedule. With no match or a tie it uses the eligible default. On Home, choose a show or schedule and tap Play for manual control. Select a staged schedule by name to choose a specific profile and stage.</p>
    <p>For a temporary override, enable direct HA activation on a shared show. Open its ⋮ menu and choose Copy automation ID. Start temporary show expires automatically. End temporary show resumes the previous lighting sooner. A new manual choice cancels the return.</p>
  </details>
  <details class="paper"><summary>Schedules and playback</summary>
    <p>The default appears first in Schedules. A single matching season takes priority. Home shows the dates for today’s schedule and the next different schedule, including any stretch covered by the default. Set daily triggers in Home Assistant. Dates alone never start the lights.</p>
  </details>`;
