import { hiddenBulbs } from "./geometry.js";
import { bulbRanges, zoneLink } from "./show_zones.js";

// Positive angles rotate clockwise. Original maps face the viewer (south).
export const compass = ["North","North-east","East","South-east","South","South-west","West","North-west"];
export function facing(angle) {
  return compass[((angle + 540) % 360) / 45] ?? "Custom";
}

export function turn(direction) {
  return (compass.indexOf(direction) - 4) * 45;
}

// Snapshot the document, independent of form state and object key order.
export function fingerprint(value) {
  return JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().flatMap(key => {
      const v = item[key];
      if (key === "properties" && v && typeof v === "object" && !Object.keys(v).length ||
          key === "favourite" && item.bulbs && !v ||
          key === "mirror_colors" && item.colors && !v ||
          key === "color_levels" && Array.isArray(v) && v.every(n => n === 255)) return [];
      return [[key, v]];
    }));
  });
}

export function colourLevel(group, key) {
  if (key === "rocket" || key === "background") return group[key + "_level"] ?? 255;
  return group.color_levels?.[key] ?? 255;
}

export function setColourLevel(group, key, value) {
  if (key === "rocket" || key === "background") {
    if (value === 255) delete group[key + "_level"];
    else group[key + "_level"] = value;
    return;
  }
  const levels = group.color_levels ?? group.colors.map(() => 255);
  levels[key] = value;
  if (levels.every(n => n === 255)) delete group.color_levels;
  else group.color_levels = levels;
}

export function changePalette(group, action, index, destination) {
  const entries = group.colors.map((word, i) => [word, colourLevel(group, i)]);
  if (action === "add") entries.push([0xffffff, 255]);
  if (action === "copy") entries.splice(index + 1, 0, entries[index]);
  if (action === "remove") entries.splice(index, 1);
  if (action === "move") entries.splice(destination, 0, ...entries.splice(index, 1));
  if (!entries.length || entries.length > 20) throw Error("Choose 1–20 colours.");
  group.colors = entries.map(([word]) => word);
  group.color_levels = entries.map(([, level]) => level);
  if (group.color_levels.every(n => n === 255)) delete group.color_levels;
}

export function colourWord(word, level) {
  if (level === 255) return word;
  return [0,8,16,24].reduce((result, shift) =>
    result + Math.round(((word >>> shift) & 255) * level / 255) * 2 ** shift, 0);
}

export const groupTitle = (g, i) => g.name.trim() ? `${g.name} (Group ${i + 1})` : `Group ${i + 1}`;
const countsMatch = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const owners = (sets, key) => {
  if (!sets.has(key)) sets.set(key, new Set());
  return sets.get(key);
};

export function overlaps(groups, part, replace) {
  const ids = new Set(part.bulbs);
  return groups.flatMap((group,index) => group.targets.flatMap(target => {
    if (target === replace || target.controller !== part.controller) return [];
    const taken = target.bulbs.filter(n => ids.has(n));
    return taken.length ? [{group, index, target, taken}] : [];
  }));
}

function trimmed(target, bulbs) {
  const result = {...target, bulbs};
  if (result.bulb_levels) {
    const keep = new Set(bulbs);
    result.bulb_levels = Object.fromEntries(Object.entries(result.bulb_levels).filter(([n]) => keep.has(Number(n))));
    if (!Object.keys(result.bulb_levels).length) delete result.bulb_levels;
  }
  return result;
}

// Cover exactly the remaining addresses with the fewest native zones. The
// first uncovered lamp constrains each step. Never invent a firmware zone.
function cover(device, target, remaining) {
  const allowed = new Set(remaining);
  const choices = Object.entries(device.native ?? {}).filter(([, zone]) =>
    zone.bulbs.length && zone.bulbs.every(n => allowed.has(n))).sort((a,b) => b[1].bulbs.length - a[1].bulbs.length);
  let attempts = 0;
  function search(left, slots) {
    if (!left.size) return [];
    if (!slots || ++attempts > 5000) return null;
    const first = left.values().next().value;
    for (const [key, {bulbs}] of choices) {
      if (!bulbs.includes(first) || !bulbs.every(n => left.has(n))) continue;
      const rest = new Set(left);
      for (const n of bulbs) rest.delete(n);
      const result = search(rest, slots - 1);
      if (result) return [{controller:target.controller, counts:target.counts, zone:key, bulbs:[...bulbs]}, ...result];
    }
    return null;
  }
  for (let slots=1; slots<=4; slots++) {
    const match = search(allowed, slots);
    if (match) return match;
  }
  return null;
}

function validate(groups, data) {
  const seen = new Map(), effects = new Map();
  if (groups.flatMap(g => g.targets).length > 128) throw Error("Selection limit reached.");
  for (const group of groups) for (const part of group.targets) {
    const key = part.controller, device = data.controllers[key];
    if (!device || !countsMatch(device.counts,part.counts)) throw Error("Refresh the controller layout first.");
    const map = data.maps[key];
    const hidden = hiddenBulbs(countsMatch(map?.counts, part.counts) ? map.runs : []);
    const used = owners(seen, key);
    const count = part.counts.reduce((a,b) => a+b,0);
    for (const n of part.bulbs) {
      if (!Number.isInteger(n) || n < 1 || n > count || hidden.has(n)) throw Error(`Bulb ${n} is unavailable.`);
      if (used.has(n)) throw Error(`Bulb ${n} appears twice. Choose non-overlapping zones.`);
      used.add(n);
    }
    if (!group.animation || !part.bulbs.length) continue;
    if (!countsMatch(device.native?.[part.zone]?.bulbs, part.bulbs))
      throw Error(`Check the native zone on ${device.name}.`);
    const countEffects = (effects.get(key) ?? 0) + 1;
    if (countEffects > 4) throw Error(`${device.name} needs ${countEffects} animated zones. Combine zones or use Static to stay within four.`);
    effects.set(key, countEffects);
  }
}

// Plan on copies. Nothing in the editor changes until the user accepts the
// complete impact, including splits, emptied groups and palette restarts.
export function planSelection(groups, destination, additions, replace, data) {
  const requested = new Map(), changes = [], empty = [];
  const incoming = additions.map(t => ({...t, bulbs:[...t.bulbs], ...(t.bulb_levels && {bulb_levels:{...t.bulb_levels}})}));
  for (const part of incoming) {
    const ids = owners(requested, part.controller);
    for (const n of part.bulbs) ids.add(n);
  }
  const next = [];
  let selected, index;
  for (const [i, group] of groups.entries()) {
    const targets = [];
    let insert;
    for (const source of group.targets) {
      if (source === replace) { insert = targets.length; continue; }
      const ids = requested.get(source.controller);
      if (!ids || !source.bulbs.some(n => ids.has(n))) { targets.push(source); continue; }
      const left = source.bulbs.filter(n => !ids.has(n));
      const taken = source.bulbs.filter(n => ids.has(n));
      const device = data.controllers[source.controller];
      const retained = !left.length ? [] : group.animation ? cover(device,source,left) : [trimmed(source,left)];
      if (!retained) throw Error(`${groupTitle(group,i)} · ${device.name} · ${device.native?.[source.zone]?.name ?? "Missing zone"} needs a matching native zone for bulbs ${bulbRanges(left)}. Move the whole zone, create the remainder in Gemstone or switch that group to Static.`);
      if (group === destination && !group.animation && source.bulb_levels) {
        for (const part of incoming.filter(p => p.controller === source.controller)) {
          for (const n of part.bulbs) if (source.bulb_levels[n] !== undefined)
            (part.bulb_levels ??= {})[n] = source.bulb_levels[n];
        }
      }
      changes.push({group,index:i,source,taken,retained});
      targets.push(...retained);
    }
    if (group === destination) {
      selected = next.length;
      index = insert ?? targets.length;
      targets.splice(index,0,...incoming);
    }
    if (!targets.length) empty.push(groupTitle(group,i));
    else next.push({...group, targets});
  }
  validate(next, data);
  return {groups:next, selected, index, changes, empty};
}

export function combinations(group, data) {
  const choices = [];
  for (const key of new Set(group.targets.map(p => p.controller))) {
    const targets = group.targets.filter(p => p.controller === key && p.bulbs.length);
    if (targets.length < 2) continue;
    for (const zone of data.maps[key]?.show_zones ?? []) {
      const ids = new Set(zone.bulbs);
      const parts = targets.filter(t => t.bulbs.every(n => ids.has(n)));
      if (parts.length < 2 || parts.reduce((n,t) => n+t.bulbs.length,0) !== ids.size) continue;
      const link = zoneLink(zone, data.controllers[key]?.native ?? {});
      if (group.animation && !link.key) continue;
      const target = {controller:key, counts:targets[0].counts, bulbs:[...zone.bulbs]};
      if (group.animation) Object.assign(target, {zone:link.key,bulbs:[...link.native.bulbs]});
      choices.push({zone, count:parts.length, target});
    }
  }
  return choices;
}
