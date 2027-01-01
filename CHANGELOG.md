# Changelog

## Roofline Studio 1.9.0-rc.26

- Type the exact animation speed or use the slider. Both show the same 0–255 value with a percentage alongside. On-screen previews keep a steady pace.
- Adjust bulb spacing for Accent and IsoFade, active percentage and fade direction for Glitter, colour length and gap for Smooth, and pyramid and colour lengths for Pyramid Chase. All five controls are optional.
- After an explicitly permitted cloud Off, Studio can confirm a delayed response on a cleanup retry without sending another cloud command. [Read the RC26 upgrade notes](ROOFLINE_STUDIO.md#upgrade-to-rc26).

## Roofline Studio 1.9.0-rc.25

- Combine shows that use different controllers in a rotation or profile. Studio turns off omitted controllers for that show. The rotation editor identifies which controllers will be off.
- Switch between **Show** and **Groups** without saving. Both tabs share one save bar. The group picker lists only groups and includes a **+** button.
- Drag colours into playback order without opening the colour editor. Brightness travels with each colour.
- Playback timings identify the library section and common reasons for rejected saves without including show names or item IDs. [Read the RC25 upgrade notes](ROOFLINE_STUDIO.md#upgrade-to-rc25).

## Roofline Studio 1.9.0-rc.24

- Automated schedules, stages and temporary overrides can keep playing on reachable controllers. Missing controllers rejoin the current frame after a safe LAN check. Home identifies waiting controllers.
- Home Assistant can hand an active schedule directly to the default with `start_everyday` and `replace_show_id`. The new `shutdown` action can retry a pending power-off. An optional cloud Off checks Studio ownership and requires readback.
- Opt-in recovery retries LAN about every two minutes. Cooldowns are configurable in minutes, with a minimum of 15. Existing durations and the one-attempt limit per outage are preserved.
- An additional live preview option checks the affected controller immediately. Three or more fresh failures spanning 30 seconds can trigger guarded recovery. Failed previews never start later on their own.
- Playback timings include LAN failures, cloud checks, blocked and accepted reboot requests and confirmed recovery. [Read the RC24 upgrade notes](ROOFLINE_STUDIO.md#upgrade-to-rc24).

## Roofline Studio 1.9.0-rc.23

- Review each controller's selections and animation slots in **Zones & bulbs**. One editor covers Show Zones, Track Sections and Individual Bulbs, with side counts, zoom and spacing tools.
- **Replace** combines overlapping selections. Remaining bulbs stay in their original group with their individual brightness values. Review moves across groups before confirming.
- Each new animation uses one exact native zone per controller in the group. Choose separate groups for separate animation starts. Complete sets of sections can match a combined Show Zone.
- [Upgrade to RC23](ROOFLINE_STUDIO.md#upgrade-to-rc23). On first open, Studio associates clear matches with private Show Zones without changing stored playback or splitting existing groups.

## Roofline Studio 1.9.0-rc.22

- Remove **Stop** from Home. Use **Power** to end playback. HA Stop actions now turn off the lights Studio still controls. Live preview, identification and temporary overrides still restore prior lighting.
- Show the date ranges for today's schedule and the next different schedule on Home, including the default between seasons.
- Group activation, applicable overrides and custom attributes under **Home Assistant Integration** in both designers.
- Choose **Preview as** to compare Standalone with each saved schedule using a show. Open a show from a rotation or profile stage to start in that schedule's context.
- Add native Motionless alongside Static. Improve the shared on-screen previews for all three views and document [effect coverage and remaining differences](ANIMATION_REVIEW.md).
- [Upgrade to RC22](ROOFLINE_STUDIO.md#upgrade-to-rc22). Back up HA first. RC21 libraries open without conversion. Use the backup to roll back after saving native Motionless groups.

## Roofline Studio 1.9.0-rc.21

- Stop reading stable LAN settings every five minutes. Keep routine playback checks and direct checks of wiring and ownership before Studio writes.
- Read settings on discovery, after a change to the controller address, reported firmware or output counts, and on request. Use **Setup → Controllers → Refresh** to check now.
- Space out retries when no complete layout is available. A failed manual refresh preserves the last good layout. Background timing records identify discovery, refresh and retry reads.
- [Upgrade to RC21](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.21/ROOFLINE_STUDIO.md#upgrade-to-rc21). Back up HA first and restart after installation. RC20 libraries need no conversion.

## Roofline Studio 1.9.0-rc.20

- Remove the five-second account refresh after Studio verifies playback or restoration directly. Ordinary optimistic HA commands keep their follow-up check.
- Keep regular playback checks. Read stable LAN settings every five minutes during routine polling, on demand and after reconnecting. Studio still checks the live layout and owner before writing.
- Allow a pending background read up to 450 ms to finish when Studio needs the controller. Skip the rest of that poll on the busy controller.
- Inspect **Background reads** under Setup → Controllers → Playback timings. The export distinguishes HTTP errors, timeouts and reads interrupted for playback. No extra probes are required.
- [Upgrade to RC20](ROOFLINE_STUDIO.md#upgrade-to-rc20). Back up first and restart Home Assistant after installation. RC19 libraries need no conversion.

## Roofline Studio 1.9.0-rc.19

- Speed up show switches on the same controllers. Studio checks the layout and current owner on every hub. A recent check under the same lock can now serve as the final comparison after the recovery record is saved.
- Send compact LAN commands. Give mixed static and animated designs a short settling interval after acknowledgement. A matching read after a lost reply no longer needs a second verification.
- Show **Accepted** while Studio verifies playback. Setup → Controllers → Playback timings separates dispatch, acknowledgement and total time. Only a direct read confirms the controller state.
- Give a previously healthy controller one early retry after a server error on a state poll. Interactive playback can recheck a configured LAN connection during backoff.
- [Upgrade to RC19](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.19/ROOFLINE_STUDIO.md#upgrade-to-rc19). Back up first and restart Home Assistant after installation. RC18 libraries need no conversion.

## Roofline Studio 1.9.0-rc.18

- Give Studio priority over background LAN reads during Play, Stop, Off, live preview and automatic changes. In-progress writes still finish under the controller lock.
- Check settings first and retry a missed read sooner. Use a fresh ownership check immediately before restoring. Keep the recovery journal, firmware pacing and direct verification of uncertain commands.
- Compare **Sent** with **Total** in Setup → Controllers → Playback timings. Send times measure HA dispatch. Visible response depends on the controller and network.
- [Upgrade to RC18](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.18/ROOFLINE_STUDIO.md#upgrade-to-rc18). Back up first and restart Home Assistant after installation. No library conversion is required.

## Roofline Studio 1.9.0-rc.17

- Fix Stop, Off and preview restoration for controllers with different output layouts. Each controller now retains its own verified output counts, including across schedule changes.
- Keep the safety check for a real change in output sizes or wiring. Only the affected controller waits for restoration.
- RC16 libraries require no conversion. Resolve any pending restoration before upgrading. The fix applies to new sessions.
- [Upgrade to RC17](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.17/ROOFLINE_STUDIO.md#upgrade-to-rc17). Back up first, then restart Home Assistant and refresh Studio.

## Roofline Studio 1.9.0-rc.16

- Start, preview and restore independent controllers in parallel. Studio still checks all destinations and saves the recovery record before sending a show.
- Inspect recent actions under **Setup → Controllers → Playback timings**. Expand a row or download the timings for troubleshooting.
- Retry a missed playback read and check for late confirmation of a timed-out write without repeating the command. Persistent failures still trigger conditional restoration.
- Share valid shows during a temporary LAN outage using the last verified controller configuration. Live playback still requires fresh checks.
- See the effect alongside the group name. Switching controllers keeps an animated group's settings and prompts for a new native zone.
- [Upgrade to RC16](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.16/ROOFLINE_STUDIO.md#upgrade-to-rc16). Back up first and refresh the panel after restarting HA.

## Roofline Studio 1.9.0-rc.15

- Create and update shared shows during playback. Save only preserves the live lighting and HA attributes.
- Save & restart updates the playing show in place, preserving ownership, schedule order, the next change time and the previous lighting for Stop.
- Choose between updating a uniquely matched shared show and creating a separate copy when reopening a private draft.
- [Upgrade to RC15](ROOFLINE_STUDIO.md#upgrade-to-rc15). Back up first and refresh the panel after restarting HA.

## Roofline Studio 1.9.0-rc.14

- Set the front of each building by compass direction. Existing placements and custom angles are preserved.
- Review selections by controller. Move bulbs between groups, combine smaller selections into one Show Zone and undo the change. Native effects still require exact controller zones.
- Save at the top of the editor. A dot marks pending changes. Reverting an edit clears it.
- Edit one colour at a time, reorder the palette and set brightness per colour. Advanced includes the four RGBW channels. Cloud fallback also applies group brightness to custom Fireworks rockets.
- Upgrade to RC14. Back up before installing and restore that backup for rollback after edits.

## Roofline Studio 1.9.0-rc.13

- Preview shows full screen or by group elevation. The designer scrolls as one page. Screen effects simulate native motion and colour.
- Position multiple buildings, star Show Zones and select sections or static bulbs on a side elevation.
- Organize shows with shared categories and manage custom attributes one at a time.
- Upgrade to RC13. Back up before installing. Restore that backup to roll back after saving RC13 settings.

## Roofline Studio 1.9.0-rc.12

- Start on Home to see playback, choose a show, schedule or profile stage, check controller health and follow mapping progress.
- Preview shows on screen from the library. Manage schedules with the default first. Copy an automation ID from the item menu when needed.
- Open Track Sections, Show Zones, Custom Attributes and Controllers separately in Setup. The map scrolls with the form. Arrow taps keep the dropdown closed.
- [Upgrade to RC12](ROOFLINE_STUDIO.md#upgrade-to-rc12). RC11 users keep the existing library, identifiers and automation actions.

## Roofline Studio 1.9.0-rc.11

- Choose a default schedule. Any schedule can rotate shows or select a profile with HA-controlled stages. Existing Everyday profiles become the default.
- Define optional HA attributes centrally. Explicit show values take priority over schedule values and Setup defaults.
- Temporarily play another show, preserve unselected static bulbs and resume on clearance or timeout. Manual takeover cancels the pending return.
- [Upgrade from RC9 or earlier](ROOFLINE_STUDIO.md#upgrade-to-rc11). Back up first. Restore the pre-upgrade library to roll back after saving changes.

## Roofline Studio 1.9.0-rc.9

- Define Everyday stages and their order. Choose a show, brightness and
  animation speed per profile, or ignore a later stage for that profile.
- Keep RC8 stage IDs across renames. Invalid stage signals leave lights
  and profile rotation unchanged without interrupting the HA automation.
- [Upgrade RC1 through RC8 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.9/ROOFLINE_STUDIO.md#upgrade-to-rc9).
  Back up before installing. Restore the backup if reverting after editing Everyday.

## Roofline Studio 1.9.0-rc.8

- [Everyday](ROOFLINE_STUDIO.md#everyday-lighting) supports fixed, random or sequential
  profile selection. Assign shows and optional levels to four stages. HA determines when to advance.
- Switch on to start a unique matching schedule or Everyday. A tie reports a
  conflict. Switch off to power down the lighting still owned by Studio.
- Play a show, schedule or stage from the panel to take manual control.
  Stage signals leave manual playback alone. Stop restores the original lighting.
- New shows require opt-in for direct HA starts. Existing direct starts stay available.
  Stop current follows the automatic session across midnight.
- [Upgrade RC1 through RC7 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.8/ROOFLINE_STUDIO.md#upgrade-to-rc8).
  Keep a backup before saving new settings or shows.

## Roofline Studio 1.9.0-rc.7

- Play identifies the affected controller and distinguishes an unavailable
  local connection, an unreadable firmware version and unsupported firmware.
- Keep the original titles in Studio and HA. Only the design and native
  pattern labels sent to the controller are shortened when needed.
- Check delayed playback without restarting effects. If a controller
  powers on but keeps its previous identifiable design, verify ownership
  again and switch only its power back off. Leave other changes alone.
- [Upgrade RC1 through RC6 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.7/ROOFLINE_STUDIO.md#upgrade-to-rc7).
  No library conversion or manual renaming is required.

## Roofline Studio 1.9.0-rc.6

- In the [show designer](ROOFLINE_STUDIO.md#show-designer), select Show Zones
  on several controllers for one group. Each selection keeps its own bulb
  order and static brightness overrides or native zone.
- Pick multiple zones together. Overlapping choices are disabled. Use
  **Edit selection** for track sections, individual numbers and patterns.
- Save private RGBW favourites and set brightness by percentage. Bright
  colours mixed with white retain their tint in the on-screen preview.
- Tap a static bulb in **Editing** to change its brightness or membership.
  Use the bulb icon to browse numbers on long runs.
- Duplicate a shared show or private draft as a separate show. Duplicate
  a group to reuse its appearance with a fresh selection.
- [Upgrade RC1 through RC5 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.6/ROOFLINE_STUDIO.md#upgrade-to-rc6).
  Back up HA first. Earlier releases cannot read multi-selection groups.

## Roofline Studio 1.9.0-rc.5

- Use [Setup](ROOFLINE_STUDIO.md#setup) for Track Sections and Show Zones.
  Follow the highlighted section in 3D, the full layout and the selected
  side's elevation. Tap the warning to find unmapped bulb ranges by output.
- Place sections by side or connect them to an earlier section. Set the
  lowest bulb and slope. Optional measurements show distances in feet or metres.
- Mark concealed wiring as hidden. Excluded and hidden bulbs count towards
  coverage and stay out of Show Zones and show selections.
- Open **Edit bulbs** for optional live identification. This changes real
  playback. Use **?** for instructions and restoration behaviour.
- [Upgrade RC1 through RC4 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.5/ROOFLINE_STUDIO.md#upgrade-to-rc5).
  Back up HA before saving maps with new section settings.

## Roofline Studio 1.9.0-rc.4

- Use one run picker across Walk, Plan, Heights and 3D. Tap a name to jump
  to a section or use the arrows to follow the wiring.
- Build private [Show Zones](ROOFLINE_STUDIO.md#show-zones) from mapped runs,
  partial sections or individual bulbs. Review suggestions from existing
  Gemstone app zones and resolve missing or ambiguous links.
- Choose a Show Zone for a group or use it for spacing and symmetry.
  Changing a zone leaves saved shows and the Gemstone app unchanged.
- [Upgrade RC1, RC2 or RC3 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.4/ROOFLINE_STUDIO.md#upgrade-to-rc4).
  Back up HA first. Earlier versions cannot save maps containing Show Zones.

## Roofline Studio 1.9.0-rc.3

- The group picker and preview stay in view as you scroll through a long
  show editor in Home Assistant. During live preview, **Stop** and
  **Apply & restart** stay within reach.
- [Upgrade RC1 or RC2 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.3/ROOFLINE_STUDIO.md#upgrade-from-rc1-or-rc2).
  Reload the browser after restarting Home Assistant. Controller commands
  and the Studio storage format are unchanged.

## Roofline Studio 1.9.0-rc.2

- Plan, 3D and the show preview now use the height change and visible bulb
  count to calculate the horizontal length of each slope. Matching gable
  halves meet at the ridge, even when it falls between bulbs.
- **Join previous end** keeps fractional coordinates. Mirrored runs use the
  corrected positions and keep their own wiring.
- [Upgrade RC1 in place](https://github.com/shaunpeet-personal/ha-gemstone-lights/blob/1.9.0-rc.2/ROOFLINE_STUDIO.md#upgrade-from-rc1). Open existing
  maps without editing or resaving them. The storage format, controller
  commands and show selections are unchanged.

## Roofline Studio 1.9.0-rc.1

First candidate for isolated testing. Based on Gemstone Lights 1.8.2 by
Ethan Frances and contributors, with the original MIT licence and history.
Both packages use `gemstone_lights`. Keep one HACS owner. Read the
[switch and rollback procedure](ROOFLINE_STUDIO.md) before testing.

- Open Shows from the admin sidebar. Map runs without app zones, review
  heights in 3D and design static or native animated groups across controllers.
- Set master brightness and HA overrides in Full show. Switch groups above
  the preview to edit colours, effects and bulbs. Copy a native zone's bulbs
  into a static group and adjust the selection.
- Keep the selected bulbs or the full 3D layout in view while editing.
  Switch to live preview, then stop or apply changes from one row.
  Editing renews the idle limit. Extend appears only near expiry.
- Choose Static, Stationary or Moving in a single Animation section.
  Override brightness on individual static bulbs while keeping the show
  master and optional Home Assistant brightness control.
- Mirror run geometry, space static accents and reflect selected bulbs and
  palette colours. Maps and drafts are private to each admin.
- Play and stop saved shows and presets from the panel. Set one duration
  per preset and use random playback or an explicit order. Date ranges
  identify the current season without triggering any lighting changes.
- Discover shared items with `get_studio`, use HA actions to control playback
  and inspect current and playing items on the Now playing sensor.
- Identify endpoints and preview over LAN. Stop or let the timer expire to
  restore playback on controllers that Studio still owns.
- Verify playback after a LAN write timeout before cloud fallback and allow
  an early retry for a previously healthy controller. See [recovery limits](RECOVERY.md).

### Limits for this candidate

- Studio starts with an empty library. Keep existing Gemstone controller
  entries when switching. Pause other writers, including external timers.
- Playback requires LAN access and a restorable starting state. Static
  groups can use individual bulbs without any native zones. Animation
  requires matching native zones and Hub2 firmware 1.1.5, with a maximum
  of four animated zones per controller. Each show in a preset must use
  the same controllers. Apply and Stop operate on the whole show.
- Real controller behaviour, published HACS downloads and updates, and
  full HA backup recovery remain unverified. Keep RC1 off unattended
  installations. A matching read after a timeout cannot prove that an
  identical animation restarted. The cause of LAN timeouts is unresolved.

## 1.8.2 — 2026-11-26

- Show the active pattern in an ordered native playlist on the Now playing
  sensor. Its `playlist` attribute holds the playlist name, and the sensor
  advances at each item boundary. Unknown ordering or incomplete timing falls
  back to the playlist name.
- When the Hub2 reports only a timer and a color, an account-linked entry can
  read playlist details from the account while keeping light commands local.
  A local-only entry shows `Timer active` and retains the reported color.
- Detect a native playlist started from the Gemstone app after Home Assistant
  set the controller to solid white, even when the Hub2 reports the same color.

## 1.8.1 — 2026-10-21

- Require an explicit, unchecked-by-default opt-in before account mode enables
  "Allow Local Commands" on controllers. Setup and options explain that this
  exposes unauthenticated HTTP control on the LAN.
- Reset the previous automatic-enable preference during upgrade because older
  versions preselected it. Users can opt in again in Configure; the controller's
  current setting is left unchanged.
- Preserve LAN use for controllers already enabled and cloud control when local
  commands are disabled. Local-only and Bluetooth behavior remain unchanged.
- Add an administrator action to re-arm automatic recovery after an unsuccessful
  attempt. It resets the failure observation window, preserves the cooldown and
  saves the change across reloads and restarts without rebooting the controller.
- Expose recovery status, attempt and cooldown timestamps, and failed-probe
  observations on the Now playing sensor so recovery delays and exhausted
  attempts are visible.
- Restore the in-memory recovery allowance when saving a reboot attempt fails.
  No reboot is sent unless its cooldown is persisted, and a failed save no
  longer falsely exhausts recovery.

## 1.8.0

- Add an administrator soft-reboot action using the app's captured cloud POST protocol.
- Add opt-in recovery after sustained LAN failure, with fresh cloud checks, one attempt per outage, a persistent cooldown, and a reboot grace period.
- Keep strict local-only mode free of cloud requests and preserve lighting content during recovery.
- Expand functional tests for LAN refusal/timeouts, cloud fallback, reboot guards, failed responses, reload persistence and configuration.


## 1.7.1 — 2026-09-06

- Decode native zone selections as explicit pixels and compressed inclusive runs,
  preserving single-pixel, short and noncontiguous layouts throughout rendering,
  readback, neighboring-zone preservation and overlap validation.
- Repeat static palettes across selected pixels without filling unselected gaps.
- Compare complete native selections before animated playback; matching final
  endpoints no longer hides a resized HA override. Reject unusable geometry
  before either local or cloud commands can be sent.
- Migrate older HA-created count/start/end catalog records while keeping zone IDs.
  Portable catalog version 2 stores explicit selections and preserves gaps.
  Identifiable version 1 local ranges remain importable; ambiguous unmarked old
  exports are rejected with a re-export instruction rather than guessed.
- Add 27 functional geometry and catalog regressions. Six control regressions
  were confirmed to fail against the previous coordinator. The mixed compressed
  format was independently checked in the offline vendor app.


## 1.7.0 — 2026-09-06

- Add optional account-free Bluetooth setup and an address override for existing
  controllers, preserving entity IDs, zones and cached catalogs when switching.
- Implement verified Hub2 firmware, playing-state and settings reads plus desired
  state writes, with MTU-aware fragmentation and application acknowledgments.
- Use HA's connectable Bluetooth adapters/proxies and release connections after
  each operation. Keep strict local-only operation available without credentials.
- Surface explicit controller rejection without cloud replay or false disconnect.
- Add 27 Bluetooth transport and HA behavior tests covering malformed/incomplete
  replies, rejection, timeouts, disconnects, concurrency and transport migration.
- Document physical firmware 1.1.5 validation, content normalization limits and
  captured music packets. Music playback, native timer editing, protected firmware
  and factory-new provisioning remain unresolved.

## 1.6.0 — 2026-09-06

- Add account-free setup by LAN address and an explicit option that disables all
  cloud authentication, discovery, catalog refreshes and command fallback.
- Add local pattern/design/zone editing, current-content saving, custom playback,
  portable catalog import/export and protection from cloud catalog overwrites.
- Render existing native animated zones over LAN on verified Hub2 firmware 1.1.5.
  Direct controller commands and timed camera frames confirmed chase movement.
- Expand motionless zone palettes into explicit pixels, supporting new HA-only
  static zones. Reject new/resized native animated zones until a zone-definition
  management protocol is verified.
- Provide HA script/automation blueprints for playlists, weekly schedules and
  sunset-to-sunrise operation, tested in the real HA automation engine.
- Request separate HTTP connections to avoid observed embedded-server stalls.
- Fill in firmware-required identity/default fields for custom content and retain
  all six direction values observed in the live vendor catalog.
- Document a complete capability inventory and unresolved provisioning, music,
  firmware, settings and native schedule/playlist management protocols. This is
  not a claim of complete offline parity with every function in the vendor app.
- Extend the behavior suite to 71 tests with functional Given/When/Then assertions.

## 1.5.2 — 2026-09-06

- Retain logical zone colors and brightness after master dimming through the
  cloud. Hub2 copies the master level into each nested pattern's reported
  brightness; reconcile that redundant field without treating it as another
  brightness multiplier or losing the original palette.
- Extend the hardware-derived regression to poll after master dimming before
  brightening again. It reproduces the incorrect zone levels on 1.5.1.

## 1.5.1 — 2026-09-06

- Correct independent brightness for animated zones sent through the cloud. Live
  testing on Hub2 firmware 1.1.5 found that cloud playback resets each nested
  pattern's brightness to the master level (255 at full brightness). Encode
  independent dimming in every RGBW palette and
  background color while retaining the logical color and level in Home Assistant.
- Preserve those logical zone values through normalized controller echoes, local
  write failures, cloud power changes, and repeated dim/brighten operations.
- Schedule the command follow-up poll after the five-second optimistic-state
  window so accepted but unapplied commands are detected promptly.
- Add hardware-derived HTTP response normalization and four behavior regressions.
  The cloud brightness and refresh regressions were first verified to fail against
  the previous behavior.

Live validation of 1.5.0 confirmed power, red/white output, dim/brighten, simultaneous
zone edits, neighboring-zone preservation, saved designs and patterns, and zone
state persistence through an integration reload. It also exposed the cloud-zone
brightness issue corrected here. A full restart with the internet disconnected
remains covered by automated tests rather than a live outage drill.

## 1.5.0 — 2026-09-06

Requires Home Assistant **2026.9.1 or later**; the supported baseline is raised
from 2024.12. This release adds persistent offline recovery and corrects controller,
zone, authentication, and entity behavior identified in the 1.4.4 repository review.

- Restore known local controllers, zones, and cached catalogs after restarting
  without internet. Initial discovery and cloud-only features still need the cloud.
- Keep local lights usable during cloud outages and reauthentication. Report failed
  devices as unavailable without inventing off states.
- Serialize complete commands per controller, preserve neighboring zone palettes and
  metadata, retain both concurrent zone edits, and keep other zones on when one is
  switched off during whole-controller playback.
- Route designs according to local capabilities; preserve independent RGBW zone
  brightness and relative brightness when dimming a complete solid design offline.
- Decode three-pixel local layouts correctly and reject zone edits that would
  silently discard unrelated, unrepresentable pixel content.
- Preserve logical color/brightness through cloud dimming, controller echoes,
  power changes, and restarts; respect subsequently observed external changes.
- Bind address overrides to a selected controller and validate host input.
- Correct login error classification, token renewal, and bounded authentication
  retries. Validate vendor response shapes before rendering or editing state.
- Support zone-targeted library actions, discover new controllers on every platform,
  preserve complete catalogs on partial failures, and remove deleted patterns after
  successful empty refreshes.
- Keep off controllers off when speed changes. Track local-enable tasks through
  unload and allow retries after transient activation failures.
- Add pinned Home Assistant behavior tests, meaningful network-boundary regression
  tests, account-flow and lifecycle tests, and CI alongside HACS and hassfest.

Tests simulate external HTTP, authentication, and storage I/O. The two dedicated
edge-case regressions cover offline restart and simultaneous zone edits, and were
also verified to fail when their respective fixes were deliberately removed.
No live-controller smoke test was performed for this release.
