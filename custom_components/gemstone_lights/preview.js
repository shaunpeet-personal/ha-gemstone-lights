import { bulbs, draw, rgb } from "./geometry.js";

export const designerStyles = `
  :host {scroll-padding-top:var(--preview-space,0px)}
  .designer-head {position:sticky;top:0;z-index:3;background:var(--primary-background-color,#f4f6fa);
    padding:4px 0 8px;margin:0 0 4px}
  .scope-bar {display:flex;gap:6px;align-items:center;margin:0 0 8px}
  .scope-bar button {width:44px;flex:none;background:var(--card-background-color,#fff);border:1px solid var(--line)}
  .scope-menu {position:relative;min-width:0;flex:1}
  .scope-menu select {margin:0;padding:6px 32px;appearance:none;text-align:center;text-align-last:center;
    font-size:1.06rem;font-weight:650;cursor:pointer;text-overflow:ellipsis}
  .scope-menu .glyph {position:absolute;right:10px;top:50%;transform:translateY(-50%);pointer-events:none}
  .glyph {display:inline-block;width:19px;height:19px;margin:0;flex:none;vertical-align:middle}
  #preview {position:relative;padding:6px;background:#10243b;color:#fff;
    border-radius:17px;box-shadow:0 6px 18px #06183128}
  #preview:has(.scene) {background:radial-gradient(ellipse at 50% 100%,#1a4153,#091a30 95%)}
  #preview button {color:#dbebf5;min-width:0;font-size:.88rem;gap:6px;padding:4px 9px}
  #preview[data-pending]::after {content:attr(data-pending);position:absolute;inset:0;border-radius:inherit;
    display:grid;place-items:center;background:#10243bea;color:white;font-weight:600}
  #preview button:focus-visible {outline:2px solid #ffda8f;outline-offset:-2px}
  .preview-bar,.view-bar,.camera,.views,.live-actions {display:flex;align-items:center;gap:4px}
  #preview .preview-bar button {min-height:40px}
  #preview .info {width:40px;padding:0}
  #preview .info .glyph {width:22px;height:22px}
  #preview .info[aria-expanded=true] {color:white;background:#2b5068}
  #preview .destination {margin-left:auto;background:#c7f6eb;color:#103e40;padding-inline:14px}
  #preview-info {margin:5px 6px 7px;padding:9px 11px;max-height:25dvh;overflow:auto;
    border-radius:10px;background:#223f57;color:#e5f5fc;font-size:.85rem}
  #preview-info span {display:block}
  #preview-info span:not(:empty) + span {margin-top:4px}
  #preview .idle-warning {background:#ffda8f;color:#412f12}
  #preview .preview-bar .stop {background:#aa3543;color:white}
  #preview .live-actions .stop .glyph {fill:currentColor;stroke:none}
  #preview .scene {height:clamp(78px,12dvh,162px);display:grid;place-items:center;position:relative}
  .scene canvas {width:100%;height:100%;background:none;position:absolute;inset:0}
  .scene canvas[data-editable] {cursor:pointer}
  .scene span {pointer-events:none;padding:8px;text-align:center;color:#c6dbea;font-size:.9rem}
  .views {margin-left:auto;gap:2px;background:#07162580;border-radius:12px;padding:2px}
  #preview .views button {min-height:36px;padding-inline:12px}
  #preview .views button[aria-pressed=true] {background:#34617a;color:white}
  .camera {gap:0}
  #preview .camera button {width:42px;min-height:40px;padding:0}
  .live-actions {gap:8px;margin-top:6px}
  #preview .live-actions button {flex:1 1 0;border:1px solid #ffffff52;color:#fff;font-size:.94rem}
  #preview .live-actions .stop {background:#aa3543;border-color:transparent}
  #preview .live-actions .apply {flex-grow:1.4;background:#244761}
  .show-settings,.group-list {border:1px solid var(--line);border-radius:14px;background:var(--card-background-color,#fff)}
  .show-settings {padding:4px 14px 10px}
  .show-settings .form {grid-template-columns:minmax(0,1.45fr) minmax(130px,1fr);align-items:end}
  .show-settings .form label {margin-bottom:4px}
  .groups-heading {display:flex;align-items:center;justify-content:space-between;margin:14px 0 8px}
  .group-list .group-link {text-align:left;justify-content:start;gap:12px;width:100%;padding:12px}
  .group-row {display:flex;align-items:center;gap:4px}
  .group-row + .group-row {border-top:1px solid var(--line)}
  .group-row .group-link {min-width:0}
  .group-row .group-link > span:nth-child(2) {min-width:0}
  .duplicate {flex:none;min-width:44px}
  .group-row .duplicate {margin-right:4px}
  .group-link strong,.group-link small {display:block}
  .group-link strong {color:var(--primary-text-color,#192537);font-size:.98rem}
  .group-link small {color:var(--muted);margin-top:4px;font-size:.85rem;font-weight:400}
  .group-link .glyph {margin-left:auto}
  .group-colours {display:flex;flex:none;background:#10243b;gap:2px;width:32px;height:32px;padding:6px;
    border-radius:10px;align-items:center;justify-content:center}
  .group-colours i {height:16px;flex:1;max-width:16px;border-radius:10px}
  @media (max-width:355px) {
    .show-settings .form {grid-template-columns:1fr;gap:0}
  }
  .fold {border-radius:14px;background:var(--card-background-color,#fff);border:1px solid var(--line);
    margin:0 0 9px;padding:0 14px}
  .fold > summary {list-style:none;display:flex;align-items:center;gap:12px;min-height:64px;
    font-size:.97rem;font-weight:600;line-height:1.35}
  .fold > summary::-webkit-details-marker {display:none}
  .fold > summary > .glyph:first-child {color:var(--primary-color,#00697b);width:23px;height:23px}
  .fold > summary > span {flex:1;min-width:0}
  .fold [data-summary] {display:flex;align-items:center;gap:5px;flex-wrap:wrap;color:var(--muted);
    font-size:.84rem;font-weight:450;margin-top:3px}
  .fold [data-summary] i {width:15px;height:15px;border-radius:50%;border:1px solid #7899b3}
  .fold [data-summary] .glyph {width:16px;height:16px;margin-left:4px}
  .fold[open] {padding-bottom:12px}
  .fold[open] > summary {border-bottom:1px solid var(--line);margin-bottom:8px}
  .fold[open] > summary > .glyph:last-child {transform:rotate(180deg)}
  .modes {display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--primary-background-color,#f4f6fa)}
  .modes button {flex:1 1 auto;font-size:.87rem;padding:6px 4px}
  .individual {border-top:1px solid var(--line);margin-top:10px;padding-top:12px}
  .individual .form {grid-template-columns:1fr 1.15fr;align-items:end}
  .individual .inline {gap:4px;margin:0}
  .individual .inline button {font-size:.86rem;padding:5px}
  .individual small {color:var(--muted)}
  @media (max-width:420px) {
    #preview button {font-size:.82rem;padding:4px 6px;gap:4px}
    #preview .views button {padding-inline:8px}
    #preview .camera button {width:clamp(30px,10vw,40px)}
    #preview .live-actions button {font-size:.85rem}
    .fold {padding-inline:11px}
    .fold > summary {gap:9px}
  }
  @media (max-width:345px) {
    #preview .views button {padding-inline:5px}
    #preview .destination {padding-inline:8px}
    #preview .live-actions .apply .glyph {display:none}
  }
  @media (max-height:540px) {
    #preview .scene {height:clamp(54px,17dvh,86px)}
    #preview .preview-bar button,#preview .views button,#preview .camera button {min-height:34px}
  }
  @media (min-width:620px) and (max-height:540px) {
    /* Use the free space between corner controls on a landscape phone. */
    #preview-info[hidden] + .scene {margin:-34px 170px -38px;height:106px}
  }
`;

const symbols = {
  sections: "M3 19V9l6-5 6 5h6v10 M3 14h.1 M9 9h.1 M15 14h.1 M21 14h.1",
  zones: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  attributes: "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11 M8 4h4v4H8zM14 10h4v4h-4zM6 16h4v4H6z",
  controllers: "M3 7h18v11H3z M7 12h.2m4 0h.2M16 12h1M7 4v3m5-3v3m5-3v3",
  refresh: "M20 4v6h-6M4 20v-6h6M4 9a8.5 8.5 0 0 1 16 1M20 15a8.5 8.5 0 0 1-16-1",
  help: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20 M9 9a3 3 0 1 1 4.4 2.65c-1.1.6-1.4 1.1-1.4 2.35 M12 17v.25",
  save: "M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M7 3v6h9V3 M7 21v-8h10v8",
  ruler: "M2 16 16 2l6 6L8 22z M13 5l3 3 M10 8l2 2 M7 11l3 3 M4 14l2 2",
  pencil: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14 6l4 4",
  everyday: "M3 11l9-8 9 8m-16-1v11h14V10M9 21v-7h6v7",
  power: "M12 2v10M6 5a9 9 0 1 0 12 0",
  play: "M6 4l13 8-13 8z",
  calendar: "M4 5h16v16H4z M4 10h16 M8 3v4m8-4v4 M8 14h1m3 0h1m3 0h1m-9 3h1m3 0h1",
  settings: "M10 2h4l.6 2.6 2 .9 2.4-1.3 2.8 3-1.4 2.3.8 2.1 2 .4v3l-2.5.5-1 2 1 2-2.8 2.1-2-1.5-2 .7-.5 2h-3.2l-.6-2.6-2-.9-2.3 1.2-2.5-2.9 1.3-2.3-.8-2L1 13V10l2.7-.6.9-2-1.2-2L6 3.2l2.1 1.5 1.4-.5z M15.6 12a3.6 3.6 0 1 0-7.2 0 3.6 3.6 0 1 0 7.2 0",
  previous: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  info: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20 M12 7v.25M11 11h1v6m-1 0h2",
  stop: "M5 5h14v14H5z",
  warning: "M12 3 2 21h20L12 3z M12 10v4m0 3v.2",
  here: "M3 4h18v13H3z M8 21h8 M12 17v4",
  live: "M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M10 9l5 3-5 3z",
  colours: "M12 3a9 9 0 1 0 0 18c4 0-1-6 4-6h2c6 0 3-12-6-12Z M7 12h.5M10 8h.5M15 8h.5M17 11h.5",
  brightness: "M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1",
  animation: "M2 12h4l3-8 5 16 3-8h5",
  copy: "M8 8h12v13H8zM4 16H3V3h12v1",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6",
  more: "M12 5v.2M12 12v.2M12 19v.2",
  bulbs: "M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9z M10 21h4",
  chevron: "M6 9l6 6 6-6",
  remove: "M6 6l12 12M6 18 18 6",
  left: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
  right: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  in: "M4 12h16M12 4v16",
  out: "M4 12h16",
};

export function icon(key) {
  return `<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="${symbols[key]}"/></svg>`;
}

// A palette sample, independent of the viewer's private building map.
export function showThumbnail(groups) {
  const colors = groups.flatMap((g) => g.colors);
  if (!colors.length) colors.push(0);
  const points = groups.some((g) => g.animation)
    ? [31, 26, 21, 16, 11, 16, 21, 26, 21, 16, 21, 26, 31]
    : Array(13).fill(22);
  const lamps = points.map((y, i) => {
    const index = colors.length > points.length ? Math.floor(i * colors.length / points.length) : i % colors.length;
    return `<g transform="translate(${6 + i * 5} ${y})" fill="${rgb(colors[index])}">
      <circle r="5" opacity=".18"/><circle r="3.3" opacity=".32"/><circle r="2.1"/></g>`;
  });
  return `<svg class="show-thumb" viewBox="0 0 72 44" aria-hidden="true">
    <polyline points="${points.map((y, i) => `${6 + i * 5},${y}`).join(" ")}"
      fill="none" stroke="#50667d" stroke-width="1.4"/>${lamps.join("")}</svg>`;
}

export function cameraControls() {
  const controls = [["left", "Rotate left"], ["right", "Rotate right"], ["out", "Zoom out"], ["in", "Zoom in"]];
  return `<div class="camera">${controls.map(([key, label]) =>
    `<button type="button" data-action="camera" data-arg="${key}" aria-label="${label}" title="${label}">${icon(key)}</button>`
  ).join("")}</div>`;
}

function addPalette(palette, group, master) {
  group.bulbs.forEach((n, i) => {
    const index = group.mirror_colors && !group.animation ? Math.min(i, group.bulbs.length - 1 - i) : i;
    const level = group.bulb_levels?.[n] ?? group.level;
    palette.set(n, rgb(group.colors[index % group.colors.length], master * level / 65025));
  });
}

// Number the actual selection, even when the output has no saved map or app zones.
function drawSelection(canvas, group, master, edit) {
  const palette = new Map();
  addPalette(palette, group, master);
  const ctx = canvas.getContext("2d");
  const count = palette.size;
  const { width, height } = canvas;
  const rows = Math.max(1, Math.min(Math.floor(height / 62), Math.ceil(count * 60 / width)));
  const columns = Math.ceil(count / rows);
  const dx = Math.min(96, (width - 20) / columns);
  const dy = height / rows;
  const digits = String(group.counts.reduce((sum, size) => sum + size, 0)).length;
  const labels = dx >= 17 * digits + 12 && dy >= 60;
  const radius = Math.max(1, Math.min(16, dx * .3, dy * .21));
  if (edit) {
    // Use the same centring and wrapping as the drawing, including a short last row.
    canvas.onclick = (event) => {
      const row = Math.floor(event.offsetY * height / canvas.clientHeight / dy);
      const size = Math.min(columns, count - row * columns);
      const x = event.offsetX * width / canvas.clientWidth;
      const column = Math.round((x - width / 2) / dx + (size - 1) / 2);
      if (column >= 0 && column < size) edit(group.bulbs[row * columns + column]);
    };
  }
  ctx.font = "23px system-ui";
  ctx.textAlign = "center";
  group.bulbs.forEach((n, i) => {
    const row = Math.floor(i / columns);
    const size = Math.min(columns, count - row * columns);
    const x = width / 2 + (i % columns - (size - 1) / 2) * dx;
    const y = dy * (row + .5) - (labels ? 14 : 0);
    const color = palette.get(n);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = ctx.shadowColor = color;
    ctx.shadowBlur = dx > 8 ? radius * 1.6 : 0;
    ctx.fill();
    ctx.shadowBlur = 0;
    if (dx >= 12) {
      ctx.strokeStyle = "#c3d9e954";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (labels) {
      ctx.fillStyle = "#ccdeef";
      ctx.fillText(n, x, y + radius + 29);
    }
  });
}

function drawInstallation(canvas, data, show, camera) {
  const palettes = new Map();
  let missing = 0;
  for (const style of show.groups) for (const target of style.targets) {
    const group = { ...style, ...target };
    missing += group.bulbs.length;
    if (JSON.stringify(group.counts) !== JSON.stringify(data.controllers[group.controller]?.counts)) continue;
    if (!palettes.has(group.controller)) palettes.set(group.controller, new Map());
    addPalette(palettes.get(group.controller), group, show.brightness);
  }
  const runs = [];
  for (const [controller, map] of Object.entries(data.maps)) {
    if (JSON.stringify(map.counts) !== JSON.stringify(data.controllers[controller]?.counts)) continue;
    const palette = palettes.get(controller);
    for (const run of map.runs) {
      if (run.hidden) continue;
      runs.push({ ...run, controller });
      if (palette) for (const n of bulbs(run)) if (palette.has(n)) missing--;
    }
  }
  if (!runs.length) return { empty: "Save a map in Setup to see the full layout." };
  draw(canvas, runs, camera.angle, false, -1, palettes, camera.zoom);
  return { caption: missing ? `${missing} selected but unmapped` : "All mapped runs" };
}

export function paintPreview(dock, data, show, group, camera, name, edit) {
  const canvas = dock.querySelector("canvas");
  if (!canvas || !canvas.clientWidth) return;
  canvas.width = canvas.clientWidth * 2;
  canvas.height = canvas.clientHeight * 2;
  let empty, caption;
  const full = !group || camera.full;
  canvas.onclick = null;
  const interactive = edit && !full && !group.animation;
  canvas.toggleAttribute("data-editable", !!interactive);
  const picker = dock.querySelector("[data-action=tuneBulb]");
  if (picker) picker.hidden = !interactive;
  if (full) {
    ({ empty, caption } = drawInstallation(canvas, data, show, camera));
  } else if (group?.bulbs.length) {
    drawSelection(canvas, group, show.brightness, interactive ? edit : null);
    const count = group.bulbs.length;
    caption = `${name} · ${count} bulb${count === 1 ? "" : "s"}`;
  } else {
    empty = "Choose bulbs or a native zone to start.";
    if (interactive) canvas.onclick = () => edit(1);
  }
  const animated = full ? show.groups.some((g) => g.animation) : group.animation;
  dock.querySelector(".scene span").textContent = empty || "";
  dock.querySelector("[data-description]").textContent = caption
    ? caption + (animated ? " · Palette only" : "") : "";
  canvas.setAttribute("aria-label", empty || caption);
}
