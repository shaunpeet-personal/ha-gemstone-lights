import assert from "node:assert/strict";
import { test } from "node:test";
import { draw, reflectedRun, track } from "../custom_components/gemstone_lights/geometry.js";

import { arrange, coverage, splitSection, validateRange } from "../custom_components/gemstone_lights/setup.js";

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
