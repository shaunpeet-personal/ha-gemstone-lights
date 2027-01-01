// Optional browser smoke test. The panel has no build or runtime dependencies.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");

test("Home handles small screens, an outage, renamed lights and reconnects", async (t) => {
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
  await page.locator("[data-action=controllerStatus]").click();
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
    [false, false, true, true].map(refresh => ({
      type: "gemstone_lights/studio/workspace", op: "load", ...(refresh ? {refresh} : {}),
    })),
  );
  assert.deepEqual(errors, []);
});

async function installPanel(page) {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://studio.invalid") return route.abort();
    if (url.pathname === "/")
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    if (!["/studio.js", "/setup.js", "/editor.js", "/geometry.js", "/preview.js", "/scene.js", "/designer.js", "/selection.js", "/show_zones.js"].includes(url.pathname))
      return route.abort();
    return route.fulfill({
      path: path.join(__dirname, "../custom_components/gemstone_lights", url.pathname),
      contentType: "application/javascript",
    });
  });
  await page.goto("https://studio.invalid/");
  await page.addScriptTag({ url: "/studio.js", type: "module" });
}

// Helpers drive the staged dialog through the same controls used on a phone.
async function editMembers(page, method="zone", controller) {
  const fold = page.locator('[data-fold="bulbs"]');
  if (!await fold.evaluate(el=>el.open)) await fold.locator("summary").click();
  await fold.getByRole("button",{name:"Edit",exact:true}).click();
  const dialog = page.locator(".selection-editor");
  if (controller) await dialog.getByLabel("Controller").selectOption({label:controller});
  await dialog.locator('[data-method="'+method+'"]').click();
  return dialog;
}

async function setRanges(page, value, controller) {
  const dialog = await editMembers(page,"bulbs",controller);
  await dialog.getByLabel("Bulb ranges").fill(value);
  await dialog.getByText("Done",{exact:true}).click();
}

test("map from zero zones, preview, draft, share and build a rotation", async (t) => {
  // Given two simulated controllers and no saved items.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--disable-logging"] });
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
        } else if (op === "stop" || op === "light_off") {
          const expected = ["show","schedule"].includes(window.data.session.kind) ? "light_off" : "stop";
          if (op !== expected || msg.token !== window.data.session.token) throw Error("Wrong session end");
          window.data.session = null;
        }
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
  await click("Setup");
  await click("Add section");
  await fill("Last bulb", "15");
  await page.locator("dialog select").selectOption("Front");
  await fill("Excluded bulbs", "3, 6");
  await click("Identify live");
  await click("Stop identification");
  await click("Done");
  await click("Rename section");
  await fill("Description", "Gable");
  await page.getByRole("combobox", { name: "Start at" }).selectOption("manual");
  await page.getByRole("combobox", { name: "Direction" }).selectOption({ label: "Left" });
  await page.getByRole("combobox", { name: "Shape" }).selectOption("Gable");
  await click("Save");
  await page.getByText("Map saved.").waitFor();
  await check("map");
  await click("Shows");
  await click("New show");
  await fill("Show name", "Sample");
  await click("+ Group");
  const dialog = await editMembers(page,"section");
  await dialog.getByLabel(/Gable/).check();
  await click("Done");
  await click("Show");
  await click("+ Group");
  await editMembers(page,"zone","Secondary");
  await dialog.getByLabel(/Edge/).check();
  await click("Done");
  await page.locator('[data-fold="animation"] > summary').click();
  await click("Moving");
  await click("Save private draft");
  await page.getByText("Private draft saved.").waitFor();
  await check("designer");
  await click("Preview live");
  await click("Preview information");
  await page.getByText(/Preview ending soon/).waitFor();
  await click("Extend");
  await click("Stop live preview");
  await click("Add to Shows");
  await page.getByText("Shared show saved.").waitFor();
  await click("Home");
  await page.locator("#play-choice").selectOption({ label: "Sample" });
  await click("Play");
  await page.locator("[data-now]").getByText("Sample").waitFor();
  await click("Shows");
  await page.getByRole("searchbox").fill("no match");
  assert.equal(await page.getByRole("button", { name: "Stop" }).count(), 0);
  await click("Clear filters");
  await click("Home");
  await click("Turn off lighting");
  await click("Shows");
  await page.getByRole("list", { name: "Private drafts" }).getByRole("button", { name: "Open Sample" }).click();
  await fill("Show name", "Alternate");
  await click("Add to Shows");
  await page.getByRole("button", { name: "Open Alternate" }).waitFor();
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
  assert.equal(await page.getByRole("button", { name: "Play" }).count(), 0);
  await click("Home");
  await page.locator("#play-choice").selectOption({label:"Evening"});
  await click("Play");
  await page.locator("[data-now]").getByText("Alternate").waitFor();
  await click("Turn off lighting");
  await page.locator("#play-choice").selectOption({label:"Current · Evening"});
  await click("Play");
  await page.locator("[data-now]").getByText("Alternate").waitFor();
  await click("Turn off lighting");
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
    "light_off",
    "save",
    "save",
    "play",
    "light_off",
    "play_current",
    "light_off",
  ]);
  assert.deepEqual(errors, []);
});

test("mirrored placement and spaced accents keep real bulb addresses", async (t) => {
  // Given two equal visible runs, one reversed with a skipped bulb.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--disable-logging"] });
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
  await click("Setup");
  await page.getByRole("combobox", { name: "Mapped section" }).selectOption({ label: "Second" });
  await page.getByText("Mirror another run").click();
  await page.getByLabel("Centre line").fill("7");
  await page.getByLabel("Wired in reverse").check();
  await click("Mirror placement");
  await click("Save");
  await page.getByText("Map saved.").waitFor();
  const run = await page.evaluate(() => Object.values(window.library.maps)[0].runs[1]);
  assert.deepEqual([run.start, run.end, run.skip, run.x, run.direction, run.height, run.finish],
    [13, 7, [11], 8, 2, 4, 1]);
  await click("Shows");
  await click("New show");
  await page.getByLabel("Show name").fill("Example");
  await click("+ Group");
  const dialog = await editMembers(page,"bulbs");
  const guide = page.getByText("Spacing and symmetry", { exact: true });
  const selection = dialog.getByLabel("Bulb ranges");
  const area = dialog.getByLabel("Pattern area");
  const second = async () => area.selectOption({label:"Track Section Second"});
  await guide.click();
  await second();
  await page.getByLabel("Spacing", { exact: true }).fill("3");
  await page.getByLabel("Group size").fill("2");
  await click("Use pattern");
  assert.equal(await selection.inputValue(), "13–12, 8–7");
  await guide.click();
  await second();
  await page.getByLabel("Pattern origin").selectOption("centre");
  await page.getByLabel("Group size").fill("1");
  await click("Use pattern");
  assert.equal(await selection.inputValue(), "10–9");
  await selection.fill("12");
  await click("Apply");
  await guide.click();
  await second();
  await page.getByLabel("Pattern origin").selectOption("reflect");
  assert.equal(await page.evaluate(() => document.querySelector("gemstone-roofline-studio").scrollWidth <= 320), true);
  await click("Use pattern");
  await click("Done");
  await page.locator('[data-fold="colours"] > summary').click();
  await page.getByLabel("Mirror colours from both ends").check();
  await click("Save show");
  await page.getByText("Shared show saved.").waitFor();
  // Then symmetry uses visible positions, without any command to the controller.
  const group = await page.evaluate(() => Object.values(window.library.shows)[0].groups[0]);
  assert.deepEqual(group.bulbs, [12, 8]);
  assert.equal(group.mirror_colors, true);
  assert.deepEqual(await page.evaluate(() => window.ops), ["load", "save", "save"]);
});

async function reloadWorkspace(page) {
  const tab = await page.locator("nav [aria-current]").getAttribute("aria-label");
  await page.getByRole("button", {name:"Setup", exact:true}).click();
  await page.getByRole("button", {name:"Controllers", exact:true}).click();
  await page.getByRole("button", {name:"Refresh", exact:true}).click();
  await page.getByRole("button", {name:tab, exact:true}).click();
}

async function designer(t, options = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--disable-logging"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 780 }, hasTouch: true });
  page.setDefaultTimeout(4500);
  if (options.clock) await page.clock.install();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  t.after(() => assert.deepEqual(errors, []));
  await installPanel(page);
  await page.evaluate(({ unmapped, busy, secondary }) => {
    document.body.style.cssText = "margin:0;height:100dvh";
    const panel = document.createElement("gemstone-roofline-studio");
    document.body.append(panel);
    const a = "a".repeat(32), b = "b".repeat(32);
    const base = { counts: [12], firmware: "1.1.5", available: true, native: {}, zones: 0 };
    const run = { name: "Run", direction: 2, height: 1, finish: 1, peak: 5, x: 0, y: 0,
      start: 1, end: 12, skip: [] };
    const group = { counts: [12], level: 255, reverse: false, speed: 128, bulbs: [1, 2, 3, 4, 5] };
    const show = {
      name: "Demo", brightness: 255, allow_speed: false, allow_brightness: false,
      groups: [
        { ...group, name: "Outline", controller: a, colors: [255] },
        { ...group, name: "Motion", controller: b, colors: [65280], zone: "edge", animation: "wave" },
      ],
    };
    window.workspace = {
      controllers: {
        [a]: { ...base, name: "First" },
        [b]: { ...base, name: "Second", native: {
          edge: { name: "Edge", bulbs: group.bulbs },
          end: { name: "End", bulbs: [6, 7, 8] },
        }, zones: 2, ...secondary },
      },
      maps: unmapped ? {} : {
        [a]: { counts: [12], runs: [run] },
        [b]: { counts: [12], runs: [{ ...run, x: 12, start: 2 }] },
      },
      shows: { ["e".repeat(32)]: show }, drafts: {}, schedules: {}, favourites: {}, revision: 1,
      everyday: {mode:"fixed", selected:0, profiles:[], stages:[{id:"default", name:"Default"}]},
      effects: ["wave", "chase", "pulse", "fade", "multipulse", "accent"],
      session: busy ? { kind: "preview", mine: false, token: "f".repeat(32), due: Date.now() / 1000 + 300 } : null,
    };
    window.commands = [];
    panel.hass = { states: {}, async callWS(msg) {
      const { op } = msg;
      window.commands.push(structuredClone(msg));
      if (op === "timings") return {
        controllers: {C1:"First"},
        polls:{C1:{policy:{enabled:true,recovery_status:"local_available",delay_minutes:5,cooldown_minutes:15,recovery_failed_probes:0},
          recovery:[{event:"lan_restored",source:"poll",started:new Date().toISOString()}],
          counts:{state:4,settings:1,http_5xx:1,timeout:1},recent:[
          {step:"settings",ms:135,status:500,result:"http_5xx",started:new Date().toISOString()},
          {step:"state",ms:900,result:"timeout",started:new Date().toISOString()}]}},
        operations:[{action:"preview",started:new Date().toISOString(),outcome:"ok",
          request:window.commands.find(c => c.op === "preview")?.timing_id,queue_ms:2,total_ms:932,loop_lag_ms:1,
          events:[{controller:"C1",step:"play",at_ms:482,sent_ms:487,ms:202,status:200},
            {controller:"C2",step:"power",at_ms:501,sent_ms:512,ms:204,status:200},
            {controller:"C1",step:"confirmed",at_ms:931}]}],
      };
      if (op === "save" && msg.section === "attributes") {
        window.workspace.fields = structuredClone(msg.value.fields);
        window.workspace.revision++;
      } else if (op === "save" && ["buildings", "categories"].includes(msg.section)) {
        window.workspace[msg.section] = structuredClone(msg.value.items);
        window.workspace.revision++;
      } else if (op === "save" && msg.section === "everyday") {
        window.workspace.everyday = structuredClone(msg.value);
        window.workspace.revision++;
      } else if (op === "save") {
        window.workspace[msg.section][msg.key] = structuredClone(msg.value);
        window.workspace.revision++;
      }
      if (op === "delete") {
        delete window.workspace[msg.section][msg.key];
        window.workspace.revision++;
      }
      if (op === "check_zones" && window.offline) throw Error("App offline");
      if (op === "preview" || op === "identify") {
        window.workspace.session = {
          kind: op, mine: true, token: "c".repeat(32), due: Date.now() / 1000 + (op === "identify" ? 90 : 900),
        };
      }
      if (op === "extend") {
        window.workspace.session.due = Date.now() / 1000 + 900;
        if (window.holdRenewal) {
          const response = structuredClone(window.workspace);
          await new Promise((resolve) => { window.finishRenewal = resolve; });
          return response;
        }
      }
      if (op === "stop") {
        if (window.failRestore) {
          window.workspace.session.restoring = true;
          throw Error("Controller unavailable");
        }
        window.workspace.session = null;
      }
      return structuredClone(window.workspace);
    } };
  }, options);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const fold = (key) => page.locator(`[data-fold="${key}"] > summary`);
  const capture = async (name) => {
    if (process.env.STUDIO_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.STUDIO_SCREENSHOTS, name + ".png") });
  };
  await click("Shows");
  await click("Open Demo");
  if (!options.overview) await click("Groups");
  return { page, button, click, fold, capture };
}

test("Shows sorts full-width rows and combines search with schedule membership", async (t) => {
  // Given a scheduled show, two numbered shows and a private draft.
  const { page, click } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const { shows, drafts, schedules } = window.workspace;
    const [key] = Object.keys(shows);
    const show = shows[key];
    show.name = "Winter’s End · Aurora";
    shows["1".repeat(32)] = { ...show, name: "Scene 10", groups: [show.groups[0]] };
    shows["2".repeat(32)] = { ...show, name: "Scene 2", groups: [show.groups[0]] };
    drafts["3".repeat(32)] = { ...show, name: "Sketch" };
    schedules["4".repeat(32)] = { name: "Winter’s End", shows: [key], minutes: 5 };
    schedules["5".repeat(32)] = { name: "Backup", shows: [key], minutes: 5, enabled: false };
  });
  await reloadWorkspace(page);
  const titles = () => page.locator(".show-row:visible strong").allTextContents();
  const search = page.getByRole("searchbox");
  const filter = page.getByRole("combobox", { name: "Filter by schedule" });
  const all = ["Aurora", "Scene 2", "Scene 10", "Sketch"];
  assert.deepEqual(await titles(), all);
  for (const width of [320, 390, 840]) {
    await page.setViewportSize({ width, height: 740 });
    assert.equal(await page.locator("gemstone-roofline-studio").evaluate((panel) =>
      panel.scrollWidth <= panel.clientWidth), true);
    assert.equal(await page.locator(".show-row").evaluateAll((rows) => rows.every((row) =>
      row.clientWidth === row.parentElement.clientWidth && row.scrollWidth <= row.clientWidth)), true);
  }
  // When searching a group or effect, a preset narrows results to its shared shows.
  await search.fill("motion");
  assert.deepEqual(await titles(), ["Aurora", "Sketch"]);
  await filter.selectOption({ label: "Backup" });
  await search.fill("WAVE");
  assert.deepEqual(await titles(), ["Aurora"]);
  await click("Open Winter’s End · Aurora");
  assert.equal(await page.getByLabel("Show name").inputValue(), "Winter’s End · Aurora");
  await click("Cancel");
  // Then returning preserves both filters and search also recognises schedule names.
  assert.equal(await search.inputValue(), "WAVE");
  assert.equal(await filter.inputValue(), "5".repeat(32));
  await filter.selectOption({ label: "Winter’s End" });
  await search.fill("backup");
  assert.deepEqual(await titles(), ["Aurora"]);
  await search.fill("Winter's End");
  assert.deepEqual(await titles(), ["Aurora"]);
  await filter.selectOption({ label: "Unscheduled" });
  assert.deepEqual(await titles(), []);
  await click("Clear filters");
  assert.deepEqual(await titles(), all);
  await filter.selectOption({ label: "Unscheduled" });
  assert.deepEqual(await titles(), ["Scene 2", "Scene 10"]);
  assert.equal(await page.locator(".show-title output").textContent(), "2");
  assert.equal(await page.evaluate(() => window.commands.every(({ op }) => ["load", "status"].includes(op))), true);
});

test("Shows keeps ID copying and confirmed deletion in the row menu and drafts private", async (t) => {
  // Given a shared show and a draft on a small phone.
  const { page, click, button } = await designer(t);
  assert.ok(await button("Save private copy").isDisabled());
  await page.getByLabel("Group name").fill("Edited");
  await click("Save private copy");
  await click("Cancel");
  await page.setViewportSize({ width: 320, height: 480 });
  const shared = page.getByRole("list", { name: "Shows" });
  const drafts = page.getByRole("list", { name: "Private drafts" });
  assert.equal(await drafts.getByRole("button", { name: "Play" }).count(), 0);
  // When opening the overflow menu from the keyboard, its actions fit in the viewport.
  const more = shared.getByRole("button", { name: "More actions for Demo" });
  await more.press("Enter");
  const options = shared.getByRole("group", { name: "Actions for Demo" });
  await options.waitFor();
  assert.equal(await options.locator("code").count(), 0);
  assert.equal(await button("Copy automation ID").isVisible(), true);
  assert.equal(await options.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  }), true);
  await page.keyboard.press("Escape");
  await options.waitFor({ state: "hidden" });
  await more.click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await click("Delete");
  assert.equal(await shared.getByRole("button", {name:"Preview Demo"}).isVisible(), true);
  // Then only a confirmed delete removes the show, leaving a searchable draft without an ID.
  await more.click();
  page.once("dialog", (dialog) => dialog.accept());
  await click("Delete");
  await shared.waitFor({ state: "hidden" });
  assert.equal(await page.locator(".library").isHidden(), true);
  await page.getByRole("searchbox").fill("Demo");
  await click("More actions for Demo");
  await button("Duplicate draft").waitFor();
  assert.equal(await drafts.locator("code").count(), 0);
  assert.equal(await page.evaluate(() => window.commands.filter(({ op }) => op === "delete").length), 1);
});

test("Copy automation ID is explicit and unavailable for private drafts", async (t) => {
  // Given an installation where the browser permits clipboard writes.
  const { page, click } = await designer(t);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {value: {writeText: async text => { window.copied = text; }}});
  });
  await page.getByLabel("Group name").fill("Edited");
  await click("Save private copy");
  await click("Cancel");
  // When using the overflow action on a shared show.
  const shared = page.getByRole("list", { name: "Shows" });
  await shared.getByRole("button", {name:"More actions for Demo"}).click();
  await click("Copy automation ID");
  // Then the key was copied without exposing it in the list or on a draft.
  assert.equal(await page.evaluate(() => window.copied), "e".repeat(32));
  const drafts = page.getByRole("list", {name:"Private drafts"});
  await drafts.getByRole("button", {name:"More actions for Demo"}).click();
  assert.equal(await drafts.getByRole("button", {name:"Copy automation ID"}).count(), 0);
  assert.doesNotMatch(await page.locator("#workspace").innerText(), /e{32}/);
});

test("Setup fields are shared by profiles, schedules and shows", async (t) => {
  // Given an installation defining an optional boolean.
  const {page,click,capture}=await designer(t);
  await click("Cancel");
  await click("Setup");
  await click("Custom Attributes");
  await click("Add attribute");
  await page.getByLabel("Attribute name").fill("Sample setting");
  await page.getByLabel("HA key").fill("sample_setting");
  await page.getByLabel("Default value").selectOption("false");
  await click("Save");
  assert.equal(await page.getByLabel("Attribute name").count(), 0);
  await click("Edit Sample setting");
  assert.equal(await page.getByLabel("HA key").count(), 0);
  await click("Cancel");
  // When a staged schedule supplies a value and becomes the default.
  await click("Schedules");
  await click("New schedule");
  await page.getByLabel("Schedule name").fill("Sample");
  await page.getByLabel("Default schedule").check();
  await page.locator(".ha-settings summary").click();
  await page.getByLabel("Sample setting").selectOption("true");
  await page.getByRole("combobox",{name:"Playback",exact:true}).selectOption("stages");
  await click("Edit profiles and stages");
  await click("Add profile");
  await click("Back to schedule");
  await capture("schedule-fields");
  await click("Save schedule");
  const [item]=await page.evaluate(()=>Object.values(window.workspace.schedules));
  assert.equal(item.default,true);
  assert.equal(item.properties.sample_setting,true);
  assert.equal(item.lighting.profiles.length,1);
  // Then the show can inherit or explicitly override a true value.
  await click("Shows");
  await click("Open Demo");
  await page.locator(".ha-settings summary").click();
  assert.equal(await page.getByLabel("Sample setting").inputValue(),"");
  await page.getByLabel("Sample setting").selectOption("false");
  assert.equal(await page.locator("gemstone-roofline-studio").evaluate(el=>el.scrollWidth<=el.clientWidth),true);
});

test("Preview as resolves saved memberships and local overrides without changing the show", async (t) => {
  // Given a repeated rotation and a disabled profile schedule with contrasting values.
  const {page, click, button, capture} = await designer(t, {overview:true});
  const panel = page.locator(".ha-settings");
  const open = () => panel.locator("summary").click();
  const values = () => panel.locator(".ha-attribute small").allTextContents();
  const context = page.getByLabel("Preview as");
  assert.equal(await panel.evaluate(el => el.open), false);
  assert.equal(await panel.getByText("Custom Attributes").count(), 0);
  await click("Cancel");
  await page.evaluate(() => {
    const data = window.workspace;
    const [key] = Object.keys(data.shows);
    data.fields = [
      {key:"flag", name:"Sample flag", type:"boolean", default:true},
      {key:"amount", name:"Amount", type:"number", default:3},
      {key:"note", name:"Note", type:"text", default:"<plain>"},
      {key:"extra", name:"Extra", type:"text"},
    ];
    data.schedules = {
      rotation: {name:"Rotation", shows:[key,key], properties:{flag:false, amount:8, note:"Day"}, minutes:1},
      staged: {name:"Staged", enabled:false, shows:[], properties:{flag:true, amount:0, note:""},
        lighting:{mode:"fixed", selected:0, stages:[{id:"start",name:"Start"},{id:"end",name:"End"}],
          profiles:[{name:"Profile", stages:{start:{show:key}, end:{show:key}}}]}},
      unused: {name:"Other", shows:[], minutes:1},
    };
    data.selection = {current:"rotation", eligible:["rotation"]};
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await open();
  const count = () => page.evaluate(() => window.commands.length);
  const before = await count();
  assert.deepEqual(await context.locator("option").allTextContents(), ["Standalone","Rotation","Staged"]);
  assert.deepEqual(await values(), ["Yes · Setup","3 · Setup","<plain> · Setup","Unset"]);
  // When changing context, even repeated membership only contributes one set of values.
  await context.selectOption("staged");
  assert.deepEqual(await values(), ["Yes · Schedule","0 · Schedule","Empty text · Schedule","Unset"]);
  await context.selectOption("rotation");
  assert.deepEqual(await values(), ["No · Schedule","8 · Schedule","Day · Schedule","Unset"]);
  assert.equal(await button("Save changes").isDisabled(), true);
  assert.equal(await button("Save private copy").isDisabled(), true);
  assert.equal(await count(), before);
  // Then explicit unsaved values survive a switch and still belong to the show.
  await page.getByLabel("Sample flag").selectOption("false");
  await page.getByLabel("Amount",{exact:true}).check();
  await page.getByLabel("Note",{exact:true}).check();
  await context.selectOption("staged");
  assert.deepEqual(await values(), ["No · Show","0 · Show","Empty text · Show","Unset"]);
  await page.getByLabel("Note value").fill("Unshared");
  await context.selectOption("");
  assert.deepEqual(await values(), ["No · Show","0 · Show","Unshared · Show","Unset"]);
  assert.equal(await button("Save changes").isEnabled(), true);
  assert.equal(await count(), before);
  await panel.scrollIntoViewIfNeeded();
  await capture("integration-show");
  await context.selectOption("staged");
  await click("Save private copy");
  const draft = await page.evaluate(() => Object.values(window.workspace.drafts)[0]);
  assert.deepEqual(draft.properties, {flag:false, amount:0, note:"Unshared"});
  assert.doesNotMatch(JSON.stringify(draft), /staged|previewSchedule/);
  await click("Cancel");
  await click("Schedules");
  const schedule = name => page.locator(".tile").filter({hasText:name}).getByRole("button",{name:"Open",exact:true});
  await schedule("Rotation").click();
  await open();
  assert.equal(await context.count(), 0);
  assert.deepEqual(await values(), ["No · Schedule","8 · Schedule","Day · Schedule","Unset"]);
  await page.getByLabel("Sample flag").selectOption("");
  assert.equal((await values())[0], "Yes · Setup");
  await page.getByLabel("Sample flag").selectOption("false");
  await button("Edit show · Demo").first().click();
  await open();
  assert.equal(await context.inputValue(), "rotation");
  await click("Cancel");
  assert.equal(await page.getByLabel("Schedule name").inputValue(), "Rotation");
  await click("Cancel");
  await schedule("Staged").click();
  await click("Edit profiles and stages");
  await button("Edit show · Demo").first().click();
  await open();
  assert.equal(await context.inputValue(), "staged");
  // A removed schedule cannot contribute stale values on reconnect.
  await page.evaluate(() => {
    delete window.workspace.schedules.staged;
    document.querySelector("gemstone-roofline-studio").editor.accept(structuredClone(window.workspace));
  });
  assert.equal(await context.inputValue(), "");
  assert.deepEqual(await values(), ["Yes · Setup","3 · Setup","<plain> · Setup","Unset"]);
  assert.equal(await button("Save changes").isDisabled(), true);
});

test("Everyday manages stages across profiles without changing existing assignments", async (t) => {
  // Given two profiles on a new installation with one editable stage.
  const { page, click, button, capture } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const demo = Object.values(window.workspace.shows)[0];
    window.workspace.shows["1".repeat(32)] = { ...demo, name:"Wave", allow_brightness:true, allow_speed:true };
  });
  await reloadWorkspace(page);
  await click("Schedules");
  await click("New schedule");
  await page.getByLabel("Schedule name").fill("Fallback");
  await page.getByRole("combobox",{name:"Playback",exact:true}).selectOption("stages");
  await click("Edit profiles and stages");
  await click("Add profile");
  await click("Add profile");
  await page.getByRole("combobox", {name:"Default", exact:true}).selectOption({label:"Wave"});
  await page.getByLabel("Default brightness").fill("25");
  await page.getByLabel("Default speed").fill("0");
  // When the user adds, renames and reorders the shared stage list.
  await click("Edit stages");
  assert.equal(await button("Remove stage").isDisabled(), true);
  await page.getByLabel("Stage 1 name").fill('Dim & "quiet"');
  await click("Add stage");
  await page.getByLabel("Stage 2 name").fill("Welcome");
  await button("Move up").last().click();
  await click("Add stage");
  await page.setViewportSize({width:320, height:740});
  await capture("stage-editor");
  assert.equal(await page.locator("gemstone-roofline-studio").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  page.once("dialog", d => d.accept());
  await button("Remove stage").last().click();
  await click("Done");
  await page.getByLabel("Welcome speed").fill("80");
  await page.getByLabel("Welcome brightness").fill("90");
  await capture("stage-profile");
  await click("Back to schedule");
  await click("Save schedule");
  await click("Open");
  await click("Edit profiles and stages");
  await page.getByLabel("Edit profile").selectOption("1");
  // Then the original ID and individual levels survived. The new stage plays by ID.
  const settings = await page.evaluate(() => Object.values(window.workspace.schedules)[0].lighting);
  const first = settings.stages[0].id;
  assert.deepEqual(settings.stages, [{id:first,name:"Welcome"},{id:"default",name:'Dim & "quiet"'}]);
  assert.deepEqual(settings.profiles[0].stages, { default:{show:"e".repeat(32)}, [first]:{show:"e".repeat(32)} });
  assert.deepEqual(settings.profiles[1].stages.default, {show:"1".repeat(32), speed:0, brightness_pct:25});
  assert.deepEqual(settings.profiles[1].stages[first], {show:"1".repeat(32), speed:80, brightness_pct:90});
  assert.equal(await page.getByLabel('Dim & "quiet" speed').inputValue(), "0");
  assert.equal(await page.locator(".stage-play").count(), 0);
  await page.getByRole("combobox", {name:'Dim & "quiet"', exact:true}).selectOption({label:"No change"});
  assert.equal(await page.getByLabel('Dim & "quiet" speed').count(), 0);
  await click("Edit stages");
  await button("Move up").last().click();
  await click("Back to schedule");
  await page.getByText("Choose a starting show for this profile.").waitFor();
  await click("Edit stages");
  await button("Move up").last().click();
  await click("Back to schedule");
  await click("Save schedule");
  assert.deepEqual(await page.evaluate(() => Object.values(window.workspace.schedules)[0].lighting.profiles[1].stages.default), {hold:true});
  await click("Home");
  await page.locator("#play-choice").selectOption({label:"Fallback"});
  await page.getByLabel("Profile", {exact:true}).selectOption("1");
  assert.deepEqual(await page.locator('[aria-label="Stage"] option').allTextContents(), ["Welcome"]);
  await click("Play");
  const commands = await page.evaluate(() => window.commands.filter(m => !["status", "load", "save"].includes(m.op)));
  assert.deepEqual(commands.map(m => m.op), ["play_everyday"]);
  assert.equal(commands[0].stage, first);
});

test("Everyday edits RC8 stages on a phone and manual Play hands off the current session", async (t) => {
  // Given two shared shows with different brightness permissions.
  const { page, click, button, capture } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const demo = Object.values(window.workspace.shows)[0];
    window.workspace.shows["1".repeat(32)] = { ...demo, name: "Trim", allow_brightness: true };
    window.workspace.everyday.stages = [
      {id:"dusk",name:"Dusk"}, {id:"twilight",name:"Twilight"},
      {id:"late",name:"Late evening"}, {id:"overnight",name:"Overnight"},
    ];
  });
  await page.evaluate(() => {
    const key = "0".repeat(32);
    window.workspace.schedules[key] = {name:"Everyday",default:true,lighting:window.workspace.everyday, shows:[]};
    window.workspace.selection = {current:null,default:key,eligible:[key]};
  });
  await reloadWorkspace(page);
  await click("Schedules");
  await click("Open");
  await click("Edit profiles and stages");
  await click("Add profile");
  await page.getByLabel("Profile name").fill("Evening");
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  // When editing one shared base and a separate overnight show.
  await select("Dusk").selectOption({ label: "Trim" });
  assert.equal(await select("Late evening").inputValue(), "1".repeat(32));
  await select("Overnight").selectOption({ label: "Demo" });
  assert.equal(await page.getByLabel("Overnight brightness").isDisabled(), true);
  await page.getByLabel("Dusk brightness").fill("60");
  await page.getByLabel("Twilight brightness").fill("30");
  await page.getByLabel("Twilight brightness").fill("");
  await select("On activation").selectOption("random");
  assert.equal(await button("Play Dusk").count(), 0);
  await capture("everyday");
  await click("Back to schedule");
  await click("Save schedule");
  // Then editing is silent and the stage can be played explicitly after saving.
  const config = await page.evaluate(() => Object.values(window.workspace.schedules)[0].lighting);
  assert.equal(config.mode, "random");
  assert.equal(config.profiles[0].stages.dusk.brightness_pct, 60);
  assert.equal(config.profiles[0].stages.twilight.brightness_pct, undefined);
  assert.equal(config.profiles[0].stages.overnight.show, "e".repeat(32));
  for (const width of [320, 390, 850]) {
    await page.setViewportSize({width, height: 720});
    assert.equal(await page.locator("gemstone-roofline-studio").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  }
  await click("Home");
  await page.locator("#play-choice").selectOption({label:"Everyday"});
  await select("Profile").selectOption("0");
  await click("Play");
  await click("Turn on lighting");
  await page.evaluate(() => {
    window.workspace.session = { kind: "schedule", name: "Mix", show_name: "Demo", token:"9".repeat(32) };
  });
  await reloadWorkspace(page);
  await page.locator("#play-choice").selectOption({label:"Demo"});
  await click("Play");
  await click("Turn off lighting");
  const playback = await page.evaluate(() => window.commands.filter(m => !["status", "load", "save"].includes(m.op)));
  assert.deepEqual(playback.map(m => m.op), ["play_everyday", "light_on", "play", "light_off"]);
  assert.equal(playback[0].stage, "dusk");
  assert.equal(playback[2].token, "9".repeat(32));
  assert.equal(playback[3].token, "9".repeat(32));
});

// Read the real canvas to catch collisions between identical controller-local addresses.
// The first bulb of the synthetic Wave is unmapped. Seek to the second
// bulb's crest before checking absolute brightness, regardless of CPU load.
async function seekWaveCrest(page) {
  await page.locator("gemstone-roofline-studio").evaluate(({editor}) => {
    editor.camera.paused = editor.camera.start + 400;
    editor.paintDock();
  });
}

function litColours(canvas) {
  const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  const channels = new Set();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 250) continue;
    if (pixels[i] > 220 && pixels[i + 1] < 10) channels.add("red");
    if (pixels[i + 1] > 220 && pixels[i] < 10) channels.add("green");
  }
  return [...channels].sort();
}

test("Setup follows the selected section through 3D, layout and elevation", async (t) => {
  // Given a completed RC4 map with no recorded side on a narrow phone.
  const { page, click, button, capture } = await designer(t);
  await page.setViewportSize({ width: 320, height: 720 });
  await click("Cancel");
  await click("Setup");
  const picker = page.getByRole("combobox", { name: "Mapped section" });
  const name = page.getByLabel("Description", { exact: true });
  assert.ok(await button("Previous section").isDisabled());
  assert.ok(await button("Next section").isDisabled());
  assert.ok(await button("Add section").isDisabled());
  const side = page.getByRole("combobox", { name: "Side", exact: true });
  assert.equal(await side.inputValue(), "");
  const shape = page.getByRole("combobox", { name: "Shape" });
  assert.equal(await shape.inputValue(), "Gable");
  await side.selectOption("Front");
  assert.equal(await shape.inputValue(), "Gable");
  assert.equal(await page.getByRole("combobox", { name: "Start at" }).inputValue(), "manual");
  assert.equal(await page.locator(".unmapped").count(), 0);

  // When the user splits a gable and renames both pieces.
  await click("Rename section");
  await name.fill("First edge");
  await page.getByText("Split section", { exact: true }).click();
  await page.getByLabel("First bulb of second section").fill("7");
  await click("Split here");
  const selected = picker.locator("option:checked");
  assert.equal(await selected.textContent(), "Section 2");
  const second = "Second edge <north> & return beyond the corner";
  await click("Rename section");
  await name.fill(second);
  assert.equal(await selected.textContent(), second);
  await click("Edit bulbs");
  await page.getByLabel("Last bulb", { exact: true }).fill("13");
  await click("Done");
  await page.getByText(/same output/).waitFor();
  await click("Cancel");

  // Then all views follow the same section and the picker wraps.
  assert.equal(await page.locator("#workspace canvas").count(), 3);
  for (const width of [320, 390, 1080]) {
    await page.setViewportSize({ width, height: 820 });
    await click("Next section");
    assert.equal(await selected.textContent(), "First edge");
    const drawing = page.locator(".setup-top canvas");
    const first = await drawing.evaluate((el) => el.toDataURL());
    await click("Previous section");
    assert.equal(await selected.textContent(), second);
    const label = page.locator(".run-label");
    assert.equal(await label.innerText(), second);
    assert.ok(await label.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
    assert.notEqual(await drawing.evaluate((el) => el.toDataURL()), first);
    assert.ok(await page.locator("gemstone-roofline-studio").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await capture("setup-" + width);
    await picker.selectOption({ label: "First edge" });
    assert.equal(await picker.inputValue(), "0");
    await picker.selectOption({ label: second });
  }
  page.on("dialog", (dialog) => dialog.accept());
  await click("Remove section");
  assert.equal(await selected.textContent(), "First edge");
  await click("Remove section");
  assert.equal(await picker.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load"]);
});

test("Setup shows the footprint, the selected wall and only unassigned bulb ranges", async (t) => {
  // Given two front sections, a return, exclusions, hidden wiring and an empty output.
  const { page, click, button, capture } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const key = "a".repeat(32);
    const counts = [36, 0, 8];
    window.workspace.controllers[key].counts = counts;
    const base = { name: "Entry", start: 1, end: 9, skip: [3, 4], side: "Front",
      direction: 2, x: 0, y: 0, height: 5, finish: 5, peak: 0 };
    window.workspace.maps[key] = { counts, runs: [
      base,
      { ...base, name: "Gable", start: 22, end: 10, skip: [], x: 17.4, direction: 6, peak: 3 },
      { ...base, name: "Return", start: 23, end: 30, skip: [], x: 17.9, y: 0.5, direction: 0, side: "Right" },
      { ...base, name: "Cable", start: 32, end: 33, skip: [], hidden: true },
      { ...base, name: "Lead", start: 37, end: 38, skip: [], hidden: true },
    ] };
  });
  await reloadWorkspace(page);
  await click("Setup");
  const host = page.locator("gemstone-roofline-studio");
  const region = page.locator(".setup-top");
  assert.equal(await region.locator("progress").count(), 0);
  assert.equal(await region.getByRole("slider", { name: "Rotate" }).count(), 1);
  assert.equal(await region.locator(".visually-hidden").evaluate((el) => el.offsetWidth), 1);
  assert.equal(await button("Edit bulbs").locator("small").innerText(), "Excluded · 3–4");
  const warning = button("10 not mapped");
  // When checking the mobile and desktop toolbar and opening its warning.
  for (const width of [320, 390, 1080]) {
    await page.setViewportSize({ width, height: width > 680 ? 1110 : 844 });
    await host.evaluate((el) => { el.scrollTop = 0; });
    const top = await region.boundingBox();
    const save = await button("Save").boundingBox();
    const picker = await page.getByRole("combobox", { name: "Controller" }).boundingBox();
    assert.ok(save.y + save.height <= top.y && picker.x + picker.width <= save.x);
    assert.equal(await button("Save").locator("span").isVisible(), width > 680);
    assert.ok(await button("Save").locator("svg").isVisible());
    assert.ok(await warning.isVisible());
    assert.ok(await host.evaluate((el) => el.scrollWidth <= el.clientWidth));
    if (width > 320) await capture(width > 680 ? "setup-desktop" : "setup-phone");
  }
  await warning.click();
  const dialog = page.getByRole("dialog", { name: "10 not mapped" });
  assert.deepEqual(await dialog.locator("h3").allTextContents(), ["Output 1", "Output 3"]);
  assert.deepEqual(await dialog.locator("p").allTextContents(), ["31, 34–36", "39–44"]);
  await capture("unmapped");
  await page.keyboard.press("Escape");
  await warning.click();
  await click("Close");
  assert.equal(await dialog.count(), 0);
  // Then both previews show the gold selection and teal neighbours. Switching to
  // the single-section side leaves the front in Layout but removes it from Elevation.
  const highlights = (view) => page.locator(view).evaluate((canvas) => {
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let gold = false, teal = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) continue;
      gold ||= data[i] === 255 && data[i + 1] === 218 && data[i + 2] === 134;
      teal ||= data[i] === 118 && data[i + 1] === 235 && data[i + 2] === 212;
    }
    return [gold, teal];
  });
  assert.deepEqual(await highlights("[data-plan]"), [true, true]);
  assert.deepEqual(await highlights("[data-elevation]"), [true, true]);
  await click("Next section");
  await capture("gable");
  assert.deepEqual(await highlights("[data-elevation]"), [true, true]);
  await click("Next section");
  assert.deepEqual(await highlights("[data-plan]"), [true, true]);
  assert.deepEqual(await highlights("[data-elevation]"), [true, false]);
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load", "load"]);
});

test("Units change the displayed offsets and lowest bulb without rescaling an existing map", async (t) => {
  // Given an existing gable calibrated to eight inches between bulbs.
  const { page, click } = await designer(t);
  const field = (name) => page.getByLabel(name, { exact: true });
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  const saved = () => page.evaluate(() => Object.values(window.workspace.maps)[0]);
  const original = await saved();
  await click("Cancel");
  await click("Setup");
  await click("Measurements");
  await select("Units").selectOption("ft");
  await field("Bulb spacing (in)").fill("8");
  await click("Done");
  await click("Save");
  await page.getByText("Map saved.").waitFor();
  assert.deepEqual(await saved(), { ...original, measure: { unit: "ft", spacing: 8 } });
  await reloadWorkspace(page);
  assert.equal(await field("Lowest bulb").inputValue(), "0.67");
  // When setting a measured position and a downhill slope from its lower end.
  await select("Side").selectOption("Front");
  await field("Along side").fill("4");
  await field("Inset").fill("-2");
  await select("Shape").selectOption("Downhill");
  await field("Lowest bulb").fill("8");
  await field("Slope (°)").fill("30");
  await click("Measurements");
  await select("Units").selectOption("m");
  assert.equal(await field("Bulb spacing (cm)").inputValue(), "20.32");
  await click("Done");
  await click("Save");
  // Then units stay local to the map and the last bulb is the lowest.
  const map = await saved();
  assert.deepEqual(map.measure, { unit: "m", spacing: 20.32 });
  const [run] = map.runs;
  assert.deepEqual([run.x, run.y, run.height, run.finish, run.peak], [6, -3, 17.5, 12, 0]);
  assert.equal(await field("Lowest bulb").inputValue(), "2.44");
  assert.equal(await field("Along side").inputValue(), "1.22");
  assert.equal(await field("Inset").inputValue(), "-0.61");
  assert.equal(await page.getByText(/Start X|Start Y|Start height|End height/).count(), 0);
});

async function zoneDesigner(t, native = {}) {
  const ui = await designer(t);
  const { page, click } = ui;
  await click("Cancel");
  await page.evaluate((native) => {
    const key = "a".repeat(32);
    const device = window.workspace.controllers[key];
    device.native = native;
    device.zones = Object.keys(native).length;
    const [run] = window.workspace.maps[key].runs;
    window.workspace.maps[key].runs = [
      { ...run, name: "Porch", start: 1, end: 5, skip: [3] },
      { ...run, name: "Return", start: 10, end: 8, y: 4 },
    ];
  }, native);
  await reloadWorkspace(page);
  await click("Setup");
  await click("Show Zones");
  const field = (name) => page.getByLabel(name, { exact: true });
  const picker = page.getByRole("combobox", { name: "Show Zone", exact: true });
  return { ...ui, field, picker, status: page.locator(".zone-status") };
}

test("Home separates manual playback, schedule priority and safe show previews", async (t) => {
  // Given an eligible annual season, an undated fallback and a shared show.
  const { page, click, button, capture } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const data = window.workspace;
    const key = "e".repeat(32), first = "1".repeat(32), second = "2".repeat(32);
    const preset = { shows: [key], minutes: 10, order: "random" };
    data.schedules[first] = { ...preset, name: "Annual", annual: true, start: "2023-12-28", end: "2024-01-03" };
    data.schedules[second] = { ...preset, name: "Regular", default: true };
    data.selection = { current: first, default: second, eligible: [first, second] };
    data.calendar = {
      current: { key:first, start:"2026-12-28", end:"2027-01-03" },
      upcoming: { key:second, start:"2027-01-04", end:"2027-12-27" },
    };
    data.session = { kind:"schedule", schedule_id:first, name:"Annual", show_name:"Demo", token:"a".repeat(32) };
  });
  await reloadWorkspace(page);
  // When an operator inspects a show during playback, preview remains local.
  assert.equal(await page.locator(".power, [data-action=play], [data-action=stop], footer:visible").count(), 0);
  await click("Preview Demo");
  assert.equal(await page.locator("#preview canvas").count(), 1);
  assert.equal(await button("Preview live").isDisabled(), true);
  assert.equal(await page.locator("[data-action=stop]").count(), 0);
  await click("Back to shows");
  await click("Schedules");
  assert.deepEqual(await page.locator(".tile h3").allTextContents(), ["Regular", "Annual"]);
  assert.equal(await page.locator(".tile").first().locator(".badge").innerText(), "Default");
  assert.equal(await page.locator(".power, [data-action=play], [data-action=stop], code").count(), 0);
  await capture("schedules-mobile");
  // Then only Home offers playback, and small screens fit without horizontal scrolling.
  await click("Home");
  assert.equal(await page.locator("[data-now] h2").innerText(), "Demo");
  assert.deepEqual(await page.locator(".calendar strong").allTextContents(), ["Annual", "Regular"]);
  const ranges = await page.locator(".calendar .dates").allTextContents();
  assert.deepEqual(ranges.map(text => text.replace(/\s*–\s*/g, "–")),
    ["Dec 28, 2026–Jan 3, 2027", "Jan 4–Dec 27, 2027"]);
  assert.equal(await page.locator("#play-choice").inputValue(), "current/" + "1".repeat(32));
  assert.equal(await page.locator(".home [data-action=stop]").count(), 0);
  assert.equal(await button("Turn off lighting").isEnabled(), true);
  for (const width of [320, 390, 1050]) {
    await page.setViewportSize({ width, height: 850 });
    assert.ok(await page.locator("gemstone-roofline-studio").evaluate(el => el.scrollWidth <= el.clientWidth));
    const menu = await page.locator("#play-choice").boundingBox();
    const play = await button("Play").boundingBox();
    assert.ok(Math.abs(menu.y - play.y) < 2 && play.x >= menu.x + menu.width);
    await capture("home-" + width);
  }
  assert.deepEqual(await page.evaluate(() => window.commands.map(m => m.op)), ["load","load"]);
});

test("Home offers only contextual exits for temporary sessions and preserves retry", async t => {
  // Given an idle Home, then a preview or identification left open in another view.
  const {page, click, button} = await designer(t);
  await click("Cancel");
  await click("Home");
  const session = value => page.evaluate(value => {
    window.workspace.session = value;
    document.querySelector("gemstone-roofline-studio").editor.accept(structuredClone(window.workspace));
  }, value);
  assert.equal(await page.locator("[data-action=stop]").count(), 0);
  const token = "c".repeat(32);
  for (const [kind, label] of [["preview","End live preview"],["identify","End identification"]]) {
    await session({kind, token, mine:true, due:Date.now()/1000 + 300});
    assert.ok(await button("Turn off lighting").isDisabled());
    assert.ok(await button("Play").isDisabled());
    await click(label);
    assert.equal(await page.locator("[data-now] h2").innerText(), "Off");
  }
  // A partly running schedule still has a power control and names the missing controller.
  const [waitingId, waitingName] = await page.evaluate(() => {
    const [id, hub] = Object.entries(window.workspace.controllers)[0];
    return [id, hub.name];
  });
  await session({kind:"schedule", token, name:"Demo", waiting:[waitingId]});
  assert.ok((await page.locator("[data-now]").innerText()).includes("Waiting for " + waitingName));
  assert.ok(await button("Turn off lighting").isEnabled());
  // When a power-off needs recovery, the user can retry without starting another show.
  await session({kind:"schedule", token, mine:true, restoring:true, power_off:true});
  assert.equal(await page.locator("[data-now] h2").innerText(), "Shutdown pending");
  await click("Retry");
  // Then the pending action clears and Home returns to the single power control.
  assert.equal(await page.locator("[data-action=stop]").count(), 0);
  assert.equal(await page.locator("[data-now] h2").innerText(), "Off");
  assert.deepEqual(await page.evaluate(() => window.commands.filter(c => c.op === "stop").map(c => c.token)),
    [token,token,token]);
});

test("touch navigation leaves the native dropdown closed on all three pickers", async (t) => {
  // Given a mapped phone and two full-section zone suggestions.
  const { page, click, button, picker, capture } = await zoneDesigner(t, {
    first: { name: "First", bulbs: [1,2,4,5] }, second: { name: "Second", bulbs: [10,9,8] },
  });
  await page.setViewportSize({width: 360, height: 545});
  await click("Add all suggestions");
  const checkArrows = async (name, control) => {
    const initial = await control.inputValue();
    for (const prefix of ["Next", "Previous"]) {
      const arrow = button(prefix + " " + name);
      await arrow.tap();
      assert.ok(await arrow.evaluate(el => el.getRootNode().activeElement === el));
      assert.equal(await control.evaluate(el => el.matches(":focus")), false);
      assert.equal((await control.inputValue()) === initial, prefix === "Previous");
    }
  };
  // When tapping the arrows in either map view, the name and count update in place.
  await checkArrows("Show Zone", picker);
  assert.ok(await page.getByLabel("Bulb ranges").isHidden());
  assert.equal(await page.locator("[data-zone-count]").innerText(), "4 bulbs");
  await click("Track Sections");
  await checkArrows("section", page.locator("#run-scope"));
  const host = page.locator("gemstone-roofline-studio");
  await host.evaluate(el => el.scrollTop = el.scrollHeight);
  assert.ok((await page.locator(".setup-top").boundingBox()).y < 0);
  assert.equal(await button("New show").count(), 0);
  await click("Save");
  await click("Shows");
  // Then the designer shows the group preview and one tap advances a group.
  await click("Open Demo");
  await click("Groups");
  await checkArrows("group", page.locator("#show-scope"));
  await click("Cancel");
  await click("Preview Demo");
  await capture("preview-only");
  assert.equal(await page.locator("#preview canvas").count(), 1);
  assert.equal(await button("Save changes").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.commands.map(m => m.op)), ["load","load","save"]);
});

test("Home shows the HA calendar during manual playback and refreshes on a date change", async (t) => {
  // Given a manual show, no current schedule and an upcoming single day.
  const { page, click } = await designer(t, {clock:true});
  await click("Cancel");
  await page.evaluate(() => {
    const data = window.workspace;
    data.session = { kind:"show", manual:true, show_name:"Manual show", token:"e".repeat(32) };
    data.schedules = { a:{name:"Leap day", shows:[], annual:true, start:"2024-02-29", end:"2024-02-29"} };
    data.selection = {date:"2028-02-28", current:null, eligible:[]};
    data.calendar = {current:null, upcoming:{key:"a", start:"2028-02-29", end:"2028-02-29"}};
  });
  await reloadWorkspace(page);
  await click("Home");
  const names = page.locator(".calendar strong");
  assert.deepEqual(await names.allTextContents(), ["None", "Leap day"]);
  assert.equal(await page.locator(".calendar .dates").innerText(), "Feb 29, 2028");
  // When HA rolls the calendar forward without a new revision or playback.
  await page.evaluate(async () => {
    const data = window.workspace;
    data.selection = {date:"2028-02-29", current:"a", eligible:["a"]};
    data.calendar = {current:data.calendar.upcoming, upcoming:null};
    await document.querySelector("gemstone-roofline-studio").editor.act("sync");
  });
  // Then the same occurrence moves to Current without a duplicate Upcoming card.
  assert.deepEqual(await names.allTextContents(), ["Leap day"]);
  assert.equal(await page.locator(".calendar .dates").innerText(), "Feb 29, 2028");
  assert.equal(await page.locator(".calendar").getByText("Upcoming").count(), 0);
  assert.equal(await page.locator("[data-now] h2").innerText(), "Manual show");
  assert.deepEqual(await page.evaluate(() => window.commands.map(m => m.op)), ["load","load","status","load"]);
});

test("Show Zones suggest whole and partial runs without importing or writing automatically", async (t) => {
  // Given app selections spanning a skipped bulb, a reversed run and an unmapped address.
  const { page, click, field, picker, status, capture } = await zoneDesigner(t, {
    lower: { name: "Trim", bulbs: [1, 2, 4, 5, 10, 9, 8] },
    extra: { name: "Trim", bulbs: [2, 8, 12] },
  });
  await page.setViewportSize({ width: 320, height: 760 });
  const suggestions = page.locator(".zone-list");
  assert.match(await suggestions.innerText(), /Porch · Return/);
  assert.match(await suggestions.innerText(), /1 unmapped/);
  assert.equal(await picker.count(), 0);
  await suggestions.scrollIntoViewIfNeeded();
  await capture("zones-suggest");
  // When adopting the suggested zones and renaming one, Studio retains both native IDs.
  await click("Add all suggestions");
  assert.equal(await field("Bulb ranges").inputValue(), "1–2, 4–5, 10–8");
  assert.ok(await field("Porch").isChecked());
  assert.ok(await field("Return").isChecked());
  await field("Show Zone name").fill("Entry lights");
  assert.match(await status.innerText(), /Linked.*Gemstone · Trim/s);
  await picker.selectOption({ label: "Trim 2" });
  assert.equal(await field("Bulb ranges").inputValue(), "2, 8, 12");
  assert.ok(await field("Porch").evaluate((el) => el.indeterminate));
  assert.equal(await page.locator("[data-zone-count]").innerText(), "3 bulbs");
  assert.equal(await suggestions.count(), 0);
  await page.locator("[data-zone-count]").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await capture("zones-partial");
  assert.ok(await page.locator("gemstone-roofline-studio").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await click("Save");
  // Then only an explicit save writes the private map. The other controller is untouched.
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((msg) => msg.op), ["load", "load", "save"]);
  assert.equal(commands.at(-1).section, "maps");
  assert.deepEqual(commands.at(-1).value.show_zones, [
    { name: "Entry lights", zone: "lower", bulbs: [1, 2, 4, 5, 10, 9, 8] },
    { name: "Trim 2", zone: "extra", bulbs: [2, 8, 12] },
  ]);
  await click("Previous Show Zone");
  assert.equal(await field("Show Zone name").inputValue(), "Entry lights");
  await page.evaluate(() => { delete window.workspace.controllers["a".repeat(32)].native.extra; });
  await click("Refresh Gemstone zones");
  await click("Needs attention · Review Trim 2");
  assert.equal(await picker.inputValue(), "1");
  assert.match(await status.innerText(), /disappeared/);
  await click("Next Show Zone");
  assert.equal(await picker.inputValue(), "0");
  await page.getByRole("combobox", { name: "Controller" }).selectOption({ label: "Second" });
  await click("Show Zones");
  assert.equal(await picker.count(), 0);
  assert.match(await suggestions.innerText(), /Edge/);
});

test("Show Zones guide setup, match a different name and preserve native order in the designer", async (t) => {
  // Given an app with no zones and a two-section selection.
  const { page, click, field, picker, status, capture, fold } = await zoneDesigner(t);
  await click("Add Show Zone");
  await page.locator("[data-zone-editor] summary").click();
  await field("Show Zone name").fill("Entrance");
  const canvas = page.locator("#workspace canvas");
  const empty = await canvas.evaluate((el) => el.toDataURL());
  await field("Porch").check();
  await field("Return").check();
  assert.notEqual(await canvas.evaluate((el) => el.toDataURL()), empty);
  assert.match(await status.innerText(), /Static only.*Entrance.*1–2, 4–5, 8–10/s);
  await page.locator("[data-zone-count]").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await capture("zones-static");
  // When a later catalog refresh finds exactly those bulbs in a different order.
  await page.evaluate(() => {
    window.workspace.controllers["a".repeat(32)].native = {
      other: { name: "Entrance", bulbs: [1] },
      match: { name: "Vendor label", bulbs: [8, 9, 10, 1, 2, 4, 5] },
    };
  });
  await click("Refresh Gemstone zones");
  assert.match(await status.innerText(), /Linked.*Vendor label/s);
  await click("Save");
  await click("Shows");
  await click("New show");
  await field("Show name").fill("Summer");
  await click("+ Group");
  const dialog = await editMembers(page);
  await dialog.getByRole("checkbox",{name:/^Entrance 7 bulbs/}).check();
  await click("Individual Bulbs");
  await page.getByText("Spacing and symmetry", { exact: true }).click();
  assert.match(await dialog.getByLabel("Pattern area").innerText(), /Entrance/);
  await click("Done");
  assert.match(await page.locator(".members").innerText(), /Entrance.*Would use Vendor label/s);
  await fold("animation").click();
  await click("Moving");
  assert.match(await page.locator(".members").innerText(), /Using Vendor label/);
  await click("Static");
  assert.match(await page.locator(".members").innerText(), /Entrance/);
  await click("Stationary");
  await click("Save show");
  // Then the group has the native ID, native ordering and no private map dependencies.
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((msg) => msg.op), ["load", "load", "check_zones", "save", "save"]);
  assert.equal(commands[2].key, "a".repeat(32));
  assert.equal(commands[3].value.show_zones[0].zone, "match");
  const group = commands.at(-1).value.groups[0];
  assert.equal(group.zone, "match");
  assert.deepEqual(group.bulbs, [8, 9, 10, 1, 2, 4, 5]);
  const {sources,...playback}=group;
  assert.equal(sources[0].name,"Entrance");
  assert.ok(!JSON.stringify(playback).includes("Entrance"));
});

test("Show Zones flag drift, preserve edits on failure and require an explicit replacement", async (t) => {
  // Given a saved app link that disappears and is replaced by a different ID.
  const { page, click, field, status } = await zoneDesigner(t, {
    old: { name: "Original", bulbs: [1, 2] },
  });
  await page.locator(".zone-list button").click();
  await click("Save");
  await field("Show Zone name").fill("Private name");
  await page.evaluate(() => {
    window.offline = true;
    window.workspace.controllers["a".repeat(32)].native = {
      new: { name: "Replacement", bulbs: [2, 1] },
    };
  });
  // When a check fails, then succeeds, the editor preserves unsaved work and flags the old link.
  await click("Refresh Gemstone zones");
  await page.getByText("App offline").waitFor();
  assert.match(await status.innerText(), /Original/);
  await page.evaluate(() => { window.offline = false; });
  await click("Refresh Gemstone zones");
  assert.match(await status.innerText(), /Needs attention/);
  assert.equal(await field("Show Zone name").inputValue(), "Private name");
  await page.locator("[data-zone-editor] summary").click();
  await field("Bulb ranges").fill("");
  await field("Bulb ranges").fill("2, 1");
  assert.match(await status.innerText(), /Needs attention/);
  await click("Link Replacement · 2–1");
  await click("Save");
  // Then only the confirmed replacement is persisted. Deleting the local zone never deletes the app zone.
  assert.match(await status.innerText(), /Linked.*Replacement/s);
  page.once("dialog", (dialog) => dialog.accept());
  await click("Remove Show Zone");
  await click("Save");
  const saves = await page.evaluate(() => window.commands.filter((msg) => msg.op === "save"));
  assert.deepEqual(saves.map((msg) => msg.value.show_zones.map((item) => item.zone)), [["old"], ["new"], []]);
  assert.match(await page.locator(".zone-list").innerText(), /Replacement/);
});

test("Show Zones keep overlapping presets separate and block unrelated native effects", async (t) => {
  // Given a static selection and an overlapping one on a controller with an unrelated app zone.
  const { page, click, field, picker, fold } = await zoneDesigner(t, {
    edge: { name: "Side", bulbs: [2] },
  });
  await click("Add Show Zone");
  await page.locator("[data-zone-editor] summary").click();
  await field("Show Zone name").fill("Steps");
  await field("Bulb ranges").fill("2");
  assert.equal(await page.locator(".zone-list").count(), 0);
  await field("Bulb ranges").fill("1,4");
  assert.equal(await page.locator(".zone-list").count(), 1);
  await click("Add Show Zone");
  await page.locator("[data-zone-editor] summary").click();
  await field("Bulb ranges").fill("4,8");
  await click("Save");
  await click("Shows");
  await click("New show");
  await field("Show name").fill("Evening");
  await click("+ Group");
  const dialog=await editMembers(page);
  await dialog.getByRole("checkbox",{name:/^Steps/}).check();
  await click("Done");
  // When switching to an effect or assigning a second group would change the selection.
  await fold("animation").click();
  assert.equal(await page.getByRole("button",{name:"Moving"}).isDisabled(),true);
  assert.match(await page.locator(".members").innerText(),/No single native zone/);
  assert.match(await fold("animation").innerText(), /Static/);
  assert.match(await fold("bulbs").innerText(), /Steps/);
  await click("Show");
  await click("+ Group");
  await editMembers(page);
  await dialog.getByRole("button",{name:"Review Show Zone",exact:true}).click();
  const review = page.getByRole("dialog", { name: "Review selections" });
  assert.match(await review.innerText(), /Group 1/);
  await review.getByText("Cancel").click();
  assert.equal(await dialog.locator("input:checked").count(),0);
  await click("Individual Bulbs");
  await dialog.getByLabel("Bulb ranges").fill("8");
  await click("Done");
  await click("Save show");
  // Then only the original static membership and the corrected group are shared.
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((msg) => msg.op), ["load", "load", "save", "save"]);
  const groups = commands.at(-1).value.groups;
  assert.deepEqual(groups.map((g) => g.bulbs), [[1, 4], [8]]);
  assert.ok(groups.every((g) => !g.zone && !g.animation));
});

test("Show Zones need an explicit choice between two matching app zones", async (t) => {
  // Given two native zones containing the same pixels in different orders.
  const { page, click, field, status } = await zoneDesigner(t, {
    forward: { name: "Left <right>", bulbs: [1, 2] },
    back: { name: "Reverse", bulbs: [2, 1] },
  });
  await click("Add Show Zone");
  await page.locator("[data-zone-editor] summary").click();
  await field("Bulb ranges").fill("1-2");
  assert.match(await status.innerText(), /Needs attention/);
  assert.match(await status.innerText(), /Link Left <right>/);
  // When choosing the reverse order, then saving the map.
  await click("Link Reverse · 2–1");
  await click("Save");
  // Then keep the selected ID, the independent static order and the unselected suggestion.
  const [item] = await page.evaluate(() => window.commands.at(-1).value.show_zones);
  assert.equal(item.zone, "back");
  assert.deepEqual(item.bulbs, [1, 2]);
  assert.equal(await page.locator(".zone-list button").count(), 1);
  assert.match(await page.locator(".zone-list button").textContent(), /Left <right>/);
});

test("Joined sections follow the slope and heading of an earlier end after saving", async (t) => {
  // Given nine uphill spacings starting two units above the ground.
  const { page, click } = await designer(t);
  const field = (name) => page.getByLabel(name, { exact: true });
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  const saved = () => page.evaluate(() => Object.values(window.workspace.maps)[0].runs[1]);
  await click("Cancel");
  await click("Setup");
  await click("Edit bulbs");
  await field("Last bulb").fill("10");
  await page.locator("dialog select").selectOption("Front");
  await click("Done");
  await select("Shape").selectOption("Uphill");
  await field("Slope (°)").fill("30");
  await field("Lowest bulb").fill("2");
  // When a perpendicular return follows that slope around the corner.
  await click("Add section");
  await page.locator("dialog select").selectOption("Right");
  await field("Last bulb").fill("12");
  await click("Done");
  await select("Start at").selectOption("10");
  assert.ok(await field("Match height").isChecked());
  await click("Save");
  await page.getByText("Map saved.").waitFor();
  // Then the ends meet half a spacing beyond each lamp, even after an edit.
  const first = await saved();
  assert.deepEqual(first.join, { end: 10, height: true });
  assert.ok(Math.abs(first.x - 9.5 * Math.cos(Math.PI / 6)) < 1e-9);
  assert.equal(first.y, 0.5);
  assert.ok(Math.abs(first.height - 6.75) < 1e-9);
  await reloadWorkspace(page);
  await field("Slope (°)").fill("60");
  await select("Direction").selectOption({ label: "Left" });
  await click("Save");
  await page.getByText("Map saved.").waitFor();
  const next = await saved();
  assert.ok(Math.abs(next.x + 4.75) < 1e-9);
  assert.ok(Math.abs(next.height - 2 - 9.5 * Math.sin(Math.PI / 3)) < 1e-9);
  await click("Next section");
  await field("Match height").uncheck();
  await field("Lowest bulb").fill("3");
  await click("Save");
  assert.equal((await saved()).height, 3);
});

test("a rotation flags only the controllers that are off during a member", async t => {
  // Given a two-controller show and a second show on just one controller.
  const {page,click} = await designer(t, {overview:true});
  await click("Cancel");
  await page.evaluate(() => {
    const {shows,controllers} = window.workspace;
    const both = Object.values(shows)[0];
    shows["2".repeat(32)] = {...both, name:"Solo", groups:[both.groups[0]]};
    controllers[both.groups[1].controller].name = "Side & <annex>";
  });
  await reloadWorkspace(page);
  await click("Schedules");
  await click("New schedule");
  await page.getByLabel("Schedule name").fill("Cycle");
  await click("+ Solo");
  assert.equal(await page.locator(".member .help").count(), 0);
  // When the second controller becomes part of the rotation, the first member explains its power state.
  await click("+ Demo");
  assert.equal(await page.locator(".member .help").innerText(), "Off during this show · Side & <annex>");
  assert.equal(await page.locator(".member annex").count(), 0);
  await click("Save schedule");
  // Then no off groups or controller commands are added to the library.
  const changes = await page.evaluate(() => window.commands.filter(m=>m.op!=="load"));
  assert.deepEqual(changes.map(m => m.op), ["save"]);
  assert.deepEqual(changes[0].value.shows, ["2".repeat(32),"e".repeat(32)]);
});

test("Show and Groups tabs separate master and HA settings from per-group controls", async (t) => {
  // Given a saved show with one static group and one native group.
  const { page, click, fold, capture } = await designer(t, { overview: true });
  await seekWaveCrest(page);
  const picker = page.getByRole("combobox", { name: "Group", exact: true });
  const canvas = page.locator("#preview canvas");
  assert.equal(await picker.count(), 0);
  assert.equal(await page.getByRole("button", {name: "Show", exact: true}).getAttribute("aria-pressed"), "true");
  assert.deepEqual(await canvas.evaluate(litColours), ["green", "red"]);
  assert.equal(await page.locator(".views, .fold").count(), 0);
  assert.equal(await page.getByLabel("Group name").count(), 0);
  assert.match(await page.locator(".group-list").innerText(), /Second · Edge · 5 bulbs/);
  await capture("full-show");
  // When the user changes the master settings, jumps to a named group and edits its name.
  await page.getByLabel("Show name").fill("Evening");
  await page.getByLabel("Master brightness").fill("70");
  await page.locator(".ha-settings summary").click();
  await page.getByLabel("Speed override").check();
  await page.getByLabel("Brightness override").check();
  await click("Groups");
  assert.deepEqual(await picker.locator("option").allTextContents(), ["Outline · Static", "Motion · Wave"]);
  assert.equal(await page.locator(".show-actions .pending").getAttribute("aria-label"), "Save changes");
  await picker.selectOption({ label: "Motion · Wave" });
  assert.equal(await page.getByLabel("Show name").count(), 0);
  assert.equal(await page.getByLabel("Master brightness").count(), 0);
  assert.equal(await page.locator(".ha-settings").count(), 0);
  assert.equal(await page.locator(".fold").count(), 3);
  await page.getByLabel("Group name").fill("Edge <west>");
  assert.equal(await picker.locator("option:checked").innerText(), "Edge <west> · Wave");
  await fold("animation").click();
  await page.getByLabel("Speed", { exact: true }).fill("90");
  await click("Previous group");
  assert.equal(await page.getByLabel("Group name").inputValue(), "Outline");
  assert.equal(await page.locator(".fold[open]").count(), 0);
  await click("Show");
  assert.equal(await page.getByLabel("Show name").inputValue(), "Evening");
  await page.locator(".group-link").filter({ hasText: "Edge <west>" }).click();
  assert.equal(await page.getByLabel("Speed", { exact: true }).inputValue(), "90");
  assert.match(await page.locator(".members").textContent(), /Using Edge/);
  await click("Show");
  // Then switching scopes issued no writes and a preview still targets the complete show.
  assert.equal(await picker.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load"]);
  await click("Preview live");
  await click("Groups");
  assert.equal(await picker.inputValue(), "1");
  await click("Show");
  await click("Stop live preview");
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((m) => m.op), ["load", "preview", "stop"]);
  const value = commands[1].value;
  assert.deepEqual([value.name, value.brightness, value.allow_brightness, value.allow_speed],
    ["Evening", 179, true, true]);
  assert.deepEqual(value.groups.map((g) => g.name), ["Outline", "Edge <west>"]);
  assert.equal(value.groups[1].speed, 90);
});

test("group creation opens membership, and blank names fall back to numbered labels", async (t) => {
  // Given a new show on a narrow screen, starting with no implicit controller assignment.
  const { page, click, button } = await designer(t, { overview: true });
  await page.setViewportSize({ width: 320, height: 700 });
  await click("Cancel");
  await click("Shows");
  await click("New show");
  const picker = page.getByRole("combobox", { name: "Group", exact: true });
  await click("Groups");
  assert.ok(await button("Save show").isDisabled());
  assert.ok(await button("Save private draft").isDisabled());
  assert.equal(await button("Next group").isDisabled(), true);
  assert.equal(await button("Preview live").isDisabled(), true);
  assert.ok(await picker.isDisabled());
  await click("Show");
  // When the user adds a group, assigns bulbs and fixes a bad address before navigating.
  await page.getByLabel("Show name").fill("New");
  await click("+ Group");
  const dialog=await editMembers(page,"bulbs");
  const bulbs=dialog.getByLabel("Bulb ranges");
  assert.equal(await bulbs.isVisible(), true);
  await bulbs.fill("13");
  await click("Done");
  assert.match(await dialog.getByRole("alert").innerText(),/1 to 12/);
  assert.equal(await picker.inputValue(), "0");
  assert.equal(await bulbs.inputValue(), "13");
  await bulbs.fill("2, 4");
  await click("Done");
  const name = page.getByRole("textbox", { name: "Group name" });
  await name.fill("A very long group name ".repeat(3));
  assert.ok(await page.locator("gemstone-roofline-studio").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await name.fill("");
  assert.ok(await button("Previous group").isDisabled());
  await click("New group");
  await setRanges(page,"5");
  assert.equal(await page.locator(".show-actions .pending").getAttribute("aria-label"), "Save show");
  assert.ok(await page.locator("gemstone-roofline-studio").evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await picker.locator("option").allTextContents(), ["Group 1 · Static", "Group 2 · Static"]);
  await click("Remove group");
  assert.equal(await picker.inputValue(), "0");
  await click("Preview live");
  // Then the remaining unnamed group has a valid fallback in the payload.
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((m) => m.op), ["load", "preview"]);
  const [group] = commands[1].value.groups;
  assert.equal(group.name, "Group 1");
  assert.deepEqual(group.bulbs, [2, 4]);
});

test("a static group can copy a zone and return to Show for a missing name", async (t) => {
  // Given a new show with an unnamed group on a controller with native zones.
  const { page, click } = await designer(t, { overview: true });
  await click("Cancel");
  await click("Shows");
  await click("New show");
  await click("+ Group");
  const editor=await editMembers(page,"zone","Second");
  // When the user copies a native range using the individual pattern tool.
  await click("Individual Bulbs");
  await editor.locator("summary").click();
  await editor.getByLabel("Pattern area").selectOption({label:"Show Zone End"});
  await editor.getByLabel("Spacing",{exact:true}).fill("1");
  await click("Use pattern");
  assert.equal(await editor.getByLabel("Bulb ranges").inputValue(),"6–8");
  await editor.getByLabel("Bulb ranges").fill("6, 8");
  await click("Done");
  await click("Preview live");
  // Then the designer requests the show name before sending only the edited static bulbs.
  assert.equal(await page.locator("#show-scope").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load"]);
  await page.getByLabel("Show name").fill("Example");
  await click("Preview live");
  const group = await page.evaluate(() => window.commands.at(-1).value.groups[0]);
  assert.deepEqual(group.bulbs, [6, 8]);
  assert.equal(group.name, "Group 1");
  assert.equal(group.zone, undefined);
  assert.equal(group.animation, undefined);
});

test("Editing works without maps and folds retain current values", async (t) => {
  // Given a narrow screen and no saved geometry.
  const { page, button, click, fold, capture } = await designer(t, { unmapped: true });
  const canvas = page.locator("#preview canvas");
  assert.deepEqual(await canvas.evaluate(litColours), ["red"]);
  await click("Full 3D");
  await page.getByText(/Save a map in Setup/).waitFor();
  await click("Editing");
  // When the selected group changes and its palette, level and native settings are edited.
  await click("Next group");
  await seekWaveCrest(page);
  assert.deepEqual(await canvas.evaluate(litColours), ["green"]);
  await fold("colours").click();
  await page.getByLabel("Relative brightness", { exact: false }).fill("50");
  await click("+ Colour");
  await fold("colours").click();
  await fold("animation").click();
  await page.getByLabel("Effect").selectOption("chase");
  await page.getByLabel("Speed", { exact: true }).fill("64");
  await page.getByLabel("Reverse direction").check();
  await click("Edit background");
  await page.locator(".palette-editor summary").click();
  await page.getByLabel("Background white").fill("20");
  await fold("animation").click();
  await capture("folds");
  // Then the summaries and drawing follow the edits with no playback command.
  assert.equal(await fold("colours").locator("i").count(), 2);
  assert.match(await fold("colours").innerText(), /50% group/);
  assert.match(await fold("animation").innerText(), /Animation · Chase/);
  assert.match(await fold("animation").innerText(), /Moving · Speed 64 · Reverse/);
  assert.match(await fold("bulbs").innerText(), /Second · Edge · 5 bulbs/);
  assert.deepEqual(await canvas.evaluate(litColours), []);
  assert.equal(await button("Editing").getAttribute("aria-pressed"), "true");
  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load"]);
});

test("Animation distinguishes an unreachable controller from unsupported firmware", async (t) => {
  // Given the same native zone with three different controller diagnostics.
  for (const [secondary, reason] of [
    [{ lan: false, firmware: "" }, "unavailable locally"],
    [{ lan: true, firmware: "" }, "Could not read firmware locally"],
    [{ lan: true, firmware: "1.0.9" }, "1.0.9 is unsupported"],
  ]) {
    const { page, button, click, fold } = await designer(t, { secondary });
    // When the operator inspects the animated group.
    await click("Next group");
    await fold("animation").click();
    // Then show the appropriate reason without starting playback.
    assert.ok((await page.locator('[data-fold="animation"]').innerText()).includes(reason));
    assert.ok(await button("Moving").isDisabled());
    assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load"]);
  }
});

test("one Animation section filters effects and keeps the active native zone", async (t) => {
  // Given a static group without app zones and another with two native zones.
  const { page, button, click, fold, capture } = await designer(t);
  const effect = page.getByRole("combobox", { name: "Effect", exact: true });
  await page.setViewportSize({ width: 320, height: 720 });
  assert.deepEqual(await page.locator(".fold").evaluateAll((nodes) => nodes.map((n) => n.dataset.fold)),
    ["colours", "animation", "bulbs"]);
  await fold("animation").click();
  assert.match(await fold("animation").innerText(), /Animation · Static/);
  assert.equal(await button("Stationary").isDisabled(), true);
  assert.equal(await button("Moving").isDisabled(), true);
  assert.equal(await page.getByLabel("Speed", { exact: true }).count(), 0);
  // When a user selects a different zone and explores both effect categories.
  await click("Next group");
  await fold("animation").click();
  await fold("bulbs").click();
  const dialog=await editMembers(page);
  await dialog.getByLabel(/Edge/).uncheck();
  await dialog.getByLabel(/End/).check();
  await click("Done");
  await click("Stationary");
  assert.deepEqual(await effect.locator("option").allTextContents(), ["Pulse", "Fade", "Multi Pulse", "Accent"]);
  await effect.selectOption("multipulse");
  await page.getByLabel("Speed", { exact: true }).fill("80");
  await click("Moving");
  assert.deepEqual(await effect.locator("option").allTextContents(), ["Wave", "Chase"]);
  await effect.selectOption("chase");
  await click("Stationary");
  await capture("stationary");
  // Then the category remembers its effect and the actual native zone remains selected.
  assert.match(await page.locator(".members").innerText(),/Using End/);
  assert.match(await fold("animation").innerText(), /Animation · Multi Pulse/);
  assert.match(await fold("animation").innerText(), /Stationary · Speed 80/);
  assert.equal(await page.locator("gemstone-roofline-studio").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await page.locator(".fold").count(), 3);
  await click("Preview live");
  const [load, preview] = await page.evaluate(() => window.commands);
  assert.equal(load.op, "load");
  assert.equal(preview.op, "preview");
  const g = preview.value.groups[1];
  assert.deepEqual([g.animation, g.zone, g.bulbs, g.speed], ["multipulse", "end", [6, 7, 8], 80]);
  assert.equal(g.bulb_levels, undefined);
});

test("animation speed keeps native steps in sync with the slider and percentage", async (t) => {
  // Given a saved group at the midpoint on both wide and narrow screens.
  const { page, click, button, fold, capture } = await designer(t);
  await click("Next group");
  await fold("animation").click();
  const number = page.getByLabel("Speed", { exact:true });
  const slider = page.getByRole("slider", { name:"Adjust speed" });
  const readout = page.locator(".animation-speed output");
  const check = async (value, percentage) => {
    assert.equal(await number.inputValue(), String(value));
    assert.equal(await slider.inputValue(), String(value));
    assert.equal(await readout.textContent(), percentage);
  };
  for (const width of [820, 320]) {
    await page.setViewportSize({width, height:900});
    await check(128, "50%");
    const [left, middle, right] = await Promise.all([number, slider, readout].map(el => el.boundingBox()));
    assert.ok(left.width <= 60 && left.x + left.width < middle.x && middle.x + middle.width < right.x);
    assert.ok(left.y === middle.y && right.y === middle.y && right.x + right.width <= width);
    await fold("animation").evaluate(el => el.scrollIntoView({block:"start"}));
    await capture("speed-" + width);
  }
  // When the user types a value, then adjusts it with the slider.
  await number.fill("64");
  await check(64, "25%");
  await slider.tap({position:{x:8,y:22}});
  await check(0, "0%");
  await slider.press("Home");
  await check(0, "0%");
  await slider.press("End");
  await check(255, "100%");
  await number.fill("256");
  assert.ok(await button("Save private copy").isDisabled());
  await slider.press("ArrowLeft");
  await check(254, "100%");
  await number.fill("128");
  assert.ok(await button("Save private copy").isDisabled());
  await slider.press("ArrowLeft");
  await check(127, "50%");
  // Then the draft preserves the exact step even when the percentage hasn't changed.
  await click("Save private copy");
  assert.equal(await page.evaluate(() => window.commands.find(m => m.op === "save").value.groups[1].speed), 127);
});

test("native bulb settings are optional and follow only the selected animation", async (t) => {
  // Given a group with access to app effects with different parameter layouts.
  const { page, click, fold, capture, button } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => window.workspace.effects.push("glitter","isofade","smooth","pyramid_chase","gradient_wave"));
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  await click("Next group");
  await fold("animation").click();
  const effect = page.getByRole("combobox", { name:"Effect", exact:true });
  const custom = page.getByRole("checkbox", {name:/^Custom/});
  const field = name => page.getByLabel(name, {exact:true});
  // When each effect is selected the controller defaults apply until explicitly changed.
  await effect.selectOption("gradient_wave");
  assert.equal(await custom.count(), 0);
  await fold("animation").evaluate(el => el.scrollIntoView({block:"start"}));
  await capture("gradient-wave");
  await click("Stationary");
  await effect.selectOption("glitter");
  assert.equal(await custom.isChecked(), false);
  await custom.check();
  await field("Active bulbs").fill("101");
  assert.ok(await button("Save private copy").isDisabled());
  await field("Active bulbs").fill("80");
  await field("Reverse fade").check();
  await capture("glitter");
  await click("Save private copy");
  for (const animation of ["accent", "isofade", "smooth", "pyramid_chase"]) {
    if (animation === "smooth") await click("Moving");
    await effect.selectOption(animation);
    assert.equal(await custom.isChecked(), false);
    await custom.check();
    if (animation === "accent" || animation === "isofade") {
      assert.equal(await field("Speed").count(), animation === "accent" ? 0 : 1);
      await field("Bulbs on").fill("2");
      await field("Bulbs off").fill("3");
    } else {
      await field("Colour (bulbs)").fill("4");
      await field(animation === "smooth" ? "Gap (bulbs)" : "Pyramid (bulbs)").fill("6");
    }
    await click("Save private copy");
  }
  await custom.uncheck();
  await click("Save private copy");
  // Then no stale fields survive an effect change or a return to controller defaults.
  assert.deepEqual(await page.evaluate(() => window.commands.filter(m => m.op === "save")
    .map(m => m.value.groups[1].effect_settings)), [
    { reverse_fade:1, active_pct:80 }, { on_length:2, off_length:3 }, { on_length:2, off_length:3 },
    { color_length:4, spacing:6 }, { pyramid_length:6, color_length:4 }, undefined,
  ]);
});

test("custom settings follow their effect and decimal brightness keeps precision", async (t) => {
  // Given a saved animation with no custom settings.
  const { page, click, fold } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => window.workspace.effects.push("fireworks", "tremor"));
  await reloadWorkspace(page);
  await click("Open Demo");
  await page.getByLabel("Master brightness").fill("45.9");
  await click("Groups");
  await click("Previous group");
  await fold("animation").click();
  const effect = page.getByRole("combobox", { name: "Effect", exact: true });
  const custom = page.getByLabel("Custom settings");
  // When the operator edits the rocket colour, then changes the effect.
  await effect.selectOption("fireworks");
  assert.equal(await custom.isChecked(), false);
  await custom.check();
  await page.getByLabel("Firework count").fill("6");
  await page.getByLabel("Rocket travel (%)").fill("35");
  await click("Edit rocket colour");
  await page.locator(".palette-editor summary").click();
  await page.getByLabel("Rocket colour", { exact: true }).fill("#112243");
  await page.getByLabel("Rocket white").fill("128");
  await click("Save private copy");
  await click("Stationary");
  await effect.selectOption("tremor");
  assert.equal(await custom.isChecked(), false);
  await custom.check();
  await page.getByLabel("Intensity (%)").fill("40");
  await click("Save private copy");
  await click("Static");
  await click("Save private copy");
  // Then the drafts keep only their own settings. No controller action was sent.
  const saves = await page.evaluate(() => window.commands.filter((m) => m.op === "save").map((m) => m.value));
  assert.equal(saves[0].brightness, 117);
  assert.deepEqual(saves[0].groups[1].effect_settings, { count: 6, travel: 35, rocket_color: 0x80432211 });
  assert.deepEqual(saves[1].groups[1].effect_settings, { intensity: 40 });
  assert.equal(saves[2].groups[1].effect_settings, undefined);
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load", "load", "save", "save", "save"]);
});

test("individual static levels update both previews and survive selection edits", async (t) => {
  // Given a dim static group with one bright bulb and one fully dark bulb.
  const { page, click, fold, capture } = await designer(t);
  const canvas = page.locator("#preview canvas");
  const bulb = page.getByRole("combobox", { name: "Bulb number", exact: true });
  const level = page.getByLabel("Bulb brightness", { exact: true });
  await fold("colours").click();
  await page.getByLabel("Relative brightness").fill("25");
  assert.equal(await level.inputValue(), "25");
  assert.deepEqual(await canvas.evaluate(litColours), []);
  await bulb.selectOption("3");
  await level.fill("100");
  await bulb.selectOption("4");
  assert.equal(await level.inputValue(), "25");
  await level.fill("0");
  await bulb.selectOption("3");
  assert.equal(await level.inputValue(), "100");
  assert.deepEqual(await canvas.evaluate(litColours), ["red"]);
  await click("Full 3D");
  await seekWaveCrest(page);
  assert.deepEqual(await canvas.evaluate(litColours), ["green", "red"]);
  await click("Show");
  await page.getByLabel("Master brightness").fill("47");
  assert.deepEqual(await canvas.evaluate(litColours), []);
  await page.getByLabel("Master brightness").fill("100");
  await click("Groups");
  await click("Editing");
  await capture("individual");
  // When the selection is typed in reverse and a custom level is reset to its group default.
  await fold("colours").click();
  assert.match(await fold("colours").innerText(), /2 bulb overrides/);
  await fold("bulbs").click();
  const dialog=await editMembers(page,"bulbs");
  const selection=dialog.getByLabel("Bulb ranges");
  await selection.fill("");
  await selection.pressSequentially("5-3, 1");
  await click("Done");
  await fold("bulbs").click();
  await fold("colours").click();
  await bulb.selectOption("4");
  assert.equal(await level.inputValue(), "0");
  await bulb.selectOption("3");
  assert.equal(await level.inputValue(), "100");
  await click("Use group level");
  assert.equal(await level.inputValue(), "25");
  assert.deepEqual(await canvas.evaluate(litColours), []);
  await bulb.selectOption("5");
  await level.fill("90");
  await fold("bulbs").click();
  await setRanges(page,"5, 1");
  await click("Preview live");
  // Then levels follow the retained physical labels and a removed bulb cannot leak into playback.
  const writes = await page.evaluate(() => window.commands.filter((m) => m.op !== "load"));
  assert.deepEqual(writes.map((m) => m.op), ["preview"]);
  const g = writes[0].value.groups[0];
  assert.deepEqual(g.bulbs, [5, 1]);
  assert.deepEqual(g.bulb_levels, { "5": 230 });
  assert.equal(g.level, 64);
});

test("static levels stay local when trying native effects or changing controllers", async (t) => {
  // Given a group switched from a native effect to a customised static selection.
  const { page, click, fold } = await designer(t);
  await click("Next group");
  await fold("animation").click();
  await click("Static");
  await fold("bulbs").click();
  await setRanges(page,"5-1");
  await fold("colours").click();
  await page.getByLabel("Mirror colours from both ends").check();
  const level = page.getByLabel("Bulb brightness", { exact: true });
  await level.fill("45");
  // When the user tries a moving effect, then returns to static and changes controllers.
  await click("Moving");
  assert.equal(await level.count(), 0);
  await click("Preview live");
  await click("Stop live preview");
  await click("Static");
  assert.match(await page.locator(".members").innerText(), /5–1/);
  assert.equal(await level.inputValue(), "45");
  assert.equal(await page.getByLabel("Mirror colours from both ends").isChecked(), true);
  const dialog=await editMembers(page,"bulbs");
  await dialog.getByLabel("Bulb ranges").fill("");
  await click("Apply");
  await dialog.getByLabel("Controller").selectOption({label:"First"});
  await dialog.getByLabel("Bulb ranges").fill("6");
  await click("Done");
  assert.equal(await level.inputValue(), "100");
  await click("Preview live");
  // Then neither native playback nor the new controller receives the old bulb overrides.
  const groups = await page.evaluate(() => window.commands.filter((m) => m.op === "preview").map((m) => m.value.groups[1]));
  assert.deepEqual(groups.map((g) => g.bulbs), [[1, 2, 3, 4, 5], [6]]);
  assert.equal(groups[0].animation, "wave");
  assert.equal(groups[1].animation, undefined);
  assert.ok(groups.every((g) => !("bulb_levels" in g)));
});

test("Full 3D keeps wire addresses distinct and scrolls with the editor", async (t) => {
  // Given two controller maps sharing bulb numbers and one unmapped bulb.
  const { page, click, fold, capture } = await designer(t);
  const dock = page.locator("#preview"), canvas = dock.locator("canvas");
  const image = () => canvas.evaluate((node) => node.toDataURL());
  // When the user rotates, zooms and scrolls down through the controls.
  await click("Full 3D");
  await seekWaveCrest(page);
  const start = await image();
  await click("Rotate left");
  assert.ok(await image() !== start);
  const rotated = await image();
  await click("Zoom in");
  assert.ok(await image() !== rotated);
  await click("Zoom out");
  await click("Rotate right");
  await fold("colours").click();
  await fold("bulbs").click();
  await page.locator("gemstone-roofline-studio").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await capture("scrolled");
  // Then the preview scrolls out of view without losing either controller.
  assert.ok((await page.locator(".designer-head").boundingBox()).y < 0);
  const selector = await page.locator("#show-scope").boundingBox();
  assert.ok(selector.y + selector.height <= (await dock.boundingBox()).y);
  assert.deepEqual(await canvas.evaluate(litColours), ["green", "red"]);
  assert.doesNotMatch(await dock.innerText(), /unmapped/);
  await click("Preview information");
  assert.match(await dock.innerText(), /1 selected but unmapped/);
  await click("Preview information");
  for (const [width, height] of [[320, 640], [740, 360], [1200, 850]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => {
      const host = document.querySelector("gemstone-roofline-studio");
      const view = host.shadowRoot.querySelector("#preview canvas");
      return view.width === view.clientWidth * 2 && host.scrollWidth <= host.clientWidth;
    });
    assert.deepEqual(await canvas.evaluate(litColours), ["green", "red"]);
    await capture("preview-" + width);
  }
  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load"]);
});

test("the preview and group picker scroll away inside an auto-height HA panel", async (t) => {
  // Given a long editor in an auto-height custom panel beside the HA sidebar.
  const { page, fold, button, capture } = await designer(t);
  await page.evaluate(() => { document.body.style.height = "auto"; });
  await page.addStyleTag({ content: "@media (min-width: 900px) { body { padding-left: 240px } }" });
  await fold("colours").click();
  await fold("bulbs").click();
  const host = page.locator("gemstone-roofline-studio");
  const head = page.locator(".designer-head");
  // When scrolling over the editor, let the browser choose the scroll container.
  for (const [width, height] of [[1100, 800], [360, 700], [740, 360]]) {
    await page.setViewportSize({ width, height });
    await host.evaluate((el) => { el.scrollTop = 0; });
    await page.mouse.move(width - 50, height - 60);
    await page.mouse.wheel(0, 550);
    await page.waitForFunction(() =>
      window.scrollY + document.querySelector("gemstone-roofline-studio").scrollTop > 200);

    // Then only Studio scrolls and the header follows the content.
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    assert.ok((await head.boundingBox()).y < 0);
    assert.ok((await page.locator("#show-scope").boundingBox()).y < 0);
    const preview = await page.locator("#preview").boundingBox();
    assert.ok(preview.y < 0);
    await capture("panel-scroll-" + width);
  }

  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load"]);

  // When returning to the top, live controls remain together.
  await host.evaluate(el => { el.scrollTop = 0; });
  await button("Preview live").click();
  const stop = await button("Stop live preview").boundingBox();
  const apply = await button("Apply & restart").boundingBox();
  assert.ok((await head.boundingBox()).y >= 0);
  assert.equal(stop.y, apply.y);
  assert.ok(stop.y > 0 && stop.y + stop.height <= page.viewportSize().height);
  await capture("panel-scroll-live");
  await button("Stop live preview").click();
  await button("Preview live").waitFor();

  // The picker still advances one group at a time.
  await button("Next group").click();
  const field = page.getByLabel("Group name");
  assert.equal(await field.inputValue(), "Motion");
  const name = await field.boundingBox();
  assert.ok(name.y >= (await head.boundingBox()).height);
  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load", "preview", "stop"]);
});

test("compact preview exposes only the other destination and keeps details on demand", async (t) => {
  // Given the phone designer and the local Editing view.
  const { page, button, click, capture } = await designer(t);
  const dock = page.locator("#preview");
  const info = button("Preview information");
  const notes = page.locator("#preview-info");
  const box = await dock.boundingBox();
  assert.ok(box.height <= 205);
  assert.equal(await button("Preview here").count(), 0);
  assert.equal(await button("Preview live").getAttribute("aria-pressed"), null);
  assert.equal(await notes.isVisible(), false);
  assert.doesNotMatch(await dock.innerText(), /controllers|bulbs|Palette only/);
  const toggle = await button("Full 3D").boundingBox();
  const icon = await info.boundingBox();
  assert.ok(box.x + box.width - toggle.x - toggle.width < 16);
  assert.ok(box.y + box.height - toggle.y - toggle.height < 16);
  assert.ok(icon.x - box.x < 12 && icon.y - box.y < 12);
  await capture("compact");
  await info.click();
  assert.equal(await info.getAttribute("aria-expanded"), "true");
  assert.match(await notes.innerText(), /Outline · 5 bulbs/);
  await page.keyboard.press("Escape");
  assert.equal(await notes.isVisible(), false);
  // When the user switches to live preview and reads the idle guidance.
  await click("Preview live");
  await button("Preview here").waitFor();
  assert.equal(await button("Preview live").count(), 0);
  assert.equal(await dock.locator("canvas, [role=timer]").count(), 0);
  assert.equal(await button("Extend").count(), 0);
  assert.doesNotMatch(await dock.innerText(), /idle|restart sends|\d+:\d+/);
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({ width, height: 820 });
    const stop = await button("Stop live preview").boundingBox();
    const apply = await button("Apply & restart").boundingBox();
    assert.equal(stop.y, apply.y);
    assert.ok(stop.x + stop.width < apply.x);
    assert.ok((await dock.boundingBox()).height <= 116);
  }
  await info.click();
  assert.match(await notes.innerText(), /15-minute idle limit/);
  await info.click();
  await click("Preview here");
  // Then the destination flips back and opening help never sends a command.
  await button("Preview live").waitFor();
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load", "preview", "stop"]);
});

test("background renewal keeps typing and Stop available even when the reply is late", async (t) => {
  // Given playback and a delayed response to an automatic renewal.
  const { page, click, button } = await designer(t, { clock: true });
  await click("Preview live");
  await page.evaluate(() => { window.holdRenewal = true; });
  const input = page.getByLabel("Group name");
  await input.fill("Edited");
  await page.clock.fastForward(25000);
  await page.waitForFunction(() => !!window.finishRenewal);
  // When the editor keeps typing and stops the preview before the old reply arrives.
  assert.equal(await input.evaluate((node) => node.getRootNode().activeElement === node), true);
  await page.keyboard.type(" again");
  await click("Stop live preview");
  await button("Preview live").waitFor();
  await page.evaluate(() => window.finishRenewal());
  // Then the stale response cannot revive the session or overwrite the field.
  assert.equal(await input.inputValue(), "Edited again");
  assert.equal(await button("Preview here").count(), 0);
  assert.equal(await page.locator("#preview canvas").count(), 1);
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load", "preview", "extend", "stop"]);
});

test("Preview here waits for recovery and edits only reach live playback on Apply", async (t) => {
  // Given the whole show is previewed from one animated group.
  const { page, button, click, fold, capture } = await designer(t);
  await click("Next group");
  await click("Full 3D");
  await click("Preview information");
  assert.match(await page.locator("#preview-info").innerText(), /both controllers/);
  assert.match(await page.locator("#preview-info").innerText(), /medium speed/);
  await click("Preview information");
  await click("Preview live");
  await button("Stop live preview").waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
  // When editing during live playback and explicitly applying, then returning to Preview here.
  await fold("animation").click();
  await page.getByLabel("Speed", { exact: true }).fill("77");
  await click("Edit background");
  await page.locator(".palette-editor summary").click();
  await page.getByLabel("Background white").fill("90");
  await capture("live");
  const previews = () => page.evaluate(() => window.commands.filter((msg) => msg.op === "preview"));
  assert.equal((await previews()).length, 1);
  await click("Apply & restart");
  const [initial, restart] = await previews();
  assert.equal(initial.token, undefined);
  assert.equal(initial.value.groups.length, 2);
  assert.equal(initial.value.groups[1].speed, 128);
  assert.equal(restart.value.groups[1].speed, 77);
  assert.equal(restart.value.groups[1].background, 90 * 16777216);
  assert.equal(restart.token, "c".repeat(32));
  await page.evaluate(() => { window.failRestore = true; });
  await click("Preview here");
  // Then failed restoration leaves a retry control in place of the drawing.
  await button("Retry").waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
  assert.equal(await button("Preview live").count(), 0);
  assert.equal(await button("Preview here").isDisabled(), true);
  await click("Preview information");
  assert.match(await page.locator("#preview-info").innerText(), /Restoration pending/);
  await page.evaluate(() => { window.failRestore = false; });
  await click("Retry");
  await page.locator("#preview canvas").waitFor();
  assert.equal(await button("Full 3D").getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByLabel("Speed", { exact: true }).inputValue(), "77");
  const stops = await page.evaluate(() => window.commands.filter((msg) => msg.op === "stop"));
  assert.deepEqual(stops.map((msg) => msg.token), [restart.token, restart.token]);
});

test("changes renew the idle limit and expiry returns to the drawing", async (t) => {
  // Given an active preview, a change to the palette renews the timer without applying it.
  const { page, click, fold, button, capture } = await designer(t, { clock: true });
  await click("Preview live");
  assert.equal(await button("Extend").count(), 0);
  await fold("colours").click();
  await click("+ Colour");
  await page.clock.fastForward(25000);
  await page.waitForFunction(() => window.commands.some(({ op }) => op === "extend"));
  // When the user only watches the show and the simulated server restores it at expiry.
  await page.clock.fastForward(800000);
  await button("Extend").waitFor();
  assert.equal(await page.getByRole("timer").count(), 0);
  await capture("idle");
  await click("Preview information");
  await page.getByText(/Preview ending soon/).waitFor();
  await page.evaluate(() => { window.workspace.session = null; });
  await page.clock.fastForward(105000);
  // Then the local edit is still available without a restart or an extra Stop.
  await page.locator("#preview canvas").waitFor();
  assert.equal(await fold("colours").locator("i").count(), 2);
  const writes = await page.evaluate(() =>
    window.commands.map(({ op }) => op).filter((op) => !["load", "status"].includes(op)));
  assert.deepEqual(writes, ["preview", "extend"]);
});

test("invalid collapsed settings block playback without blocking Stop", async (t) => {
  // Given a live preview with a closed section containing an invalid setting.
  const { page, click, fold } = await designer(t);
  await click("Next group");
  await click("Preview live");
  await fold("animation").click();
  const speed = page.getByLabel("Speed", { exact: true });
  await speed.fill("300");
  await fold("animation").click();
  // When the user attempts to apply it, the offending field is revealed.
  await click("Apply & restart");
  assert.equal(await speed.isVisible(), true);
  assert.equal(await speed.evaluate((el) => el.validity.rangeOverflow), true);
  await click("Stop live preview");
  // Then the user can still stop and restore without restarting the show.
  await page.locator("#preview canvas").waitFor();
  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load", "preview", "stop"]);
});

test("another admin's preview cannot be replaced from the editor", async (t) => {
  // Given an existing live session started elsewhere.
  const { page, button, click } = await designer(t, { busy: true });
  // When the confirmation to stop the other session is declined.
  page.once("dialog", (dialog) => dialog.dismiss());
  await click("Preview here");
  // Then there is no write or takeover.
  assert.equal(await button("Preview live").count(), 0);
  assert.equal(await button("Apply & restart").count(), 0);
  assert.equal(await button("Extend").count(), 0);
  assert.equal(await button("Stop live preview").isVisible(), true);
  assert.deepEqual(await page.evaluate(() => window.commands.map((msg) => msg.op)), ["load"]);
});

test("switching HA accounts clears unsaved mapping work", async (t) => {
  // Given an empty library and one controller with no native zones.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--disable-logging"] });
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
  await click("Shows");
  await page.getByText("No shows here yet").waitFor();
  // When the first admin starts a map and switches accounts before saving.
  await click("Setup");
  await click("Add section");
  await page.locator("dialog select").selectOption("Rear");
  await click("Done");
  await click("Rename section");
  await page.getByLabel("Description").fill("Private edge");
  await page.evaluate(() => {
    window.panel.hass = { ...window.ha, user: { id: "second" } };
  });
  await page.getByRole("button", { name: "Turn on lighting" }).waitFor();
  // Then the second admin sees an empty map and neither session issued a write.
  await click("Setup");
  await page.getByRole("button", { name: "8 not mapped" }).waitFor();
  assert.equal(await page.getByLabel("Description").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ops), ["load", "load"]);
});

test("Setup reserves hidden ranges across zones, static bulbs and output patterns", async (t) => {
  // Given one skipped label and a mixture of usable and incompatible native zones.
  const { page, click, button, field, capture, fold } = await zoneDesigner(t, {
    visible: { name: "Visible", bulbs: [1, 2] },
    excluded: { name: "Excluded", bulbs: [2, 3] },
    cable: { name: "Cable", bulbs: [6, 7] },
  });
  await click("Track Sections");
  await click("Add section");
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.getByLabel("First bulb", { exact: true }).inputValue(), "6");
  await dialog.locator("select").selectOption("Rear");
  await dialog.getByLabel("Last bulb", { exact: true }).fill("8");
  await click("Done");
  await dialog.getByText(/Already assigned to Return/).waitFor();
  await click("Decrease Last bulb");
  await dialog.getByLabel("Hidden section").check();
  await capture("hidden");
  await click("Done");
  await click("Rename section");
  await field("Description").fill("Behind trim");
  await page.getByRole("button", { name: "2 not mapped" }).waitFor();
  assert.equal(await page.locator("[data-plan]").count(), 0);
  await click("Add section");
  assert.equal(await dialog.getByLabel("First bulb", { exact: true }).inputValue(), "11");
  await click("Cancel");
  // When the user saves the map and attempts to light hidden labels through different controls.
  await click("Show Zones");
  assert.doesNotMatch(await page.locator(".zone-list").innerText(), /Cable|Excluded/);
  await click("Add Show Zone");
  await page.locator("[data-zone-editor] summary").click();
  assert.equal(await field("Behind trim").count(), 0);
  await field("Bulb ranges").fill("7");
  assert.match(await field("Bulb ranges").evaluate((el) => el.validationMessage), /hidden/);
  await field("Bulb ranges").fill("1, 2");
  await click("Save");
  await click("Shows");
  await click("New show");
  await field("Show name").fill("Sample");
  await click("+ Group");
  await editMembers(page);
  assert.doesNotMatch(await dialog.innerText(), /Behind trim|Excluded|Cable/);
  await click("Individual Bulbs");
  const bulbs = dialog.getByLabel("Bulb ranges");
  await bulbs.fill("1,3");
  await click("Done");
  assert.match(await dialog.getByRole("alert").innerText(), /hidden/);
  await click("Undo");
  await page.getByText("Spacing and symmetry", { exact: true }).click();
  const area = page.getByRole("combobox", { name: "Pattern area" });
  assert.doesNotMatch(await area.innerText(), /Behind trim/);
  await area.selectOption({label:"Output 1"});
  await field("Spacing").fill("1");
  await click("Use pattern");
  // Then pattern picks and native effects also exclude hidden addresses.
  assert.equal(await bulbs.inputValue(), "1–2, 4–5, 8–12");
  await bulbs.fill("1,2");
  await click("Done");
  await fold("animation").click();
  await click("Moving");
  assert.match(await page.locator(".members").innerText(), /Using Visible/);
  assert.deepEqual(await page.evaluate(() => window.commands.map((c) => c.op)), ["load", "load", "save"]);
});

test("live identification is opt-in, coalesces edits and restores before discard", async (t) => {
  // Given an empty map, no live commands and an unfinished section.
  const { page, click, capture } = await designer(t, { unmapped: true });
  await page.setViewportSize({ width: 360, height: 810 });
  await click("Cancel");
  await click("Setup");
  await click("Add section");
  const dialog = page.getByRole("dialog");
  await click("Done");
  await dialog.getByText(/Choose the building side/).waitFor();
  await dialog.locator("select").selectOption("Left");
  await dialog.getByText(/alternates green and red/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.commands.map((c) => c.op)), ["load"]);
  // When rapid valid changes replace identification in the same session.
  await click("Identify live");
  await click("Increase Last bulb");
  await dialog.getByLabel("Last bulb", { exact: true }).fill("7");
  await dialog.getByLabel("Excluded bulbs").fill("3-4");
  await page.waitForFunction(() => window.commands.at(-1).value?.skip.length === 2);
  await capture("identify");
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((c) => c.op), ["load", "identify", "identify"]);
  assert.equal(commands[2].token, "c".repeat(32));
  assert.deepEqual(commands[2].value.skip, [3, 4]);
  assert.equal(commands[2].value.end, 7);
  // Then a failed restore offers a retry and the cancelled range never reaches the map.
  await page.evaluate(() => { window.failRestore = true; });
  await page.keyboard.press("Escape");
  await dialog.getByText(/Restoration pending/).waitFor();
  await page.evaluate(() => { window.failRestore = false; });
  await click("Retry restore");
  await click("Cancel");
  await page.getByRole("button", { name: "12 not mapped" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.commands.slice(3).map((c) => c.op)), ["stop", "load", "stop"]);
});

test("Setup preserves manual coordinates, Show Zones and a custom corner after saving", async (t) => {
  // Given a partial legacy map with one reusable zone.
  const { page, click, field, capture } = await zoneDesigner(t, {
    native: { name: "Entry", bulbs: [1, 2, 4, 5] },
  });
  await page.locator(".zone-list button").click();
  await click("Track Sections");
  await page.getByRole("combobox", { name: "Side", exact: true }).selectOption("Front");
  await page.getByRole("combobox", { name: "Direction" }).selectOption("custom");
  await field("Angle (°)").fill("72.5");
  await page.getByRole("combobox", { name: "Shape" }).selectOption("Uphill");
  await field("Slope (°)").fill("30");
  // When a different section is placed by side and the workspace is reloaded.
  await click("Add section");
  await page.locator("dialog select").selectOption("Right");
  await field("Last bulb").fill("7");
  await click("Done");
  await click("Save");
  await reloadWorkspace(page);
  // Then the original measured coordinates and private link are still present.
  const map = await page.evaluate(() => Object.values(window.workspace.maps)[0]);
  assert.deepEqual(map.show_zones, [{ name: "Entry", bulbs: [1, 2, 4, 5], zone: "native" }]);
  const [first, second, third] = map.runs;
  assert.deepEqual([first.start, first.end, first.x, first.y, first.peak], [1, 5, 0, 0, 0]);
  assert.equal(first.finish, 2.5);
  assert.equal(second.side, undefined);
  assert.equal(second.y, 4);
  assert.equal(third.side, "Right");
  assert.equal(third.direction, 0);
  assert.equal(third.name, "Section 3");
  assert.equal(await field("Angle (°)").inputValue(), "72.5");
  await page.setViewportSize({ width: 390, height: 850 });
  await capture("legacy");
  await field("Angle (°)").scrollIntoViewIfNeeded();
  await capture("geometry");
});

test("the Help tab preserves unsaved work and keeps Stop available", async (t) => {
  // Given a narrow editor with live playback and an unsaved edit.
  const { page, click, capture } = await designer(t);
  await page.setViewportSize({ width: 320, height: 720 });
  const nav = page.locator("nav button");
  assert.deepEqual(await nav.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))),
    ["Home", "Shows", "Schedules", "Setup", "Help"]);
  const name = page.getByLabel("Group name", { exact: true });
  await name.fill("Unsaved");
  await click("Preview live");
  // When opening Help and ending the preview.
  await click("Help");
  assert.equal(await page.locator("nav [aria-current]").getAttribute("aria-label"), "Help");
  await page.getByText("Map a section", { exact: true }).click();
  await capture("help");
  await click("Stop");
  await click("Shows");
  // Then returning keeps the active editor and never writes the draft.
  assert.equal(await name.inputValue(), "Unsaved");
  assert.deepEqual(await page.evaluate(() => window.commands.map((m) => m.op)), ["load", "preview", "stop"]);
  page.once("dialog", (dialog) => dialog.accept());
  await click("Setup");
  await click("Rename section");
  await page.getByLabel("Description").fill("New edge");
  await click("Help");
  await click("Setup");
  assert.equal(await page.getByLabel("Description").inputValue(), "New edge");
  assert.equal(await page.locator(".run-label").innerText(), "New edge");
  assert.ok(await page.locator("gemstone-roofline-studio").evaluate((el) => el.scrollWidth <= el.clientWidth));
});

test("one appearance spans controllers and round trips with legacy groups", async (t) => {
  // Given an existing two-group show and a second selection on another controller.
  const { page, click, fold } = await designer(t);
  const dialog=await editMembers(page,"bulbs","Second");
  const bulbs=dialog.getByLabel("Bulb ranges");
  await bulbs.fill("1-5");
  await click("Apply");
  const review=page.getByRole("dialog",{name:"Review selections"});
  assert.match(await review.innerText(),/Motion.*will be empty/s);
  await review.getByText("Cancel").click();
  await bulbs.fill("6-8");
  await click("Done");
  assert.match(await page.locator(".members").innerText(),/First.*1–5.*Second.*6–8/s);
  // When saved privately and reopened, the new group has a shared palette.
  await click("Save private copy");
  const draft = await page.evaluate(() => Object.values(window.workspace.drafts)[0]);
  const [group, motion] = draft.groups;
  assert.deepEqual(group.targets.map((part) => part.controller), ["a".repeat(32), "b".repeat(32)]);
  assert.deepEqual(group.targets[1].bulbs, [6, 7, 8]);
  assert.deepEqual(group.colors, [255]);
  assert.equal(motion.zone, "edge");
  assert.equal(motion.targets, undefined);
  await click("Cancel");
  await page.getByRole("list", { name: "Private drafts" }).getByRole("button", { name: "Open Demo" }).click();
  await click("Groups");
  // Then removing a selection restores the single-controller representation.
  await setRanges(page,"","Second");
  await click("Save draft");
  const saved = await page.evaluate(() => window.commands.filter((m) => m.op === "save").at(-1).value);
  assert.equal(saved.groups[0].controller, "a".repeat(32));
  assert.deepEqual(saved.groups[0].bulbs, [1, 2, 3, 4, 5]);
  assert.equal(saved.groups[0].targets, undefined);
});

async function linkedDesigner(t) {
  const ui = await designer(t);
  const { click, page } = ui;
  await click("Cancel");
  await page.evaluate(() => {
    const [first, second] = Object.keys(window.workspace.maps);
    window.workspace.controllers[first].native = {
      strip: { name: "Strip", bulbs: [2, 1] },
    };
    window.workspace.maps[first].show_zones = [
      { name: "Trim", bulbs: [1, 2], zone: "strip" }, { name: "Corner", bulbs: [2, 3] },
    ];
    window.workspace.maps[second].show_zones = [
      { name: "Edge", bulbs: [1, 2, 3, 4, 5], zone: "edge" }, { name: "End", bulbs: [6, 7, 8], zone: "end" },
    ];
  });
  await reloadWorkspace(page);
  await click("Shows");
  await click("New show");
  await page.getByLabel("Show name").fill("Two sides");
  await click("+ Group");
  return ui;
}

test("pick Show Zones together, prevent overlap and use native order per selection", async (t) => {
  // Given two controllers with private Show Zones and a new group.
  const { page, click, fold, capture } = await linkedDesigner(t);
  const dialog = page.getByRole("dialog");
  assert.equal(await page.getByLabel(/Bulbs, for example/).isVisible(), false);
  await editMembers(page);
  await dialog.getByRole("checkbox",{name:/^Trim/}).check();
  assert.equal(await dialog.getByRole("checkbox",{name:/^Corner/}).isDisabled(), true);
  await dialog.getByLabel("Controller").selectOption({label:"Second"});
  await dialog.getByLabel(/Edge/).check();
  await dialog.getByLabel(/End/).check();
  await capture("designer-zones");
  await click("Done");
  // When the appearance changes to Moving, each selection uses its exact native zone.
  assert.match(await fold("bulbs").innerText(), /3 selections · 2 controllers · 10 bulbs/);
  await fold("animation").click();
  assert.ok(await page.getByRole("button",{name:"Moving"}).isDisabled());
  assert.match(await page.locator(".members").innerText(),/No single native zone.*separate groups/s);
  await editMembers(page,"zone","Second");
  await dialog.getByLabel(/End/).uncheck();
  await click("Done");
  await click("Moving");
  await click("Save show");
  // Then the editor records both origins and sends one ordered target per controller.
  const saved = await page.evaluate(() => window.commands.at(-1).value.groups[0]);
  assert.equal(saved.animation, "wave");
  assert.deepEqual(saved.targets.map((t) => t.zone), ["strip", "edge"]);
  assert.deepEqual(saved.targets[0].bulbs, [2, 1]);
  assert.deepEqual(saved.sources.map(t=>t.name),["Trim","Edge"]);
});

test("RGBW favourites persist separately and percentage displays preserve old raw levels", async (t) => {
  // Given a legacy show with exact levels between the new percentage steps.
  const { page, click, fold, capture } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const show = Object.values(window.workspace.shows)[0];
    show.brightness = 180;
    show.groups[0].level = 44;
    show.groups[0].bulb_levels = { "3": 87 };
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  assert.equal(await page.getByLabel("Master brightness").inputValue(), "71");
  await click("Groups");
  await fold("colours").click();
  await click("Edit colour 1");
  await click("Warm white");
  await page.locator(".palette-editor summary").click();
  await page.getByLabel("White", { exact: true }).fill("150");
  await click("Save favourite");
  await capture("designer-colours");
  // When the favourite is reused and removed, only the palette is edited.
  await click("Cool white");
  await click("Favourite 1");
  await click("Remove favourite");
  await click("Save private copy");
  // Then all four channels survive, original brightness stays exact and playback never starts.
  const { commands, workspace } = await page.evaluate(() => ({ commands: window.commands, workspace: window.workspace }));
  assert.deepEqual(commands.map((c) => c.op), ["load", "load", "save", "delete", "save"]);
  assert.deepEqual(workspace.favourites, {});
  const draft = Object.values(workspace.drafts)[0];
  assert.equal(draft.brightness, 180);
  assert.equal(draft.groups[0].level, 44);
  assert.deepEqual(draft.groups[0].bulb_levels, { "3": 87 });
  assert.deepEqual(draft.groups[0].colors, [0x965aa6ff]);
  assert.deepEqual(Object.values(workspace.shows)[0].groups[0].colors, [255]);
});

test("tap a static preview bulb, adjust its level and change membership locally", async (t) => {
  // Given an existing static group with a five-bulb preview.
  const { page, click, capture } = await designer(t);
  const canvas = page.locator("#preview canvas");
  const dialog = page.getByRole("dialog");
  const jump = dialog.getByRole("spinbutton", { name: "Bulb", exact: true });
  const include = dialog.getByLabel("Include bulb");
  await canvas.click();
  assert.equal(await jump.inputValue(), "3");
  await dialog.getByLabel("Brightness").fill("25");
  await click("Bulb 2");
  await include.uncheck();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // When changes are cancelled, then applied explicitly to the same selection.
  await click("Edit individual bulbs");
  assert.equal(await include.isChecked(), true);
  await click("Bulb 3");
  assert.equal(await dialog.getByLabel("Brightness").inputValue(), "100");
  await dialog.getByLabel("Brightness").fill("25");
  await click("Bulb 2");
  await include.uncheck();
  await click("Bulb 9");
  await include.check();
  await capture("designer-bulbs");
  await click("Done");
  await click("Full 3D");
  assert.equal(await page.locator("#preview [data-action=tuneBulb]").count(), 0);
  await click("Editing");
  await click("Next group");
  assert.equal(await page.getByRole("button", { name: "Edit individual bulbs" }).isVisible(), false);
  await canvas.click();
  assert.equal(await dialog.count(), 0);
  await click("Save private copy");
  // Then edits only affect the chosen static addresses. They do not start live preview.
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map((m) => m.op), ["load", "save"]);
  assert.deepEqual(commands[1].value.groups[0].bulbs, [1, 3, 4, 5, 9]);
  assert.deepEqual(commands[1].value.groups[0].bulb_levels, { "3": 64 });
});

test("the numbered picker pages through large controllers and guards reserved addresses", async (t) => {
  // Given hidden and occupied labels on a long controller with reversed selection order.
  const { page, click, button } = await designer(t);
  await click("Cancel");
  await page.setViewportSize({ width: 320, height: 710 });
  await page.evaluate(() => {
    const key = "a".repeat(32);
    window.workspace.controllers[key].counts = [150];
    window.workspace.maps[key] = { counts: [150], runs: [{ start: 4, end: 7, hidden: true }] };
    const show = Object.values(window.workspace.shows)[0];
    show.groups[0].counts = [150];
    show.groups[0].bulbs = [3, 2, 1];
    show.groups.push({ ...show.groups[0], name: "Taken", bulbs: [9] });
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  await click("Edit individual bulbs");
  assert.equal(await button("Bulb 6 · Hidden").isDisabled(), true);
  await click("Bulb 9 · In use");
  assert.match(await page.getByRole("dialog").innerText(), /In use/);
  // When a middle bulb is toggled back on and a distant bulb is added.
  const dialog = page.getByRole("dialog");
  const include = dialog.getByLabel("Include bulb");
  await click("Bulb 2");
  await include.uncheck();
  await include.check();
  await click("Next bulbs");
  await click("Bulb 39");
  await include.check();
  const jump = dialog.getByRole("spinbutton", { name: "Bulb", exact: true });
  await jump.fill("6");
  await jump.press("Enter");
  assert.equal(await dialog.getByRole("checkbox").isDisabled(), true);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await click("Done");
  await click("Save private copy");
  // Then order is preserved and only the valid addition is recorded.
  const saved = await page.evaluate(() => window.commands.at(-1).value);
  assert.deepEqual(saved.groups[0].bulbs, [3, 2, 1, 39]);
});

test("duplicate shared shows and private drafts under independent keys without changing schedules", async (t) => {
  // Given a scheduled show with both legacy and multi-controller groups.
  const { page, click, capture } = await designer(t);
  await click("Cancel");
  const source = await page.evaluate(() => {
    const library = window.workspace;
    const [key] = Object.keys(library.shows);
    const group = library.shows[key].groups[0];
    const { controller, counts, bulbs, ...style } = group;
    library.shows[key].groups[0] = { ...style, targets: [
      { controller, counts, bulbs, bulb_levels: { "2": 38 } },
      { controller: "b".repeat(32), counts, bulbs: [9, 10] },
    ] };
    library.schedules["d".repeat(32)] = { name: "Example", shows: [key], minutes: 10 };
    return structuredClone(library);
  });
  await reloadWorkspace(page);
  await click("More actions for Demo");
  await click("Duplicate show");
  assert.equal(await page.getByLabel("Show name").inputValue(), "Demo (copy)");
  await capture("designer-copy");
  await click("Save private draft");
  await click("Cancel");
  // When the draft is duplicated and the new copy gets its own brightness and identity.
  await click("More actions for Demo (copy)");
  await click("Duplicate draft");
  await page.getByLabel("Show name").fill("Variation");
  await page.getByLabel("Master brightness").fill("40");
  await click("Save show");
  // Then neither source is overwritten and the schedule keeps its original ID.
  const { workspace, commands } = await page.evaluate(() => ({ workspace: window.workspace, commands: window.commands }));
  const [original, shared] = Object.values(workspace.shows);
  const [draft] = Object.values(workspace.drafts);
  assert.deepEqual(original, Object.values(source.shows)[0]);
  assert.deepEqual(draft, { ...original, name: "Demo (copy)" });
  assert.deepEqual(shared, { ...original, name: "Variation", brightness: 102 });
  assert.deepEqual(workspace.schedules, source.schedules);
  assert.deepEqual(commands.map((m) => m.op), ["load", "load", "save", "save"]);
  assert.equal(new Set([...Object.keys(workspace.shows), ...Object.keys(workspace.drafts)]).size, 3);
});

test("duplicate group reuses the appearance and requires new bulb ownership", async (t) => {
  // Given one native group and one static group.
  const { page, click, fold } = await designer(t, { overview: true });
  await click("Duplicate Motion");
  assert.equal(await page.getByLabel("Group name").inputValue(), "Motion (copy)");
  const dialog = await editMembers(page);
  assert.equal(await dialog.locator("input:checked").count(),0);
  await click("Review Edge");
  const review = page.getByRole("dialog", { name: "Review selections" });
  assert.match(await review.innerText(), /Motion .*will be empty and removed/);
  await review.getByText("Cancel").click();
  assert.equal(await dialog.locator("input:checked").count(),0);
  await dialog.getByLabel(/End/).check();
  await click("Done");
  await fold("colours").click();
  await click("Edit colour 1");
  await page.getByRole("group", { name: "Colour 1 options" }).getByRole("button", { name: "Amber" }).click();
  // When the existing static group is also duplicated from its own editor.
  await click("Next group");
  assert.equal(await page.getByLabel("Group name").inputValue(), "Outline");
  await fold("bulbs").click();
  await click("Duplicate group");
  await editMembers(page,"bulbs");
  const bulbs=dialog.getByLabel("Bulb ranges");
  assert.equal(await bulbs.inputValue(), "");
  await bulbs.fill("1");
  await click("Done");
  assert.match(await review.innerText(), /Outline/);
  await review.getByText("Cancel").click();
  await bulbs.fill("8, 9");
  await click("Done");
  await click("Save private copy");
  // Then each copy has its own selection and palette, with no mutation of the original.
  const groups = await page.evaluate(() => window.commands.at(-1).value.groups);
  assert.deepEqual(groups[1].colors, [65280]);
  assert.equal(groups[2].animation, "wave");
  assert.equal(groups[2].zone, "end");
  assert.deepEqual(groups[2].colors, [0x0080ff]);
  assert.deepEqual(groups[2].bulbs, [6, 7, 8]);
  assert.deepEqual(groups[3].bulbs, [8, 9]);
  assert.equal(groups[3].name, "Outline (copy)");
});

test("five static selections stay intact when the controller cannot animate all of them", async (t) => {
  // Given five disjoint Show Zones on one supported controller.
  const { page, click, fold } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const key = "a".repeat(32);
    const zones = [1, 2, 3, 4, 5].map((n) => ({ name: "Strip " + n, bulbs: [n] }));
    window.workspace.maps[key].show_zones = zones;
    window.workspace.controllers[key].native = Object.fromEntries(zones.map((zone) => [zone.name, zone]));
  });
  await reloadWorkspace(page);
  await click("Shows");
  await click("New show");
  await page.getByLabel("Show name").fill("Five strips");
  await click("+ Group");
  await editMembers(page);
  for (const box of await page.getByRole("dialog").getByRole("checkbox").all()) await box.check();
  await click("Done");
  // When the user requests an effect that would exceed the per-controller limit.
  await fold("animation").click();
  assert.ok(await page.getByRole("button",{name:"Moving"}).isDisabled());
  assert.match(await page.locator(".members").innerText(), /No single native zone/);
  await click("Save private draft");
  // Then the switch is atomic and the draft remains static.
  const [group] = await page.evaluate(() => window.commands.at(-1).value.groups);
  assert.equal(group.animation, undefined);
  assert.deepEqual(group.targets.map((t) => t.bulbs), [[1], [2], [3], [4], [5]]);
  assert.ok(group.targets.every((t) => !t.zone));
});

test("elevation, Full 3D and standalone paint the same Chase frame in each native zone's order", async t => {
  // Given one group with different native wiring on two controllers. The first wall
  // contains only two bulbs, so a renderer restarting the order on that wall fails.
  const { page, click } = await designer(t, {overview:true});
  await click("Cancel");
  await page.evaluate(() => {
    const {controllers, maps, shows} = window.workspace;
    const [first, second] = Object.keys(controllers);
    const targets = [first, second].map((controller, i) => {
      const bulbs = i ? [2,4,1,3] : [3,1,4,2];
      controllers[controller].native.edge = {name:"Edge", bulbs};
      const run = {...maps[controller].runs[0], peak:0, x:4*i, start:1, end:4, side:"Front"};
      maps[controller].runs = i ? [run] : [{...run,end:2}, {...run,x:2,start:3,side:"Rear"}];
      return {controller, zone:"edge", counts:[12], bulbs};
    });
    Object.values(shows)[0].groups = [{name:"Ribbon", colors:[255,65280,65535,0xffffff],
      animation:"chase", targets, level:255, speed:0, reverse:false}];
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  const readFrame = count => page.locator("#preview canvas").evaluate((canvas, count) => {
    const editor = document.querySelector("gemstone-roofline-studio").editor;
    Object.assign(editor.camera, {paused:editor.camera.start + 400, angle:0, zoom:1});
    editor.paintDock();
    const ctx = canvas.getContext("2d");
    return Array.from({length:count}, (_, i) => {
      const x = 26 + i * (canvas.width - 52) / (count - 1);
      const [r,g,b] = ctx.getImageData(x, canvas.height / 2, 1, 1).data;
      return r + 256*g + 65536*b;
    });
  }, count);
  // At the screen's midpoint pace Chase advances one bulb despite a saved speed
  // of zero. The rear elevation also mirrors the wall.
  const expected = [255,65535,0xffffff,65280, 65280,0xffffff,65535,255];
  assert.deepEqual(await readFrame(2), expected.slice(0,2));
  await page.getByLabel("Group elevation").selectOption({label:"1 · First · Rear"});
  assert.deepEqual(await readFrame(2), expected.slice(2,4).reverse());
  await page.getByLabel("Group elevation").selectOption({label:"2 · Second · Front"});
  assert.deepEqual(await readFrame(4), expected.slice(4));
  // Then full views agree with the individual walls, with no light commands.
  await click("Full 3D");
  assert.deepEqual(await readFrame(8), expected);
  await click("Cancel");
  await click("Preview Demo");
  assert.deepEqual(await readFrame(8), expected);
  assert.ok(await page.evaluate(() => window.commands.every(m => ["load","status"].includes(m.op))));
});

test("Motionless and Accent stay fixed while Gradient has a running preview", async t => {
  // Given a native effect on a saved zone with a two-colour palette.
  const {page, button, click, fold} = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    window.workspace.effects.push("motionless", "gradient");
    Object.values(window.workspace.shows)[0].groups = [{...Object.values(window.workspace.shows)[0].groups[1],
      animation:"motionless", colors:[255,65280]}];
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await page.locator(".ha-settings summary").click();
  assert.equal(await page.getByLabel("Speed override").count(), 0);
  await click("Groups");
  await fold("animation").click();
  const effect = page.getByRole("combobox", { name:"Effect", exact:true });
  // When selecting fixed native effects, no timer, speed or pause control is needed.
  for (const id of ["motionless","accent"]) {
    await effect.selectOption(id);
    assert.equal(await button("Stationary").getAttribute("aria-pressed"), "true");
    assert.equal(await page.getByLabel("Speed", {exact:true}).count(), 0);
    assert.equal(await button("Pause animation").isVisible(), false);
  }
  // Then a moving gradient restores the timed preview and keeps the zone.
  await click("Moving");
  await effect.selectOption("gradient");
  assert.ok(await button("Pause animation").isVisible());
  assert.equal(await page.getByLabel("Speed", {exact:true}).inputValue(), "128");
  await click("Save private copy");
  const [saved] = await page.evaluate(() => Object.values(window.workspace.drafts)[0].groups);
  assert.deepEqual([saved.animation,saved.zone,saved.bulbs], ["gradient","edge",[1,2,3,4,5]]);
});

test("local effects share the site and side previews, with a landscape player", async t => {
  // Given two controllers and an animated selection on a mapped wall.
  const { page, click, button, capture } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    for (const map of Object.values(window.workspace.maps)) map.runs[0].side = "Front";
    Object.values(window.workspace.shows)[0].groups[1].animation = "tremor";
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  await click("Previous group");
  const canvas = page.locator("#preview canvas");
  const image = () => canvas.evaluate(c => c.toDataURL());
  const moving = async () => {
    const frame = await image();
    await page.waitForFunction(frame => document.querySelector("gemstone-roofline-studio")
      .shadowRoot.querySelector("#preview canvas").toDataURL() !== frame, frame);
  };
  // When pausing an elevation, changing view, expanding and returning to an edit.
  assert.equal(await page.getByLabel("Group elevation").locator("option:checked").innerText(), "Front");
  await moving();
  await click("Pause animation");
  const paused = await image();
  await page.waitForTimeout(130);
  assert.equal(await image(), paused);
  await click("Resume animation");
  await click("Full 3D");
  await moving();
  await page.getByLabel("Group name").fill("Changed");
  await click("Expand preview");
  await click("Close");
  assert.equal(await page.getByLabel("Group name").inputValue(), "Changed");
  page.once("dialog", dialog => dialog.accept());
  await click("Cancel");
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.setViewportSize({width:780, height:360});
  await click("Preview Demo");
  await moving();
  // Then the player fills the viewport, preserves edits in the editor and sends no light commands.
  await capture("site-landscape");
  assert.ok((await canvas.boundingBox()).width > 750);
  assert.ok((await canvas.boundingBox()).height > 330);
  await click("Reset view");
  await click("Back to shows");
  assert.ok(await button("Open Demo").isVisible());
  assert.ok(await page.evaluate(() => window.commands.every(m => m.op === "load" || m.op === "status")));
});

test("compact categories and buildings use separate setup lists", async t => {
  // Given one show without a category and a pair of controllers.
  const {page,click,capture}=await designer(t);
  await click("Cancel");
  await click("Setup");
  await click("Buildings");
  for (const name of ["First", "Second"]) {
    await click("Add building");
    assert.ok(await page.getByRole("button",{name:"Save",exact:true}).isDisabled());
    await page.getByLabel("Building name").fill(name);
    await page.getByRole("checkbox", {name}).check();
    if (name === "Second") {
      await page.getByLabel("Relative to").selectOption({label:"First"});
      await page.getByLabel("Gap (ft)").fill("12");
      await page.getByLabel("Front faces").selectOption("East");
    }
    await click("Save");
  }
  const sites = await page.evaluate(() => window.workspace.buildings);
  assert.equal(sites[1].relative, sites[0].id);
  assert.equal(sites[1].gap, 12);
  assert.equal(sites[1].rotation, -90);
  await click("Edit Second");
  const save = page.getByRole("button",{name:"Save",exact:true});
  assert.equal(await page.getByLabel("Front faces").inputValue(),"East");
  await page.getByLabel("Front faces").selectOption("North");
  assert.ok(await save.isEnabled());
  await page.getByLabel("Front faces").selectOption("East");
  assert.ok(await save.isDisabled());
  await click("Cancel");
  // When a category is created and assigned, the row moves without a new show ID.
  await click("Show Categories");
  await click("Add category");
  await page.getByLabel("Category name").fill("Decorative");
  await click("Save");
  await click("Edit Decorative");
  await page.getByLabel("Category name").fill("Special");
  await click("Save");
  await click("Shows");
  await click("Open Demo");
  await page.getByLabel("Show category").selectOption({label:"Special"});
  page.once("dialog", dialog => dialog.accept());
  await click("Save changes");
  await capture("categories");
  await click("Special · 1");
  assert.equal(await page.locator(".show-row").isVisible(), false);
  await page.getByLabel("Filter by category").selectOption({label:"Special"});
  // Then filtering reveals the match without losing the collapsed state.
  assert.equal(await page.locator(".show-row").isVisible(), true);
  await page.getByLabel("Filter by category").selectOption("");
  assert.equal(await page.locator(".show-row").isVisible(), false);
  assert.equal(await page.evaluate(() => Object.keys(window.workspace.shows).length), 1);
});

test("zone favourites and visual selection share visible wall membership", async t => {
  // Given one mapped controller with an existing zone and an excluded lamp.
  const {page, click, fold, capture} = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const map = Object.values(window.workspace.maps)[0];
    map.runs[0].side = "Front";
    map.runs[0].skip = [10];
    map.show_zones = [{name:"West", bulbs:[1]}, {name:"East", bulbs:[2]}];
  });
  await reloadWorkspace(page);
  await click("Setup");
  await click("Show Zones");
  const picker = page.locator("#zone-scope");
  assert.deepEqual(await picker.locator("option").allTextContents(), ["East", "West"]);
  await click("Next Show Zone");
  await click("Favourite zone");
  assert.deepEqual(await picker.locator("option").allTextContents(), ["★ West","East"]);
  // When the wall is selected, both the zone editor and the designer use the same exclusions.
  await click("Select by elevation");
  await click("Run · 1/11");
  await click("Done");
  assert.equal(await page.locator("[data-zone-count]").textContent(), "11 bulbs");
  await click("Save");
  await click("Shows");
  await click("Open Demo");
  await click("Groups");
  await fold("bulbs").click();
  const dialog=await editMembers(page);
  await capture("visual");
  assert.match(await dialog.locator(".walls").innerText(),/5\/11/);
  await click("Individual Bulbs");
  await dialog.getByLabel("Bulb ranges").fill("");
  await click("Apply");
  const selection = dialog.locator("canvas");
  const {width,height} = await selection.boundingBox();
  await selection.click({position:{x:13, y:height / 2 + (width - 26) * 5 / 22}});
  assert.equal(await dialog.getByLabel("Bulb ranges").inputValue(),"1");
  await click("Done");
  page.once("dialog", dialog => dialog.accept());
  await click("Save changes");
  // Then only the tapped lamp remains and the starred zone still has all visible lamps.
  const state = await page.evaluate(() => window.workspace);
  assert.deepEqual(Object.values(state.shows)[0].groups[0].bulbs, [1]);
  const zone = Object.values(state.maps)[0].show_zones[0];
  assert.equal(zone.favourite, true);
  assert.equal(zone.bulbs.length, 11);
  assert.ok(!zone.bulbs.includes(10));
});

test("a larger Show Zone moves mixed ownership as one selection with review and undo", async t => {
  // Given a zone with two free addresses, two in this group and one in another.
  const {page, click, button, fold} = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const [key] = Object.keys(window.workspace.maps);
    const show = Object.values(window.workspace.shows)[0];
    const first = show.groups[0];
    first.bulbs = [1,2];
    first.bulb_levels = {1:0};
    show.groups.push({...first, name:"Band", bulbs:[3,6,7], bulb_levels:{3:44,6:77}});
    window.workspace.maps[key].show_zones = [{name:"Combined",bulbs:[1,2,3,4,5]}];
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  await fold("bulbs").click();
  const add = async () => {
    await editMembers(page);
    await click("Review Combined");
  };
  await add();
  const review = page.getByRole("dialog",{name:"Review selections"});
  assert.match(await review.innerText(), /Band \(Group 3\)/);
  await review.getByText("Cancel").click();
  await page.locator(".editor-footer").getByText("Cancel").click();
  assert.ok(await button("Save private copy").isDisabled());
  // When accepted, there is one larger zone. Undo recovers the original document.
  await add();
  await click("Move & add");
  assert.equal(await page.locator(".candidate input:checked").count(),1);
  await click("Undo");
  await click("Done");
  assert.ok(await button("Save private copy").isDisabled());
  await add();
  await click("Move & add");
  await click("Done");
  assert.match(await page.locator(".members").innerText(), /Combined/);
  await click("Save private copy");
  // Then controller identity, the hidden originals and surviving overrides are intact.
  const groups = await page.evaluate(() => window.commands.at(-1).value.groups);
  assert.deepEqual(groups[0].bulbs, [1,2,3,4,5]);
  assert.deepEqual(groups[0].bulb_levels, {1:0,3:44});
  assert.equal(groups[1].zone, "edge");
  assert.deepEqual(groups[2].bulbs, [6,7]);
  assert.deepEqual(groups[2].bulb_levels, {6:77});
});

test("repeat mouse and touch drags reorder colours without opening their editor", async t => {
  // Given three distinct swatches and levels, with the colour list collapsed to rows.
  const { page, click, fold } = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    const group = Object.values(window.workspace.shows)[0].groups[0];
    group.colors = [255, 65280, 16711680];
    group.color_levels = [255, 128, 64];
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  await fold("colours").click();
  const handles = page.locator(".palette-row[data-slot] .handle");
  const editor = page.locator(".palette-editor");
  await handles.first().tap();
  assert.equal(await editor.count(), 0);
  const point = async index => {
    const r = await handles.nth(index).boundingBox();
    return {x:r.x+r.width/2, y:r.y+r.height/2};
  };
  // When a mouse drag is followed by a touch drag, each move leaves the rows compact.
  await handles.first().evaluate(el => el.scrollIntoView({block:"center"}));
  const first = await point(0), last = await point(2);
  await page.mouse.move(first.x,first.y);
  await page.mouse.down();
  await page.mouse.move(last.x,last.y,{steps:8});
  await page.mouse.up();
  assert.equal(await editor.count(),0);
  const touch = await page.context().newCDPSession(page);
  const send = (type,touchPoints) => touch.send("Input.dispatchTouchEvent",{type,touchPoints});
  await send("touchStart",[await point(1)]);
  await send("touchMove",[await point(0)]);
  await send("touchEnd",[]);
  assert.equal(await editor.count(),0);
  // Then a deliberate edit still opens and both drags preserved the paired levels.
  await click("Edit colour 1");
  assert.equal(await page.getByLabel("Colour brightness").inputValue(),"25");
  await click("Save private copy");
  const g = await page.evaluate(()=>window.commands.at(-1).value.groups[0]);
  assert.deepEqual(g.colors,[16711680,65280,255]);
  assert.deepEqual(g.color_levels,[64,128,255]);
});

test("a compact palette moves brightness with each colour and tracks unsaved changes", async t => {
  // Given a saved palette, opening controls alone must not dirty the show.
  const {page, click, button, fold} = await designer(t);
  const save = button("Save private copy");
  await fold("colours").click();
  assert.equal(await page.locator(".palette-editor").count(),0);
  await click("Edit colour 1");
  assert.ok(await save.isDisabled());
  const level = page.getByLabel("Colour brightness");
  await level.fill("0");
  assert.ok(await save.isEnabled());
  await level.fill("100");
  assert.ok(await save.isDisabled());
  // When the first colour is duplicated, dimmed and moved.
  await click("Duplicate colour 1");
  await click("Amber");
  await level.fill("50");
  await click("Move colour up");
  assert.equal(await page.locator(".palette-editor").count(),1);
  assert.ok(await button("Move colour up").isDisabled());
  assert.equal(await page.locator(".show-actions .pending").count(), 1);
  assert.ok(await button("Save changes").evaluate(el=>el.classList.contains("pending")));
  await click("Save private copy");
  // Then the draft includes its own ordered levels. Publishing is still available.
  assert.ok(await save.isDisabled());
  assert.ok(await button("Save changes").isEnabled());
  const g = await page.evaluate(()=>window.commands.at(-1).value.groups[0]);
  assert.deepEqual(g.color_levels,[128,255]);
  assert.equal(g.colors[1],255);
  assert.notEqual(g.colors[0],255);
});

async function playingEditor(t, {draft = false, temporary = false} = {}) {
  const ui = await designer(t);
  const {page, click} = ui;
  await click("Cancel");
  await page.evaluate(({draft,temporary}) => {
    const w = window.workspace;
    const key = Object.keys(w.shows)[0], preset = "c".repeat(32);
    w.schedules[preset] = {name:"Mix",shows:[key],minutes:15,order:"random"};
    w.session = {kind:"schedule",schedule_id:preset,key:preset,show_name:"Demo",show_id:key,
      manual:false,token:"b".repeat(32),index:0,due:Date.now()/1000+180,
      restart_id:temporary ? null : "a".repeat(32),override:temporary ? "Brief" : null};
    if (draft) w.drafts["d".repeat(32)] = {...structuredClone(w.shows[key]),brightness:95};
  },{draft,temporary});
  await reloadWorkspace(page);
  await page.getByRole("list",{name:draft ? "Private drafts" : "Shows"})
    .getByRole("button",{name:"Open Demo"}).click();
  if (!draft) await page.getByLabel("Master brightness").fill("40");
  return ui;
}

test("sharing the scheduled show offers a non-disruptive save and binds restart to the displayed occurrence", async t => {
  // Given a pending change to the current show on a small phone.
  const {page,click,capture} = await playingEditor(t);
  await page.setViewportSize({width:320,height:568});
  await click("Save changes");
  const dialog = page.getByRole("dialog");
  assert.match(await dialog.innerText(),/next show starts at .* either way/);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth <= el.clientWidth));
  await capture("restart-scheduled");
  await dialog.getByText("Cancel").click();
  assert.equal(await page.evaluate(()=>window.commands.some(m=>m.op==="save")),false);
  // When the user requests restart, a single save carries the original playback identity.
  await click("Save changes");
  await click("Save & restart");
  await page.getByText("Show saved and restarted.").waitFor();
  // Then there is no manual Play, Stop or schedule reset.
  const commands = await page.evaluate(()=>window.commands.filter(m=>!["load","status"].includes(m.op)));
  assert.deepEqual(commands.map(m=>m.op),["save"]);
  assert.equal(commands[0].key,"e".repeat(32));
  assert.equal(commands[0].restart_id,"a".repeat(32));
  assert.equal(commands[0].value.brightness,102);
});

test("sharing a matching private draft preserves schedule references only on explicit update", async t => {
  // Given a reopened draft sharing a unique title with the current show.
  const {page,click,button,capture} = await playingEditor(t,{draft:true});
  await click("Add to Shows");
  await capture("draft-match");
  assert.ok(await button("Create separate copy").isVisible());
  // When updating the existing show without a restart.
  await click("Save only");
  await page.getByText("Shared show saved.").waitFor();
  // Then the existing ID is reused, playback is untouched and the draft survives.
  const {workspace,commands} = await page.evaluate(()=>({workspace:window.workspace,commands:window.commands}));
  assert.deepEqual(Object.keys(workspace.shows),["e".repeat(32)]);
  assert.equal(Object.values(workspace.shows)[0].brightness,95);
  assert.equal(Object.keys(workspace.drafts).length,1);
  assert.equal(commands.at(-1).restart_id,undefined);
  assert.equal(workspace.session.manual,false);
});

test("a temporary override suppresses restart and a draft copy stays separate", async t => {
  // Given an override and an existing shared title.
  const {page,click,button} = await playingEditor(t,{draft:true,temporary:true});
  await click("Add to Shows");
  assert.equal(await button("Save & restart").count(),0);
  // When choosing a separate copy.
  await click("Create separate copy");
  await page.getByText("Shared show saved.").waitFor();
  // Then the scheduled original retains its identity and settings.
  const data = await page.evaluate(()=>window.workspace);
  assert.equal(Object.keys(data.shows).length,2);
  assert.equal(data.shows[data.session.show_id].brightness,255);
  assert.equal(data.session.override,"Brief");
});

test("saving during playback reports a failed restart separately from the saved change", async t => {
  // Given a controller error after a successful save.
  const {page, click} = await playingEditor(t);
  await page.evaluate(()=>{ window.workspace.restart_error = "Controller unavailable."; });
  // When the current show is saved with restart.
  await click("Save changes");
  await click("Save & restart");
  await page.getByText("Show saved. Restart failed. Controller unavailable.").waitFor();
  // Then reopening the show uses the new value and the client does not try again.
  await click("Open Demo");
  assert.equal(await page.getByLabel("Master brightness").inputValue(),"40");
  assert.equal(await page.evaluate(()=>window.commands.filter(m=>m.op==="save").length),1);
});

test("the controller picker keeps native effects and requires explicit reassignment", async (t) => {
  // Given an animated group and a second controller with its own native zone.
  const {page, click, fold} = await designer(t);
  await click("Cancel");
  await page.evaluate(() => {
    window.workspace.controllers["a".repeat(32)].native = {other:{name:"Other",bulbs:[7,8]}};
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  await click("Previous group");
  await fold("bulbs").click();
  const dialog=await editMembers(page);
  const picker=dialog.getByLabel("Controller");
  // When a second controller is inspected, nothing is reassigned automatically.
  await picker.selectOption({label:"First"});
  assert.equal(await dialog.locator("input:checked").count(),0);
  await picker.selectOption({label:"Second"});
  await dialog.getByLabel(/Edge/).uncheck();
  await picker.selectOption({label:"First"});
  await dialog.getByLabel(/Other/).check();
  await click("Done");
  // Then the effect remains, with only the newly checked zone and no lighting command.
  assert.match(await page.locator("#show-scope option:checked").innerText(),/Motion · Wave/);
  await click("Preview live");
  const group = await page.evaluate(() => window.commands.at(-1).value.groups[1]);
  assert.deepEqual([group.animation,group.zone,group.speed],["wave","other",128]);
});

test("preview acknowledgement stays distinct from verified playback", async (t) => {
  const {page,click} = await designer(t);
  // Given a hub that accepts a command before its state is readable.
  await page.evaluate(() => {
    const panel = document.querySelector("gemstone-roofline-studio");
    const original = panel._hass.callWS;
    panel._hass.callWS = async msg => {
      if (msg.op === "progress") return {phase:"verifying"};
      if (msg.op === "preview") await new Promise(resolve => { window.finishRead = resolve; });
      return original(msg);
    };
  });
  // When the acknowledgement arrives, a second click cannot start another write.
  await click("Preview live");
  await page.getByText("Accepted · Verifying…", {exact:true}).waitFor({timeout:3000});
  assert.ok(await page.locator("#workspace").evaluate(node => node.inert));
  await page.evaluate(() => window.finishRead());
  // Then only verified playback clears progress and enables Stop.
  await page.getByRole("button", {name:"Stop live preview", exact:true}).waitFor();
  assert.equal(await page.locator("#command-progress").textContent(), "");
});

test("admin timings distinguish browser, HA and controller waits without exporting names", async (t) => {
  // Given a preview and a Stop from the current panel.
  const {page,click,capture} = await designer(t);
  await click("Preview live");
  await click("Stop live preview");
  await click("Cancel");
  // When the operator opens and refreshes the timing report.
  await click("Setup");
  await click("Controllers");
  await page.locator("#timings > summary").click();
  await click("Refresh timings");
  await page.locator("#timings .history summary").first().click();
  await page.getByText(/C1 · Background reads/).click();
  await page.getByText(/C1 · LAN recovery/).click();
  assert.match(await page.locator("#timings").innerText(), /15 min cooldown/);
  assert.match(await page.locator("#timings").innerText(), /lan restored · poll/);
  await capture("timings");
  // Then anonymous timing records carry the browser correlation and phases.
  assert.match(await page.locator("#timings .history summary").first().innerText(), /Sent 487 ms–512 ms · Total 932 ms/);
  assert.match(await page.locator("#timings").innerText(), /HTTP 500/);
  assert.match(await page.locator("#timings").innerText(), /1 timeout/);
  assert.match(await page.locator("#timings").innerText(), /Browser .*ms/);
  assert.match(await page.locator("#timings").innerText(),/HTTP 200/);
  const download = page.waitForEvent("download");
  await click("Download JSON");
  const report = JSON.parse(require("node:fs").readFileSync(await (await download).path(),"utf8"));
  assert.equal(report.browser.find(r => r.action === "preview").request,report.operations[0].request);
  assert.equal(report.polls.C1.recent[0].status,500);
  assert.equal(report.polls.C1.recovery[0].event,"lan_restored");
  assert.doesNotMatch(JSON.stringify(report), /First|Second|Demo|Motion|controller_id/);
  assert.equal(await page.locator("gemstone-roofline-studio").evaluate(el=>el.scrollWidth<=el.clientWidth),true);
});

test("phone selection protects other tabs, previews Replace and recognises a complete gable", async t => {
  // Given two matching slopes, a partial zone and an address occupied by a different group.
  const {page,click,fold,capture}=await designer(t);
  await click("Cancel");
  await page.evaluate(()=>{
    const [key]=Object.keys(window.workspace.maps);
    const map=window.workspace.maps[key], [run]=map.runs;
    map.runs=[
      {...run,name:"Up",start:1,end:3,x:0,peak:0,side:"Front"},
      {...run,name:"Down",start:4,end:6,x:3,peak:0,side:"Front"},
      {...run,name:"Rear strip",start:7,end:12,side:"Rear"}
    ];
    map.show_zones=[
      {name:"Middle",bulbs:[2,3,4,5]},
      {name:"Peak",bulbs:[1,2,3,4,5,6],zone:"whole",favourite:true}
    ];
    window.workspace.controllers[key].native={whole:{name:"Gable",bulbs:[6,5,4,3,2,1]}};
    const show=Object.values(window.workspace.shows)[0];
    show.groups[0].bulbs=[8];
    show.groups.push({...show.groups[0],name:"Taken",bulbs:[7,9]});
  });
  await reloadWorkspace(page);
  await click("Open Demo");
  await click("Groups");
  const dialog=await editMembers(page,"bulbs");
  const input=dialog.getByLabel("Bulb ranges");
  const counts=()=>dialog.locator(".walls small").allTextContents();
  const tap=async()=>{
    const canvas=dialog.locator("canvas");
    const {height}=await canvas.boundingBox();
    await canvas.tap({position:{x:13,y:height/2}});
  };
  assert.equal(await dialog.locator(".walls [aria-pressed=true]").innerText().then(s=>s.split("\n")[0]),"Front");
  assert.deepEqual(await counts(),["0/0","0/6","0/0","1/4"]);
  assert.equal(await dialog.getByText("Clear side").count(),0);
  await input.fill("");
  await click("Apply");
  await click("Track Sections");
  await tap();
  assert.ok(await dialog.getByRole("checkbox",{name:/^Up/}).isChecked());
  await dialog.getByRole("checkbox",{name:/^Down/}).check();
  assert.deepEqual(await counts(),["0/0","6/6","0/0","0/4"]);
  // When a Show Zone overlaps only part of each section, review shows both remainders.
  await click("Show Zones");
  await dialog.getByLabel("Favourites only").check();
  assert.equal(await dialog.getByRole("checkbox",{name:/^Middle/}).count(),0);
  await dialog.getByLabel("Favourites only").uncheck();
  await tap();
  assert.deepEqual(await counts(),["0/0","6/6","0/0","0/4"]);
  assert.ok(await dialog.getByRole("checkbox",{name:/Middle/}).isDisabled());
  for (const [width,height] of [[320,710],[780,360],[1100,850]]) {
    await page.setViewportSize({width,height});
    await capture("selection-"+width);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1));
    assert.ok(await dialog.locator(".pick-list").evaluate(el=>el.clientHeight>70));
  }
  await page.setViewportSize({width:360,height:780});
  await click("Review Middle");
  const review=page.getByRole("dialog",{name:"Review selections"});
  assert.equal(await review.getByText(/Keep 1 bulb as individual/).count(),2);
  await click("Replace");
  await click("Individual Bulbs");
  assert.equal(await input.inputValue(),"1, 6");
  await input.fill("2");
  await click("Done");
  assert.match(await dialog.getByRole("alert").innerText(),/Show Zone.*Middle/);
  await click("Undo");
  await click("Undo");
  await click("Done");
  // Then Done recognises the complete gable without changing the static track order.
  assert.match(await page.locator(".members").innerText(),/Peak.*Would use Gable.*1\/4/s);
  await editMembers(page,"section");
  await tap();
  assert.match(await dialog.getByRole("alert").innerText(),/Show Zone.*Peak/);
  await click("Individual Bulbs");
  await tap();
  assert.match(await dialog.getByRole("alert").innerText(),/Show Zone.*Peak/);
  await dialog.locator(".editor-footer").getByText("Cancel").click();
  await fold("animation").click();
  await click("Moving");
  await click("Save private copy");
  const saved=await page.evaluate(()=>window.commands.at(-1).value.groups[0]);
  assert.deepEqual(saved.bulbs,[6,5,4,3,2,1]);
  assert.equal(saved.zone,"whole");
  assert.equal(saved.sources[0].name,"Peak");
});
