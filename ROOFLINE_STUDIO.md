# Roofline Studio 1.9.0-rc.26

This fork starts from [Gemstone Lights v1.8.2](https://github.com/xagon0/ha-gemstone-lights/tree/8e61ca3575a6498d7e9ec44873272811fd5601b1).
Credit for the original integration and protocol work belongs to Ethan Frances and
the upstream contributors. See the [original MIT licence](LICENSE).

This prerelease uses the existing `gemstone_lights` domain. The custom
integration repository is [shaunpeet-personal/ha-gemstone-lights](https://github.com/shaunpeet-personal/ha-gemstone-lights).
Select the exact prerelease tag. The default branch still contains upstream
v1.8.2. Keep playback supervised until hardware checks are complete.

## Upgrade to RC26

End playback, make a full HA backup and install the prerelease through
HACS. Restart HA and refresh the panel. Existing shows keep their exact
speeds and effect settings. No conversion is required.

To test the new controls, open a moving group and expand **Animation**.
Check that speed 128 displays as 50%. The preview keeps its usual pace.
Use [the effect table](ANIMATION_REVIEW.md) to check which bulb settings
are available. These settings still need comparison with real controllers.
If you save new effect settings, restore the pre-upgrade backup to return
to RC25. Older versions cannot read the new fields.

## Upgrade to RC25

Finish playback and back up HA before upgrading. Install the prerelease
through HACS, restart HA and refresh the panel. Existing shows, schedules
and controller assignments need no conversion.

Before starting a mixed rotation, review **Off during this show** in the
schedule editor. The rotation controls every controller used by its members,
including on the first turn. A profile controls only the controllers used
by that profile's stages. A show that omits one of these controllers leaves
it off until another show needs it. Unrelated controllers stay untouched.
An unreachable controller may keep its previous lighting until it reconnects.
Studio checks ownership before applying the current show or turning it off.

RC24 and earlier require identical controller sets within a rotation or
profile. Before rolling back, undo mixed assignments or restore the matching
pre-upgrade backup.

## Upgrade to RC24

Make a full backup and finish playback before upgrading through HACS.
Restart Home Assistant, reopen the panel and verify the controller routes
and your schedules. See [recovery settings](RECOVERY.md) to opt in to
automatic reboot. RC24 converts saved cooldowns to minutes without
changing their duration. The setting applies to all controllers on an
entry. Each controller has an independent outage counter and cooldown.

Review **Setup → Controllers → Playback timings** for LAN failures, cloud
checks, reboot decisions and successful LAN reads. Download the report
before reloading HA. These bounded records are held in memory. Review
your data before sharing. For rollback, restore the pre-upgrade backup,
including the integration options and any changed automations.

## Upgrade to RC23

Back up HA, save drafts and reload the panel after restarting. The first
Studio load matches existing shows and drafts to each administrator's
private Show Zones. It compares controller identity, output layout, bulb
membership and any saved native zone ID. A single exact combined match can
label several static selections without changing their playback order.
Ambiguous or partial matches stay as individual bulbs. Review these under
**Zones & bulbs**. The migration keeps the original playback data, including
brightness overrides and independent animation starts in older groups.

If you edit the bulbs of a previously split animation, choose one matching
native zone on that controller or use separate groups. RC21 and earlier
cannot validate native **Motionless**. Keep the pre-upgrade backup for rollback.
See [Playback timings](#playback-timings) to check a slow action.

Review automations that use Studio's Stop actions before upgrading. Ending a
show or schedule now turns off its lights. If you want another show to follow,
start it explicitly.

RC17 and later record each controller's own output counts when starting playback.
In RC16, a multi-controller session could use one controller's layout
for all of them. Stop or Off could then leave restoration pending.
The layout check still protects against genuine wiring changes.

If RC16 is already stuck, check the actual lights and the controller
layouts before upgrading. Restore only the affected controller to its
intended previous state using its own controls, then choose **Retry** in
Studio. Confirm that Studio is idle and the lights match your intent.
Do not change a correct map or delete HA storage to clear the warning.
The upgrade does not rewrite an existing recovery record.

Existing building angles, zone memberships, show IDs, brightness levels
and HA actions carry over. No map or show rewrite is required. A colour
without a stored level stays at 100%. RC13 and earlier cannot read the
new per-colour levels. Restore the pre-upgrade backup to roll back after
editing. For upgrades from RC12 or earlier, building placement,
favourites and show categories are optional.

Use this procedure for RC1 through RC22. Existing maps, Show Zones and shows
keep their identities. Older groups stay separate.

**Back up before upgrading.** RC5 and earlier versions cannot read a group
with multiple selections. This applies to both shared shows and private drafts.
Builds without **Custom settings** cannot read groups saved with those
options. Keep a backup from before editing for rollback.
RC7 and earlier cannot use Everyday profiles or the direct activation flag on
new shows. Restore the backup if reverting after saving these settings.
RC9 reads RC8 profiles without rewriting them. RC8 cannot interpret custom
stages, stage speeds or **No change**. Restore the backup and the earlier
automation settings if you roll back after editing Everyday.
Upgrading from RC8 or RC9 converts existing Everyday profiles to a default schedule in memory.
The next library save persists the conversion. To revert after saving,
restore the previous version and its matching storage and automations.

1. Finish playback and live previews. Verify restoration, pause competing
   automations and back up HA, including custom integrations and hidden storage.
2. Open the installed **shaunpeet-personal/ha-gemstone-lights** repository
   in HACS or Marketplace. Enable prereleases and select **1.9.0-rc.26**.
   Refresh the repository if needed. Keep the installation, HA config entry
   and controller registrations in place.
3. Restart HA, confirm the version and reload the browser. Sign in as the
   same admin. In **Setup → Track Sections**, check the section names, wiring
   and positions for each controller. Review **Show Zones**, drafts, shared
   shows, schedules, Everyday profiles, stage IDs and entity IDs before
   resuming automations. You can do
   these checks without saving or starting playback.
4. To try the [show designer](#show-designer), use **⋮ → Duplicate show** on a show.
   Choose a group and open **Zones & bulbs**. Try **Edit** or tap a
   static bulb in **Editing**. Cancel to discard the copy. **Save private draft**
   keeps it private. Either approach leaves the original show and its
   schedules unchanged.

### Roll back to a previous prerelease

End playback and previews, verify restoration and pause competing automations.
If you have made no changes, reinstall the previous prerelease in the same
repository, restart HA and reload the browser. Check the library and entities.

If you saved changes or the library is incomplete, restore the pre-upgrade
backup, including the previous package and hidden storage. RC5 and earlier
cannot read multi-selection groups and RC4 or earlier cannot safely edit
maps with RC5 section settings. Restoring a backup also reverts other changes
covered by it. Keep a separate backup of later work if needed.

## Playback timings

Open **Setup → Controllers → Playback timings** after a slow change. Choose
**Refresh timings** for the latest actions. Expand a row to see when each
controller was checked, sent a command and confirmed. Times with a plus sign
are offsets from HA receiving the request. A fast reply cannot prove when a
bulb lit up. Compare the visible change with the recorded send and confirmation.

**Sent** is the time from HA receiving the action to sending the command.
A range spans the first and last writes in that action, including any recovery
writes. **Accepted** shows when the last controller acknowledged its command
when every write received a reply. Studio keeps checking playback and blocks
conflicting edits during verification. **Total** includes the checks after
sending. Look at the individual events
to distinguish the original change from a later restoration.

- **Dispatch** covers the click to the browser request for immediate actions.
  **Browser** covers the WebSocket round trip, including HA processing.
- **Queue** measures the wait for another Studio action. **Device lock**
  measures the wait for a controller. **HA loop lag** samples event-loop
  delays during the operation. A disconnected browser may miss a reply even
  if the controller changed.
- **Poll yield** means a routine state or settings read was in flight.
  Studio gives that read up to 450 ms to finish and skips further work in
  that poll for this controller. Studio always waits for an active write.
  Independent controllers work in parallel.
- **Settings**, **state** and **compare** check layout and ownership.
  Studio retries a missed settings read after 750 ms and a missed playback
  snapshot after 1.2 seconds. A changed layout still blocks the write.
  **Journal** saves the restore record. **Write gap** enforces firmware pacing.
  When switching on the same controllers, Studio can journal both possible
  frames first. **Handoff compare** reuses the fresh playback read under lock
  only if it finished within 50 ms and no write gap intervened. A slower peer
  can require another comparison. **Settle design** is a 200 ms pause after
  acceptance for mixed static and animated designs, before reading them back.
  **Play** or **power** records the write. Connect and headers times are
  measured from their respective connection and request starts.
- If a Studio write has no reply after 1.5 seconds, Studio checks the controller
  directly without repeating the command. **Confirmed** or **late match**
  means a direct read matched the request.
  Identical content cannot prove that an animation restarted. A failed
  changeover can trigger **restore**. A newer external frame is left alone.

For a failed save, expand the action to see the section and any validation
events. For example, **revision conflict** means the library changed in
another session. **Native zone mismatch** means a group no longer matches
its controller zone. A generic **invalid fields** entry may require the
error shown in the editor. Save events omit item names and identifiers.

**Background reads** records existing coordinator LAN traffic, including
startup and requested refreshes. A verified Studio command no longer starts
another scan five seconds later. Ordinary HA commands still receive their
settling check. Regular playback polling continues.

Studio reads LAN settings at startup and when it discovers a controller or
a change to its address, reported firmware or output counts. A complete
layout has no periodic refresh. To check a wiring change immediately, use
**Setup → Controllers → Refresh** or HA's **Update entity** action.
Opening the panel or viewing timings uses the existing data.

If the first settings read fails or is incomplete, playback polling continues.
Settings retries wait at least 1, 2, 4, 8 and then 15 minutes between attempts.
An explicit refresh bypasses this delay. A failed refresh keeps the last good
layout. Studio still checks live settings and ownership before writing and
blocks a mismatched layout. Background settings records in the JSON export
include a reason of `discovery`, `retry` or `refresh`.

An HTTP 5xx response means the LAN endpoint replied with a server error.
A timeout alone cannot distinguish network trouble from a busy controller.
An interrupted read means Studio ended the wait to proceed with an action.
For support, record the firmware, action, controller label and time. Compare
several attempts, including idle polls, before drawing conclusions.

**Download JSON** includes counts and the last 64 coordinator reads per LAN
controller, up to 50 recent operations in HA memory and up to
80 request or connection events from the current panel. HA restarts clear
the server history. Reloading the panel clears browser measurements. Download
before either if possible. Controller labels such as C1 match the on-screen
legend. The export omits names, addresses, credentials and show contents.
It contains timestamps and action types. Review it before sharing.

An ordinary shared save validates output counts, native zones, firmware and
payload limits using the known controller configuration. A temporary route
failure alone no longer blocks that save. Live commands require fresh checks.
Switching controllers in a group keeps the effect and asks for a new zone.

## Fresh installation

On a disposable instance with no Gemstone integration, add the fork as an
**Integration** custom repository in HACS or Marketplace. Enable prereleases,
download **1.9.0-rc.26**, restart HA and confirm the installed version.
Continue with [First use](#first-use). If the upstream package is present,
review [switching owners](#installation-and-rollback-rehearsal) first.

## Manual ZIP installation

1. Extract the source archive for the exact release tag outside
   Home Assistant. Confirm `custom_components/gemstone_lights/manifest.json`
   reports `1.9.0-rc.26` and that the directory contains `studio.js`, `editor.js`,
   `setup.js`, `geometry.js`, `preview.js`, `scene.js`, `designer.js`, `selection.js` and `show_zones.js`. Keep `LICENSE`
   and the guides with the ZIP.
2. Start with a disposable HA instance and no other Gemstone installation.
   Copy the complete `gemstone_lights` directory into HA's `custom_components`
   directory. Restart. Follow [First use](#first-use) only after confirming
   exclusive controller access. Do not add a controller to a second running
   instance while another instance can still send commands.
3. On an existing installation, follow the backup and identity checks below
   first. If upstream is managed by HACS, remove only that download. For
   a manual installation, move the old directory outside `custom_components`.
   Verify the target is absent before copying the candidate. Keep the HA
   config entry. Restart only after the whole replacement is in place.
   HACS does not manage this manual copy. Keep automatic updates off during
   the test and check the logs and installed version before any playback.
4. To reverse a manual switch, stop all Studio sessions and confirm the
   physical state of each controller. Resolve any pending restore first.
   Move the entire Studio directory outside `custom_components`. Restore the
   original package through its original installation method, then restart.
   Follow the identity checks below. Keep the backup until handback succeeds.
   For a fresh disposable instance, disconnect it from the controllers after
   restoration and retire the instance.

## Installation and rollback rehearsal

Both packages target the **same directory**. Only one HACS repository may
manage that directory at a time. The fork retains the original config flow,
registry keys and action namespace. Studio uses the loaded coordinators
and their existing command locks. Pause any other automations or schedules
that could change the selected lights during testing.

The sequence below applies to switching between upstream and Studio in
HACS 2.0.5. For RC1 through RC22, use the [in-place upgrade](#upgrade-to-rc23).
Marketplace can block removal of an integration that still has config
entries, even disabled entries. If it reports that the integration is in
use, stop and keep the entries intact. Do not install a second owner.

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

### Existing Gemstone Lights installations

The first Studio installation starts with an empty library, even when HA
already has Gemstone controllers. The existing controller catalog, native
zones and renamed entities remain available. Verify the original automation
targets after the switch. Create Studio shows and schedules in the panel
and use their IDs in any new HA actions.

Studio keeps its library in a separate versioned HA store. Maps, favourites and
drafts belong to the signed-in admin. Shared shows and schedules are visible to all
Studio admins. Maps and groups refer to HA device registry IDs, so renaming a
light does not break those links. Rolling back to upstream leaves the Studio
library on disk. End playback and verify the state of every controller
before changing packages or restoring a backup.

## First use

1. In a disposable installation configure **Roofline Studio for Gemstone Lights**
   in **Settings → Devices & services**. Choose one account or a local entry for
   each controller. Avoid duplicate routes. The admin sidebar opens on **Home**.
   No additional script, REST command, frontend resource or dashboard is required.
2. Check **Setup → Controllers** and **Refresh** after discovery. The panel uses the HA
   registry and coordinator settings. If output counts are missing, check LAN
   settings and wait for a successful refresh. A preview requires current local
   hub settings and playback even when ordinary HA controls use cloud fallback.
3. Open **Setup → Track Sections**. Add one section
   on a single output. Use **Edit bulbs** for a section's wiring and
   **Identify live** only when ready to change playback. See [Setup](#setup).
4. Set positions in **Layout** and heights in **Elevation**. Rotate the 3D
   preview to check the joins. Choose **Save** per controller.
   Partial maps are supported.
5. In **Shows → New show**, name the show and tap **+ Group**. Under
   **Zones & bulbs → Edit**, select Show Zones or Track Sections on one
   or more controllers. Choose **Individual Bulbs** for addresses such as
   `1–4, 7, 10`. A physical bulb may appear once in a show.
6. Each animated group needs one exact zone per controller and Hub2
   firmware 1.1.5 for LAN playback. Use at most four animated zones per
   controller across all groups in the show. HA-only ranges
   work for static colours. Screen animations approximate controller effects. The master scales each group
   and each colour. HA overrides are optional and default to off for each show.
7. **Save private draft** keeps work private to your HA account. **Save show** saves a
   library item for all Studio admins. Saving alone leaves playback unchanged. Another
   tab's changes invalidate stale saves. Refresh before editing again.
8. On **Home**, choose a shared show or schedule and press **Play**.
   Press **Power** to turn off the lights. No automation is required.

## Home

**Power** starts the current schedule under HA control. **Play** takes
manual control of the selected show or schedule. While either is running,
**Power** turns off the lights Studio still controls. Switching to a show
that uses fewer controllers also turns off the ones it leaves behind.

Live previews, bulb identification and temporary overrides return to the
prior lighting when they finish. During a preview or identification, Home
offers **End live preview** or **End identification**. If a controller
cannot be reached, **Retry** repeats the pending shutdown or restoration.

**Current schedule** shows the schedule for today in HA's time zone and
the dates it applies. **Upcoming** shows the next different schedule and
its dates. For example, if one season ends January 5 and the next begins
February 1, an undated default covers January 6–31. Without a default or
other eligible schedule in that gap, Upcoming shows the February season.

Studio skips manual-only schedules and leaves Upcoming hidden if there is
no other schedule to show. Two presets can share a name and still appear
back-to-back. **Now playing** shows actual playback, including manual choices.

Choose a staged schedule by name to use a specific profile and stage, or
leave **As configured** selected. Select the show or schedule counts to
open their lists. Controller status, bulb coverage and Show Zone counts
link to the corresponding Setup pages.

## Setup

Open the gear at the right of the navigation
bar and choose a Setup page. Track Sections and Show Zones share a
controller picker and Save button. The 3D map scrolls with the form. Open **?** beside Setup for help and tap it
again to return without losing edits. Tap **not mapped** on the 3D view for
a list of unassigned bulb numbers grouped by output and range. The warning
disappears once every address belongs to a section.

**Layout** shows all visible sections on the controller from above.
**Elevation** faces the selected side from outside and shows all visible
sections on that side, even if some are wired in reverse. The active section
is gold in both views and in 3D. Sections without a recorded side have an
individual elevation until you assign one. Switching sections, rotating
the preview and saving the map do not send lighting commands.

1. Choose **Add section** or **+**. The initial number is the first
   unassigned bulb. Set the endpoints in either order on one output.
   Choose **Front**, **Right**, **Rear** or **Left** as you face the front
   of the building. Tap the pencil to name the section or keep its number.
2. Use **Excluded bulbs** for interior gaps such as `4, 7-9`. Use **Hidden
   section** for a whole length of concealed wiring, including a single bulb.
   Both reserve the addresses. When every bulb is accounted for, **+** is
   disabled. Use **Split section** to divide a completed run at two adjacent
   included bulbs. Check heights after splitting a gable, as the new pieces
   start with straight slopes between their existing endpoints.
3. **Done** keeps wiring edits on screen. **Cancel** discards the dialog
   changes. Tap the green and red boxes to reopen **Edit bulbs**. Select
   sections with the arrows or the name menu. Use **Save** before
   switching controllers or leaving Setup.
4. **Start at** defaults to **Automatic** for new sections. They follow the
   building clockwise from the front left. Choose **Side offset** to position
   the first bulb yourself. **Along side** starts at the front left for Front,
   front right for Right, rear right for Rear and rear left for Left. Positive
   **Inset** moves inward. Select the direction of the wire, or enter a
   custom angle clockwise from the rear direction.
5. Older sections retain their positions, wire order, names, exclusions
   and Show Zones. Their side is left blank until you choose it. Choosing
   the side keeps measured coordinates. Enabling automatic placement
   replaces them after confirmation.
6. To connect sections, choose an earlier section in **Start at**. Its last
   bulb number distinguishes sections with similar names. Studio positions
   both end bulbs half a spacing from the join and follows edits to the
   earlier section. Turn off **Match height** for an independent elevation.
   Hiding or removing the earlier section leaves the next one in place.

### Identifying a section outdoors

**Identify live** temporarily replaces the selected controller's playback.
The first bulb is green, the last red, visible bulbs between them cool
white and excluded interior bulbs amber. A single bulb alternates green
and red every two seconds. Valid edits update identification automatically.
Stop identification, finish or cancel to restore the original state.
After 90 seconds without a range update, Studio ends identification even
if the browser closes. Alternating colours do not extend this deadline.
Resolve any pending restore before continuing. If another writer takes
over, Studio leaves its newer playback in place.

### Hidden addresses and existing selections

Hidden addresses are unavailable to Show Zones, static selections and
spacing patterns. Native zones containing them are omitted in full because
controller effects require exact membership. Identification can still
locate the wiring. Studio leaves Gemstone app settings unchanged.

Resolve conflicts before saving. If a shared show uses a bulb you want
to hide, edit the show first. Private drafts and previews use your own
map. Shared shows and schedules must respect hidden addresses across
matching controller maps. Older selections that include excluded bulbs
remain stored for review and must be corrected before use.

### Slopes and gables

Use the ruler beside **Layout** to enter the distance between bulbs in
inches for feet or centimetres for metres. This changes the units of the
controls for that controller. It preserves the existing map. Leave it at
**Bulb spacings** if you do not know that distance.

In **Elevation**, choose **Level**, **Uphill**, **Downhill** or **Gable**.
Enter the height of the **Lowest bulb**. On an uphill run this is the first
bulb. On a downhill run it is the last. Enter a positive slope in degrees
for either direction. A new gable uses the same angle on both sides and
can peak between two bulbs. Use two connected sections for unequal slopes.
Changing only the lowest height preserves a measured profile.

Layout, 3D and the show preview calculate horizontal distances from the
visible bulb count and heights. Existing maps use this correction as soon
as the updated panel loads. There is no need to edit or save them again.
If the rise exceeds the available wire length or both sides of a gable
would overlap vertically, Studio keeps the original plan width. Check
the heights and skipped bulbs in that case. If an old profile has no
possible angle, the slope field stays blank until you choose one.

## Show Zones

Open **Setup → Show Zones** for one controller. A run describes how bulbs
are wired and placed. A Show Zone gives any selection of those bulbs a name
you can use across shows. For example, combine two runs on opposite sides
of a window under one name while leaving out the bulbs above the window.

1. **Suggested from Gemstone** lists confirmed app zones from the controller
   catalog. Review the matching sections and any unmapped bulbs. Tap a
   suggestion or **Add all suggestions**. Rename the selections freely.
2. Or tap **+** beside the zone picker. Check sections to include their visible bulbs.
   Open **Advanced → Bulb ranges** to select part of a run, span outputs, or include
   individual addresses even before mapping. Use one-based numbers such as
   `8–5, 12, 16–18`. A dash in a checkbox means partial coverage. Rotate the
   diagram to inspect the mapped bulbs.
3. Use the arrows or tap a zone name to switch selections. Check the link
   status below the section list, then choose **Save**. Zones stay private to
   your HA account. Adding, editing or removing them leaves the app
   configuration and existing shows unchanged.

| Status | What to do |
| --- | --- |
| **Linked** | The app zone contains exactly those bulbs. Its name can differ. Native effects use the app's order. |
| **Static only** | Use the zone right away for fixed colours. For effects, create a zone in the Gemstone app using the suggested name and displayed bulb numbers. Choose **Refresh Gemstone zones** and save the map. |
| **Needs attention** | A link changed or several app zones match. Compare the bulb orders and select the intended app zone. If it disappeared, repair it in the app or forget the link to keep a static selection. |

**Refresh Gemstone zones** reads the selected controller's zone list through the configured
Gemstone account. A failed read keeps the last known list. Local-only users
can build static Show Zones without an account. Native effects still require
Hub2 firmware 1.1.5 and allow up to four animated zones per controller.

### Editing a group's selection

Open **Zones & bulbs** to see the selections, native zone matches and
animation slots for each controller. Tap **Edit**. Switch controllers at
the top of the elevation. Each side shows selected bulbs over available
bulbs. Hidden bulbs and bulbs held by other groups are excluded from the
available count. Pinch to zoom or drag to pan.

- **Show Zones** lists zones across all sides. Select by checkbox.
  The elevation reflects your choice. Entries marked **Gemstone** are
  controller zones without a matching Studio zone.
- **Track Sections** toggles a whole visible section by checkbox or tap.
  If the complete set of sections on that controller matches one Show Zone,
  **Done** groups them under that name without changing static playback.
- **Individual Bulbs** accepts taps, numbers, ranges and spacing patterns.
  Tap **Apply** before switching tabs. Gold marks this tab's selections,
  teal marks free bulbs, violet squares belong to another tab and grey
  bulbs belong to another group.

For an overlap choose **Review**. For example, if a section contains
1–10 and a zone contains 6–15, **Replace** keeps 1–5 as individual bulbs
and selects 6–15 once as a zone. **Move & add** transfers bulbs from
other groups after showing their names, remainders and any empty groups
that will be removed. **Undo** reverses a step. **Cancel** discards the
session. **Done** returns to the designer. Save the show to keep the edits.

Studio checks all selected bulbs on each controller for one exact native
zone. A chase over two slopes needs a combined zone to run through the
peak. For independent starts, use separate groups. Up to four animated
zones can run per controller. If an animated group would lose part of a
zone, the remaining bulbs also need one matching native zone. Move the
whole zone or switch that group to Static first.

Shared playback uses saved addresses and native IDs. Selection names
stay private. A map change never expands or rewires a saved show.

## Show designer

Search **Shows** by name, group, effect or schedule. Filter by a schedule or
choose **Unscheduled** for shared shows outside every preset. Private drafts
appear separately under **All shows**. Tap a row to edit or select **Preview**
to see it in 3D without operating the controllers. **Preview live** is
a separate action. Start regular playback from **Home**.

New shows, drafts and saved shows open on **Show**. This tab displays
the entire mapped layout in 3D. Set the show name, master brightness and
permissions for Home Assistant to override brightness or speed here.
A group shares a palette, relative brightness and animation across its
selections. Each selection has its own controller, bulb order and static
brightness overrides or native zone. The palette and any mirroring start
over for each selection. The group list summarizes these assignments. Tap a row to edit **Zones & bulbs**, or
choose **+ Group** to start an empty group.

To make a variation, open **⋮** and choose **Duplicate show** or **Duplicate draft**.
This opens an independent copy with the same groups and settings. Saving
creates a new item. The original and its schedules stay unchanged. To reuse
a group's appearance, tap its copy icon on **Show** or **Duplicate
group** below **Zones & bulbs**. Assign fresh bulbs or zones to the new group.
Individual bulb overrides belong to the original selection.

**Groups** returns to the last group you edited. The arrows cycle through
groups only. Tap the name to choose a group or **+** to add one. Groups
use numbered labels such as **Group 1** until you name them. Switching
tabs or groups keeps your edits and leaves playback alone. The save bar
and **Preview live** always apply to the whole show.

The designer preview scrolls with the controls. **Editing** shows a side
elevation of the group. Choose another side or controller from the menu.
**Bulbs** shows the selection in wire order when an elevation is unavailable.
**Full 3D** shows all groups. The info icon gives the unmapped count.
On-screen animations always use a medium speed. Brightness and colours
are approximate. **Pause** only affects the screen. Use **Preview live**
to check your selected speed on the actual lights.

Choose **Preview** from Shows or expand the designer to use the available
screen, including landscape on phones. Drag to rotate, pinch or double-tap
to zoom and drag when zoomed in to pan. Tap the scene to reveal controls.
Use **Reset view** to fit everything again.

### Buildings, zones and categories

In **Setup → Buildings**, assign controllers that share an origin to the
same building. Choose **Front faces** for each building. The compass
includes diagonals. Choose **Custom** to enter a different angle.
This leaves section sides relative to the building front. Add another building and choose a reference, side, edge
alignment and gap. Positions use mapped lamp extents. Left and right refer
to facing the front. Distances use each map's measured bulb spacing or the
building's fallback. Ground height adjusts vertical position. Placement
affects your 3D view only. Removing a building keeps its maps intact.

Star a Show Zone and save the map. Favourites appear first within their
controller, then other zones, both in natural name order. Filter favourites
in the designer's **Show Zones** tab. Use **Select by elevation** in
Setup to toggle whole sections in a Show Zone. Use **Zones & bulbs → Edit**
in the designer to choose sections or individual lamps. Save the map or
show to retain edits.

Create categories in **Setup → Show Categories** and assign one per show
on **Show**. The category filter works alongside search and schedule
filters. Removing a category can move its shows and drafts to another
category or leave them uncategorised. Existing schedule membership and
playback stay unchanged. Manage automation fields separately in
**Setup → Custom Attributes**. Existing HA keys stay fixed when renaming.

### Group controls

Select a group, then expand the sections you need. Collapsed sections
summarize the current settings.

- **Colours & brightness** lists colours in playback order. Tap a row to
  edit one colour. Drag the grip to reorder without opening the editor,
  or use the up and down arrows while editing. The
  brightness moves with the colour. Duplicate a row to reuse a colour
  at a different level. Choose a preset or open **Advanced** to adjust
  red, green, blue and white (0–255). Tap the star to save up to
  24 private favourites. Tap a saved swatch to apply it, then the filled
  star to remove it from favourites. Removing a favourite leaves the show
  colour intact. The preview approximates the combined emitters on an RGB
  screen. Playback uses the actual RGBW channels.
- **Animation** offers **Static** for fixed colours, **Stationary** for
  effects such as Pulse and Fade, and **Moving** for effects such as Wave
  and Chase. **Stationary → Motionless** repeats a fixed palette across
  a complete native zone. Use **Static** for individual bulb choices
  and levels. Type a speed from 0 to 255 or drag the slider. The percentage
  shows the position on this scale, so 128 displays as 50%. Studio saves
  the exact number. The screen preview keeps a medium pace. Use
  **Preview live** to judge the actual speed. Accent and Motionless have no
  speed control. Each effect uses direction and the RGBW background
  differently. See the
  [animation review](ANIMATION_REVIEW.md) for details and preview limits.
  For Accent and IsoFade, turn on **Custom bulb spacing** to set the number
  of bulbs on and off in each repeat.
  Glitter offers an active bulb percentage and a separate fade direction.
  Smooth has a colour length and gap. Pyramid Chase has separate pyramid
  and colour lengths. These lengths are measured in bulbs.
  For Fireworks, turn on **Custom settings** to set the firework count,
  rocket travel and RGBW rocket colour. Tremor offers intensity. Leave each
  effect’s switch off to use controller defaults. Changing the effect or
  turning the switch off clears these custom values.
- **Zones & bulbs** opens automatically for a new group. Choose **Edit**
  to [change selections](#editing-a-groups-selection) across controllers.
  Studio never writes zone definitions to the controller.

Save controls appear at the top. A grey button means there is nothing
new to save, or a field needs correction. A dot marks pending changes.
For a new show, choose **Save show** or **Save private draft**. A private
draft offers **Save draft** and **Add to Shows**. For an existing shared show,
choose **Save changes** or **Save private copy**. A private copy leaves the
shared show and its schedules unchanged.

Colour, group and master levels multiply. A colour at 50% in a group at
60% with a master at 80% sends roughly 24% of its original intensity.
The same rule covers custom backgrounds and Fireworks rocket colours.
A static bulb override replaces just the group level. Master, group
and colour levels accept decimal percentages. Studio stores the
nearest controller level (0–255) and displays rounded percentages when
you reopen the show.

### Save during playback

Use **Save show** or **Save changes** while the lights run.
Editing another show leaves playback alone. When you edit the playing show,
choose how to apply your changes.

- **Save only** keeps the current lights and HA attributes until the next
  time that show starts. This also preserves the base lighting underneath
  a temporary override.
- **Save & restart** applies the new show now. A manual show stays manual.
  During a rotation, the current member restarts and the next show starts
  at its original time. The queue, owner, stage, applicable HA overrides
  and original restoration state stay in place. A show with three minutes
  left still has three minutes left after restart.
- **Cancel** returns to the editor without saving.

Restart is unavailable during previews, identification, restoration,
temporary overrides and another admin's manual playback. If the rotation
advances before you confirm, review the current show before trying again.
A controller error after saving leaves the new library revision in place.
Check **Home** for playback and restoration status before retrying.

**Save draft** remains private. When reopening a draft with a single
matching shared title, choose **Update shared show** to keep its schedule
references, or **Create separate copy** for a new show ID. If the matched
show is playing, **Save only** and **Save & restart** both update the
existing ID. The draft stays private in either case.

Stop playback before deleting shows or editing schedules. While playing,
you can change which controllers a member uses as long as the overall
set for the running rotation or profile stays the same. Stop first to
change that set or to change the controllers in a standalone restart.

### Individual brightness

In **Editing**, tap a static bulb, or tap the bulb icon to see numbered
pages for the selected controller. Jump to a number, check **Include bulb**
or clear it, and adjust brightness. A dot marks a brightness override.
Hidden bulbs are unavailable. Use **Zones & bulbs → Edit** to change
a named selection or transfer a bulb from another group. **Done** keeps
the changes in the editor. **Cancel** discards them.

You can also choose an assigned bulb under **Colours & brightness →
Individual bulbs**. Levels run from 0 to 100%. For example, set the group
to 40%, a peak to 100% and a nearby bulb to 0%. The master dims all three
together. **Use group level** removes the selected override. Percentage
fields round for display. Unedited values retain their original precision.

An override stays with its physical bulb when the selection is reordered.
Mirroring the palette changes colours only. Removing a bulb or changing
controllers clears the affected overrides. You can try a native effect
and return to Static during the same edit. Only the active mode is saved.

Native patterns use one level for the zone. The Hub2
[custom designer](https://www.gemstonelights.com/support/architectural-design/)
reserves the lights assigned to a pattern. The [pattern builder](https://www.gemstonelights.com/support/patterns-folders/)
uses palette colours and animation settings. Studio can send different
RGBW intensities in the palette, but a dimmer colour in a chase moves
with the chase. The supported pattern format has no verified control
for keeping a particular physical bulb dim during an effect. Use a
separate static group outside the native zone for fixed accents.

## Architectural accents

In **Setup → Track Sections**, choose a manually positioned destination section. **Mirror another run**
copies a run with the same visible bulb count. Choose **Left / right**
or **Front / rear** and enter the centre line in the map's selected units.
Select **Wired in reverse** if the destination starts at
the opposite end. Check the heights and 3D view, then save. This copies the
placement once. The destination retains its own addresses and skipped bulbs.

Open **Zones & bulbs → Edit → Individual Bulbs**, then choose
**Spacing and symmetry**. Select a Show Zone, mapped
run or output. A run follows its visible wire order, including reversed runs
and skips. An output follows visible addresses in ascending order. For example, choose **Both
ends inward**, spacing 6, group size 2 and offset 1 to leave the first bulb
at each end dark, then light two bulbs every six positions toward the centre.
**Centre outward** starts with the middle bulb or middle pair. **Mirror
selected bulbs** reflects existing picks within the chosen area.

Inspect the proposed bulb numbers. **Use pattern** replaces the individual
bulbs on that controller and **Add to selection** appends new picks. Adjust individual
numbers as needed. **Mirror colours from both ends** repeats the palette
from the two ends of the selection toward its middle. Saving the show
keeps these exact addresses even if the map subsequently changes.

## Everyday lighting

Select **Default schedule** in Schedules to designate a fallback. Saving
replaces the previous designation. Both playback modes support dates and
annual recurrence. Each staged schedule owns its profiles and stage IDs.
The designated schedule appears first in **Schedules**, marked **Default**.

1. Choose **Profiles and stages → Edit profiles and stages → Edit stages**.
   Name the first stage and add as many
   others as you need. Use the arrows to change the order. The first stage
   is the default when Everyday starts. **Done** returns to the profiles.
2. Save at least one shared show. Choose **Add profile** and name it. Select a show
   for the first stage. While the shows match, changing the first fills the
   others. Use another show to change the bulbs, colours or effects. A stage
   turns off any controller used by other stages of the profile that it skips.
3. Set optional brightness and animation speed per stage. Enable the corresponding
   overrides on **Show** first. A blank field uses the permitted start
   override, then the saved show value. A filled field takes priority.
4. Choose **No change** on any later stage this profile should ignore. One
   profile can dim twice while another responds only to the last signal.
   A start directed at **No change** leaves idle lights off and keeps the next
   profile in the rotation.
5. Under **On activation**, choose one profile, a random profile, or the next
   profile in list order. Choose **Back to schedule → Save schedule**.
   The choice lasts through every stage of that
   activation. To try a stage, choose the schedule, profile and stage on Home.

Stages are shared across profiles. A new stage copies each profile's last
setting. Deleting a stage removes its assignments across all profiles and
leaves the shows in the library. Stop Everyday before saving changes.

The **Roofline Studio** switch and the power button on **Home** use the same
selection. A unique dated match wins. A tie or no match uses the eligible default.
Neither a date change nor a stage signal turns on
idle lights. Studio contains no daily start, dimming or stop times.

Use HA's **Switch: Turn on** action on the Roofline Studio switch. For each
later transition use **Gemstone Lights: Set lighting stage** with a saved
name or the **HA ID** shown in **Edit stages**. Use the ID if you may rename
the stage. The order does not constrain HA. If you named a stage Quiet,
you can send it directly from any other stage.

```yaml
- action: gemstone_lights.set_stage
  data:
    stage: Quiet
```

Studio ignores case and surrounding spaces. The action field `stage` also
accepts the YAML alias `mode`. Send only one. A blank, unknown, non-text
or ambiguous stage leaves playback and the profile sequence unchanged.
This applies to `set_stage`, `start_everyday` and `start_current_schedule`,
even when a schedule matches. Omitting the field on a start uses normal
selection. Reserve `unknown`, `unavailable`, `none` and `null` for missing values.

Stage signals affect only an automated everyday session. Manual shows,
rotations, previews and identification ignore them. Duplicate stage signals
leave playback unchanged. Power off using **Switch: Turn off** to end
lighting, including a manual show. Studio only powers down controllers it
still owns. It ignores unrelated lighting and protects live previews and
identification.

## Schedule presets

Under **Schedules → New schedule → Timed rotation**, add shows in any
controller combination. If one show lights two buildings and another lights
only one, the second building goes dark during the single-building show.
The editor lists omitted controllers beneath each affected member.
Set **Minutes per show** once for the preset. **Random** is the default.
It plays every member once per shuffle and avoids repeating a show across
the shuffle boundary when there is more than one member. **In order** uses
the list from top to bottom, with **Move up** and **Move down** controls.
Both modes repeat until stopped.

Under **Home Assistant Integration**, clear **Automatic selection and activation**
to make the preset manual only. Use an optional inclusive date range with
annual recurrence if desired.
For a season across New Year, enter the end date in the following year.
Studio uses HA's local date. A single eligible dated preset takes priority
over the default. With no eligible default or dated match, one eligible
undated preset can still play. On **Home**, select the current schedule and press **Play**.
You can play a manual-only or out-of-season preset from Home with
confirmation. It stays excluded from automatic selection and HA starts.

**Current** identifies the preset for today. **Now playing** identifies the
active session. Changing dates never starts, stops or switches the lights.
Use the panel or HA for daily decisions such as starting at sunset.

## HA attributes and temporary shows

In **Setup → Custom Attributes**, define a name, a stable lowercase key and a type
(Yes / No, number or text). Use letters, digits and underscores, starting
with a letter. Defaults are optional. Expand **Home Assistant Integration** in
**Show** or a schedule to edit **Custom Attributes**. Choose **Inherit**
for a Yes / No field or uncheck a number or text field to inherit its value.
The order is show, active schedule, then Setup. A direct show has no schedule.
An explicit No, zero or empty string wins over inherited values. Remove
assignments from shows, schedules and drafts before deleting a definition.
Use only non-sensitive values. HA can record these attributes in history.

For a shared show used in schedules, **Preview as** compares effective
values. Opening from Shows starts with **Standalone**. Opening with the
pencil beside a saved rotation member or profile stage starts with that
schedule. Each schedule appears once, even if it uses the show several
times. The value beside each field names the source. **Unset** means no
value was supplied. The selector only changes what the editor displays.
It never starts a show or changes the attributes received by HA. Editing
a show from a schedule still edits the shared show for every schedule.

Read the switch's `properties` dictionary or `get_studio` playback response.
`current_schedule_id` retains the matching non-default candidate for existing
automations. `default_schedule_id` gives the eligible fallback and
`selected_schedule_id` the resolved choice. `schedule_id` identifies active playback.

Use `gemstone_lights.start_override` with a shared, HA-enabled `show_id`.
The optional `seconds` limit is 5–3600, default 300. Repeating the request
renews the deadline. `end_override` takes the same `show_id`. A timed rotation
resumes with its remaining interval. A staged schedule follows intervening
signals. Manual takeover and switch Off cancel the return. A restart follows
the normal conditional recovery procedure and ends Studio playback.

- `required_attribute` requires a true boolean on active lighting. Manual
  lighting requires this opt-in. Previews and identification cannot be overridden.
- `allow_idle` permits a temporary start when Studio is idle and the targeted
  controllers are off. On expiry or clearance they return to off.
- `preserve_unselected` keeps static bulbs outside the temporary selection
  at their effective RGBW levels. Both designs must be static. Overrides of
  active playback must cover the controllers of the rotation, selected
  profile or standalone show, including any currently off for a member.
- Check `override_id` and `override_from_idle` on the switch. Properties
  continue to describe the underlying show during an interruption.

## Playback and automation

Saved playback continues after closing the panel and has no preview timeout.
Only one Studio session can run at once. Use **Play** to take over a running
show or schedule. Finish previews or identification before switching.

**Preview live** replaces playback on every controller in the show, even
when **Editing** displays a single group. Check the info icon before
starting. **Stop** and **Apply & restart** replace the drawing. Edits
stay local until **Apply & restart**. Stop before changing controllers.

Live preview expires after 15 idle minutes. Edits automatically renew the
session without restarting playback. If you are only watching, an amber
**Extend** button appears during the final two minutes. Tap it to keep
watching for another 15 minutes. Opening preview information leaves the
deadline unchanged. A disconnected browser cannot keep a preview alive.

**Stop** and switching back to **Preview here**
both request restoration of the original playback and power state. If
restoration is pending, check the controller connection and choose **Retry**.
The drawing returns once the session ends. Studio skips restoration when
it detects that another writer has changed playback.

New shows have **Direct activation** switched off under
**Show → Home Assistant Integration**.
Enable it for exceptional triggers. Older shows retain direct access until
you disable it. This setting leaves stage and schedule playback available.
Open **⋮ → Copy automation ID** on an opted-in show or a schedule. Paste
the ID into HA's action editor. If the browser blocks clipboard access, copy
the text from the prompt. The following actions require admin access.

| Action | Required input | Purpose |
| --- | --- | --- |
| `gemstone_lights.start_show` | `show_id` | Play a shared show |
| `gemstone_lights.stop_show` | Same `show_id` | Turn off that show's lights |
| `gemstone_lights.start_schedule` | `schedule_id` | Start an eligible preset in its configured order |
| `gemstone_lights.stop_schedule` | Same `schedule_id` | End that schedule and turn off its lights |
| `gemstone_lights.start_current_schedule` | None | Start today's unique match or Everyday |
| `gemstone_lights.stop_current_schedule` | None | Turn off the automatic session's lights, even after midnight |
| `gemstone_lights.start_everyday` | None | Start the eligible default schedule |
| `gemstone_lights.stop_everyday` | None | Turn off the automated default schedule's lights |
| `gemstone_lights.shutdown` | None | Power off Studio lighting, including manual playback, or retry a pending shutdown |
| `gemstone_lights.set_stage` | `stage` | Change the active everyday stage |
| `gemstone_lights.get_studio` | Response variable | Read the shared library, eligibility and playback |

All start actions accept integer `brightness_pct` (0–100) and `speed` (0–255).
A show uses only the overrides it explicitly permits. Pair each start with
a stop in your own HA automations. HA decides the trigger and stop time. An
active rotation continues across a date boundary until stopped. Repeated switch,
current and everyday starts leave the active choice alone. Both automatic
start actions accept an optional initial `stage` for Everyday. Targeted starts
reject conflicting playback. Automation Stop actions affect only lights
Studio still controls and cannot interrupt manual playback.

For a direct handoff to the default schedule, pass the current
`playback.show_id` as `replace_show_id` to `start_everyday`. The controller
set must match. This can replace manual playback. Check `playback.manual`
first if manual choices should take priority. A changed show ID, idle
lights, a temporary start from idle, preview or pending recovery blocks
the handoff. A show ID alone cannot distinguish two starts of the same show.

To discover the library without a controller read, use this step in an HA
script or automation.

```yaml
- action: gemstone_lights.get_studio
  response_variable: studio
```

`studio.shows` and `studio.schedules` are dictionaries keyed by ID. Shows
include brightness, override permissions and group summaries. Each group
lists controller light entities in `controllers`. The original `controller`
field contains the single entity or `null` for multiple controllers.
The bulb count sums all selections. Presets
include ordered show IDs, minutes, order, date range, annual recurrence,
enabled state and eligibility. Private drafts, maps, favourites, session tokens and
restoration data are excluded. Inspect `studio.current_schedule_id` or
`studio.candidate_schedule_ids` for today's matches. `studio.everyday` exposes
the profile selection mode, ordered stage IDs and names, and each profile's
assignments. Switch attributes include the
current profile, stage, manual ownership and schedule conflicts.

`studio.playback` reports the Studio session state and, where applicable,
the show and schedule IDs and names, one-based list position and next
deadline in Unix seconds. Each controller's **Now playing** sensor exposes
`studio_playback`, `studio_show_id`, `studio_show_name`, `studio_schedule_id`
and `studio_schedule_name` for that controller. `studio_current_schedule_id`
and `studio_current_schedule_name` describe today's selection across Studio.
Sensor attributes refresh with controller updates and Studio changes.
Use `get_studio` for a fresh date check. The controller's actual playback
can change outside Studio, so check physical state before intervening.

### Local playback and recovery

If a controller is unavailable locally, check Wi-Fi and **Allow Local Commands**
in the Gemstone app. Wait for local control to return and refresh Studio.
Cloud status alone cannot verify the local firmware. Native effects require
a direct reading of Hub2 firmware 1.1.5. If a different version is reported,
use Static on a working LAN connection.

Studio sends ASCII design and pattern labels of at most 31 bytes, using
a short suffix when it adapts a title. This conservative budget follows
[Hub2 pattern testing](BLUETOOTH_PROTOCOL.md). The exact limit for LAN
designs is unconfirmed. Existing show names, group names, IDs and schedule
references stay intact. The controller's own display may show the shorter label.

Studio refuses starts when a controller
reports an active timer, playlist or unsupported mode. Before writing, Studio
checks all targets, the LAN payload size, current settings and restorable
snapshots. It saves a private recovery journal first. Playback uses LAN
and requires readback. Studio retries a missed settings read once and
allows up to three playback reads after an acknowledged write. These
checks never resend the show.

During an automated schedule, stage or timed override, one controller
losing LAN access can leave the others running. **Home** names missing
controllers. The switch and `get_studio` expose `waiting_controllers`.
Studio periodically checks for a recovered route. A returning controller
can join the current frame without restarting the rotation if its layout
and playback still match. A controller missed at startup can join from
off. An unexpected design is left alone. Manual starts and previews
still require all participating controllers.

If a start fails partway through, Studio tries to undo its writes.
When a controller starts from off, repeated reads must show the same
previous design or pattern, including its ID and name, with only power
changed. Studio checks again before sending a power-only Off. A power
change without an identifiable prior design is ambiguous. Check the lights
manually in that case. A separate command producing the identical state
cannot be distinguished from a partial start.
Studio checks the design identity and content before advancing, turning off or restoring.
A changed controller is left alone. Studio cannot prevent another HA automation,
app or external scheduler from writing to the same controller. Avoid overlapping
commands and pause competing triggers before testing.

A pending power-off sets `shutdown_pending`. This distinguishes it from
preview restoration. Switch and automatic shutdown commands use LAN only.
An administrator can explicitly call `gemstone_lights.shutdown` with
`allow_cloud_off: true` to permit a cloud power-off if the LAN playback
read fails. Studio requires a fresh cloud response matching the last
sent design's ID, name and contents, then checks for an off response.
Cloud reports may lag the hardware. If the cloud accepts Off but the
immediate check fails, Studio keeps shutdown pending. While LAN remains
unavailable, cleanup retries can read the cloud response again without
resending Off. A fresh Off ends the wait. This option never starts a
design or restores a preview.

An unavailable controller with outstanding cleanup stays pending. Retry after restoring connectivity,
or wait for automatic retries with backoff. Reload or restart ends the
session. Studio turns off regular playback, restores previews and
identification, and retries any pending recovery. Starting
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
in controlled testing until the remaining checks pass.

- [x] Enable Issues on the fork and add relevant GitHub topics.
- [ ] Run the HACS action and hassfest against the exact release commit. Ensure the
      default branch, version, release notes, manifest, attribution and
      downloadable candidate all identify the same reviewed package.
- [ ] With explicit approval for the candidate, verify a genuine HACS custom
      repository download and update notification. Rehearse the switch back
      to upstream and a complete backup restore in a disposable installation.
- [ ] Check a fresh installation and a switch from upstream with synthetic
      controllers. Verify the empty initial library, controller identity,
      native zone order and automation references. Save new items and verify
      user privacy, schedule dates, annual boundaries, interval and enabled state.
- [ ] In an agreed hardware window, pause competing writers, record initial
      power, colour and active playback, and confirm a manual recovery method.
      Start with one short static run and verify endpoints, normal power-off,
      preview restoration and a second preview after applying the same content twice.
      Check individual static levels at zero, intermediate and full brightness
      before and after master dimming. Check stationary and moving patterns
      alongside static bulbs on separate addresses, multi-controller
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
python tools/check_hacs.py /path/to/hacs.zip /path/to/candidate.zip
```

The optional second argument verifies that the candidate's HACS metadata and
runtime files match the checkout byte for byte. The runner uses those bytes
with a simulated GitHub archive prefix. It opts into prereleases
and checks the version offered and installed by HACS.

The test runs HACS registration, extraction, removal and storage against
local archives. It simulates GitHub responses, radio and network I/O, account
authentication and controllers. Fresh install runs separately from the
upstream → Studio → upstream cycle. Each stage starts a new Python process
with real HA registries. The test compares installed files, the HACS owner,
config and registry IDs, a renamed automation target, native zones, a saved
local pattern, frontend preferences, Studio library, panel lifecycle and
controller write history. It also starts HA from a ZIP of the stopped
pre-switch test configuration in a new directory. This tests config recovery
only. Published releases, remote update notifications, physical hardware and
a full HA backup restore require separate checks.

Run the standalone geometry checks with `node --test tests/geometry.test.mjs`
on Node 24. For the optional panel test, make Playwright and Chromium available to Node,
then run `node --test tests/studio.test.cjs`. Set `CHROMIUM_PATH` for an existing
Chromium executable. Only synthetic HA messages are used.

### Pre-candidate verification

HACS 2.0.5 completed the offline rehearsal on both HA 2026.9.1 and 2026.12.3.
The switch preserved all 16 entities across two simulated controllers, with
one HACS owner after each install and no lighting writes. The rehearsal runs
independently of the HA pytest plugin. It saves synthetic maps, drafts,
shows and schedules through the packaged admin API, reloads the entry
and verifies that the new library survives rollback byte for byte.

Both HA test runs passed 269 repository tests. The isolated package check
passed 266 tests on the locked environment. The 41 browser tests and 13
geometry tests covered Setup, controller discovery, show editing, schedules,
preview ownership and restoration. Designer checks included multi-controller
groups, zone conflicts, percentage rounding, RGBW favourites, individual
bulbs and duplication without changing the original show or its schedules.
RC7 coverage includes stale LAN data, firmware diagnostics, compact labels,
delayed responses, a partial power-on across two controllers, interrupted
recovery and a competing writer. Ruff and local hassfest passed.
Browser data and device responses were simulated. Physical playback and
restoration still require supervised testing.

For the 2026.12.3 rehearsal, use a separate Python 3.14 environment with
`homeassistant==2026.12.3`, `home-assistant-frontend==20261125.7`,
`aiohasupervisor==0.11.0`, `aiousbwatcher==1.1.2`, `serialx==1.15.1`,
`aioresponses==0.7.9`, `pycognito==2024.5.1` and `pytest-socket==0.8.1`.
Use the Bluetooth dependencies from that HA version's integration manifest.
The repository's locked pytest environment remains on 2026.9.1.

The additional 2026.12.3 regression run used a disposable copy of
`pytest-homeassistant-custom-component` 0.13.375 with pytest 9.0.3. This
plugin pins HA 2026.10.4, so the additional run used the newer HA,
aiohasupervisor and SQLAlchemy versions in an isolated environment. HA
loaded before pytest and the plugin's import of the removed
`_clear_logger_overwrites` helper was deferred to its unused logger test
helper. Pytest reported one assertion-rewrite warning for an already
imported dependency. The offline HACS rehearsal required no such adjustment.

The [designer validation run](https://github.com/shaunpeet-personal/ha-gemstone-lights/actions/runs/52417304949)
passed the HACS action, hassfest and behaviour tests on `f6d2ceb`. Repeat
the workflow on the release commit and verify the tagged download.

## Installation data stays local

Use synthetic fixtures and reserved documentation addresses in tests. Keep
installation settings, catalogs, mapping data, device identifiers, account
details, captures, logs, backups and generated configurations out of source
control. Obtain configuration from Home Assistant at runtime. A new user starts
with an empty library and no assumptions about controller names, building
geometry, connected equipment or calendar dates.
