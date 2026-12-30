import { bulbs, hiddenBulbs } from "./geometry.js";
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
function trimmed(target, bulbs) {
  const result = {...target, bulbs};
  if (result.bulb_levels) {
    const keep = new Set(bulbs);
    result.bulb_levels = Object.fromEntries(Object.entries(result.bulb_levels).filter(([n]) => keep.has(Number(n))));
    if (!Object.keys(result.bulb_levels).length) delete result.bulb_levels;
  }
  return result;
}

export function effectIssue(device) {
  if (!device || (!device.firmware && (device.available === false || device.lan === false)))
    return "Controller unavailable locally. Check Wi-Fi and Allow Local Commands.";
  if (!device.firmware) return "Could not read firmware locally. Check the LAN connection and refresh.";
  return device.firmware === "1.1.5" ? "" :
    `Hub2 firmware ${device.firmware} is unsupported for LAN effects. Use Static or firmware 1.1.5.`;
}

const sameMembers = (a,b) => {
  const ids = new Set(a);
  return a.length === b.length && b.every(n => ids.has(n));
};
const on = (group, key) => group.targets.filter(t => t.controller === key && t.bulbs.length);
const controllerKeys = group => [...new Set(group.targets.filter(t => t.bulbs.length).map(t => t.controller))];

export function choicesFor(data, key) {
  const device = data.controllers[key], map = data.maps[key];
  const runs = map && countsMatch(map.counts,device?.counts) ? map.runs : [];
  const hidden = hiddenBulbs(runs);
  const native = Object.fromEntries(Object.entries(device?.native ?? {}).filter(([,z]) => !z.bulbs.some(n => hidden.has(n))));
  const zones = (runs === map?.runs ? map.show_zones ?? [] : [])
    .filter(z => z.bulbs.length && !z.bulbs.some(n => hidden.has(n)))
    .map(z => ({...z,kind:"zone",link:zoneLink(z,native)}))
    .sort((a,b) => Number(!!b.favourite)-Number(!!a.favourite) || a.name.localeCompare(b.name,undefined,{numeric:true}));
  // Keep native-only installations editable, even without a map.
  for (const [id,zone] of Object.entries(native)) {
    if (zone.bulbs.length && !zones.some(z => !z.app && sameMembers(z.bulbs,zone.bulbs)))
      zones.push({...zone,kind:"zone",app:true,link:{key:id,native:zone,status:"Linked"}});
  }
  const sections = runs.flatMap((run,index) => run.hidden ? [] : [{
    kind:"section", name:run.name || "Section " + (index+1), index, bulbs:bulbs(run),
  }]);
  return {device, runs, hidden, native, zones, sections};
}

// Origins describe how to edit the selection. Never use a changed map to
// expand, contract or reorder the actual addresses in a saved show.
export function members(group,key,choices) {
  const ids = on(group,key).flatMap(t => t.bulbs);
  const free = new Set(ids), selected = [];
  for (const source of group.sources ?? []) {
    if (source.controller !== key || !source.bulbs.every(n => free.has(n))) continue;
    const list = source.kind === "zone" ? choices.zones : choices.sections;
    const matches = list.filter(c => sameMembers(c.bulbs,source.bulbs));
    const match = matches.find(c => c.name === source.name) ?? (matches.length === 1 && matches[0]);
    if (!match) continue;
    selected.push(match);
    for (const n of match.bulbs) free.delete(n);
  }
  // Older shows may have only a native ID, without a private map.
  if (group.animation && !group.sources) for (const part of on(group,key)) {
    const matches = choices.zones.filter(z=>z.link.key===part.zone && sameMembers(z.bulbs,part.bulbs));
    if (matches.length!==1 || !part.bulbs.every(n=>free.has(n))) continue;
    selected.push(matches[0]);
    for (const n of part.bulbs) free.delete(n);
  }
  if (free.size) selected.push({kind:"bulbs",name:"Individual bulbs",bulbs:[...free]});
  return selected;
}

function resolve(group,key,choices,keep) {
  const targets = on(group,key), ids = targets.flatMap(t=>t.bulbs);
  const {device,native,hidden} = choices;
  if (!device || targets.some(t=>!countsMatch(t.counts,device.counts))) return {issue:"Controller or output layout changed."};
  if (ids.some(n=>hidden.has(n))) return {issue:"Remove hidden bulbs first."};
  const problem = effectIssue(device);
  if (problem) return {issue:problem};
  if (keep && group.animation && targets.every(t=>t.zone)) {
    if (targets.some(t=>!t.zone || !countsMatch(native[t.zone]?.bulbs,t.bulbs)))
      return {issue:"Native zone changed. Review its bulbs in Setup → Show Zones."};
    return {targets};
  }
  // One sequence across every selected bulb on this controller. Using two
  // smaller native zones would restart the animation at their boundary.
  const exact = choices.zones.filter(z=>sameMembers(z.bulbs,ids));
  const explicit = members(group,key,choices).find(s=>exact.includes(s));
  const zone = explicit ?? (exact.length===1 ? exact[0] : null);
  if (zone?.link.status==="Needs attention")
    return {issue:`Review ${zone.name} in Setup → Show Zones before using effects.`};
  const matches = Object.entries(native).filter(([,z])=>sameMembers(z.bulbs,ids));
  const id = zone?.link.key ?? (matches.length===1 ? matches[0][0] : null);
  if (!id) {
    if (matches.length) return {issue:"Several native zones match. Choose a linked Show Zone for the intended order."};
    return {issue:`No single native zone covers ${bulbRanges([...ids].sort((a,b)=>a-b))}. ${zone ?
      "Link "+zone.name+" to a matching zone in Gemstone." :
      "Create a matching zone in Setup → Show Zones and Gemstone, or use separate groups."}`};
  }
  return {targets:[{controller:key,counts:targets[0].counts,zone:id,bulbs:[...native[id].bulbs]}]};
}

// Collapse complete sections only at a commit boundary. This keeps all the
// checkboxes independently editable until Done, including a two-slope gable.
export function combineSections(group,data) {
  let sources=group.sources ?? [];
  for (const key of controllerKeys(group)) {
    const options=choicesFor(data,key);
    const items=members({...group,sources},key,options);
    if (items.length<2 || items.some(s=>s.kind!=="section")) continue;
    const ids=items.flatMap(s=>s.bulbs);
    const exact=options.zones.filter(z=>!z.app && sameMembers(z.bulbs,ids));
    if (exact.length!==1) continue;
    sources=sources.filter(s=>s.controller!==key);
    sources.push({controller:key,kind:"zone",name:exact[0].name,bulbs:ids});
  }
  return {...group,sources};
}

export function assessment(groups, index, data) {
  const group = groups[index];
  const rows = controllerKeys(group).map(key=>{
    const choices = choicesFor(data,key);
    const other = groups.reduce((n,g,i)=>n+(index!==i && g.animation ? on(g,key).length : 0),0);
    const {targets,issue} = resolve(group,key,choices,true);
    const total = other + (targets?.length ?? 0);
    return {key, choices, other, targets, total, members:members(group,key,choices),
      issue:issue || (total>4 ? `Needs ${total} animation slots. Only four are available.` : "")};
  });
  const issue = rows.find(r=>r.issue);
  return {rows, problem: !rows.length ? "Select bulbs under Zones & bulbs first." :
    issue ? `${issue.choices.device?.name ?? "Controller"} · ${issue.issue}` : ""};
}

function rezone(group,key,choices) {
  const {targets,issue} = resolve(group,key,choices,false);
  if (issue) throw Error(issue);
  return {...group,targets:group.targets.filter(t=>t.controller!==key).concat(targets)};
}

export function editMembers(groups,index,key,choice,data,remove=false,staging=false) {
  const {kind,name,bulbs:ids} = choice;
  const choices = choicesFor(data,key);
  const device = choices.device;
  if (!device?.counts?.length) throw Error("Refresh the controller layout first.");
  const requested = new Set(ids);
  const count = device.counts.reduce((a,b)=>a+b,0);
  if (requested.size !== ids.length) throw Error("Choose each bulb once.");
  for (const n of ids) {
    if (choices.hidden.has(n)) throw Error(`Bulb ${n} is hidden.`);
    if (!Number.isInteger(n) || n<1 || n>count) throw Error(`Bulb ${n} is unavailable.`);
  }
  const destination = groups[index];
  const current = members(destination,key,choices);
  const loose = new Set(current.find(s=>s.kind==="bulbs")?.bulbs);
  const locked = current.find(s=>s.kind!=="bulbs" && s.bulbs.some(n=>requested.has(n)));
  if (kind==="bulbs" && locked)
    throw Error(`Bulb ${locked.bulbs.find(n=>requested.has(n))} belongs to ${locked.kind==="zone"?"Show Zone":"Track Section"} “${locked.name}”.`);
  if (remove && !current.some(s=>s.kind===kind && sameMembers(s.bulbs,ids)))
    throw Error("Only the original selection can be cleared here.");

  const result=[], changes=[], empty=[], levels={};
  let selected;
  for (const [i,group] of groups.entries()) {
    const here = index===i;
    const local = on(group,key);
    if (!here && (remove || !local.some(t=>t.bulbs.some(n=>requested.has(n))))) {
      result.push(group);
      continue;
    }
    const sources = (group.sources ?? []).filter(s=>s.controller!==key);
    for (const source of members(group,key,choices)) {
      if (here && kind==="bulbs" && source.kind==="bulbs") continue;
      const taken = source.bulbs.filter(n=>requested.has(n));
      if (!taken.length) {
        if (source.kind!=="bulbs") sources.push({controller:key,kind:source.kind,name:source.name,bulbs:source.bulbs});
      } else if (!remove) {
        changes.push({index:i,source,taken,left:source.bulbs.filter(n=>!requested.has(n))});
      }
    }
    const targets=[];
    for (const part of group.targets) {
      if (!part.bulbs.length) continue;
      if (part.controller!==key) { targets.push(part); continue; }
      for (const [n,value] of Object.entries(part.bulb_levels ?? {}))
        if (requested.has(+n)) levels[n]=value;
      const left = part.bulbs.filter(n=>!requested.has(n) && !(here && kind==="bulbs" && loose.has(n)));
      if (left.length) targets.push(left.length===part.bulbs.length ? part : trimmed(part,left));
    }
    if (here) {
      selected=result.length;
      if (!remove && ids.length) {
        if (kind!=="bulbs") sources.push({controller:key,kind,name,bulbs:[...ids]});
        targets.push({controller:key,counts:device.counts,bulbs:[...ids]});
      }
      if (!targets.length) targets.push({controller:key,counts:device.counts,bulbs:[]});
    } else if (!targets.length) {
      empty.push(groupTitle(group,i));
      continue;
    }
    let next={...group,targets,sources};
    if (group.animation && on(next,key).length) {
      try { next=rezone(next,key,choices); }
      catch (err) {
        if (!here) throw Error(`${groupTitle(group,i)} · ${device.name} needs a matching native zone for bulbs ${bulbRanges(on(next,key).flatMap(t=>t.bulbs))}. Move the whole zone or switch that group to Static.`);
        if (!staging) throw Error(`${err.message} Switch to Static to edit individual bulbs.`);
        next.targets=next.targets.map(t=>t.controller===key ? {controller:key,counts:t.counts,bulbs:t.bulbs} : t);
      }
    }
    result.push(next);
  }
  if (destination.animation && !remove && Object.keys(levels).length)
    throw Error("These bulbs have individual brightness levels. Switch the destination to Static before moving them.");
  if (!destination.animation && !remove && ids.length && Object.keys(levels).length)
    result[selected].targets.at(-1).bulb_levels=levels;
  if (result.flatMap(g=>g.targets).length>128) throw Error("Selection limit reached.");
  const used = result.reduce((n,g)=>n+(g.animation ? on(g,key).length : 0),0);
  if (used>4 && !staging) throw Error(`${device.name} needs ${used} animated zones. Combine zones or use Static to stay within four.`);
  return {groups:result,selected,changes,empty};
}
