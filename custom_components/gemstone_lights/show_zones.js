import { bulbs } from "./geometry.js";

// Physical addresses are stable across map edits. Only compress consecutive
// addresses in their original order, including runs wired in reverse.
export function bulbRanges(ids) {
  const parts = [];
  for (let i = 0; i < ids.length; i++) {
    const start = ids[i];
    const step = ids[i + 1] - start;
    if (Math.abs(step) === 1) {
      while (ids[i + 1] - ids[i] === step) i++;
    }
    parts.push(start === ids[i] ? String(start) : `${start}–${ids[i]}`);
  }
  return parts.join(", ");
}

// Static colours follow the Show Zone order. Native effects must use the
// controller's order, even when the user picked the same runs in reverse.
export function zoneLink(item, native) {
  const selected = new Set(item.bulbs);
  const matches = Object.entries(native).filter(([, zone]) =>
    selected.size && zone.bulbs.length === selected.size && zone.bulbs.every((n) => selected.has(n))
  );
  const link = item.zone
    ? matches.find(([key]) => key === item.zone)
    : matches.length === 1 ? matches[0] : undefined;
  const status = link ? "Linked" : item.zone || matches.length ? "Needs attention" : "Static only";
  return { status, matches, key: link?.[0], native: link?.[1] };
}

export function uniqueZoneName(items, base) {
  const taken = new Set(items.map((item) => item.name.trim().toLowerCase()));
  const root = base.trim().slice(0, 80).trim() || "Show Zone";
  let name = root;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = " " + n;
    name = root.slice(0, 80 - suffix.length).trimEnd() + suffix;
  }
  return name;
}

export function suggestedZones(items, native) {
  const linked = new Set(items.map((item) => zoneLink(item, native).key));
  const suggestions = [];
  for (const [key, zone] of Object.entries(native)) {
    if (linked.has(key) || items.some((item) => item.zone === key)) continue;
    const name = uniqueZoneName([...items, ...suggestions], zone.name);
    suggestions.push({ name, bulbs: [...zone.bulbs], zone: key });
  }
  return suggestions;
}

export function zoneSections(runs, ids) {
  const selected = new Set(ids);
  let mapped = 0;
  const sections = runs.map((run) => {
    const addresses = bulbs(run);
    const count = addresses.filter((n) => selected.has(n)).length;
    mapped += count;
    return { run, count, all: count > 0 && count === addresses.length, addresses };
  });
  return { sections, unmapped: ids.length - mapped };
}

export function zoneForGroup(items, group, native) {
  const matches = items.filter((item) => {
    let ids = item.bulbs;
    if (group.animation) {
      const link = zoneLink(item, native);
      if (!link.key || link.key !== group.zone) return false;
      ids = link.native.bulbs;
    }
    return ids.length === group.bulbs.length && ids.every((n, i) => n === group.bulbs[i]);
  });
  // A shared group contains addresses, never a private zone ID. Avoid guessing
  // which alias the author intended when reopening a saved show.
  return matches.length === 1 ? matches[0] : undefined;
}
