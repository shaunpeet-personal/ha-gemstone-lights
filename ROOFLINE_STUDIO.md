# Roofline Studio development

This fork starts from [Gemstone Lights v1.8.2](https://github.com/xagon0/ha-gemstone-lights/tree/8e61ca3575a6498d7e9ec44873272811fd5601b1).
Credit for the original integration and protocol work belongs to Ethan Frances and
the upstream contributors. See the [original MIT licence](LICENSE).

The development build uses the existing `gemstone_lights` domain. The intended
HACS identity is **Roofline Studio for Gemstone Lights**, a custom integration
repository at `shaunpeet-personal/ha-gemstone-lights`. The development version
is local. No Studio release has been published. Use an isolated test instance.

## Installation and rollback rehearsal

Both packages target the **same directory**. Only one HACS repository may
manage that directory at a time. The fork retains the original config flow,
registry keys and action namespace. Studio uses the loaded coordinators
and their existing command locks. Retire any separate scheduler before
enabling playback.

The sequence below describes the package operations tested with local archives.
Keep this rehearsal isolated. Verify the actual HACS download and update source
with a tagged candidate before recommending the switch to users.

1. Start with a full, restorable HA backup including configuration, hidden
   storage, HACS state and custom integrations. Record versions and any
   renamed entity IDs. Finish any preview and ensure competing scheduler
   or automation writes are paused before a maintenance window.
2. Verify the target repository owner, exact version and rollback package
   before removing anything. A fresh install needs only the Studio package.
   For a replacement, remove the **old download in HACS only**. Never delete
   the config entry in **Devices & Services**. Deleting it removes cached
   controller metadata. Do not restart while the component folder is absent.
3. Download the replacement as the sole HACS owner and restart HA. Keep the
   existing config entry. Do not add the same controller again. Verify entity
   and device identities, native zone membership, automation references and
   availability before allowing automation writes again.
4. To roll back, reverse the switch. Remove only the Studio download in HACS,
   reinstall upstream **v1.8.2**, then restart. Verify the previous IDs and
   that the Studio panel and its extra actions are absent. If extraction fails
   or identities differ, stop and restore the complete pre-switch backup.
   Never repair a partial switch by overlaying files or editing registries.

### Data compatibility

Studio keeps its new library in a separate versioned HA store. The existing
controller catalog, frontend records and previous scheduler data stay in place.
Never remove an integration or restore a backup while a preview or restore
is pending. Stop Studio playback and verify each controller first.

**Review previous Studio data** is optional. It reads the current admin's old
maps and drafts plus the shared scheduler library. No copy runs on startup.
Match each old controller ID to the correct current device, check the output
counts and native zone membership, then review each copy before saving. Save
shared shows first, then reopen review for schedules. Verify the displayed
dates, member order, interval, controller selections and generated appearance.
HA device registry IDs keep map and group references independent of light
renames. Record the new IDs from the library for HA actions.

Joined tracks are converted to fixed coordinates. Skips retain their original
bulb numbers. Unsupported or ambiguous items stay in the old stores. This
includes unfinished walks, phase or density rules, per-bulb overrides and
custom effect parameters. Existing automations and temporary playback state
are never imported. Compare old and new behavior in a test instance. Keep the
old package, backups, configuration and trigger definitions through rollback.
Do not cut over a household with unmatched references or required features
that the new library cannot represent.

## First use

1. In a disposable installation configure **Roofline Studio for Gemstone Lights**
   in **Settings → Devices & services**. Choose one account or a local entry for
   each controller. Avoid duplicate routes. The admin sidebar opens on **Shows**.
   No additional script, REST command, frontend resource or dashboard is required.
2. Check **Controllers** and **Refresh** after discovery. The panel uses the HA
   registry and coordinator settings. If output counts are missing, check LAN
   settings and wait for a successful refresh. A preview requires current local
   hub settings and playback even when ordinary HA controls use cloud fallback.
3. Open **Mapping → Walk**. Add a run on a single output. Bulbs start at 1
   across outputs. Enter first and last numbers in either direction and skip
   internal bulbs using comma-separated numbers or ranges. **Identify endpoints**
   temporarily changes the whole controller, showing cyan at the start and amber
   at the end. It expires after 90 seconds. Use **Stop** to restore sooner.
4. In **Plan**, choose positions and directions in bulb spacings. **Heights**
   sets the start and end heights and optional centre rise. Rotate **3D** to
   check the result. **Save map** records progress privately, including partial
   maps. Repeat per controller. A map is optional for direct bulb selection.
5. In **Shows → New show**, name the show and add groups. Each group uses
   one controller. Choose an existing run or enter numbers such as
   `1–4, 7, 10`. Static palettes repeat in selection order. A saved show
   keeps its selected bulbs even when a map changes later. Multiple groups
   can span controllers. A bulb may appear once per controller in a show.
6. Animated groups need an exact controller-defined zone and Hub2 firmware
   1.1.5 for LAN playback. Use at most four per controller. HA-only ranges
   work for static colours. The drawing previews the palette, with actual
   animation left to the controller. Relative group brightness is independent
   of the master. HA overrides are optional and default to off for each show.
7. **Save draft** keeps work private to your HA account. **Share show** saves a
   library item for all Studio admins. Saving never starts playback. Another
   tab's changes invalidate stale saves. Refresh before editing again.
8. Under **Schedules**, choose a name, interval in minutes and ordered shows
   using the same controllers. Optional inclusive dates can repeat annually
   across New Year. The enabled flag and dates govern eligibility when HA
   starts a rotation. Nothing starts automatically at a date boundary.

## Playback and automation

Use **Apply & restart** for an explicit live preview. Edits do not send new
designs until the next apply. The panel warns in the last two minutes of the
15-minute preview. Input edits renew the timer while editing. **Extend**
renews it explicitly. Watching the display leaves the deadline alone.
**Stop** restores the original playback, including the initial power state.
Stop before changing the target controllers. A disconnected browser cannot
keep a preview alive.

Use the IDs displayed under saved items in HA's action editor.

| Action | Required input | Purpose |
| --- | --- | --- |
| `gemstone_lights.start_show` | `show_id` | Play a shared show |
| `gemstone_lights.stop_show` | Same `show_id` | Restore that session |
| `gemstone_lights.start_schedule` | `schedule_id` | Play the first member, then rotate in order |
| `gemstone_lights.stop_schedule` | Same `schedule_id` | End rotation and restore that session |

Both start actions accept integer `brightness_pct` (0–100) and `speed` (0–255).
A show uses only the overrides it explicitly permits. Pair each start with
a stop in your own HA automations. HA decides the trigger and stop time. An
active rotation continues across a date boundary until stopped. Repeating a
start during playback is rejected. Stop for a different item cannot take
ownership. A Studio admin can stop a session from the panel.

Studio permits one session at a time. It refuses starts while the previous
`gem_show_schedule` integration is loaded or a controller reports an active
timer, playlist or unsupported mode. Before writing it checks all targets,
the LAN payload size, current settings and restorable snapshots. It saves a
private recovery journal first. Commands use LAN only and require readback.
If a partial write fails, Studio attempts to restore each owned controller.
It checks the design identity and content before advancing or restoring.
A changed controller is left alone. A concurrent external command can still
race a LAN write. Pause competing automations during rehearsals.

An unavailable controller stays pending. Retry after restoring connectivity,
or wait for automatic retries with backoff. Reload or restart ends the
session and permits only restoration of previously owned playback. Starting
a new show is blocked until recovery finishes. If the original route or
wiring changed, check it before retrying. Physical controller normalization,
readback timing and power-off restoration still require hardware tests.

## Other controller features

- [Timeout recovery](RECOVERY.md) checks physical state before replaying a command
  through the cloud and gives each affected controller an early recovery check.
- **Read local playback** is an administrator action for taking a fresh snapshot.
  Use the whole-controller light from the entity selector. Home Assistant resolves
  the controller through its registry. The action takes no address or credentials.

To try the action in an isolated instance, open **Developer tools → Actions**,
choose **Roofline Studio for Gemstone Lights → Read local playback**, select a
controller and run the action. Inspect the `currentlyPlaying` response. Automation authors can save
the response using `response_variable` and inspect the returned `onState` and
active mode before beginning a preview.

The action shares the controller's command lock. It can check LAN while ordinary
polling is in backoff. It respects the configured LAN route and restart grace
period, leaves the selected transport unchanged and never enables LAN, writes
playback or substitutes cloud or cached state. If the read fails, the caller
should defer the preview until a safe snapshot is available.

## Release gates

The [HACS integration layout](https://www.hacs.xyz/docs/publish/integration/)
puts all runtime files in the single integration directory. Keep this build
marked as development until the remaining checks pass.

- [x] Enable Issues on the fork and add relevant GitHub topics.
- [ ] Run the HACS action and hassfest against the exact release commit. Ensure the
      default branch, version, release notes, manifest, attribution and
      downloadable candidate all identify the same reviewed package.
- [ ] With explicit approval for the candidate, verify a genuine HACS custom
      repository download and update notification. Rehearse the switch back
      to upstream and a complete backup restore in a disposable installation.
- [ ] Review private data compatibility using synthetic examples for every
      feature in use. Check controller identity, native zone order, automation
      references, annual boundaries, interval and enabled state. Leave
      unsupported legacy configurations on their original deployment.
- [ ] In an agreed hardware window, pause competing writers, record initial
      power, colour and active playback, and confirm a manual recovery method.
      Start with one short static run and verify endpoints, Stop, power-off
      restoration and a second preview after applying the same content twice.
      Check mixed native animation with relative brightness, multi-controller
      restart, the two-minute warning, extension and automatic expiry.
- [ ] On isolated test hardware check timeout verification, early retry,
      persistent outage backoff, a partial write, external takeover, reload
      and restart. Verify actual output and HA state before restoring automation
      control. Stop testing immediately on unexpected output, lost ownership
      or failed restoration. Never publish controller captures or private logs.
- [ ] Review the complete candidate diff for secrets and site-specific data.
      Keep upstream authorship, history and the MIT licence intact.

## Check the package

Use the [locked test environment](CONTRIBUTING.md). Run both commands from
the repository root.

```sh
python -m pytest
python tools/check_install.py
```

The second command stages just the component directory, tests and pytest
configuration in a temporary project. It excludes the optional blueprint tests
because their examples only ship in the source repository. The first command
includes them. This package check complements HACS validation and hassfest.

### Offline HACS rehearsal

Use a Linux test environment with the locked dependencies and Git history
containing the upstream baseline. Supply the unmodified
[HACS 2.0.5 release ZIP](https://github.com/hacs/integration/releases/download/2.0.5/hacs.zip).
The runner verifies its digest and creates all test directories itself.

```sh
python tools/check_hacs.py /path/to/hacs.zip
```

The test runs HACS registration, extraction, removal and storage against
local archives. It simulates GitHub responses, radio and network I/O, account
authentication and controllers. Fresh install runs separately from the
upstream → Studio → upstream cycle. Each stage starts a new Python process
with real HA registries. The test compares installed files, the HACS owner,
config and registry IDs, a renamed automation target, native zones, a saved
local pattern, synthetic private and shared data, panel lifecycle and controller
write history.
It does not test a published release, remote update notifications, physical
hardware, the legacy scheduler running concurrently, or a full backup restore.

For the optional panel test, make Playwright and Chromium available to Node,
then run `node --test tests/studio.test.cjs`. Set `CHROMIUM_PATH` for an existing
Chromium executable. Only synthetic HA messages are used.

### Local verification

HACS 2.0.5 completed the offline rehearsal on both HA 2026.9.1 and 2026.12.3.
The switch preserved all 16 entities across two simulated controllers, with
one HACS owner after each install and no lighting writes. The rehearsal runs
independently of the HA pytest plugin. It saves synthetic maps, drafts,
shows and schedules through the packaged admin API, reloads the entry
and verifies that the new library survives rollback byte for byte.

Both HA test runs passed 234 repository tests. The isolated package check
passed 231 tests on the locked environment. The three browser tests
covered reconnects, controller renames, zero-zone mapping, draft and show
editing, manual preview, extension, rotation setup, opt-in legacy review
and switching HA users. Browser data and
device responses were simulated. Studio still requires hardware testing.

For the 2026.12.3 rehearsal, use a separate Python 3.14 environment with
`homeassistant==2026.12.3`, `home-assistant-frontend==20261125.7`,
`aiohasupervisor==0.11.0`, `aiousbwatcher==1.1.2`, `serialx==1.15.1`,
`aioresponses==0.7.9`, `pycognito==2024.5.1` and `pytest-socket==0.8.1`.
Use the Bluetooth dependencies from that HA version's integration manifest.
The repository's locked pytest environment remains on 2026.9.1.

The additional 2026.12.3 regression run used a disposable copy of
`pytest-homeassistant-custom-component` 0.13.375. That plugin pins HA
2026.10.4. For this run, HA loaded before pytest and the plugin's import of
the removed `_clear_logger_overwrites` helper was deferred to its unused
logger test helper. Pytest reported one assertion-rewrite warning for an
already imported dependency. The offline HACS rehearsal required no such
adjustment.

All ten HACS integration checks passed locally on 2026-12-27. The HACS
Action validation manager used the local Studio files and public GitHub
metadata from the fork, including Issues and topics. A hosted workflow run
and a download of the release candidate remain separate release checks.

## Installation data stays local

Use synthetic fixtures and reserved documentation addresses in tests. Keep
installation settings, catalogs, mapping data, device identifiers, account
details, captures, logs, backups and generated configurations out of source
control. Obtain configuration from Home Assistant at runtime. A new user starts
with an empty library and no assumptions about controller names, building
geometry, connected equipment or calendar dates.
