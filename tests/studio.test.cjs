// Optional browser smoke test. The panel has no build or runtime dependencies.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");

test("Shows handles small screens, an outage, renamed lights and reconnects", async (t) => {
  // Given a standalone copy of the bundled panel and synthetic HA data.
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--disable-logging"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 760 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installPanel(page);
  await page.evaluate(() => {
    const panel = document.createElement("gemstone-roofline-studio");
    window.testPanel = panel;
    window.calls = [];
    window.data = [];
    window.ha = {
      connection: {},
      entities: {},
      states: {},
      connected: true,
      async callWS(request) {
        window.calls.push(request);
        if (!window.data) throw new Error("offline");
        return {
          controllers: { ...window.data },
          shows: {},
          maps: {},
          drafts: {},
          schedules: {},
          revision: 0,
        };
      },
    };
    panel.hass = window.ha;
    document.body.style.margin = "0";
    document.body.append(panel);
  });
  await page.getByRole("heading", { name: "Shows", exact: true }).waitFor();
  await page.getByText(/No controllers found/).waitFor();

  // When HA reconnects with multiple controllers, including a long untrusted name.
  await page.evaluate(() => {
    window.data = [
      { entity_id: "light.primary", name: "Main", available: true, zones: 0 },
      { entity_id: "light.secondary", name: "<img src=x>" + "A".repeat(36), available: false, zones: 2 },
    ];
    window.testPanel.hass = window.ha = { ...window.ha, connection: {} };
  });
  await page.getByText("No zones configured").waitFor();
  assert.equal(await page.locator("img").count(), 0);
  assert.equal(await page.getByText("Unavailable").count(), 1);
  assert.equal(await page.getByText(/<img src=x>/).count(), 1);
  await page.evaluate(() => {
    window.testPanel.hass = window.ha = {
      ...window.ha,
      states: { "light.secondary": { state: "unavailable", attributes: { friendly_name: "Annex" } } },
    };
  });
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({ width, height: 780 });
    assert.equal(
      await page.evaluate(() => {
        const host = window.testPanel;
        return (
          host.scrollWidth <= host.clientWidth &&
          host.shadowRoot.querySelector("section").getBoundingClientRect().right <= innerWidth
        );
      }),
      true,
    );
    if (process.env.STUDIO_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.STUDIO_SCREENSHOTS, width + ".png") });
    }
  }

  // Then ordinary state changes update names and availability without a new request.
  await page.evaluate(() => {
    window.testPanel.hass = window.ha = {
      ...window.ha,
      states: { "light.primary": { state: "unavailable", attributes: { friendly_name: "Renamed" } } },
    };
    window.data = null;
  });
  await page.getByText("Renamed").waitFor();
  assert.equal(await page.getByText("Unavailable").count(), 2);
  assert.equal(await page.evaluate(() => window.calls.length), 2);
  const refresh = page.getByRole("button", { name: "Refresh" });
  await refresh.click();
  await page.getByText(/Couldn’t load controllers/).waitFor();
  await page.evaluate(() => {
    window.data = [];
  });
  await refresh.click();
  await page.getByText(/No controllers found/).waitFor();
  assert.deepEqual(
    await page.evaluate(() => window.calls),
    Array(4).fill({ type: "gemstone_lights/studio/workspace", op: "load" }),
  );
  assert.deepEqual(errors, []);
});

async function installPanel(page) {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://studio.invalid") return route.abort();
    if (url.pathname === "/")
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    if (!["/studio.js", "/editor.js", "/geometry.js"].includes(url.pathname)) return route.abort();
    return route.fulfill({
      path: path.join(__dirname, "../custom_components/gemstone_lights", url.pathname),
      contentType: "application/javascript",
    });
  });
  await page.goto("https://studio.invalid/");
  await page.addScriptTag({ url: "/studio.js", type: "module" });
}

test("map from zero zones, preview, draft, share and build a rotation", async (t) => {
  // Given two simulated controllers and no saved items.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(4500);
  await installPanel(page);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.evaluate(() => {
    const panel = document.createElement("gemstone-roofline-studio");
    document.body.style.margin = "0";
    document.body.append(panel);
    const base = { counts: [18], firmware: "1.1.5", available: true };
    window.data = {
      shows: {},
      drafts: {},
      maps: {},
      schedules: {},
      revision: 0,
      effects: ["wave", "chase"],
      controllers: {
        ["a".repeat(32)]: { ...base, name: "Primary", native: {}, zones: 0 },
        ["b".repeat(32)]: {
          ...base,
          name: "Secondary",
          native: { zone: { name: "Edge", bulbs: [1, 2, 3] } },
          zones: 1,
        },
      },
    };
    window.ops = [];
    panel.hass = {
      states: {},
      connected: true,
      async callWS(msg) {
        const { op, key, section, value } = structuredClone(msg);
        window.ops.push(op);
        if (op === "save") {
          window.data[section][key] = value;
          window.data.revision++;
          if (section === "schedules")
            window.data.selection = { current: key, eligible: [key], candidates: [key] };
        } else if (op === "play" || op === "play_current") {
          if (msg.revision !== window.data.revision || !window.data[section][key])
            throw Error("Wrong library revision or ID");
          const item = window.data[section][key];
          window.data.session = {
            kind: section === "shows" ? "show" : "schedule",
            key,
            name: item.name,
            show_name: item.shows ? window.data.shows[item.shows[0]].name : item.name,
            token: "d".repeat(32),
            mine: true,
          };
        } else if (op === "preview" || op === "identify") {
          window.data.session = {
            kind: op,
            token: "c".repeat(32),
            mine: true,
            due: Date.now() / 1000 + 90,
          };
        } else if (op === "stop") window.data.session = null;
        return structuredClone(window.data);
      },
    };
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value);
  const check = async (name) => {
    assert.equal(
      await page.evaluate(() => {
        const host = document.querySelector("gemstone-roofline-studio");
        return host.scrollWidth <= host.clientWidth;
      }),
      true,
    );
    if (process.env.STUDIO_SCREENSHOTS) {
      await page.screenshot({
        path: path.join(process.env.STUDIO_SCREENSHOTS, name + ".png"),
        fullPage: true,
      });
    }
  };
  // When the user walks a gable and reuses it in a multi-controller show.
  await click("Mapping");
  await click("+ Add run");
  await fill("Last bulb", "15");
  await fill("Run name", "Gable");
  await fill("Skip bulbs (optional)", "3, 6");
  await click("Identify endpoints");
  await click("Stop");
  await click("Next · Plan");
  await page.getByRole("combobox", { name: "Direction" }).selectOption({ label: "West" });
  await click("Next · Heights");
  await fill("Centre rise", "6");
  await click("Next · 3D");
  await click("Save map");
  await page.getByText("Map saved.").waitFor();
  await check("map");
  await click("New show");
  await fill("Show name", "Sample");
  await click("Gable");
  await click("+ Group");
  await page.getByRole("combobox", { name: "Controller" }).selectOption({ label: "Secondary" });
  await click("Animated");
  await click("Save draft");
  await page.getByText("Private draft saved.").waitFor();
  await check("designer");
  await click("Apply & restart");
  await page.getByText(/Preview ending/).waitFor();
  await click("Extend");
  await click("Stop");
  await click("Share show");
  await page.getByText("Shared show saved.").waitFor();
  await click("Play");
  await page.getByText("Playing · Sample").waitFor();
  await page.locator(".tile[data-playing]").getByRole("button", { name: "Stop" }).click();
  await page.locator(".tile").last().getByRole("button", { name: "Open" }).click();
  await fill("Show name", "Alternate");
  await click("Share show");
  await page.getByRole("heading", { name: "Alternate" }).waitFor();
  await click("Schedules");
  await click("New schedule");
  assert.equal(await page.getByLabel("Playback order").inputValue(), "random");
  await fill("Schedule name", "Evening");
  await click("+ Sample");
  await click("+ Alternate");
  assert.equal(await page.getByRole("button", { name: "+ Sample" }).count(), 0);
  await page.getByLabel("Playback order").selectOption("ordered");
  await click("Move down");
  await click("+ Sample");
  await page.getByRole("button", { name: "Remove", exact: true }).last().click();
  await fill("Minutes per show", "7");
  await click("Save schedule");
  await page.getByText("Schedule saved.").waitFor();
  await check("rotation");
  await click("Play");
  await page.getByText("Evening · Alternate").waitFor();
  await page.locator("#session").getByRole("button", { name: "Stop" }).click();
  await click("Shows");
  await click("Play current");
  await page.getByText("Evening · Alternate").waitFor();
  await click("Stop");
  // Then identities, geometry, membership and the explicit playback commands survive.
  const { data, ops } = await page.evaluate(() => ({ data: window.data, ops: window.ops }));
  assert.equal(Object.values(data.maps)[0].runs[0].direction, 6);
  const [saved] = Object.values(data.shows);
  assert.deepEqual(saved.groups[0].bulbs, [1, 2, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(saved.groups[1].zone, "zone");
  assert.deepEqual(Object.values(data.drafts)[0], saved);
  assert.deepEqual(Object.values(data.schedules)[0].shows, Object.keys(data.shows).reverse());
  assert.equal(Object.values(data.schedules)[0].order, "ordered");
  assert.equal(Object.values(data.schedules)[0].minutes, 7);
  assert.deepEqual(ops, [
    "load",
    "identify",
    "stop",
    "save",
    "save",
    "preview",
    "extend",
    "stop",
    "save",
    "play",
    "stop",
    "save",
    "save",
    "play",
    "stop",
    "play_current",
    "stop",
  ]);
  assert.deepEqual(errors, []);
});

test("mirrored placement and spaced accents keep real bulb addresses", async (t) => {
  // Given two equal visible runs, one reversed with a skipped bulb.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  page.setDefaultTimeout(4500);
  await installPanel(page);
  await page.evaluate(() => {
    const panel = document.createElement("gemstone-roofline-studio");
    document.body.append(panel);
    const key = "a".repeat(32);
    const run = { direction: 2, height: 1, finish: 4, peak: 3, x: 1, y: 0, skip: [] };
    const layout = { counts: [13], runs: [
      { ...run, name: "First", start: 1, end: 6 },
      { ...run, name: "Second", start: 13, end: 7, skip: [11] },
    ] };
    window.ops = [];
    window.library = {
      controllers: { [key]: { name: "Unit", counts: [13], native: {}, zones: 0, available: true } },
      maps: { [key]: layout }, shows: {}, schedules: {}, drafts: {}, revision: 0,
    };
    panel.hass = { states: {}, async callWS({ op, section, key, value }) {
      window.ops.push(op);
      if (op === "save") window.library[section][key] = value;
      return structuredClone(window.library);
    } };
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  // When the second run is mirrored across X = 7 and wired in reverse.
  await click("Mapping");
  await click("Second");
  await click("Next · Plan");
  await page.getByText("Mirror another run").click();
  await page.getByLabel("Centre line").fill("7");
  await page.getByLabel("Wired in reverse").check();
  await click("Mirror placement");
  await click("Save map");
  await page.getByText("Map saved.").waitFor();
  const run = await page.evaluate(() => Object.values(window.library.maps)[0].runs[1]);
  assert.deepEqual([run.start, run.end, run.skip, run.x, run.direction, run.height, run.finish],
    [13, 7, [11], 8, 2, 4, 1]);
  await click("Shows");
  await click("New show");
  await page.getByLabel("Show name").fill("Example");
  await click("Second");
  const guide = page.getByText("Spacing and symmetry");
  const selection = page.getByLabel(/Bulbs, for example/);
  await guide.click();
  await page.getByLabel("Spacing", { exact: true }).fill("3");
  await page.getByLabel("Group size").fill("2");
  await click("Use pattern");
  assert.equal(await selection.inputValue(), "13, 12, 8, 7");
  await guide.click();
  await page.getByLabel("Pattern origin").selectOption("centre");
  await page.getByLabel("Group size").fill("1");
  await click("Use pattern");
  assert.equal(await selection.inputValue(), "10, 9");
  await selection.fill("12");
  await guide.click();
  await page.getByLabel("Pattern origin").selectOption("reflect");
  assert.equal(await page.evaluate(() => document.querySelector("gemstone-roofline-studio").scrollWidth <= 320), true);
  await click("Use pattern");
  await page.getByLabel("Mirror colours from both ends").check();
  await click("Share show");
  await page.getByText("Shared show saved.").waitFor();
  // Then symmetry uses visible positions, without any command to the controller.
  const group = await page.evaluate(() => Object.values(window.library.shows)[0].groups[0]);
  assert.deepEqual(group.bulbs, [12, 8]);
  assert.equal(group.mirror_colors, true);
  assert.deepEqual(await page.evaluate(() => window.ops), ["load", "save", "save"]);
});

test("switching HA accounts clears unsaved mapping work", async (t) => {
  // Given an empty library and one controller with no native zones.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  page.setDefaultTimeout(5000);
  await installPanel(page);
  await page.evaluate(() => {
    window.panel = document.createElement("gemstone-roofline-studio");
    document.body.append(window.panel);
    window.ops = [];
    const key = "a".repeat(32);
    window.ha = {
      user: { id: "first" },
      states: {},
      async callWS({ op }) {
        window.ops.push(op);
        return {
          revision: 0,
          shows: {},
          drafts: {},
          schedules: {},
          maps: {},
          session: null,
          controllers: {
            [key]: { name: "Primary", counts: [8], available: true, zones: 0, native: {} },
          },
        };
      },
    };
    window.panel.hass = window.ha;
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  await page.getByText("No shows here yet").waitFor();
  // When the first admin starts a map and switches accounts before saving.
  await click("Mapping");
  await click("+ Add run");
  await page.getByLabel("Run name").fill("Private edge");
  await page.evaluate(() => {
    window.panel.hass = { ...window.ha, user: { id: "second" } };
  });
  await page.getByRole("heading", { name: "Shows", exact: true }).waitFor();
  // Then the second admin sees an empty map and neither session issued a write.
  await click("Mapping");
  await page.getByText("Walk · 0 of 8 bulbs").waitFor();
  assert.equal(await page.getByLabel("Run name").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ops), ["load", "load"]);
});
