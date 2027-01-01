import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changePalette, colourWord, compass, facing, fingerprint, editMembers, combineSections, choicesFor, members, assessment, turn,
} from "../custom_components/gemstone_lights/designer.js";
import { hasMotion, installation, lamp, sample } from "../custom_components/gemstone_lights/scene.js";
import { draw, pack, reflectedRun, rgb, track } from "../custom_components/gemstone_lights/geometry.js";

import {
  arrange, coverage, elevation, heightLimited, placeOnSide, profile, reshape, retarget,
  setLow, setSlope, sideOffsets, splitSection, validateRange,
} from "../custom_components/gemstone_lights/setup.js";

const up = Object.freeze({
  start: 1, end: 6, skip: [], x: 0, y: 0, direction: 2, height: 2, finish: 5, peak: 0,
});
const down = Object.freeze({ ...up, start: 7, end: 12, x: 4.8, height: 5, finish: 2 });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9,
  `Expected ${expected}, got ${actual}`);

test("existing uphill and downhill runs meet half a spacing past the last bulb", () => {
  // Given two saved slopes of five intervals each, with no horizontal stride.
  const saved = structuredClone([up, down]);
  // When a map is opened, including a mirror saved with the old default stride.
  const first = track(up), second = track(down);
  // Then each slope rises three and spans four. The top bulbs stay distinct.
  near(first.at(-1).x, 4);
  near(second[0].x - first.at(-1).x, 0.8);
  near(second.at(-1).x, 8.8);
  assert.deepEqual(track({ ...down, stride: 1 }), second);
  assert.deepEqual([up, down], saved);
});

test("a reversed mirror preserves the slope, diagonal heading and skipped wiring", () => {
  // Given a diagonal source and a destination with six visible bulbs.
  const source = { ...up, direction: 1 };
  const target = { start: 13, end: 7, skip: [9] };
  // When the destination is wired from the opposite end.
  const copy = track({ ...target, ...reflectedRun(source, target, "x", 5, true) });
  // Then the reflection is exact at every bulb and uses the target addresses.
  assert.deepEqual(copy.map((p) => p.n), [13, 12, 11, 10, 8, 7]);
  track(source).reverse().forEach((p, i) => {
    near(copy[i].x, 10 - p.x);
    near(copy[i].y, p.y);
    near(copy[i].height, p.height);
  });
});

test("a centre rise projects both halves independently, including between bulbs", () => {
  // Given a gable rising four over five intervals and falling three over five.
  const gable = { ...up, end: 11, finish: 3, peak: 3.5 };
  // When the ridge sits on a bulb or midway between two bulbs.
  const odd = track(gable);
  const even = track({ ...gable, end: 10, finish: 2.9, peak: 3.15 });
  // Then the peak is at (3, 6) and the middle interval uses both projections.
  near(odd[5].x, 3);
  near(odd[5].height, 6);
  near(odd.at(-1).x, 7);
  near(even[5].x - even[4].x, 0.7);
  near(even.at(-1).x, 6.3);
  assert.equal(even.length, 10);
});

test("level, vertical, single-bulb and measured layouts stay usable", () => {
  // Given a height outside the physical range, as can happen during editing.
  const steep = { ...up, finish: 20 };
  // When those layouts are projected onto the plan.
  const width = (run) => track(run).at(-1).x;
  // Then explicit strides win and an impossible slope keeps its old plan width.
  near(width({ ...up, finish: 2 }), 5);
  near(width({ ...up, finish: 7 }), 0);
  near(width({ ...up, stride: 0.5 }), 2.5);
  near(width({ ...up, stride: 0 }), 0);
  near(width(steep), 5);
  near(width({ ...up, finish: 2, peak: 2.5 }), 5);
  assert.deepEqual(track({ ...up, end: 1 }), [{ n: 1, x: 0, y: 0, height: 2 }]);
});

// Record only visible canvas operations, without depending on a browser or a GPU.
function drawing(runs, plan) {
  const lines = [], dots = [], labels = [];
  let path;
  const ctx = {
    clearRect() {}, beginPath() { path = []; }, lineTo(x, y) { path.push([x, y]); },
    stroke() { lines.push(path); }, arc(x, y) { dots.push([x, y]); }, fill() {},
    fillText(n) { labels.push(n); },
  };
  draw({ width: 500, height: 300, getContext: () => ctx }, runs, 27, plan, 0);
  return { lines, dots, labels };
}

test("Plan and 3D connect only matching ridges without inventing a bulb", () => {
  // Given split slopes and one continuous gable with its tip between bulbs.
  const gable = { ...up, finish: 2, peak: 1.5 };
  for (const plan of [true, false]) {
    // When the panel draws the stored runs, allowing for rounded start coordinates.
    const split = drawing([up, { ...down, x: 4.8001 }], plan);
    const single = drawing([gable], plan);
    // Then strokes meet, while labels and lamp counts still refer to actual bulbs.
    assert.deepEqual(split.lines[0].at(-1), split.lines[1][0]);
    assert.equal(split.dots.length, 12);
    assert.deepEqual(split.labels, [1, 6]);
    assert.equal(single.lines[0].length, 7);
    assert.equal(single.dots.length, 6);
    for (const separate of [{ ...down, controller: "other" }, { ...down, x: 6 }]) {
      const { lines } = drawing([up, separate], plan);
      assert.deepEqual(lines.map((line) => line.length), [6, 6]);
    }
  }
});

test("four-sided placement reflows only automatic visible sections", () => {
  // Given a measured section, four equal walls and a hidden cable.
  const runs = ["Front", "Right", "Rear", "Left"].map((side, i) => ({
    ...up, start: 7 + i * 6, end: 12 + i * 6, finish: 2, side, automatic: true,
  }));
  const hidden = { ...runs[0], start: 31, end: 33, hidden: true };
  const layout = { counts: [33], runs: [up, hidden, ...runs] };
  // When the wall positions are estimated from the viewpoint facing the front.
  arrange(layout.runs);
  // Then all labels are accounted for and the measured section is untouched.
  assert.deepEqual(runs.map((r) => [r.x, r.y, r.direction]), [[0,0,2],[6,0,0],[6,6,6],[0,6,4]]);
  assert.deepEqual(coverage(layout), { used: 33, free: [] });
  assert.deepEqual(track(hidden), []);
  assert.throws(() => validateRange({ start: 31, end: 31, skip: [] }, layout), /assigned/);
});

test("a split preserves reversed wiring, exclusions and measured slope endpoints", () => {
  // Given a descending wire order with a gap.
  const run = { ...up, start: 8, end: 1, skip: [6], name: "Edge", side: "Rear" };
  // When split into two sections.
  const [a, b] = splitSection(run, 4);
  // Then the split neither frees the excluded label nor moves the new starting bulb.
  assert.deepEqual([a.end, a.skip, b.start, b.end, b.skip], [5,[6],4,1,[]]);
  near(track(b)[0].x, track(run)[3].x);
  near(track(b)[0].height, track(run)[3].height);
  assert.throws(() => splitSection(run, 6), /adjacent/);
  assert.throws(() => validateRange(run, { counts: [4, 4], runs: [] }), /same output/);
});

test("elevation faces each side consistently across reversed, angled and unassigned runs", () => {
  // Given two visible sections on a wall and other wiring that should stay out of view.
  for (const [side, angle] of [["Front", 0], ["Right", -90], ["Rear", -180], ["Left", -270]]) {
    const first = { ...up, side, direction: 6 };
    const second = { ...down, side, direction: 1.5 };
    const runs = [up, first, { ...down, side, hidden: true }, second];
    // When switching the selection on that wall.
    const a = elevation(runs, 1), b = elevation(runs, 3);
    // Then the camera and wall remain fixed. A legacy run stays independent.
    assert.deepEqual(a.wall, [first, second]);
    assert.deepEqual(b.wall, a.wall);
    near(a.angle, angle);
    near(b.angle, angle);
    assert.deepEqual([a.index, b.index], [0, 1]);
    assert.deepEqual(elevation(runs, 0), { wall: [up], angle: 0, index: 0 });
  }
});

test("side offsets use clockwise corners and stay stable when a slope changes", () => {
  // Given a rectangular footprint with one section on each side.
  const runs = ["Front", "Right", "Rear", "Left"].map((side, i) => ({
    ...up, side, direction: [2, 0, 6, 4][i], finish: 2,
  }));
  const offsets = { along: 2, inset: 1 };
  // When moving inward from each side and shortening a roof in plan.
  for (const run of runs) placeOnSide(runs, run, offsets);
  assert.deepEqual(runs.map((r) => [r.x, r.y]), [[2,1],[5,2],[4,5],[1,4]]);
  const rear = runs[2];
  const narrow = runs.slice(1);
  reshape(narrow, rear, () => setSlope(rear, "Downhill", 30));
  // Then the offset stays relative to the rear corner as the footprint shrinks.
  near(sideOffsets(narrow, rear).along, 2);
  near(sideOffsets(narrow, rear).inset, 1);
  near(rear.x, 5 * Math.cos(Math.PI / 6) - 1);
  near(rear.height, 4.5);
  near(rear.finish, 2);
});

test("the lowest bulb and pitch follow visible intervals in wiring order", () => {
  // Given a reversed asymmetric gable with an exclusion and a measured stride.
  const run = { ...down, start: 12, end: 7, skip: [9], peak: 0.4, stride: 0.63 };
  const original = track(run);
  // When only the base height is changed, the old measured profile translates intact.
  setLow(run, 4);
  assert.deepEqual(track(run), original.map((p) => ({ ...p, height: p.height + 2 })));
  // Then an explicit new pitch uses four visible spacings and the correct lower end.
  for (const [shape, expected] of [
    ["Downhill", [6, 4, 0]], ["Uphill", [4, 6, 0]], ["Gable", [4, 4, 1]], ["Level", [4, 4, 0]],
  ]) {
    setSlope(run, shape, shape === "Level" ? 0 : 30);
    assert.equal(profile(run).shape, shape);
    near(profile(run).angle, shape === "Level" ? 0 : 30);
    [run.height, run.finish, run.peak].forEach((value, i) => near(value, expected[i]));
    assert.equal(run.stride, undefined);
  }
  assert.throws(() => setSlope(run, "Gable", 90), /90°/);
  assert.equal(profile({ ...run, peak: 9 }).angle, null);
  assert.deepEqual(profile({ ...up, end: 1 }), { low: 2, angle: 0, shape: "Level" });
});

test("joined sections retain their position when an edited anchor disappears", () => {
  // Given a non-adjacent anchor and a return with matching height.
  const anchor = { ...up };
  const other = { ...up, start: 13, end: 18, y: 6 };
  const follower = { ...down, direction: 0, height: 1, finish: 1, join: { end: 6, height: true } };
  const runs = [anchor, other, follower];
  arrange(runs);
  const { lines, dots } = drawing(runs, true);
  assert.deepEqual(lines[0].at(-1), lines[2][0]);
  assert.equal(dots.length, 18);
  // When the source is shortened and then hidden.
  anchor.end = 5;
  retarget(runs, 6, anchor);
  arrange(runs);
  assert.equal(follower.join.end, 5);
  const before = track(follower);
  anchor.hidden = true;
  retarget(runs, 5, anchor);
  arrange(runs);
  // Then no stale reference remains and the return stays where the user left it.
  assert.equal(follower.join, undefined);
  assert.deepEqual(track(follower), before);
});

test("connected single bulbs stay distinct and a join cannot sink below ground", () => {
  // Given a single bulb at ground level and a connected single bulb.
  const anchor = { ...up, end: 1, height: 0, finish: 0 };
  const next = { ...anchor, start: 2, end: 2, join: { end: 1, height: true } };
  const runs = [anchor, next];
  arrange(runs);
  near(next.x, 1);
  assert.equal(heightLimited(runs, next), false);
  // When the second section becomes a downhill run.
  next.end = 8;
  setSlope(next, "Downhill", 30);
  arrange(runs);
  // Then the lower bulb stays at ground level until there is enough clearance.
  assert.equal(next.finish, 0);
  assert.equal(heightLimited(runs, next), true);
  setLow(anchor, 4);
  arrange(runs);
  assert.equal(heightLimited(runs, next), false);
  near(next.finish, 0.75);
});

test("bright RGBW mixes retain their tint without changing controller channels", () => {
  // Given white added to warm RGB channels that would otherwise all clip.
  const warm = pack("#ffcc99", 255);
  // When shown at full and half brightness, the same channel ratios survive.
  assert.equal(rgb(warm), "#ffe6cc");
  assert.equal(rgb(warm, .5), "#807366");
  // Then the original packed colour, dedicated white and off remain exact.
  assert.equal(warm, 0xff99ccff);
  assert.equal(rgb(pack("#000000", 128)), "#808080");
  assert.equal(rgb(warm, 0), "#000000");
});

test("relative placement preserves shared origins, converts distances and leaves maps unchanged", () => {
  // Given adjacent controllers in one building and a narrower outbuilding with metric spacing.
  const line = { ...up, finish: 2 };
  const data = { controllers:{a:{counts:[6]}, b:{counts:[6]}, c:{counts:[6]}},
    maps:{a:{counts:[6], runs:[line]}, b:{counts:[6], runs:[{...line,x:6}]},
      c:{counts:[6], runs:[line], measure:{spacing:30.48,unit:"m"}}} };
  const initial = structuredClone(data.maps);
  assert.equal(installation(data)[12].x, 0);
  // When the buildings align on their right edges with a measured gap.
  const base = {id:"main", controllers:["a","b"],unit:"ft", spacing:12, rotation:0,ground:0,offset:0};
  data.buildings = [base, {...base,id:"annex",controllers:["c"],relative:"main",side:"Rear",align:"end",gap:8}];
  const points = installation(data);
  // Then the second building moves as a unit and local addresses stay independent.
  near(points[6].x, 6);
  near(points[12].x, 6);
  near(points.at(-1).x, 11);
  near(points.at(-1).y, 8);
  assert.deepEqual(data.maps, initial);
});

test("screen samples preserve native controls, direction and zero levels", () => {
  // Given a directional launch with a custom rocket colour.
  const group = {animation:"fireworks",colors:[255],level:255,bulbs:[1,2,3,4,5],speed:100,
    effect_settings:{count:1, travel:80, rocket_color:65280}};
  // When the launch is reversed the light starts at the opposite end.
  assert.equal(sample(group,0,0), 65280);
  assert.equal(sample({...group,reverse:true},4,0),65280);
  assert.notEqual(sample(group,0,0),sample(group,0,.5));
  // Then a disabled tremor stays constant and off remains black.
  const steady = {...group,animation:"tremor",effect_settings:{intensity:0}};
  assert.equal(sample(steady,0,0),sample(steady,0,1));
  assert.equal(lamp(group,0,0,.5),"#000000");
  assert.equal(lamp({...group,bulb_levels:{1:0}},0,255,0),"#000000");
  assert.notEqual(lamp({...group,animation:"glitter"},1,255,0),lamp({...group,animation:"glitter"},1,255,.3));
});

test("custom bulb settings change the screen pattern while speed stays illustrative", () => {
  // Given a short zone with a two-colour palette and black background.
  const group = { bulbs:[1,2,3,4,5,6], colors:[255,65280] };
  const frame = (animation, effect_settings, speed = 128) =>
    group.bulbs.map((_, i) => sample({ ...group, animation, effect_settings, speed }, i, 0));
  // When a two-bulb segment alternates with a one-bulb gap.
  const pair = { on_length:2, off_length:1 };
  assert.deepEqual(frame("accent", pair), [255,255,0,65280,65280,0]);
  assert.deepEqual(frame("isofade", pair), [255,255,0,255,255,0]);
  assert.deepEqual(frame("smooth", { color_length:2, spacing:1 }), [255,255,0,65280,65280,0]);
  assert.deepEqual(frame("accent", { ...pair, off_length:0 }), [255,255,65280,65280,255,255]);
  // Then Glitter can go completely dark, and both pyramid widths are independent.
  assert.deepEqual(frame("glitter", { active_pct:0, reverse_fade:0 }), [0,0,0,0,0,0]);
  assert.notDeepEqual(frame("glitter", { active_pct:60, reverse_fade:1 }),
    frame("glitter", { active_pct:60, reverse_fade:0 }));
  const pyramid = { pyramid_length:4, color_length:2 };
  const baseline = frame("pyramid_chase", pyramid, 0);
  assert.deepEqual(frame("pyramid_chase", pyramid, 255), baseline);
  assert.notDeepEqual(frame("pyramid_chase", { ...pyramid, color_length:1 }), baseline);
  assert.notDeepEqual(frame("pyramid_chase", { ...pyramid, pyramid_length:2 }), baseline);
});

test("all 29 native previews have distinct, repeatable signatures in zone order", () => {
  // Given the gallery plus Accent and Spectrum, with the same RGBW palette and background.
  const effects = [
    "accent", "around", "chase", "eyeball", "fade", "fireworks", "flicker", "flow", "ghost",
    "glitch", "glitter", "gradient", "gradient_wave", "isofade", "marquee", "motionless",
    "multipulse", "pacman", "pulse", "pyramid_chase", "smooth", "spectrum", "spotlight",
    "stack", "starry", "stretch", "sway", "tremor", "wave",
  ];
  const bulbs = Array.from({length:31}, (_, i) => 31 - i);
  const frames = g => [0, .19, .86, 1.65, 3.12, 7.45].map(t => bulbs.map((_, i) => sample(g, i, t)));
  const signatures = new Map();
  for (const animation of effects) {
    const group = {animation, bulbs, colors:[255, 65280, 0xff000000, 0], background:52, speed:128};
    // When seeking to the same timestamps in either direction.
    const forward = frames(group);
    const reverse = frames({...group, reverse:true});
    assert.deepEqual(forward, frames(group), animation);
    assert.deepEqual(forward, reverse.map(row => row.reverse()), animation);
    assert.ok(forward.flat().every(word => Number.isInteger(word) && word >= 0 && word <= 0xffffffff));
    // Then motion remains distinct at one screen pace, even at either hardware speed limit.
    const fixed = ["motionless","accent"].includes(animation);
    assert.equal(hasMotion(group), !fixed);
    assert.equal(new Set(forward.map(row => row.join())).size === 1, fixed, animation);
    for (const speed of [0, 255]) assert.deepEqual(forward, frames({...group, speed}), animation);
    const key = JSON.stringify(forward);
    assert.ok(!signatures.has(key), `${animation} duplicates ${signatures.get(key)}`);
    signatures.set(key, animation);
  }
});

test("moving bands, fixed palettes and whole-zone fades respect palette slots and gaps", () => {
  // Given a stripe with a doubled red slot, a dark gap and a green slot.
  const colors = [255,255,0,65280];
  const frame = (animation, seconds, length = 16, palette = colors) => {
    const bulbs = Array.from({length}, (_, i) => i + 1);
    return bulbs.map((_, i) => sample({animation, bulbs, colors:palette, speed:128}, i, seconds));
  };
  // When the leading edge moves one position, Chase preserves the original spacing.
  assert.deepEqual(frame("chase", 0, 4), colors);
  assert.deepEqual(frame("chase", .4, 4), [65280,255,255,0]);
  assert.deepEqual(frame("motionless", 4, 4), colors);
  assert.deepEqual(frame("accent", 4, 7), [255,0,0,255,0,0,0]);
  // Then repeats keep their pace while a full sweep takes longer on a longer run.
  assert.deepEqual(frame("marquee", .36, 4), frame("marquee", .36).slice(0, 4));
  assert.deepEqual(frame("around", 1, 5, [255,65280]), [255,255,255,65280,65280]);
  assert.equal(frame("around", 1, 20, [255,65280]).filter(c => c === 255).length, 3);
  assert.equal(new Set(frame("fade", 2)).size, 1);
  assert.ok(new Set(frame("smooth", 2)).size > 1);
  assert.equal(new Set(frame("pulse", .63)).size, 1);
  assert.equal(new Set(frame("multipulse", .63)).size, 3);
  assert.ok(frame("spectrum", 1, 24, [255,65280]).every(c => c <= 0xffff));
  assert.deepEqual(frame("gradient", .77, 8, [255]), Array(8).fill(255));
});

test("front direction preserves custom angles and round trips the compass", () => {
  // Given the compass choices and a previous custom placement.
  const existing = 17;
  // When converting from a face to a rotation and back.
  for (const name of compass) assert.equal(facing(turn(name)),name);
  // Then legacy orientations keep their meaning.
  assert.equal(facing(0),"South");
  assert.equal(facing(90),"West");
  assert.equal(facing(-270),"West");
  assert.equal(facing(existing),"Custom");
});

test("an animated transfer preserves native order and rejects unmatched remainders atomically", () => {
  // Given one animated selection and an empty static group.
  const part = {controller:"a", counts:[10], bulbs:[1,2,3,4], zone:"all"};
  const outline = {name:"Outline", targets:[part], animation:"wave"};
  const next = {name:"Centre", targets:[{controller:"a",counts:[10],bulbs:[]}]};
  const groups = [outline, next];
  const before = structuredClone(groups);
  const native = {all:{name:"All",bulbs:part.bulbs}};
  const data = {controllers:{a:{counts:[10],name:"First",firmware:"1.1.5",native}}, maps:{}};
  const move = bulbs => editMembers(groups,1,"a",{kind:"bulbs",name:"Individual bulbs",bulbs},data);
  // When a partial move lacks an exact native remainder, it is blocked.
  assert.throws(()=>move([1,2]),/Outline .*matching native zone.*3–4/);
  native.end = {name:"End",bulbs:[4,3]};
  // Then a matching zone makes the move possible without changing the source document.
  const update = move([1,2]);
  assert.deepEqual(update.groups[0].targets,[{...part,zone:"end",bulbs:[4,3]}]);
  assert.equal(update.selected,1);
  const all = move([1,2,3,4]);
  assert.deepEqual(all.empty,["Outline (Group 1)"]);
  assert.equal(all.selected,0);
  assert.deepEqual(groups,before);
});

test("RGBW levels survive palette reordering and preview without changing original channels", () => {
  // Given a dimmed mixed colour beside a zero-brightness entry.
  const group = {colors:[0xff0080ff,255],color_levels:[128,0],level:255,bulbs:[1,2]};
  // When the palette is reordered.
  changePalette(group,"move",0,1);
  // Then the preview uses the matching level, including the white channel.
  assert.deepEqual(group.color_levels,[0,128]);
  assert.equal(colourWord(group.colors[1],128),0x80004080);
  assert.equal(sample(group,0,0),0);
  assert.equal(sample(group,1,0),0x80004080);
  assert.equal(group.colors[1],0xff0080ff);
  assert.notEqual(fingerprint({properties:{favourite:false}}),fingerprint({properties:{}}));
});

function gable() {
  const runs = [
    {name:"Up", start:1,end:3,skip:[]},
    {name:"Down", start:4,end:6,skip:[]},
    {name:"Gap", start:7,end:7,hidden:true},
  ];
  const native = {left:{name:"High",bulbs:[1,2,3]},right:{name:"Low",bulbs:[4,5,6]}};
  return {
    maps:{a:{counts:[12],runs,show_zones:[
      {name:"Both",bulbs:[1,2,3,4,5,6]}, {name:"Middle",bulbs:[2,3,4,5]}
    ]}},
    controllers:{a:{name:"First",counts:[12],firmware:"1.1.5",native}},
  };
}

test("Replace retains both partial sections, levels and the original document", () => {
  // Given two track sections and a new zone across their join.
  const data=gable(), options=choicesFor(data,"a");
  const original={name:"Sample",sources:options.sections.map(({name,kind,bulbs})=>({controller:"a",kind,name,bulbs})),
    targets:[{controller:"a",counts:[12],bulbs:[1,2,3,4,5,6],bulb_levels:{1:0,2:90,5:85,6:45}}]};
  const before=structuredClone(original);
  const middle=options.zones.find(z=>z.name==="Middle");
  // When the zone replaces two partial selections.
  const plan=editMembers([original],0,"a",middle,data);
  const [next]=plan.groups;
  // Then every bulb keeps its level. Only the remainders are individually editable.
  assert.deepEqual(plan.changes.map(c=>c.left),[[1],[6]]);
  assert.deepEqual(members(next,"a",options).map(s=>[s.kind,s.bulbs]),[["zone",[2,3,4,5]],["bulbs",[1,6]]]);
  assert.deepEqual(next.targets.map(t=>t.bulb_levels),[{1:0,6:45},{2:90,5:85}]);
  assert.throws(()=>editMembers(plan.groups,0,"a",{kind:"bulbs",bulbs:[1,3]},data),/Show Zone.*Middle/);
  assert.throws(()=>editMembers(plan.groups,0,"a",{kind:"bulbs",bulbs:[7]},data),/hidden/);
  assert.deepEqual(original,before);
});

test("two slopes use a single native sequence or explain why the effect is unavailable", () => {
  // Given adjacent slopes, each with a separate native zone.
  const data=gable(), options=choicesFor(data,"a");
  let groups=[{name:"Roof",targets:[]}];
  for (const section of options.sections) groups=editMembers(groups,0,"a",section,data).groups;
  // When Done recognises their combined Show Zone.
  const group=combineSections(groups[0],data);
  assert.deepEqual(group.sources.map(s=>s.name),["Both"]);
  assert.equal(group.targets.length,2);
  assert.match(assessment([group],0,data).problem,/No single native zone/);
  // Then the two smaller zones never stand in for one sequence, even with spare slots.
  const native=data.controllers.a.native;
  native.combined={name:"Whole",bulbs:[6,5,4,3,2,1]};
  const others=Array.from({length:4},(_,i)=>({animation:"wave",targets:[{controller:"a",bulbs:[8+i]}]}));
  const report=assessment([group,...others.slice(1)],0,data);
  assert.equal(report.problem,"");
  assert.equal(report.rows[0].total,4);
  assert.deepEqual(report.rows[0].targets,[{controller:"a",counts:[12],zone:"combined",bulbs:[6,5,4,3,2,1]}]);
  assert.match(assessment([group,...others],0,data).problem,/Needs 5/);
  native.alias={name:"Other order",bulbs:[1,2,3,4,5,6]};
  assert.match(assessment([group],0,data).problem,/Review Both/);
  data.maps.a.show_zones[0].zone="combined";
  assert.equal(assessment([group],0,data).rows[0].targets[0].zone,"combined");
});

test("map changes never retarget saved addresses or guess between duplicate zones", () => {
  // Given a named selection referencing an older map.
  const data=gable(), group={name:"Static",targets:[{controller:"a",counts:[12],bulbs:[4,3,2,1]}],
    sources:[{kind:"zone",controller:"a",name:"Middle",bulbs:[4,3,2,1]}]};
  // When the same name refers to different addresses.
  const items=members(group,"a",choicesFor(data,"a"));
  // Then the old order remains available as individual bulbs, even after a partial match.
  assert.deepEqual(items.map(s=>[s.kind,s.bulbs]),[["bulbs",[4,3,2,1]]]);
  data.maps.a.show_zones.push({name:"One",bulbs:[1,2,3,4]},{name:"Two",bulbs:[1,2,3,4]});
  assert.deepEqual(members(group,"a",choicesFor(data,"a")),items);
});
