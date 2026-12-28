import { numbers, outputs, span, track } from "./geometry.js";
import { bulbRanges } from "./show_zones.js";

export const sides = ["Front", "Right", "Rear", "Left"];
export const sectionName = (run, index) => run.name?.trim() || `Section ${index + 1}`;

export function coverage(layout) {
  const used = new Set(layout.runs.flatMap(span));
  const free = outputs(layout.counts).flatMap(span).filter((n) => !used.has(n));
  return { used: used.size, free };
}

// Walk clockwise from the left end of the front wall. Reflow only sections
// explicitly set to automatic placement. RC4 measured positions stay fixed.
export function arrange(runs) {
  const lengths = sides.map(() => 0);
  const pieces = [];
  for (const run of runs) {
    const side = sides.indexOf(run.side);
    if (side < 0 || run.hidden) continue;
    if (run.automatic) {
      run.direction = [2, 0, 6, 4][side];
      delete run.stride;
    }
    const last = track(run).at(-1);
    // A measured section still occupies space on its wall.
    if (run.automatic) pieces.push({ run, side, offset: lengths[side] });
    lengths[side] += Math.hypot(last.x - run.x, last.y - run.y) + 1;
  }
  const width = Math.max(1, lengths[0], lengths[2]);
  const depth = Math.max(1, lengths[1], lengths[3]);
  for (const { run, side, offset } of pieces) {
    run.x = [offset, width, width - offset, 0][side];
    run.y = [0, offset, depth, depth - offset][side];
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
        if (original) Object.assign(original, draft);
        else editor.selected = layout.runs.push(draft) - 1;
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
  .setup-progress summary {padding:0}
  .setup-progress details {font-size:.88rem}
  .setup-progress p {max-height:4em;overflow:auto;font-weight:400}
  nav .glyph {width:21px;height:21px}
  .setup-overview {display:grid;gap:14px;align-items:center;margin-bottom:12px}
  .setup-tools {display:grid;gap:8px;min-width:0}
  .setup-tools label {margin:0}
  .setup-tools progress {display:block;accent-color:#098575;width:100%;height:8px}
  .setup-top {position:relative;min-width:0;overflow:hidden;border-radius:16px;background:#10243b;color:white}
  .setup-top canvas {width:100%;height:clamp(112px,18dvh,195px)}
  .setup-top .empty {position:absolute;inset:0 14px 40px;display:grid;place-items:center;text-align:center;color:#d2e5ee}
  .setup-top label {display:flex;align-items:center;gap:12px;margin:0;padding:0 15px;font-size:.83rem}
  .setup-top input {min-width:0;flex:1;margin:0;padding:0;height:38px;min-height:38px;accent-color:#76ebd4}
  .section-choice {display:flex;gap:6px;align-items:center}
  .section-choice .scope-bar {flex:1;min-width:0;margin:0}
  .section-choice > button {width:44px;font-size:1.4rem;line-height:1}
  .setup-tabs {display:flex;gap:6px;margin:12px 0}
  .setup-tabs button {flex:1;border:1px solid var(--line)}
  .visually-hidden {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .setup-progress {font-size:.9rem;font-weight:550}
  .setup-tools select {margin:0}
  .zone-status:empty,.bulb-dialog #wire:empty {display:none}
  .section-line {display:flex;gap:6px;align-items:center;margin:10px 0}
  .section-line > label {min-width:0;flex:1;margin:0}
  .section-line select {margin:0;padding:5px}
  .section-line .rename {padding:0;width:44px;border:1px solid var(--line)}
  .range-summary {flex:1.3;min-width:0;display:flex;gap:6px;border:1px solid var(--line);align-items:center;padding:5px;min-height:45px}
  .range-summary span {min-width:0;flex:auto;font-weight:650;border-radius:6px;line-height:32px}
  .range-summary span:first-child,.counter.first input {background:#d5f6e5;color:#075437;border-color:#48ad85}
  .range-summary span:nth-child(2),.counter.last input {background:#ffe1e2;color:#942532;border-color:#d88086}
  .geometry-panes {display:grid;gap:16px;margin:16px 0 4px}
  .geometry-panes > div {min-width:0}
  .geometry-panes h3 {margin-bottom:7px}
  .geometry-panes .form {grid-template-columns:1fr 1fr}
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
    .setup-overview {grid-template-columns:1.25fr 1fr;gap:20px}
    .geometry-panes {grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
  }
  @media(min-width:680px) and (min-height:650px) {
    .setup-overview {position:sticky;top:0;z-index:1;padding:6px 0;background:var(--primary-background-color,#f4f6fa)}
    :host:has(.setup-top) {scroll-padding-top:240px}
  }
  @media(max-width:679px) {
    .setup-top {position:sticky;top:4px;z-index:1}
    .setup-overview {display:contents}
    .setup-tools {margin:10px 0;grid-template-columns:minmax(0,1fr) auto;align-items:end}
    .setup-progress {grid-column:1/-1}
    .setup-tools button {grid-column:2;grid-row:1}
    .setup-tools label {grid-column:1;grid-row:1}
    :host:has(.setup-top) {scroll-padding-top:calc(clamp(112px,18dvh,195px) + 52px)}
  }
  @media(max-width:510px) {
    nav button {flex:none}
    nav button .nav-title {display:none}
    .range-summary {font-size:.85rem}
  }
  @media(max-height:490px) { .setup-top {position:relative;top:auto} }
`;

export const helpPage = `<h1>Help</h1>
  <details class="paper"><summary>Map a section</summary>
    <p>In Setup, choose a controller and add a section for each straight run or gable. Start and end on the same output, in either order. They can be the same bulb.</p>
    <p>Choose Front, Right, Rear or Left as you face the building. Tap the pencil to name a section. Tap the green and red numbers to edit the wiring.</p>
    <p>Done keeps your edits in the open map. Save changes stores it for your account. Existing maps keep their positions when you assign a side.</p>
  </details>
  <details class="paper"><summary>Find bulbs outside</summary>
    <p>In Edit bulbs, Identify live replaces playback on the selected controller. The first bulb is green, the last red and the ones between cool white. A single bulb alternates green and red. Excluded bulbs are amber.</p>
    <p>Valid changes update the lights. Stop identification, Done or Cancel restores playback. Studio also stops after 90 seconds without a range change. If another control takes over, Studio leaves its setting in place.</p>
  </details>
  <details class="paper"><summary>Hidden bulbs and complete maps</summary>
    <p>Use Excluded bulbs for gaps inside a section, such as 4, 7-9. Choose Hidden section for a whole concealed length. Both count towards coverage. These addresses cannot belong to another section, a Show Zone or a show group.</p>
    <p>Expand the bulb count to see unassigned numbers. When all are assigned, use Split section to divide a range. Review the slopes if you split a gable.</p>
  </details>
  <details class="paper"><summary>Layout and elevation</summary>
    <p>Position by side places sections clockwise from the front left. Turn it off for measured coordinates. X increases to the right and Y towards the rear. Angles run clockwise from the rear direction (0°).</p>
    <p>Measure lengths and heights in bulb spacings. Use zero centre rise for a straight section. A positive slope climbs and a negative slope descends. Mirror another run appears when two sections have equal visible counts.</p>
  </details>
  <details class="paper"><summary>Show Zones and native effects</summary>
    <p>Under Setup, open Show Zones. Review suggestions from Gemstone or combine sections and individual bulbs. A dash marks a partly selected section. Hidden bulbs rule out a native zone that contains them.</p>
    <p>Static colours follow your selection order. Effects require an exact match on the controller. Create any missing zone in the Gemstone app using the displayed numbers, then select Check again. Names can differ.</p>
  </details>
  <details class="paper"><summary>Design and preview a show</summary>
    <p>Full show controls brightness and Home Assistant overrides. Add a group for each selection. Use the arrows to switch groups. Each bulb can belong to one group per show.</p>
    <p>Static allows individual brightness. Stationary and Moving use native effects. The screen previews the palette. Preview live sends the whole show. Edits reach the lights on Apply &amp; restart. Stop restores playback, as does 15 minutes of inactivity.</p>
  </details>
  <details class="paper"><summary>Schedules and playback</summary>
    <p>Choose shows, one duration and a random or fixed order. Dates determine which preset is current. Use Play and Stop yourself or set daily triggers in Home Assistant. Dates alone never start the lights.</p>
  </details>`;
