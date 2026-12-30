// Projection, placement and screen-only colour sampling. All addresses stay controller-local.
import { colourLevel, colourWord } from "./designer.js";
import { rgb, track } from "./geometry.js";

const feet = unit => unit === "ft" ? 1 : 1 / .3048;
const axis = (points, key) => points.reduce(([min, max], p) =>
  [Math.min(min, p[key]), Math.max(max, p[key])], [Infinity, -Infinity]);

function place(points, building, reference) {
  const unit = feet(building.unit);
  const gap = building.gap * unit, offset = building.offset * unit;
  const angle = building.rotation * Math.PI / 180;
  for (const p of points) {
    const { x, y } = p;
    p.x = x * Math.cos(angle) + y * Math.sin(angle);
    p.y = y * Math.cos(angle) - x * Math.sin(angle);
    p.height += building.ground * unit;
  }
  if (!reference?.length) return;
  for (const key of ["x", "y"]) {
    const [lo, hi] = axis(points, key), [a, b] = axis(reference, key);
    const positive = key === "x" ? "Right" : "Rear";
    const negative = key === "x" ? "Left" : "Front";
    const align = building.align === "start" ? a - lo : building.align === "end" ? b - hi : (a + b - lo - hi) / 2;
    const delta = building.side === positive ? b + gap - lo : building.side === negative ? a - gap - hi : align + offset;
    for (const p of points) p[key] += delta;
  }
}

export function installation(data) {
  const maps = new Map();
  for (const [controller, map] of Object.entries(data.maps)) {
    if (JSON.stringify(map.counts) !== JSON.stringify(data.controllers[controller]?.counts)) continue;
    const building = data.buildings?.find(b => b.controllers.includes(controller));
    const measure = map.measure ?? building;
    const scale = !data.buildings?.length ? 1 : measure
      ? measure.spacing * feet(measure.unit) / (measure.unit === "ft" ? 12 : 100) : .75;
    maps.set(controller, map.runs.flatMap((run, index) => track(run).map(p => ({
      controller, index, side: run.side, n: p.n, x: p.x * scale, y: p.y * scale, height: p.height * scale,
    }))));
  }
  const placed = new Map();
  for (const building of data.buildings ?? []) {
    const points = building.controllers.flatMap(key => maps.get(key) ?? []);
    place(points, building, placed.get(building.relative));
    placed.set(building.id, points);
  }
  return [...maps.values()].flat();
}

// Project a wall straight on, or orbit the complete site. Reuse the projected
// coordinates for hit testing so zoomed lamps stay under the pointer.
export function project(canvas, points, camera, side) {
  const angle = camera.angle * Math.PI / 180;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const view = points.map(p => {
    const horizontal = p.x * cos - p.y * sin;
    const depth = p.x * sin + p.y * cos;
    const wall = { Front: p.x, Rear: -p.x, Right: p.y, Left: -p.y };
    return { ...p, u: side ? wall[side] : horizontal,
      v: side ? -p.height : -depth * .49 - p.height * .87 };
  });
  const [x0, x1] = axis(view, "u"), [y0, y1] = axis(view, "v");
  const { width, height } = canvas;
  const scale = Math.min((width - 52) / Math.max(.1, x1 - x0), (height - 44) / Math.max(.1, y1 - y0)) * camera.zoom;
  for (const p of view) {
    p.u = width * (.5 + (camera.panX || 0)) + (p.u - (x0 + x1) / 2) * scale;
    p.v = height * (.5 + (camera.panY || 0)) + (p.v - (y0 + y1) / 2) * scale;
  }
  return view;
}

export function nearest(points, canvas, x, y) {
  let best = 38, hit;
  for (const p of points) {
    const d = Math.hypot(p.u - x * canvas.width / canvas.clientWidth, p.v - y * canvas.height / canvas.clientHeight);
    if (d < best) { best = d; hit = p; }
  }
  return hit;
}

export function gestures(canvas, camera, redraw, tap) {
  const fingers = new Map();
  let moved, lastTap = 0;
  const gap = ([a,b]) => Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  canvas.onpointerdown = e => {
    if (!fingers.size) moved = false;
    fingers.set(e.pointerId, e);
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    const prev = fingers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.clientX, dy = e.clientY - prev.clientY;
    if (!moved && Math.hypot(dx, dy) < 5 && fingers.size < 2) return;
    moved = true;
    const before = [...fingers.values()];
    fingers.set(e.pointerId, e);
    if (fingers.size === 2) camera.zoom = Math.max(.5, Math.min(20, camera.zoom * gap([...fingers.values()]) / gap(before)));
    else if (!camera.wall && camera.zoom <= 1 && !e.shiftKey) camera.angle += dx * .45;
    else {
      camera.panX = (camera.panX || 0) + dx / canvas.clientWidth;
      camera.panY = (camera.panY || 0) + dy / canvas.clientHeight;
    }
    redraw();
  };
  canvas.onpointercancel = e => { fingers.delete(e.pointerId); moved = true; };
  canvas.onpointerup = e => {
    if (!fingers.delete(e.pointerId) || moved) return;
    if (tap) tap(e.offsetX, e.offsetY);
    else if (performance.now() - lastTap < 320) {
      camera.zoom = camera.zoom > 1 ? 1 : 2;
      camera.panX = camera.panY = 0;
      redraw();
    }
    lastTap = performance.now();
  };
}

const fract = n => n - Math.floor(n);
const noise = n => fract(Math.sin(n * 27.179 + 3.1) * 43758.5453);
const wave = n => .5 + .5 * Math.sin(n * 2 * Math.PI);
const mix = (a, b, t) => [0,8,16,24].reduce((color, shift) =>
  color + Math.round(((a >>> shift) & 255) * (1 - t) + ((b >>> shift) & 255) * t) * 2 ** shift, 0);

export const hasMotion = group => !!group.animation && !["accent", "motionless"].includes(group.animation);

// Keep the original midpoint pace (128/255) for every screen view. Only
// the controller interprets the show's speed and any playback overrides.
const previewRate = .14 + 128 / 135;

export function sample(group, index, seconds) {
  const { colors, animation, effect_settings: settings = {} } = group;
  const background = colourWord(group.background ?? 0, colourLevel(group, "background"));
  const length = group.bulbs.length;
  const color = i => {
    const slot = ((Math.floor(i) % colors.length) + colors.length) % colors.length;
    return colourWord(colors[slot], colourLevel(group, slot));
  };
  if (!animation) return color(group.mirror_colors ? Math.min(index, length - 1 - index) : index);
  const i = group.reverse ? length - 1 - index : index;
  const t = seconds * previewRate;
  const x = i / Math.max(1, length - 1);
  const base = color(i);
  const light = (gain, hue = base) => mix(background, hue, gain);
  const gradient = n => mix(color(n), color(n + 1), fract(n));
  // Use a position in zone bulbs for travelling repeats. A longer zone sees
  // more repeats, while a single pass such as Around takes longer to finish.
  const step = t * 2.5;
  const width = Math.min(12, Math.max(3, length / colors.length));
  switch (animation) {
    case "motionless": return base;
    case "accent": return i % 3 === 0 ? color(i / 3) : background;
    case "chase": return color(i - Math.floor(step));
    case "around": return color((step - i) / length);
    case "marquee": {
      const repeat = Math.max(3, colors.length);
      const slot = (Math.floor(step * repeat) + repeat - i % repeat) % repeat;
      return slot < colors.length ? color(slot) : background;
    }
    case "sway": return light(.77 + .23 * wave(t * .48 + noise(i)));
    case "eyeball": {
      const size = Math.min(10, length);
      const position = i % size;
      if (position >= size - 1 && size > 3) return background;
      const center = size > 3 ? (size - 2) / 2 : (size - 1) / 2;
      const pupil = center + (wave(t / 3) - .5) * center;
      if (size >= 3 && Math.abs(position - pupil) <= .5) return background;
      const iris = color(Math.floor(i / size) + t / 3);
      return Math.abs(position - pupil) < Math.max(1.5, center * .65) ? iris : mix(iris, 0xffffff, .76);
    }
    case "tremor": {
      const patch = Math.floor(i / 2);
      const dip = noise(patch + 79 * Math.floor(t * 8));
      return light(1 - (settings.intensity ?? 65) / 100 * dip);
    }
    case "glitter": {
      const seed = noise(i);
      const age = fract(t * (.7 + seed) + seed * 9);
      return light((1 - age) ** 5);
    }
    case "starry": return light(wave(t * .4 + noise(i)) ** 3);
    case "flicker": {
      const tick = Math.floor(t * 8);
      const flash = noise(tick);
      return light(flash < .25 ? flash : .8 + flash * .2, color(t / 2));
    }
    case "glitch": {
      const tick = Math.floor(t * 5);
      const patch = Math.floor((i + tick % 3) / 3);
      return noise(patch + tick * 147) > .72 ? color(tick + patch) : background;
    }
    case "fireworks": {
      const count = Math.min(length, settings.count ?? 3);
      const sector = Math.floor(i * count / length);
      const start = Math.ceil(sector * length / count);
      const span = Math.ceil((sector + 1) * length / count) - start - 1;
      const time = fract(t * .5 + sector / count);
      const end = span * (settings.travel ?? 70) / 100;
      const pos = i - start;
      if (time < .45) {
        const rocket = settings.rocket_color == null ? base : colourWord(settings.rocket_color, colourLevel(group, "rocket"));
        return light(Math.max(0, 1 - Math.abs(pos - end * time / .45)), rocket);
      }
      const burst = (time - .45) / .55;
      const distance = Math.abs(Math.abs(pos - end) - burst * span * .78);
      const shine = Math.max(0, 1 - distance / Math.max(1, span * .2));
      return light(shine * (1 - burst) ** .5);
    }
    case "fade": return gradient(t * .65);
    case "isofade": return i % 3 ? background : gradient(t * .65);
    case "pulse": return light(wave(t * .325 - .25), color(t * .325));
    case "multipulse": return light(wave(t * .325 - .25));
    case "gradient": return gradient((i - step) / width);
    case "gradient_wave": {
      const band = (i - step) / width;
      return light(.28 + .72 * wave(band), gradient(band));
    }
    case "spectrum": {
      const band = (i - step) / width;
      return gradient(Math.floor(band) + Math.max(0, 2 * fract(band) - 1));
    }
    case "smooth": {
      const band = (i - step) / width;
      const edge = Math.min(1, fract(band) * 5, (1 - fract(band)) * 5);
      return light(edge, color(band));
    }
    case "spotlight": {
      const location = Math.floor(noise(Math.floor(t)) * length);
      return light(Math.max(0, 1 - Math.abs(i - location) / 3), color(t));
    }
    case "wave": {
      const band = (step - i) / width;
      return light((1 - fract(band)) ** 1.4, color(band));
    }
    case "ghost": {
      const glow = Math.max(0, 1 - 7 * Math.abs(x - fract(t / 4)));
      return mix(color(t / 4), 0xffffff, glow);
    }
    case "stretch": {
      const size = 1 + wave(t / 4) * width;
      return color(i / size + t / 4);
    }
    case "stack": {
      const pieces = Math.min(12, length);
      const position = Math.floor(i * pieces / length);
      const settled = Math.floor(step) % (pieces + 1);
      const remaining = pieces - settled;
      if (position >= remaining) return color(pieces - position - 1);
      return position === Math.floor(fract(step) * remaining) ? color(settled) : background;
    }
    case "flow": {
      const head = Math.floor(step * 3) % (length * 2);
      return i <= head && i > head - length ? color(head - i) : background;
    }
    case "pyramid_chase": {
      const band = (i - step) / width;
      return light(1 - Math.abs(fract(band) - .5) * 1.6, color(band));
    }
    case "pacman": {
      const pass = t / 3;
      const cleared = (i + .5) / length < fract(pass);
      return cleared === (Math.floor(pass) % 2 === 0) ? background : color(i + pass / 2);
    }
    default: return base;
  }
}

export function lamp(group, i, master, seconds) {
  const value = sample(group, i, seconds);
  const level = group.bulb_levels?.[group.bulbs[i]] ?? group.level;
  const gain = Math.sqrt(master * level / 65025);
  const css = rgb(value, gain);
  // Lift dim channels against the dark canvas without turning off bulbs on.
  const [red, green, blue] = css.match(/[\da-f]{2}/g).map(hex => parseInt(hex,16) / 255);
  // Saturated blue is much darker to the eye than green at the same level.
  const lift = Math.sqrt(Math.max(0, blue - Math.max(red, green)));
  const channels = [red ** .62 + lift * .15, green ** .62 + lift * .4, blue ** .42];
  return "#" + channels.map(c => Math.round(255 * Math.min(1,c)).toString(16).padStart(2,"0")).join("");
}

// The same staged membership editor serves a Show Zone or one static target.
// Keep the original order (also for reverse runs) and add new lamps at the end.
export function selectElevation(root, {runs, selected, occupied = new Map(), zones, save}) {
  const all = runs.flatMap((r, index) => !r.side ? [] : track(r).map(p => ({...p, index, side: r.side})));
  const sides = ["Front","Right","Rear","Left"].filter(side => all.some(p => p.side === side));
  if (!sides.length) return;
  const order = new Set(selected), history = [];
  let chosen = new Set(selected), anchor, current;
  const dialog = document.createElement("dialog");
  dialog.className = "bulb-dialog visual-select";
  dialog.setAttribute("aria-label", "Select by elevation");
  dialog.innerHTML = `<div class="inline"><select aria-label="Elevation"></select>
    <button aria-label="Zoom out">−</button><button aria-label="Zoom in">+</button><button>Fit</button></div>
    <canvas aria-label="Elevation selection"></canvas>
    <div class="inline"><output></output><b></b></div>
    <div class="actions" data-mode></div><div class="zone-runs"></div>
    <div class="actions"><button>Undo</button><button>Clear side</button><button>Cancel</button><button class="primary">Done</button></div>`;
  const [minus, plus, fit, undo, clear, cancel, done] = dialog.querySelectorAll("button");
  const picker = dialog.querySelector("select"), canvas = dialog.querySelector("canvas");
  const mode = dialog.querySelector("[data-mode]"), labels = dialog.querySelector(".zone-runs");
  const camera = {angle:0, zoom:1, wall:true};
  let view, tool = zones ? "Sections" : "Bulbs";
  sides.forEach(side => picker.add(new Option(side, side)));
  picker.value = all.find(p => chosen.has(p.n))?.side ?? sides[0];
  const wall = () => all.filter(p => p.side === picker.value);
  const draw = () => {
    canvas.width = canvas.clientWidth * 2;
    canvas.height = canvas.clientHeight * 2;
    view = project(canvas, wall(), camera, picker.value);
    const ctx = canvas.getContext("2d");
    const r = Math.max(4, Math.min(13, canvas.width / view.length * camera.zoom * .34));
    const counts = new Map();
    for (const {n, index, u, v} of view) {
      const row = counts.get(index) ?? {count:0,total:0};
      row.count += Number(chosen.has(n));
      row.total++;
      counts.set(index, row);
      ctx.fillStyle = chosen.has(n) ? "#ffd05d" : occupied.has(n) ? "#a394bb" : "#5de5dc";
      ctx.beginPath();
      ctx.arc(u, v, r, 0, 2 * Math.PI);
      ctx.fill();
      if (n === anchor || n === current) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = "white";
        ctx.stroke();
      }
    }
    labels.replaceChildren();
    for (const [index, {count, total}] of counts) {
      const button = document.createElement("button");
      button.textContent = `${runs[index].name || "Section " + (index+1)} · ${count}/${total}`;
      button.setAttribute("aria-pressed", count === total ? "true" : count ? "mixed" : "false");
      button.onclick = () => change(view.filter(p => p.index === index));
      labels.append(button);
    }
    dialog.querySelector("b").textContent = `${chosen.size} bulb${chosen.size === 1 ? "" : "s"}`;
    const label = all.find(p => p.n === current);
    dialog.querySelector("output").textContent = anchor ? `From bulb ${anchor}…` :
      label ? `${runs[label.index].name} · ${current}${occupied.has(current) ? " · " + occupied.get(current) : ""}` : "";
    undo.disabled = !history.length;
    clear.disabled = !view.some(p => chosen.has(p.n));
    done.disabled = zones && !chosen.size;
  };
  function change(points, remove) {
    const ids = points.map(p => p.n);
    if (ids.length) {
      history.push(new Set(chosen));
      if (history.length > 50) history.shift();
      const clear = remove ?? ids.every(n => chosen.has(n));
      for (const n of ids) {
        if (clear) chosen.delete(n);
        else { order.add(n); chosen.add(n); }
      }
    }
    anchor = null;
    draw();
  }
  const tap = (x, y) => {
    const p = nearest(view, canvas, x, y);
    if (!p) return;
    current = p.n;
    if (tool === "Sections") change(view.filter(q => q.index === p.index));
    else if (tool === "Range") {
      if (!anchor) { anchor = p.n; draw(); }
      else change(view.filter(q => q.n >= Math.min(anchor, p.n) && q.n <= Math.max(anchor, p.n)));
    } else change([p]);
  };
  if (!zones) for (const name of ["Bulbs", "Range", "Sections"]) {
    const button = document.createElement("button");
    button.textContent = name;
    button.setAttribute("aria-pressed", name === tool);
    button.onclick = () => {
      tool = name;
      anchor = null;
      for (const el of mode.children) el.setAttribute("aria-pressed", el === button);
      draw();
    };
    mode.append(button);
  }
  minus.onclick = () => { camera.zoom = Math.max(.5, camera.zoom / 1.4); draw(); };
  plus.onclick = () => { camera.zoom = Math.min(20, camera.zoom * 1.4); draw(); };
  fit.onclick = picker.onchange = () => {
    anchor = current = null;
    Object.assign(camera, {zoom:1, panX:0, panY:0});
    draw();
  };
  clear.onclick = () => change(view, true);
  undo.onclick = () => { chosen = history.pop(); anchor = null; draw(); };
  cancel.onclick = () => dialog.close();
  done.onclick = () => {
    dialog.close();
    save([...order].filter(n => chosen.has(n)));
  };
  gestures(canvas, camera, draw, tap);
  root.append(dialog);
  const resize = new ResizeObserver(draw);
  dialog.onclose = () => { resize.disconnect(); dialog.remove(); };
  dialog.showModal();
  resize.observe(canvas);
  draw();
}
