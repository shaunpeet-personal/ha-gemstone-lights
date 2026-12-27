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
  await click("Schedules");
  await click("New schedule");
  await fill("Schedule name", "Evening");
  await click("+ Sample");
  await click("Save schedule");
  await page.getByText("Schedule saved.").waitFor();
  await check("rotation");
  // Then identities, geometry, membership and the explicit playback commands survive.
  const { data, ops } = await page.evaluate(() => ({ data: window.data, ops: window.ops }));
  assert.equal(Object.values(data.maps)[0].runs[0].direction, 6);
  const [saved] = Object.values(data.shows);
  assert.deepEqual(saved.groups[0].bulbs, [1, 2, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(saved.groups[1].zone, "zone");
  assert.deepEqual(Object.values(data.drafts)[0], saved);
  assert.deepEqual(Object.values(data.schedules)[0].shows, Object.keys(data.shows));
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
    "save",
  ]);
  assert.deepEqual(errors, []);
});

test("legacy review is opt-in and changing user clears private work", async (t) => {
  // Given an empty installation with a synthetic prior map awaiting a match.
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
      async callWS({ op, value }) {
        window.ops.push(op);
        if (op === "review") {
          const match = value.unit === key;
          return {
            aliases: ["unit"],
            walks: 1,
            items: [
              {
                section: "maps",
                name: "unit",
                ...(match
                  ? {
                      key,
                      value: {
                        counts: [8],
                        runs: [
                          {
                            name: "Private edge",
                            start: 1,
                            end: 6,
                            skip: [],
                            direction: 2,
                            x: 0,
                            y: 0,
                            height: 2,
                            finish: 2,
                            peak: 0,
                          },
                        ],
                      },
                    }
                  : { reason: "Match controller first" }),
              },
            ],
          };
        }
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
  // When the user matches a controller, inspects a private copy and changes accounts.
  await click("Review previous Studio data");
  await page.getByText("Match controller first").waitFor();
  await page.getByRole("combobox", { name: "unit" }).selectOption({ label: "Primary" });
  await click("Check matches");
  await click("Review copy");
  await page.getByRole("button", { name: "Private edge" }).waitFor();
  await page.evaluate(() => {
    window.panel.hass = { ...window.ha, user: { id: "second" } };
  });
  await page.getByRole("heading", { name: "Shows", exact: true }).waitFor();
  // Then neither review nor account change saves data or touches the lights.
  assert.equal(await page.getByText("Private edge").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ops), ["load", "review", "review", "load"]);
});
