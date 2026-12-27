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

export function bulbs(run) {
  const hidden = new Set(run.skip);
  const delta = Math.sign(run.end - run.start);
  return Array.from(
    { length: Math.abs(run.end - run.start) + 1 },
    (_, i) => run.start + delta * i,
  ).filter((n) => !hidden.has(n));
}

export function track(run) {
  const ids = bulbs(run);
  const angle = (run.direction * Math.PI) / 4;
  const distance = Math.max(1, ids.length - 1);
  return ids.map((n, i) => {
    const t = i / distance;
    const height = run.height + (run.finish - run.height) * t + run.peak * (1 - Math.abs(1 - 2 * t));
    const offset = i * (run.stride ?? 1);
    return { n, x: run.x + offset * Math.sin(angle), y: run.y + offset * Math.cos(angle), height };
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
export function draw(canvas, runs, yaw, plan, selected, groups = [], master = 255) {
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const theta = (yaw * Math.PI) / 180,
    c = Math.cos(theta),
    s = Math.sin(theta);
  const palette = new Map();
  for (const group of groups) {
    group.bulbs.forEach((n, i) =>
      palette.set(n, rgb(group.colors[i % group.colors.length], (master * group.level) / 65025)),
    );
  }
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const paths = runs.map((run) =>
    track(run).map(({ x, y, height, n }) => {
      const u = plan ? x : x * c - y * s;
      const depth = x * s + y * c;
      const v = plan ? -y : -depth * 0.43 - height * 0.9;
      left = Math.min(left, u);
      top = Math.min(top, v);
      right = Math.max(right, u);
      bottom = Math.max(bottom, v);
      return { u, v, depth, n };
    }),
  );
  const scale = Math.min(
    (width - 92) / Math.max(1, right - left),
    (height - 80) / Math.max(1, bottom - top),
  );
  const dots = [];
  paths.forEach((points, i) => {
    ctx.beginPath();
    for (const p of points) {
      p.x = width / 2 + (p.u - (left + right) / 2) * scale;
      p.y = height / 2 + (p.v - (top + bottom) / 2) * scale;
      ctx.lineTo(p.x, p.y);
      dots.push({ ...p, line: i });
    }
    ctx.strokeStyle = selected === i ? "#92d3df" : "#46677c";
    ctx.lineWidth = 3;
    ctx.stroke();
  });
  for (const point of dots.sort((a, b) => b.depth - a.depth)) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(2, Math.min(8, scale * 0.29)), 0, Math.PI * 2);
    ctx.fillStyle =
      palette.get(point.n) ??
      (groups.length ? "#385565" : point.line === selected ? "#ffda86" : "#76ebd4");
    ctx.fill();
  }
  if (paths[selected]) {
    const points = paths[selected];
    ctx.fillStyle = "#fff";
    ctx.font = "bold 20px system-ui";
    ctx.textAlign = "center";
    for (const p of [points[0], points.at(-1)]) {
      if (p) ctx.fillText(p.n, p.x, p.y - 14);
    }
  }
}
