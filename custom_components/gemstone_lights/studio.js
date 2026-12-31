// Served directly by Home Assistant. No remote imports or dashboard resources.
import { StudioEditor, styles } from "./editor.js";
const layout = document.createElement("template");
layout.innerHTML = `
  <style>
    :host {
      /* HA can leave the panel wrapper auto-sized. Keep scrolling within Studio. */
      display:block; height:100%; max-height:100vh; max-height:100dvh; overflow:auto;
      color:var(--primary-text-color,#192537);
      background:var(--primary-background-color,#f4f6fa); font: 1rem/1.5 var(--primary-font-family,system-ui);
      --muted:var(--secondary-text-color,#526277); --line:var(--divider-color,#dce4ed);
    }
    * {box-sizing:border-box}
    header,.heading,.row,.status,a,button {display:flex;align-items:center}
    header {gap:8px;min-height:58px;padding:4px 16px;background:var(--card-background-color,#fff);
      border-bottom:1px solid var(--line);font-size:1.12rem;font-weight:600}
    ha-menu-button {margin-left:-8px}
    main {max-width:840px;margin:auto;padding:clamp(16px,4vw,34px);padding-bottom:calc(32px + env(safe-area-inset-bottom))}
    h1,h2,h3,p {margin:0}
    h1 {font-size:clamp(1.9rem,5vw,2.4rem);line-height:1.25;letter-spacing:-.035em;margin-bottom:20px}
    h2 {font-size:1.2rem;line-height:1.35}
    h3 {font-size:1rem;overflow-wrap:anywhere}
    .library {overflow:hidden;border-radius:20px;color:white;background:#112941;
      background-image:linear-gradient(135deg,#11263c 15%,#183e53 85%);padding:26px 24px 0}
    .library h2 {font-size:1.45rem;letter-spacing:-.02em}
    .library p {max-width:48ch;color:#d2e5ee;font-size:.96rem;margin-top:6px}
    svg {display:block;width:calc(100% + 48px);margin:4px -24px 0;height:clamp(110px,22vw,162px)}
    .heading {justify-content:space-between;margin:24px 0 8px;gap:12px}
    button,a {min-height:44px;gap:7px;font:inherit;font-weight:550;font-size:.94rem;
      color:var(--primary-color,#00697b);text-decoration:none;cursor:pointer;padding:0 6px}
    button {background:none;border:0}
    button:disabled {opacity:.65}
    a {width:fit-content;margin:10px auto}
    button:hover,a:hover {text-decoration:underline}
    ha-icon {--mdc-icon-size:21px;flex:none}
    section {border:1px solid var(--line);background:var(--card-background-color,#fff);border-radius:16px}
    .row {padding:16px;gap:12px}
    .row + .row {border-top:1px solid var(--line)}
    .row > ha-icon {--mdc-icon-size:25px;color:var(--muted)}
    .detail {flex:1;min-width:0}
    .detail p,.status,.notice {color:var(--muted);font-size:.89rem}
    .status {gap:6px;flex:none}
    .status::before {content:"";width:8px;height:8px;border-radius:50%;background:#d68a25}
    .online::before {background:#22a779}
    .notice {padding:18px}
    #timings {margin-top:20px}
    #timings summary {cursor:pointer;padding:10px 0;font-weight:600}
    #timings .heading {gap:10px;justify-content:flex-start;flex-wrap:wrap}
    #timings .heading button {color:var(--primary-color,#146e91)}
    #timings details {border-top:1px solid var(--line);font-size:.9rem}
    #timings small {display:block;color:var(--muted);margin-bottom:8px}
    #timings ol {margin:6px 0 14px;padding:0;list-style:none;font-variant-numeric:tabular-nums}
    #timings li {display:grid;grid-template-columns:5.3em 1fr;gap:6px;padding:3px 0;overflow-wrap:anywhere}
    #timings time {text-align:right}
    #timings .issue {color:var(--error-color,#ae3030)}
    #command-progress:not(:empty) {position:fixed;z-index:20;bottom:max(1rem,env(safe-area-inset-bottom));
      left:50%;transform:translateX(-50%);white-space:nowrap;pointer-events:none;
      background:var(--primary-text-color,#142635);color:var(--card-background-color,#fff);
      font-size:.94rem;border-radius:12px;padding:10px 16px;box-shadow:0 2px 10px #0003}
    @media (max-width:420px) {
      .row {padding:14px;gap:9px}.row > ha-icon {display:none}
      .library {padding:21px 18px 0}svg {width:calc(100% + 36px);margin:4px -18px 0}
    }
    @media (max-width:340px) {.row {align-items:start;flex-direction:column}}
    ${styles}
  </style>
  <header><ha-menu-button></ha-menu-button>Roofline Studio</header>
  <main>
    <nav aria-label="Studio"></nav>
    <aside id="session"></aside>
    <p id="message" role="status"></p>
    <div id="command-progress" role="status" aria-live="polite"></div>
    <div id="help"></div>
    <div id="workspace"></div>
    <div class="library" hidden>
      <h2>No shows here yet</h2>

      <svg aria-hidden="true" viewBox="0 0 640 160" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="dusk" gradientUnits="userSpaceOnUse" x2="0" y2="160">
            <stop stop-color="#64dbc9" stop-opacity="0"/><stop offset="1" stop-color="#64dbc9" stop-opacity=".26"/>
          </linearGradient>
          <path id="roof" d="M-14 133 H90 L200 58 L310 133 H352 L435 79 L518 133 H654"/>
        </defs>
        <path fill="url(#dusk)" d="M0 0H640V160H0Z"/>
        <circle cx="362" cy="58" r="14" fill="#ffecc5"/>
        <path d="M85 59h2m60-27h2m120 22h2m41 33h2m168-35h2m83 20h2m-35-40h2" stroke="#b1ecff" stroke-width="3" stroke-linecap="round"/>
        <path fill="#12334b" d="M0 140L62 87L150 142L305 96L410 139L566 82L650 117V160H0Z"/>
        <use href="#roof" fill="none" stroke="#81eddb" stroke-opacity=".13" stroke-width="22"/>
        <path fill="#102238" d="M0 133H90L200 58L310 133H352L435 79L518 133H640V160H0Z"/>
        <use href="#roof" fill="none" stroke="#5694a2" stroke-width="3"/>
        <use href="#roof" fill="none" stroke="#72ebd1" stroke-linecap="round" stroke-dasharray=".1 14" stroke-width="6"/>
        <use href="#roof" fill="none" stroke="#ffdf91" stroke-linecap="round" stroke-dasharray=".1 28.1" stroke-width="6"/>
      </svg>
    </div>
    <footer hidden><div class="heading">
      <h2 id="controllers">Controllers</h2>
      <button type="button"><ha-icon icon="mdi:refresh"></ha-icon>Refresh</button>
    </div>
    <section aria-labelledby="controllers" aria-live="polite" aria-busy="true">
      <p class="notice">Loading controllers…</p>
    </section>
    <a href="/config/integrations/integration/gemstone_lights">
      <ha-icon icon="mdi:cog-outline"></ha-icon>Manage controllers
    </a>
    <details id="timings">
      <summary>Playback timings</summary>
      <div class="heading"><button type="button">Refresh timings</button><button type="button" disabled>Download JSON</button></div>
      <small>Last 50 actions since HA started. Times show controller replies, not visible light changes.</small>
      <div role="status"></div>
      <div class="history"></div>
    </details>
    </footer>
  </main>`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

class RooflineStudioPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).append(layout.content.cloneNode(true));
    this.list = this.shadowRoot.querySelector("section");
    this.refresh = this.shadowRoot.querySelector("button");
    this.menu = this.shadowRoot.querySelector("ha-menu-button");
    this.editor = new StudioEditor(this.shadowRoot, (payload) => this.requestData(payload));
    this.browserTimings = [];
    this.shadowRoot.addEventListener("click", (event) => {
      // Only associate immediate commands with this click. Never count the
      // time spent waiting for the user to choose a confirmation dialog.
      this.clickTime = event.timeStamp;
      setTimeout(() => { this.clickTime = null; }, 0);
    }, true);
    this.timings = this.shadowRoot.querySelector("#timings");
    const [reload, download] = this.timings.querySelectorAll("button");
    this.timings.addEventListener("toggle", () => {
      if (this.timings.open) this.showTimings();
    });
    reload.onclick = () => this.showTimings();
    download.onclick = () => {
      if (!this.report) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(this.report, null, 2)], {type:"application/json"}));
      link.download = "roofline-timings-" + Date.now() + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    };
    this.refresh.addEventListener("click", () => this.editor.act("refresh"));
  }

  set narrow(value) {
    this.menu.narrow = value;
  }

  set hass(value) {
    const previous = this._hass;
    this._hass = value;
    this.menu.hass = value;
    if (previous && previous.user?.id !== value.user?.id) {
      this.browserTimings = [];
      this.report = null;
      this.timings.open = false;
      this.timings.querySelector(".history").replaceChildren();
      this.controllers = null;
      this.list.replaceChildren();
      this.list.closest("footer").hidden = true;
      this.editor.reset();
      this.load();
      return;
    }
    if (previous && previous.connected !== value.connected) {
      this.recordBrowser({event: value.connected ? "connected" : "disconnected"});
    }
    if (
      !previous ||
      previous.connection !== value.connection ||
      previous.entities !== value.entities ||
      previous?.connected !== value.connected
    ) {
      this.load();
    } else if (
      this.controllers?.some(({ entity_id }) => previous.states[entity_id] !== value.states[entity_id])
    ) {
      this.renderControllers();
      this.editor.updateHealth();
    }
  }

  connectedCallback() {
    this.editor.connect();
    this.load();
  }
  disconnectedCallback() {
    this.request = null;
    this.editor.disconnect();
  }

  recordBrowser(entry) {
    entry.started = new Date().toISOString();
    this.browserTimings.unshift(entry);
    this.browserTimings.length = Math.min(this.browserTimings.length, 80);
    return entry;
  }

  async showTimings() {
    const status = this.timings.querySelector("[role=status]");
    const [reload, download] = this.timings.querySelectorAll("button");
    reload.disabled = download.disabled = true;
    status.textContent = "Loading…";
    try {
      const {operations, controllers, polls = {}} = await this.requestData({op:"timings"});
      this.report = {format:1, captured:new Date().toISOString(), operations, polls, browser:structuredClone(this.browserTimings)};
      const duration = ms => ms == null ? "pending" : ms < 1000 ? ms+" ms" : (ms/1000).toFixed(2)+" s";
      const rows = operations.map(row => {
        const detail = element("details", "");
        const start = new Date(row.started).toLocaleTimeString();
        const browser = this.report.browser.find(b => b.request === row.request && row.request);
        const writes = row.events.filter(e => ["play","power"].includes(e.step) && e.sent_ms != null);
        const sent = writes.map(e => e.sent_ms);
        const range = sent.length && Math.min(...sent) !== Math.max(...sent)
          ? duration(Math.min(...sent))+"–"+duration(Math.max(...sent)) : duration(sent[0]);
        const replies = row.events.filter(e => e.step === "accepted").map(e => e.at_ms);
        const title = [start, row.action.replaceAll("_"," "), sent.length && "Sent "+range,
          replies.length && replies.length === writes.length && "Accepted "+duration(Math.max(...replies)),
          "Total "+duration(row.total_ms)].filter(Boolean).join(" · ");
        const summary = element("summary", row.outcome === "ok" ? "" : "issue",
          title + (row.outcome === "ok" ? "" : " · "+row.outcome.replaceAll("_"," ")));
        const metrics = ["Queue "+duration(row.queue_ms), "HA loop lag "+duration(row.loop_lag_ms)];
        if (browser) {
          if (browser.dispatch_ms != null) metrics.push("Dispatch "+duration(browser.dispatch_ms));
          metrics.push("Browser "+duration(browser.round_trip_ms));
        }
        const events = element("ol", "");
        const ordered = [...row.events].sort((a,b) => a.at_ms-b.at_ms);
        for (const e of ordered) {
          const item = element("li", e.error || e.status >= 400 ? "issue" : "");
          const label = [e.controller, e.step.replaceAll("_"," "), e.ms != null && duration(e.ms),
            e.status && "HTTP "+e.status, e.error || e.kind,
            e.connect_ms != null && "connect "+duration(e.connect_ms),
            e.headers_ms != null && "headers "+duration(e.headers_ms),
            ["play","power"].includes(e.step) && e.sent_ms != null && "sent at "+duration(e.sent_ms)
          ].filter(Boolean).join(" · ");
          item.append(element("time","", "+"+duration(e.at_ms)),element("span","",label));
          events.append(item);
        }
        detail.append(summary,element("small","",metrics.join(" · ")),events);
        return detail;
      });
      for (const [id, {counts, recent, policy, recovery = []}] of Object.entries(polls)) {
        if (policy) {
          const detail = element("details", "");
          const readable = value => value?.replaceAll("_", " ");
          detail.append(element("summary", "", id+" · LAN recovery · "+readable(policy.recovery_status)));
          const settings = policy.enabled ? policy.delay_minutes+" min threshold · "+policy.cooldown_minutes+" min cooldown" : "Automatic reboot off";
          detail.append(element("small", "", [settings,policy.fast_preview && "30 s live preview",policy.recovery_failed_probes+" failed probes"].filter(Boolean).join(" · ")));
          const events = element("ol", "");
          for (const event of recovery) {
            const item = element("li", /failed|blocked|unconfirmed/.test(event.event) ? "issue" : "", "");
            item.append(element("time", "", new Date(event.started).toLocaleTimeString()),
              element("span", "", [readable(event.event),event.source,readable(event.reason),event.error,
                event.event === "lan_probe_failed" && readable(event.recovery_status)].filter(Boolean).join(" · ")));
            events.append(item);
          }
          detail.append(events);
          rows.push(detail);
        }
        if (!recent.length) continue;
        const detail = element("details", "");
        const summary = element("summary", "", id+" · Background reads · "+(counts.state || 0)+" state · "+(counts.settings || 0)+" settings");
        const issues = ["http_5xx","http_4xx","timeout","failed","interrupted"]
          .filter(k => counts[k]).map(k => counts[k]+" "+k.replace("http_", "HTTP ")).join(" · ");
        const list = element("ol", "");
        for (const e of recent) {
          const item = element("li", ["ok","interrupted"].includes(e.result) ? "" : "issue", "");
          const status = e.status && "HTTP "+e.status;
          const note = e.finished_for_studio ? "finished for Studio" : e.result === "ok" || e.status >= 400 ? "" : e.result;
          item.append(element("time","",new Date(e.started).toLocaleTimeString()),
            element("span","",[e.step, duration(e.ms), status, note].filter(Boolean).join(" · ")));
          list.append(item);
        }
        detail.append(summary,element("small","",issues || "No failed reads"),list);
        rows.push(detail);
      }
      this.timings.querySelector(".history").replaceChildren(...rows);
      status.textContent = rows.length ? Object.entries(controllers).map(([id,name]) => id+" · "+name).join(" / ") : "No actions recorded.";
      download.disabled = false;
    } catch {
      status.textContent = "Couldn’t load timings. Reconnect and refresh.";
    } finally {
      reload.disabled = false;
    }
  }

  trackCommand(id, op) {
    const node = this.shadowRoot.querySelector("#command-progress");
    const hass = this._hass;
    this.activeCommand = id;
    const off = op === "light_off" || (op === "stop" && this.editor.data?.session?.power_off);
    node.textContent = off ? "Turning off…" : op === "stop" ? "Restoring…" : "Sending…";
    const current = () => this.activeCommand === id && this.isConnected && hass.user?.id === this._hass.user?.id;
    const check = async () => {
      if (!current()) return;
      try {
        const {phase} = await hass.callWS({type:"gemstone_lights/studio/workspace", op:"progress", timing_id:id});
        if (!current()) return;
        if (phase === "verifying") node.textContent = "Accepted · Verifying…";
        if (phase === "recovering") node.textContent = off ? "Turning off…" : "Recovering playback…";
        if (phase && phase !== "recovering") timer = setTimeout(check, phase === "verifying" ? 750 : 250);
      } catch { /* Only the original command determines success or failure. */ }
    };
    let timer = setTimeout(check, 250);
    return () => {
      clearTimeout(timer);
      if (this.activeCommand !== id) return;
      this.activeCommand = null;
      node.textContent = "";
    };
  }

  async requestData(payload) {
    const user = this._hass.user?.id;
    const timed = !["load","status","timings","extend","delete","check_zones"].includes(payload.op);
    const id = timed && 1 + Math.floor(Math.random()*2147483647);
    const start = performance.now();
    const entry = timed && this.recordBrowser({action:payload.op,request:id});
    const finish = timed && (payload.op !== "save" || payload.restart_id) ? this.trackCommand(id, payload.op) : null;
    if (entry && this.clickTime != null) entry.dispatch_ms = Math.max(0, Math.round(start-this.clickTime));
    let data;
    try {
      data = await this._hass.callWS({type:"gemstone_lights/studio/workspace", ...payload, ...(timed ? {timing_id:id} : {})});
    } catch (error) {
      if (entry) entry.failed = true;
      throw error;
    } finally {
      finish?.();
      if (entry) entry.round_trip_ms = Math.round(performance.now()-start);
    }
    if (user !== this._hass.user?.id) throw Error("Account changed. Reload Studio.");
    if (payload.op === "status" || payload.op === "timings") return data;
    this.controllers = Object.values(data.controllers);
    this.renderControllers();
    return data;
  }

  async load() {
    if (!this.isConnected || !this._hass) return;
    const request = (this.request = {});
    this.refresh.disabled = true;
    this.list.setAttribute("aria-busy", "true");
    try {
      const data = await this.requestData({ op: "load" });
      if (request !== this.request) return;
      this.editor.accept(data);
    } catch {
      if (request !== this.request) return;
      this.controllers = null;
      if (!this.editor.data || this.editor.page === "Controllers") this.list.closest("footer").hidden = false;
      else this.editor.message("Connection lost. Reconnect to refresh Studio.", true);
      this.list.replaceChildren(
        element("p", "notice", "Couldn’t load controllers. Check your connection and refresh."),
      );
    } finally {
      if (request === this.request) {
        this.refresh.disabled = false;
        this.list.setAttribute("aria-busy", "false");
      }
    }
  }

  online({ entity_id, available }) {
    const state = this._hass.states[entity_id];
    return this._hass.connected !== false &&
      (state ? !["unknown", "unavailable"].includes(state.state) : available);
  }

  renderControllers() {
    if (!this.controllers.length) {
      this.list.replaceChildren(
        element(
          "p",
          "notice",
          "No controllers found. Add a controller in Home Assistant to get started.",
        ),
      );
      return;
    }
    this.list.replaceChildren(
      ...this.controllers.map(({ entity_id, name, zones, available }) => {
        const state = this._hass.states[entity_id];
        const online = this.online({ entity_id, available });
        const row = element("div", "row");
        const icon = element("ha-icon", "");
        icon.setAttribute("icon", "mdi:led-strip-variant");
        const detail = element("div", "detail");
        detail.append(
          element("h3", "", state?.attributes.friendly_name || name),
          element(
            "p",
            "",
            zones === 0 ? "No zones configured" : zones === 1 ? "1 zone" : zones + " zones",
          ),
        );
        row.append(
          icon,
          detail,
          element("span", online ? "status online" : "status", online ? "Online" : "Unavailable"),
        );
        return row;
      }),
    );
  }
}

if (!customElements.get("gemstone-roofline-studio")) {
  customElements.define("gemstone-roofline-studio", RooflineStudioPanel);
}
