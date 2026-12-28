// One-based labels follow wire order, including outputs with zero connected bulbs.
export function outputs(counts) {
  let last = 0;
  return counts
    .map((count, index) => {
      const start = last + 1;
      last += count;
      return { index: index + 1, start, end: last };
    })
    .filter(({ start, end }) => end >= start);
}

export function numbers(text, size) {
  if (!text.trim()) return [];
  const seen = new Set();
  for (const part of text.split(",")) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) throw Error("Use bulb numbers or ranges, separated by commas.");
    const a = Number(match[1]),
      b = Number(match[2] ?? a);
    if (Math.min(a, b) < 1 || Math.max(a, b) > size) throw Error(`Choose bulbs from 1 to ${size}.`);
    for (let n = a; ; n += Math.sign(b - a)) {
      if (seen.has(n)) throw Error(`Bulb ${n} appears twice.`);
      seen.add(n);
      if (n === b) break;
    }
  }
  return [...seen];
}

export function span(run) {
  const delta = Math.sign(run.end - run.start);
  return Array.from({ length: Math.abs(run.end - run.start) + 1 }, (_, i) => run.start + delta * i);
}

export function hiddenBulbs(runs) {
  return new Set(runs.flatMap((run) => run.hidden ? span(run) : run.skip));
}

export function bulbs(run) {
  if (run.hidden) return [];
  const hidden = new Set(run.skip);
  return span(run).filter((n) => !hidden.has(n));
}

// Heights and wire length are in bulb spacings. Each half of a gable
// has its own slope, even when the ridge falls between two bulbs.
function horizontalSteps(run, intervals) {
  // Older mirrors wrote 1 for automatic spacing. Preserve measured strides.
  if (run.stride != null && run.stride < 1) return [run.stride, run.stride];
  const change = run.finish - run.height;
  const first = (change + 2 * run.peak) / intervals;
  const last = (change - 2 * run.peak) / intervals;
  // Keep the old plan width when the wire is too short or a gable would
  // fold straight back over itself, hiding one side. Vertical runs are valid.
  if (Math.max(Math.abs(first), Math.abs(last)) > 1 || (first === 1 && last === -1))
    return [1, 1];
  return [Math.sqrt(1 - first * first), Math.sqrt(1 - last * last)];
}

export function track(run, includePeak = false) {
  const ids = bulbs(run);
  const angle = (run.direction * Math.PI) / 4;
  // Keep the fixed axis exact when a cardinal endpoint becomes a new start.
  const dx = run.direction % 4 === 0 ? 0 : Math.sin(angle);
  const dy = run.direction % 4 === 2 ? 0 : Math.cos(angle);
  const distance = Math.max(1, ids.length - 1);
  const [first, last] = horizontalSteps(run, distance);
  const half = distance / 2;
  const point = (n, i) => {
    const t = i / distance;
    const height = run.height + (run.finish - run.height) * t + run.peak * (1 - Math.abs(1 - 2 * t));
    const offset = Math.min(i, half) * first + Math.max(0, i - half) * last;
    return { n, x: run.x + offset * dx, y: run.y + offset * dy, height };
  };
  const points = ids.map(point);
  // A ridge between lamps belongs to the outline only. It has no wire address.
  if (includePeak && run.peak && ids.length > 1 && !Number.isInteger(half))
    points.splice(Math.ceil(half), 0, point(null, half));
  return points;
}

function halfStepBeyond(end, neighbour) {
  return {
    n: null,
    x: end.x + (end.x - neighbour.x) / 2,
    y: end.y + (end.y - neighbour.y) / 2,
    height: end.height + (end.height - neighbour.height) / 2,
  };
}

function outlines(runs) {
  const paths = runs.map((run) => track(run, true));
  // Separate slopes can end half a spacing either side of a ridge. Only
  // extend their strokes when both measured tips agree to rounding precision.
  for (let i = 1; i < runs.length; i++) {
    const a = runs[i - 1], b = runs[i];
    if (a.controller !== b.controller || a.peak || b.peak || Math.abs(a.end - b.start) !== 1)
      continue;
    const left = paths[i - 1], right = paths[i];
    if (left.length < 2 || right.length < 2 || a.finish <= a.height || b.height <= b.finish)
      continue;
    const tip = halfStepBeyond(left.at(-1), left.at(-2));
    const other = halfStepBeyond(right[0], right[1]);
    if (Math.hypot(tip.x - other.x, tip.y - other.y, tip.height - other.height) < 0.001) {
      left.push(tip);
      right.unshift(tip);
    }
  }
  return paths;
}

// Reflect placement only. The destination retains its physical wire addresses.
export function reflectedRun(source, target, axis, centre, reverse) {
  const points = track(source);
  if (points.length !== bulbs(target).length)
    throw Error("Choose runs with the same number of visible bulbs.");
  const { x, y } = reverse ? points.at(-1) : points[0];
  const direction = (axis === "x" ? 8 : 12) - source.direction + (reverse ? 4 : 0);
  return {
    x: axis === "x" ? 2 * centre - x : x,
    y: axis === "y" ? 2 * centre - y : y,
    direction: direction % 8,
    height: reverse ? source.finish : source.height,
    finish: reverse ? source.height : source.finish,
    peak: source.peak,
    stride: source.stride ?? 1,
  };
}

export function accents(ids, { anchor, spacing, width, offset }, selected) {
  if (anchor === "reflect") {
    const picks = new Set(selected);
    return ids.filter((n, i) => picks.has(n) || picks.has(ids.at(-1 - i)));
  }
  if (width > spacing) throw Error("Group size must fit within the spacing.");
  const end = ids.length - 1;
  return ids.filter((_, i) => {
    const distance = anchor === "centre" ? Math.floor(Math.abs(i - end / 2))
      : anchor === "ends" ? Math.min(i, end - i) : i;
    return distance >= offset && (distance - offset) % spacing < width;
  });
}

export function rgb(value, intensity = 1) {
  const white = value >>> 24;
  return (
    "#" +
    [0, 8, 16]
      .map((shift) =>
        Math.round(Math.min(255, ((value >>> shift) & 255) + white) * intensity)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

export function pack(hex, white) {
  return (
    parseInt(hex.slice(1, 3), 16) +
    parseInt(hex.slice(3, 5), 16) * 256 +
    parseInt(hex.slice(5, 7), 16) * 65536 +
    white * 16777216
  );
}

// Rotate real run coordinates around the vertical axis, then pitch into view.
// Each light keeps its wire address even when the camera moves.
export function draw(canvas, runs, yaw, plan, selected, palettes = null, zoom = 1) {
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const theta = (yaw * Math.PI) / 180,
    c = Math.cos(theta),
    s = Math.sin(theta);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const paths = outlines(runs).map((path) =>
    path.map(({ x, y, height, n }) => {
      const elevation = plan === "elevation";
      const u = plan && !elevation ? x : x * c - y * s;
      const depth = x * s + y * c;
      const v = elevation ? -height : plan ? -y : -depth * 0.43 - height * 0.9;
      left = Math.min(left, u);
      top = Math.min(top, v);
      right = Math.max(right, u);
      bottom = Math.max(bottom, v);
      return { u, v, depth, n };
    }),
  );
  const scale = zoom * Math.min(
    (width - (palettes ? 40 : 92)) / Math.max(1, right - left),
    (height - (palettes ? 36 : 80)) / Math.max(1, bottom - top),
  );
  const dots = [];
  paths.forEach((points, i) => {
    ctx.beginPath();
    for (const p of points) {
      p.x = width / 2 + (p.u - (left + right) / 2) * scale;
      p.y = height / 2 + (p.v - (top + bottom) / 2) * scale;
      ctx.lineTo(p.x, p.y);
      if (p.n !== null) dots.push({ ...p, line: i });
    }
    ctx.strokeStyle = selected === i ? "#92d3df" : "#46677c";
    ctx.lineWidth = 3;
    ctx.stroke();
  });
  for (const point of dots.sort((a, b) => b.depth - a.depth)) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(2, Math.min(8, scale * 0.29)), 0, Math.PI * 2);
    const color = palettes?.get(runs[point.line].controller)?.get(point.n);
    ctx.fillStyle = color ?? (palettes ? "#496479" : point.line === selected ? "#ffda86" : "#76ebd4");
    ctx.shadowBlur = color && dots.length < 1200 ? 12 : 0;
    if (color) ctx.shadowColor = color;
    ctx.fill();
  }
  if (paths[selected]) {
    const points = paths[selected].filter((point) => point.n !== null);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 20px system-ui";
    ctx.textAlign = "center";
    for (const p of [points[0], points.at(-1)]) {
      if (p) ctx.fillText(p.n, p.x, p.y - 14);
    }
  }
}
