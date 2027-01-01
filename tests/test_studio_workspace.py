"""Studio library, LAN safety and HA arbitration through public interfaces."""

import asyncio
import json
import logging
from copy import deepcopy
from datetime import timedelta

import pytest
from homeassistant.components import websocket_api
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from homeassistant.util.file import WriteError
from pytest_homeassistant_custom_component.common import async_fire_time_changed

from custom_components.gemstone_lights.const import ANIMATIONS, DOMAIN
from custom_components.gemstone_lights.studio_model import compile_show
from custom_components.gemstone_lights.studio_player import PLAYER

from .test_recovery_rearm import intercept_store_write

SHOW = "1" * 32
SECOND = "2" * 32
SCHEDULE = "3" * 32


@pytest.fixture
async def workspace(hass, loaded_entry, vendor, hass_admin_user):
    vendor.settings["hub"] = {"firmware": "1.1.5", "pixelCount": [12, 8]}
    await loaded_entry.async_refresh()
    await async_setup_component(hass, "frontend", {})
    await hass.async_block_till_done()

    async def send(op="load", *, user=hass_admin_user, error=None, **data):
        results = []
        done = asyncio.Event()

        def receive(message):
            results.append(message)
            done.set()

        connection = websocket_api.ActiveConnection(
            logging.getLogger(__name__), hass, receive, user, None, None
        )
        try:
            connection.async_handle(
                {"id": 1, "type": f"{DOMAIN}/studio/workspace", "op": op, **data}
            )
            await asyncio.wait_for(done.wait(), timeout=10)
            await hass.async_block_till_done()
            response = (
                results[0] if isinstance(results[0], dict) else json.loads(results[0])
            )
            if error:
                assert response["error"]["code"] == error, response
                return response["error"]["message"]
            assert response["success"], response
            return response["result"]
        finally:
            connection.async_handle_close()

    return send


def design(key, color=255, **fields):
    return {
        "name": "Sample",
        "brightness": 180,
        "allow_brightness": True,
        "allow_speed": False,
        "groups": [
            {
                "name": "Trim",
                "controller": key,
                "counts": [12, 8],
                "bulbs": [1, 3, 4],
                "colors": [color],
                "level": 128,
                **fields,
            }
        ],
    }


async def action(hass, name, **args):
    await hass.services.async_call(DOMAIN, name, args, blocking=True)


async def elapse(hass, freezer, seconds):
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()


async def test_private_workspace_and_revision(
    workspace, vendor, hass_read_only_user, hass_admin_user, hass
):
    # Given a user mapping a run on one output.
    initial = await workspace()
    (key,) = initial["controllers"]
    assert initial["controllers"][key]["native"]["front"]["bulbs"] == [11, 12, 13]
    layout = {
        "counts": [12, 8],
        "runs": [
            {
                "name": "Run",
                "side": "Front",
                "start": 1,
                "end": 10,
                "skip": [2],
                "x": 0,
                "y": 0,
                "direction": 0,
                "height": 4,
                "finish": 4,
                "peak": 2,
            }
        ],
    }
    # When they save a map, private draft and shared show, another tab sends a stale edit.
    await workspace("save", section="maps", key=key, value=layout, revision=0)
    await workspace("save", section="drafts", key=SHOW, value=design(key), revision=1)
    saved = await workspace(
        "save", section="shows", key=SHOW, value=design(key), revision=2
    )
    assert "Refresh" in await workspace(
        "delete", section="shows", key=SHOW, revision=2, error="studio_error"
    )
    # Then only the owner sees private data and no controller is changed.
    assert saved["maps"][key] == layout and saved["drafts"][SHOW]["name"] == "Sample"
    other = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    view = await workspace(user=other)
    assert not view["maps"] and not view["drafts"] and view["shows"] == saved["shows"]
    await workspace(user=hass_read_only_user, error="unauthorized")
    await workspace(host="example.invalid", error="invalid_format")
    assert not vendor.writes


async def test_private_site_and_shared_categories(workspace, vendor, hass):
    # Given a private building and a shared category used in two libraries.
    initial = await workspace()
    (key,) = initial["controllers"]
    other = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    building = dict(
        id=SHOW,
        name="Main",
        controllers=[key],
        side="Rear",
        align="centre",
        unit="m",
        gap=3,
        offset=0,
        rotation=0,
        ground=0,
        spacing=24,
    )
    await workspace(
        "save", section="buildings", revision=0, value={"items": [building]}
    )
    first, second = {"name": "Plain", "id": SHOW}, {"name": "Bold", "id": SECOND}
    await workspace(
        "save", section="categories", revision=1, value={"items": [first, second]}
    )
    show = {**design(key), "category": SHOW}
    await workspace(
        "save", section="drafts", key=SHOW, revision=2, value=show, user=other
    )
    saved = await workspace("save", section="shows", key=SHOW, revision=3, value=show)
    assert saved["buildings"] == [building] and not saved["drafts"]
    assert not (await workspace(user=other))["buildings"]
    # When duplicate ownership, a cycle or an unknown category is proposed, reject the entire edit.
    for items in (
        [building, {**building, "id": SECOND, "name": "Annex"}],
        [{**building, "relative": SHOW}],
    ):
        await workspace(
            "save",
            section="buildings",
            revision=4,
            value={"items": items},
            error="studio_error",
        )
    await workspace(
        "save",
        section="categories",
        revision=4,
        value={"items": [first, first]},
        error="studio_error",
    )
    await workspace(
        "save",
        section="drafts",
        revision=4,
        key=SECOND,
        value={**show, "category": SCHEDULE},
        error="studio_error",
    )
    # Then a valid removal can move all references without changing bulbs or playback.
    updated = await workspace(
        "save",
        section="categories",
        revision=4,
        value={"items": [second], "replace": SECOND},
    )
    assert updated["shows"][SHOW]["category"] == SECOND
    assert updated["shows"][SHOW]["groups"] == saved["shows"][SHOW]["groups"]
    assert (await workspace(user=other))["drafts"][SHOW]["category"] == SECOND
    await workspace("save", section="categories", revision=5, value={"items": []})
    assert "category" not in (await workspace(user=other))["drafts"][SHOW]
    assert not vendor.writes


async def test_favourite_colours_stay_private(workspace, vendor, hass):
    # Given an existing workspace with a private draft and a packed RGBW colour.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="drafts", key=SHOW, value=design(key), revision=0)
    colour = {"color": 0xFF123456}
    # When one admin saves a favourite and another opens the designer.
    saved = await workspace(
        "save", section="favourites", key=SECOND, value=colour, revision=1
    )
    other = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    # Then the exact channels belong only to their owner and never become playback data.
    assert saved["favourites"] == {SECOND: colour}
    assert not (await workspace(user=other))["favourites"]
    assert "favourites" not in await studio_info(hass)
    await workspace(
        "save",
        section="favourites",
        key=SHOW,
        value=colour,
        revision=2,
        error="studio_error",
    )
    await workspace(
        "save",
        section="favourites",
        key=SHOW,
        value={"color": 2**32},
        revision=2,
        error="invalid_format",
    )
    after = await workspace("delete", section="favourites", key=SECOND, revision=2)
    assert not after["favourites"] and after["drafts"] == saved["drafts"]
    assert not vendor.writes


async def test_private_show_zones_survive_catalog_changes(workspace, vendor, hass):
    # Given overlapping reusable zones in a partly mapped controller. Assignment
    # order for static palettes may differ from the native effect's wire order.
    (key,) = (await workspace())["controllers"]
    linked = {"name": "Canopy", "zone": "front", "bulbs": [13, 11, 12]}
    static = {"name": "Accent", "bulbs": [1, 11]}
    layout = {"counts": [12, 8], "runs": [], "show_zones": [linked, static]}
    await workspace("save", section="maps", key=key, value=layout, revision=0)
    # When a native zone changes, a check must not rewrite or discard the map.
    vendor.zones["hub"][0]["lights"] = [0, 1]
    result = await workspace("check_zones", key=key)
    assert result["controllers"][key]["native"]["front"]["bulbs"] == [1, 2]
    assert result["revision"] == 1 and result["maps"][key] == layout
    linked["name"] = "Upper canopy"
    await workspace("save", section="maps", key=key, value=layout, revision=1)
    # Then the old reference remains private and available for explicit repair.
    assert (await workspace())["maps"][key] == layout
    other = await hass.auth.async_create_user("Peer", group_ids=["system-admin"])
    assert not (await workspace(user=other))["maps"]
    assert not vendor.writes


async def test_reject_invalid_show_zones(workspace, vendor):
    # Given one valid native zone.
    (key,) = (await workspace())["controllers"]
    zone = {"name": "North", "bulbs": [11, 12, 13]}
    # When a client submits invalid addresses, names, or an unrelated zone.
    for items, code in (
        ([zone, {**zone, "name": " north "}], "studio_error"),
        ([{**zone, "bulbs": [11, 11]}], "studio_error"),
        ([{**zone, "bulbs": [21]}], "studio_error"),
        ([{**zone, "bulbs": []}], "invalid_format"),
        ([{**zone, "bulbs": [True]}], "invalid_format"),
        ([{**zone, "zone": "back"}], "studio_error"),
        ([{**zone, "zone": "missing"}], "studio_error"),
        ([{**zone, "host": "example.invalid"}], "invalid_format"),
    ):
        await workspace(
            "save",
            section="maps",
            key=key,
            value={"counts": [12, 8], "runs": [], "show_zones": items},
            revision=0,
            error=code,
        )
    # Then the library and lights have not changed.
    assert not (await workspace())["maps"] and not vendor.writes


async def test_check_app_zones_is_scoped_and_retains_last_good_catalog(
    workspace, vendor, hass_read_only_user, http
):
    # Given a known controller and a new zone created in the vendor app.
    (key,) = (await workspace())["controllers"]
    vendor.zones["hub"] = [{"id": "trim", "name": "New", "lights": [2, 0, 1]}]
    http.requests.clear()
    # When checking zones, reject unauthorised and unregistered targets.
    await workspace(
        "check_zones", key=key, user=hass_read_only_user, error="unauthorized"
    )
    await workspace("check_zones", error="invalid_format")
    await workspace("check_zones", key=SHOW, error="invalid_format")
    await workspace(
        "check_zones", key=key, host="example.invalid", error="invalid_format"
    )
    assert not http.requests
    updated = await workspace("check_zones", key=key)
    assert [(method, url.path) for method, url in http.requests] == [
        ("GET", "/prod/deviceControl/zone/list")
    ]
    # Then a later outage keeps that exact ordered selection, while a successful
    # empty result removes it. Neither action starts playback.
    vendor.cloud_offline = True
    await workspace("check_zones", key=key, error="studio_error")
    expected = {"trim": {"name": "New", "bulbs": [3, 1, 2]}}
    assert updated["controllers"][key]["native"] == expected
    assert (await workspace())["controllers"][key]["native"] == expected
    vendor.cloud_offline = False
    vendor.zones["hub"] = []
    assert not (await workspace("check_zones", key=key))["controllers"][key]["native"]
    assert not vendor.writes


async def test_invalid_layouts_fail_before_play(workspace, vendor):
    # Given valid controller metadata.
    (key,) = (await workspace())["controllers"]
    # When an edit spoofs another zone, overlaps bulbs, changes outputs or injects a host.
    for invalid in (
        {"counts": [20]},
        {"bulbs": [1, 1]},
        {"bulbs": [21]},
        {"animation": "wave", "zone": "ha:virtual"},
        {"animation": "wave", "zone": "front", "bulbs": [11, 13, 12]},
    ):
        await workspace("preview", value=design(key, **invalid), error="studio_error")
    await workspace(
        "preview", value=design(key, host="example.invalid"), error="invalid_format"
    )
    # Then all requests leave the device and session alone.
    assert not vendor.writes and not (await workspace())["session"]


async def test_preview_restart_expiry_and_restore(workspace, vendor, hass, freezer):
    # Given a static group with a relative level.
    (key,) = (await workspace())["controllers"]
    preview = await workspace("preview", value=design(key))
    token = preview["session"]["token"]
    first = vendor.writes[0][3]["architectural"]
    assert first["staticColors"] == [{"color": 128, "lights": [0, 2, 3]}]
    # When the user extends the warning and explicitly restarts.
    await elapse(hass, freezer, 800)
    await workspace("extend", token=token)
    await elapse(hass, freezer, 105)
    assert len(vendor.writes) == 1
    await workspace("preview", value=design(key, 65280), token=token)
    assert vendor.writes[-1][3]["architectural"]["id"] != first["id"]
    await elapse(hass, freezer, 901)
    # Then timeout restores the first snapshot, never the intermediate frame.
    assert len(vendor.writes) == 3
    assert vendor.writes[-1][3]["colorB"] == {"value": 255, "brightness": 255}
    assert not (await workspace())["session"]


async def test_mirrored_palette_uses_selected_wire_order(workspace, vendor):
    # Given a reversed run with gaps and a mirrored three-colour pattern.
    (key,) = (await workspace())["controllers"]
    value = design(key, bulbs=[10, 9, 6, 4, 1], mirror_colors=True)
    value["groups"][0].update(colors=[255, 65280, 16711680], level=255)
    # When the designer explicitly applies a preview.
    result = await workspace("preview", value=value)
    # Then the paired ends share a colour and the centre appears exactly once.
    assert vendor.writes[-1][3]["architectural"]["staticColors"] == [
        {"color": 255, "lights": [9, 0]},
        {"color": 65280, "lights": [8, 3]},
        {"color": 16711680, "lights": [5]},
    ]
    await workspace("stop", token=result["session"]["token"])


async def test_individual_bulb_levels_follow_physical_labels(workspace, vendor, hass):
    # Given a reversed, mirrored selection with independent RGBW levels on both ends.
    (key,) = (await workspace())["controllers"]
    value = design(
        key,
        bulbs=[10, 9, 6, 4, 1],
        colors=[0xFFFFFFFF, 255, 65280],
        mirror_colors=True,
        bulb_levels={"10": 0, "1": 255, "9": 64},
    )
    # When a private draft is shared and HA overrides the master brightness.
    await workspace("save", section="drafts", key=SHOW, value=value, revision=0)
    draft = (await workspace())["drafts"][SHOW]
    await workspace("save", section="shows", key=SHOW, value=draft, revision=1)
    await action(hass, "start_show", show_id=SHOW, brightness_pct=40)
    # Then overrides replace the group level and leave palette order and master intact.
    frame = vendor.writes[-1][3]["architectural"]
    assert frame["brightness"] == 102
    assert frame["staticColors"] == [
        {"lights": [9], "color": 0},
        {"lights": [8], "color": 64},
        {"lights": [5], "color": 128 << 8},
        {"lights": [3], "color": 128},
        {"lights": [0], "color": 0xFFFFFFFF},
    ]
    await action(hass, "stop_show", show_id=SHOW)
    assert vendor.writes[-1][3] == {"onState": False}


async def test_colour_levels_scale_palette_only_at_playback(workspace, vendor, hass):
    # Given a static group with one override and a native fireworks group.
    (key,) = (await workspace())["controllers"]
    value = design(
        key,
        bulbs=[1, 2, 3],
        colors=[0xFFFFFFFF, 255],
        color_levels=[128, 0],
        bulb_levels={"3": 255},
    )
    value["groups"] += design(
        key,
        bulbs=[11, 12, 13],
        animation="fireworks",
        zone="front",
        colors=[0xFFFFFFFF, 0x80808080],
        color_levels=[64, 255],
        background=0xFFFFFFFF,
        background_level=128,
        effect_settings={"count": 2, "travel": 30, "rocket_color": 0xFFFFFFFF},
        rocket_level=32,
    )["groups"]
    # When the master is overridden, neither native brightness nor stored RGBW words change.
    saved = await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    await action(hass, "start_show", show_id=SHOW, brightness_pct=40)
    # Then static brightness combines the colour with the group or bulb level.
    frame = vendor.writes[-1][3]["architectural"]
    assert frame["brightness"] == 102
    assert frame["staticColors"] == [
        {"lights": [0], "color": 0x40404040},
        {"lights": [1], "color": 0},
        {"lights": [2], "color": 0x80808080},
    ]
    native = frame["zonePatterns"][0]["pattern"]
    assert native["colors"] == [0x40404040, 0x80808080]
    assert native["brightness"] == 128 and native["backgroundColor"] == 0x80808080
    assert native["extraParameters"]["1"]["value"] == 0x20202020
    assert saved["shows"][SHOW]["groups"][0]["colors"] == [0xFFFFFFFF, 255]
    assert (await workspace())["shows"] == saved["shows"]


async def test_invalid_colour_levels_never_reach_playback(workspace, vendor):
    # Given a single-entry palette.
    (key,) = (await workspace())["controllers"]
    # When arrays are malformed or include an unavailable rocket.
    for options in (
        {"color_levels": []},
        {"color_levels": [0, 1]},
        {"color_levels": [256]},
        {"color_levels": [True]},
        {"rocket_level": 1},
    ):
        await workspace("preview", value=design(key, **options), error="invalid_format")
    # Then the library and hardware are unchanged.
    assert not vendor.writes and not (await workspace())["shows"]


async def test_invalid_bulb_levels_never_reach_playback(workspace, vendor):
    # Given a static group with bulbs 1, 3 and 4 and an exact native zone.
    (key,) = (await workspace())["controllers"]
    animated = design(
        key,
        zone="front",
        animation="pulse",
        bulbs=[11, 12, 13],
        bulb_levels={"12": 10},
    )
    # When invalid labels, types, levels or animation overrides are submitted.
    for levels in ({"2": 1}, {"01": 2}, {"3": True}, {"3": -1}, {"4": 256}, {"1": 1.5}):
        await workspace(
            "preview", value=design(key, bulb_levels=levels), error="invalid_format"
        )
    await workspace("preview", value=animated, error="invalid_format")
    await workspace(
        "save",
        section="drafts",
        key=SHOW,
        value=animated,
        revision=0,
        error="invalid_format",
    )
    # Then nothing was saved or sent.
    assert not (await workspace())["drafts"] and not vendor.writes


async def test_panel_play_is_persistent_and_guarded(workspace, vendor, hass, freezer):
    # Given a saved show and a rotation using it.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        revision=1,
        value={"name": "Cycle", "minutes": 1, "shows": [SHOW]},
    )
    # When stale or private requests arrive, only a current shared show can play.
    for section, revision, error in (
        ("shows", 1, "studio_error"),
        ("drafts", 2, "invalid_format"),
    ):
        await workspace(
            "play", section=section, key=SHOW, revision=revision, error=error
        )
    assert not vendor.writes
    active = await workspace("play", section="shows", key=SHOW, revision=2)
    session = active["session"]
    assert session["mine"] and session["key"] == SHOW and session["due"] is None
    await elapse(hass, freezer, 901)
    assert (await workspace("status"))["session"] == session
    with pytest.raises(HomeAssistantError, match="busy"):
        await action(hass, "start_schedule", schedule_id=SCHEDULE)
    await workspace("stop", token=session["token"])
    assert vendor.writes[-1][3] == {"onState": False}
    # Then a manual rotation keeps its owner and rejects a stale Stop after advancing.
    freezer.tick(timedelta(seconds=3))
    rotation = await workspace("play", section="schedules", key=SCHEDULE, revision=2)
    await elapse(hass, freezer, 61)
    await workspace("stop", token=session["token"], error="studio_error")
    current = (await workspace("status"))["session"]
    assert current["mine"] and current["token"] == rotation["session"]["token"]
    assert current["name"] == "Cycle" and current["show_name"] == "Sample"
    freezer.tick(timedelta(seconds=3))
    await workspace("stop", token=current["token"])
    await elapse(hass, freezer, 61)
    assert len(vendor.writes) == 5 and vendor.writes[-1][3] == {"onState": False}


async def test_identification_respects_new_owner(workspace, vendor, hass, freezer):
    # Given a live endpoint check and an automation attempting to start a show.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    await workspace(
        "identify", value={"controller": key, "start": 1, "end": 7, "counts": [12, 8]}
    )
    with pytest.raises(HomeAssistantError, match="busy"):
        await action(hass, "start_show", show_id=SHOW)
    # When another automation takes control before the identification timeout.
    vendor.states["hub"] = {"onState": True, "color": 42}
    await elapse(hass, freezer, 91)
    # Then the newer state survives with no restore write.
    assert len(vendor.writes) == 1 and vendor.states["hub"]["color"] == 42
    assert "outside Studio" in (await workspace())["notice"]


async def test_outage_during_stop_and_reload(workspace, vendor, hass, entry, freezer):
    # Given a preview started from off.
    vendor.states["hub"] = {"onState": False, "colorB": {"value": 42, "brightness": 70}}
    (key,) = (await workspace())["controllers"]
    active = await workspace("preview", value=design(key))
    # When LAN fails at Stop and HA reloads the entry.
    vendor.failures["/device-state/currently-playing"] = 503
    result = await workspace("stop", token=active["session"]["token"])
    assert result["session"]["restoring"] and len(vendor.writes) == 1
    vendor.failures.clear()
    freezer.tick(timedelta(seconds=5))
    assert await hass.config_entries.async_reload(entry.entry_id)
    # Then the retained original is restored via the existing coordinator.
    assert not (await workspace())["session"]
    assert vendor.writes[-1][0] == "local" and vendor.writes[-1][3]["onState"] is False
    assert vendor.writes[-1][3]["colorB"]["brightness"] == 70


@pytest.mark.parametrize("takeover", [False, True])
async def test_shutdown_retry_preserves_intent(
    workspace, vendor, hass, freezer, takeover
):
    # Given a show that replaced a lit controller and then lost its LAN route.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    active = await workspace("play", section="shows", key=SHOW, revision=1)
    await elapse(hass, freezer, 4)
    vendor.failures["/device-state/currently-playing"] = 503
    await workspace("light_off", token=active["session"]["token"], error="studio_error")
    pending = (await workspace("status"))["session"]
    assert pending["restoring"] and pending["power_off"]
    # When the operator retries after reconnection.
    vendor.failures.clear()
    if takeover:
        vendor.states["hub"] = {"onState": True, "color": 42}
    result = await workspace("stop", token=pending["token"])
    # Then shutdown never replays the previous colour or overwrites a newer owner.
    assert not result["session"]
    if takeover:
        assert len(vendor.writes) == 1 and vendor.states["hub"]["color"] == 42
    else:
        assert vendor.writes[-1][3] == {"onState": False}


async def test_play_recovers_a_configured_lan_route(workspace, vendor, loaded_entry):
    # Given an animated show and a failed LAN poll with the endpoint still configured.
    (key,) = (await workspace())["controllers"]
    value = design(key, animation="wave", zone="front", bulbs=[11, 12, 13])
    await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    vendor.failures["/device-state/currently-playing"] = 500
    await loaded_entry.async_refresh()
    assert not (await workspace())["controllers"][key]["lan"]
    vendor.failures.clear()
    # When the operator starts playback before the retry deadline.
    result = await workspace("play", section="shows", key=SHOW, revision=1)
    # Then the fresh LAN checks restore the route without a cloud write.
    assert result["controllers"][key]["lan"]
    assert [w[0] for w in vendor.writes] == ["local"]
    await workspace("stop", token=result["session"]["token"])


async def test_cloud_fallback_identifies_controller(workspace, vendor, loaded_entry):
    # Given a saved animation and an online cloud route with stale local settings.
    (key,) = (await workspace())["controllers"]
    show = design(key, animation="wave", zone="front", bulbs=[11, 12, 13])
    await workspace("save", section="shows", key=SHOW, value=show, revision=0)
    vendor.failures["/device-state/currently-playing"] = 503
    await loaded_entry.async_refresh()
    # When the operator tries to start the show.
    message = await workspace(
        "play", section="shows", key=SHOW, revision=1, error="studio_error"
    )
    # Then the failed route is named without suggesting a firmware upgrade.
    device = (await workspace())["controllers"][key]
    assert not device["lan"] and device["available"]
    assert device["name"] in message and "unavailable locally" in message
    assert "firmware" not in message and not vendor.writes


@pytest.mark.parametrize("refresh", [True, False])
@pytest.mark.parametrize(
    ("version", "reason"),
    [("", "Could not read firmware locally"), ("1.0.9", "1.0.9 is unsupported")],
)
async def test_animation_firmware_diagnostics(
    workspace, vendor, loaded_entry, refresh, version, reason
):
    # Given missing or unsupported firmware, either cached or just discovered.
    ((key, device),) = (await workspace())["controllers"].items()
    show = design(key, animation="wave", zone="front", bulbs=[11, 12, 13])
    vendor.settings["hub"]["firmware"] = version
    if refresh:
        await loaded_entry.async_refresh()
    # When a preview checks the latest controller state.
    message = await workspace("preview", value=show, error="studio_error")
    # Then distinguish missing information from a real version mismatch.
    assert device["name"] in message and reason in message
    assert not vendor.writes and not (await workspace())["session"]


async def test_controller_labels_preserve_shared_show(workspace, vendor, hass):
    # Given long titles with a common prefix and a non-Latin group name.
    (key,) = (await workspace())["controllers"]
    show = design(key, animation="wave", zone="front", bulbs=[11, 12, 13])
    show["groups"][0]["name"] = "流星群 ✨"
    prefix = "Demonstration lighting collection · "
    labels = []
    # When a saved show and two previews use the same playback compiler.
    show["name"] = prefix + "First"
    await workspace("save", section="shows", key=SHOW, revision=0, value=show)
    await action(hass, "start_show", show_id=SHOW)
    saved = await workspace()
    labels.append(vendor.writes[-1][3]["architectural"]["name"])
    await action(hass, "stop_show", show_id=SHOW)
    for title in [show["name"], prefix + "Second", "X" * 31, "X" * 32]:
        result = await workspace("preview", value={**show, "name": title})
        frame = vendor.writes[-1][3]["architectural"]
        labels.append(frame["name"])
        pattern = frame["zonePatterns"][0]["pattern"]
        assert 0 < len(pattern["name"].encode("ascii")) <= 31
        assert pattern["animation"] == "wave"
        await workspace("stop", token=result["session"]["token"])
    # Then the wire labels are stable and distinct while the library retains Unicode.
    assert labels[0] == labels[1] and len(set(labels)) == 4
    assert labels[3] == "X" * 31
    assert all(0 < len(name.encode("ascii")) <= 31 for name in labels)
    assert saved["session"]["show_name"] == show["name"]
    assert saved["shows"][SHOW]["groups"][0]["name"] == show["groups"][0]["name"]
    assert (await workspace())["revision"] == 1


async def test_native_options_survive_save_and_play(workspace, vendor, hass):
    # Given two independent native effects and a rocket using the white channel.
    (key,) = (await workspace())["controllers"]
    show = design(
        key,
        animation="fireworks",
        zone="front",
        bulbs=[11, 12, 13],
        effect_settings={"count": 6, "travel": 35, "rocket_color": 0x80432211},
    )
    show["groups"] += design(
        key,
        animation="tremor",
        zone="back",
        bulbs=[14, 15, 16],
        effect_settings={"intensity": 40},
    )["groups"]
    # When HA plays the shared document.
    await workspace("save", section="shows", key=SHOW, revision=0, value=show)
    await action(hass, "start_show", show_id=SHOW)
    # Then only the matching v0 parameters go to each native zone.
    first, second = vendor.writes[0][3]["architectural"]["zonePatterns"]
    assert first["pattern"]["extraParameters"] == {
        "version": 0,
        "0": {"name": "Firework Count", "value": 6},
        "1": {"name": "Rocket Color", "value": 0x80432211},
        "2": {"name": "Rocket Travel %", "value": 35},
    }
    assert second["pattern"]["extraParameters"] == {
        "version": 0,
        "0": {"name": "Intensity Percentage", "value": 40},
    }


@pytest.mark.parametrize(
    ("animation", "settings", "first", "second"),
    [
        (
            "accent",
            {"on_length": 2, "off_length": 5},
            ("On Length", 2),
            ("Off Length", 5),
        ),
        (
            "isofade",
            {"on_length": 3, "off_length": 1},
            ("On Length", 3),
            ("Off Length", 1),
        ),
        (
            "glitter",
            {"reverse_fade": 1, "active_pct": 60},
            ("Reverse Fade", 1),
            ("Active Light %", 60),
        ),
        (
            "pyramid_chase",
            {"pyramid_length": 20, "color_length": 1},
            ("Pyramid Length", 20),
            ("Color Length", 1),
        ),
        (
            "smooth",
            {"color_length": 10, "spacing": 2},
            ("Color Length", 10),
            ("Spacing", 2),
        ),
    ],
)
async def test_native_bulb_options(
    workspace, vendor, hass, animation, settings, first, second
):
    # Given a zone with explicit bulb controls and a non-default native speed.
    (key,) = (await workspace())["controllers"]
    show = design(
        key,
        animation=animation,
        zone="front",
        bulbs=[11, 12, 13],
        speed=127,
        effect_settings=settings,
    )
    # When the saved show plays through HA.
    await workspace("save", section="shows", key=SHOW, revision=0, value=show)
    await action(hass, "start_show", show_id=SHOW)
    # Then the native speed stays exact and the two v0 slots are in wire order.
    pattern = vendor.writes[0][3]["architectural"]["zonePatterns"][0]["pattern"]
    assert pattern["speed"] == 127
    assert pattern["extraParameters"] == {
        "version": 0,
        "0": {"name": first[0], "value": first[1]},
        "1": {"name": second[0], "value": second[1]},
    }


async def test_reject_unknown_or_incompatible_effect_settings(workspace, vendor):
    # Given an exact native zone and invalid or mismatched options.
    (key,) = (await workspace())["controllers"]
    valid = {"count": 2, "travel": 50, "rocket_color": 0x123456}
    # When a stale client changes effect, omits fields or supplies invalid values.
    for animation, options in [
        ("wave", valid),
        ("fireworks", {"count": 2}),
        ("fireworks", {**valid, "count": False}),
        ("fireworks", {**valid, "travel": 101}),
        ("fireworks", {**valid, "rocket_color": 2**32}),
        ("tremor", valid),
        ("tremor", {"intensity": -1}),
        ("tremor", {"intensity": 20, "version": 1}),
        ("accent", {"on_length": 0, "off_length": 2}),
        ("isofade", {"on_length": 1, "off_length": -1}),
        ("glitter", {"reverse_fade": 1, "active_pct": 101}),
        ("glitter", {"reverse_fade": True, "active_pct": 80}),
        ("pyramid_chase", {"pyramid_length": 256, "color_length": 1}),
        ("smooth", {"color_length": 1, "spacing": 2, "version": 1}),
        ("gradient_wave", {"color_length": 1, "spacing": 2}),
    ]:
        value = design(
            key,
            animation=animation,
            zone="front",
            bulbs=[11, 12, 13],
            effect_settings=options,
        )
        await workspace("preview", value=value, error="invalid_format")
    # Then no unsupported parameter reaches the controller or library.
    assert not vendor.writes and not (await workspace())["shows"]


async def test_native_motionless_is_distinct_from_static_pixels(workspace, vendor):
    # Given a repeating native palette and a separate static selection.
    data = await workspace()
    (key,) = data["controllers"]
    assert data["effects"] == ANIMATIONS
    show = design(
        key,
        animation="motionless",
        zone="front",
        bulbs=[11, 12, 13],
        colors=[255, 65280],
    )
    show["groups"] += design(key)["groups"]
    # When the native target is incomplete, then when the full zone is supplied.
    incomplete = design(key, animation="motionless", zone="front", bulbs=[11, 12])
    await workspace("preview", value=incomplete, error="studio_error")
    await workspace("preview", value=show)
    # Then only the valid document reaches the controller. Static stays independent.
    assert len(vendor.writes) == 1
    frame = vendor.writes[0][3]["architectural"]
    (zone,) = frame["zonePatterns"]
    assert zone["zoneId"] == "front"
    assert zone["pattern"]["animation"] == "motionless"
    assert zone["pattern"]["colors"] == [255, 65280]
    assert frame["staticColors"] == [{"color": 128, "lights": [0, 2, 3]}]


@pytest.mark.parametrize("effect", ANIMATIONS)
async def test_native_preview_background(workspace, vendor, effect):
    # Given a native group from a show saved before background editing.
    (key,) = (await workspace())["controllers"]
    show = design(key, animation=effect, zone="front", bulbs=[11, 12, 13])
    # When the editor supplies an invalid white channel or no background at all.
    for invalid in (True, -1, 0x100000000):
        show["groups"][0]["background"] = invalid
        await workspace("preview", value=show, error="invalid_format")
    del show["groups"][0]["background"]
    await workspace("preview", value=show)
    # Then only the legacy show reaches playback, with the original black background.
    assert len(vendor.writes) == 1
    pattern = vendor.writes[0][3]["architectural"]["zonePatterns"][0]["pattern"]
    assert pattern["animation"] == effect
    assert pattern["backgroundColor"] == 0
    assert "extraParameters" not in pattern


async def test_rotation_ha_ownership_and_overrides(workspace, vendor, hass, freezer):
    # Given an ordered rotation with static and animated members.
    (key,) = (await workspace())["controllers"]
    animated = design(
        key,
        animation="wave",
        zone="front",
        bulbs=[11, 12, 13],
        background=0xAB123456,
        reverse=True,
    )
    animated["allow_brightness"] = False
    animated["allow_speed"] = True
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    await workspace("save", section="shows", key=SECOND, value=animated, revision=1)
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        value={
            "name": "Cycle",
            "minutes": 1,
            "order": "ordered",
            "shows": [SHOW, SECOND],
        },
        revision=2,
    )
    await workspace(
        "delete", section="shows", key=SHOW, revision=3, error="studio_error"
    )
    assert not vendor.writes
    # When HA starts the schedule and a separate automation tries to stop a different show.
    await action(
        hass, "start_schedule", schedule_id=SCHEDULE, brightness_pct=40, speed=58
    )
    assert vendor.writes[-1][3]["architectural"]["brightness"] == 102
    with pytest.raises(HomeAssistantError, match="does not own"):
        await action(hass, "stop_show", show_id=SHOW)
    await elapse(hass, freezer, 61)
    # Then the next member opts into speed alone, and the matching Stop powers off.
    frame = vendor.writes[-1][3]["architectural"]
    assert frame["brightness"] == 180
    pattern = frame["zonePatterns"][0]["pattern"]
    assert pattern["speed"] == 58 and pattern["id"] and pattern["brightness"] == 128
    assert pattern["backgroundColor"] == 0xAB123456 and pattern["direction"] == 1
    freezer.tick(timedelta(seconds=3))
    await action(hass, "stop_schedule", schedule_id=SCHEDULE)
    await elapse(hass, freezer, 90)
    assert len(vendor.writes) == 3 and vendor.writes[-1][3] == {"onState": False}


async def add_controller(vendor, loaded_entry, hass):
    vendor.devices.append(
        {
            "id": "aux",
            "online": True,
            "name": "Second",
            "hub": {"localIp": "192.0.2.11", "tcpEnabled": True},
        }
    )
    vendor.settings["aux"] = vendor.settings["hub"]
    vendor.states["aux"] = {"onState": False}
    loaded_entry._discovery_next = None
    await loaded_entry.async_refresh()
    await hass.async_block_till_done()


async def test_shared_appearance_across_controllers(
    workspace, vendor, loaded_entry, hass
):
    # Given the same labels on two devices and a separate RC5 group.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    value = design(one, bulbs=[2])
    value["groups"].append(
        {
            "name": "Both",
            "colors": [255],
            "level": 128,
            "targets": [
                {
                    "controller": key,
                    "counts": [12, 8],
                    "bulbs": [1],
                    "bulb_levels": {"1": level},
                }
                for key, level in [(one, 32), (two, 64)]
            ],
        }
    )
    # When the combined group is saved and played.
    await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    await action(hass, "start_show", show_id=SHOW)
    # Then bulb levels stay local and the catalog exposes only the entity IDs.
    frames = {w[1]: w[3]["architectural"]["staticColors"] for w in vendor.writes}
    assert frames["hub"] == [
        {"lights": [1], "color": 128},
        {"lights": [0], "color": 32},
    ]
    assert frames["aux"] == [{"lights": [0], "color": 64}]
    info = (await studio_info(hass))["shows"][SHOW]["groups"]
    assert info[1]["controller"] is None and info[1]["bulb_count"] == 2
    assert len(set(info[1]["controllers"])) == 2
    assert all(entity.startswith("light.") for entity in info[1]["controllers"])
    assert info[0]["controllers"] == [info[0]["controller"]]
    assert "targets" not in (await workspace())["shows"][SHOW]["groups"][0]


async def test_secondary_selection_guards(workspace, vendor, loaded_entry, hass):
    # Given a shared selection spanning two controllers.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    value = design(one)
    parts = [{"controller": key, "counts": [12, 8], "bulbs": [4]} for key in (one, two)]
    value["groups"] = [
        {"name": "Both", "colors": [255], "level": 128, "targets": parts}
    ]
    await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    # When the second address is hidden, double-booked, stale or given another bulb's level.
    await workspace(
        "save",
        section="maps",
        key=two,
        revision=1,
        error="studio_error",
        value={"counts": [12, 8], "runs": [section(4, 4, hidden=True)]},
    )
    parts[1]["controller"] = one
    await workspace("preview", value=value, error="studio_error")
    parts[1].update(controller=two, counts=[20])
    await workspace("preview", value=value, error="studio_error")
    parts[1].update(counts=[12, 8], bulb_levels={"5": 40})
    await workspace("preview", value=value, error="invalid_format")
    # Then every failure precedes playback or mutation of the saved show.
    assert not vendor.writes
    assert (await workspace())["revision"] == 1


def idle_design():
    return {
        "onState": False,
        "architectural": {
            "id": "saved-design",
            "name": "Previous",
            "brightness": 25,
            "staticColors": [{"color": 255, "lights": [0, 2]}],
        },
    }


async def test_delayed_controller_readback(workspace, vendor):
    # Given a busy controller with an intermittent settings read and stale frame.
    (key,) = (await workspace())["controllers"]
    vendor.states["hub"] = idle_design()
    vendor.settings_failures["hub"] = 1
    vendor.post_write_readbacks["hub"] = [503, {**idle_design(), "onState": True}]
    # When the new design arrives after the initial power change.
    result = await workspace("preview", value=design(key))
    # Then the original command is not replayed, and Stop retains the old snapshot.
    assert result["session"]["kind"] == "preview" and len(vendor.writes) == 1
    assert vendor.states["hub"]["architectural"]["name"] == "Sample"
    await workspace("stop", token=result["session"]["token"])
    assert not vendor.states["hub"]["onState"]
    assert vendor.states["hub"]["architectural"] == idle_design()["architectural"]


async def test_power_only_start_restores_both_controllers(
    workspace, vendor, loaded_entry, hass
):
    # Given an acknowledged second POST that applies only the power bit.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    value = design(one)
    value["groups"] += design(two)["groups"]
    vendor.states["aux"] = idle_design()
    vendor.power_only_starts.add("aux")
    # When a shared show starts, the second controller retains its old design.
    await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    message = await workspace(
        "play", section="shows", key=SHOW, revision=1, error="studio_error"
    )
    # Then both original states return through LAN and the second needs only Off.
    result = await workspace()
    assert result["controllers"][two]["name"] in message
    assert "powered on without starting" in message
    assert [w[:2] for w in vendor.writes] == [
        ("local", "hub"),
        ("local", "aux"),
        ("local", "hub"),
        ("local", "aux"),
    ]
    assert vendor.writes[-1][3] == {"onState": False}
    assert vendor.states["hub"]["colorB"]["value"] == 255
    assert vendor.states["aux"] == idle_design()
    assert not result["session"] and not result["notice"]


@pytest.mark.parametrize("read_count", [1, 3, 4])
async def test_partial_start_rechecks_ownership(workspace, vendor, read_count):
    # Given another writer taking over during verification, restore or final compare.
    (key,) = (await workspace())["controllers"]
    vendor.states["hub"] = idle_design()
    vendor.power_only_starts.add("hub")
    vendor.post_write_readbacks["hub"] = [
        {**idle_design(), "onState": True}
    ] * read_count
    replacement = {**idle_design(), "onState": True}
    replacement["architectural"]["id"] = "other-owner"
    vendor.post_write_readbacks["hub"] += [replacement] * 3
    # When Studio sees an identical appearance with a different identity.
    await workspace("preview", value=design(key), error="studio_error")
    result = await workspace()
    if result["session"]:
        assert result["session"]["restoring"]
        result = await workspace("stop", token=result["session"]["token"])
    # Then never send a power-off, even if the old pattern matched earlier.
    assert len(vendor.writes) == 1 and not result["session"]
    assert "outside Studio" in result["notice"]


async def test_partial_start_survives_interrupted_restore(workspace, vendor):
    # Given a power-only start followed by an outage on the first restore read.
    (key,) = (await workspace())["controllers"]
    vendor.states["hub"] = idle_design()
    vendor.power_only_starts.add("hub")
    switched = {**idle_design(), "onState": True}
    vendor.post_write_readbacks["hub"] = [switched, switched, switched, 503]
    await workspace("preview", value=design(key), error="studio_error")
    pending = (await workspace())["session"]
    assert pending["restoring"] and len(vendor.writes) == 1
    # When the connection returns and the user retries Stop.
    result = await workspace("stop", token=pending["token"])
    # Then the same frame is eligible for just the outstanding power correction.
    assert not result["session"] and not result["notice"]
    assert vendor.writes[-1][3] == {"onState": False}
    assert vendor.states["hub"] == idle_design()


async def test_partial_start_needs_a_previous_identity(workspace, vendor):
    # Given an off controller with no identifiable prior content.
    (key,) = (await workspace())["controllers"]
    vendor.states["hub"] = {"onState": False}
    vendor.power_only_starts.add("hub")
    # When a bare power change is observed.
    await workspace("preview", value=design(key), error="studio_error")
    # Then Studio cannot attribute the switch to its own command.
    assert len(vendor.writes) == 1 and vendor.states["hub"]["onState"]
    assert "outside Studio" in (await workspace())["notice"]


async def test_partial_write_compensates_first_controller(
    workspace, vendor, loaded_entry, hass
):
    # Given two controllers, one without any native zones.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    value = design(one)
    # A member can expand the rotation's controller set before playback.
    for revision, show_id in enumerate((SHOW, SECOND)):
        await workspace(
            "save", section="shows", key=show_id, value=value, revision=revision
        )
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        value={"name": "Test", "minutes": 2, "shows": [SHOW, SECOND]},
        revision=2,
    )
    value["groups"] += design(two)["groups"]
    await workspace("save", section="shows", key=SHOW, value=value, revision=3)
    assert len((await workspace())["shows"][SHOW]["groups"]) == 2
    # When the second controller rejects its LAN command.
    vendor.reject_local_writes.add("aux")
    await workspace("preview", value=value, error="studio_error")
    # Then the first is restored, without any cloud fallback or orphaned session.
    assert [(w[0], w[1]) for w in vendor.writes] == [
        ("local", "hub"),
        ("local", "aux"),
        ("local", "hub"),
    ]
    assert vendor.states["hub"]["colorB"]["value"] == 255
    assert not (await workspace())["session"]


async def test_new_library_starts_empty_with_existing_zones(workspace, vendor):
    # Given a configured controller with a native zone and no Studio library.
    initial = await workspace()
    (controller,) = initial["controllers"].values()
    assert controller["native"]["front"]["bulbs"] == [11, 12, 13]
    # When a stale client requests an unsupported operation, then reloads.
    await workspace("review", error="invalid_format")
    refreshed = await workspace()
    # Then discovery is independent of the library and nothing was created or played.
    assert refreshed == initial
    assert refreshed["revision"] == 0 and refreshed["session"] is None
    for section in ("maps", "drafts", "shows", "schedules"):
        assert refreshed[section] == {}
    assert not vendor.writes


async def test_disk_failure_prevents_playback(
    workspace, hass, vendor, monkeypatch, tmp_path
):
    # Given a full disk for the journal only, using HA's real serialization path.
    def fail_write(data, commit):
        raise WriteError("No space")

    (key,) = (await workspace())["controllers"]
    with monkeypatch.context() as patcher:
        intercept_store_write(
            patcher, hass.data[PLAYER].journal, tmp_path / "journal", fail_write
        )
        # When the preview tries to record the snapshot.
        error = await workspace("preview", value=design(key), error="studio_error")
    # Then not a single write is sent and there is no active session.
    assert (
        "storage" in error and not vendor.writes and not (await workspace())["session"]
    )


async def test_native_limits_and_layout_drift(workspace, vendor, loaded_entry, hass):
    # Given five distinct firmware zones and one group per zone.
    vendor.zones["hub"] = [
        {"id": f"native{i}", "name": f"Zone {i}", "lights": [i]} for i in range(5)
    ]
    loaded_entry._discovery_next = None
    loaded_entry._catalog_refreshed = None
    await loaded_entry.async_refresh()
    await hass.async_block_till_done()
    (key,) = (await workspace())["controllers"]
    value = design(key)
    value["groups"] = [
        design(key, animation="wave", zone=f"native{i}", bulbs=[i + 1])["groups"][0]
        for i in range(5)
    ]
    # When an admin saves five, then four, and the controller output split changes.
    assert "four" in await workspace(
        "save", section="shows", key=SHOW, revision=0, value=value, error="studio_error"
    )
    # A new group cannot silently restart the same sequence at each zone.
    separate = value["groups"][:4]
    targets = [
        {k: group[k] for k in ("controller", "counts", "zone", "bulbs")}
        for group in value["groups"]
    ]
    value["groups"] = [
        {
            "name": "All",
            "colors": [255],
            "level": 128,
            "animation": "wave",
            "targets": targets,
        }
    ]
    assert "one native zone" in await workspace(
        "save", section="shows", key=SHOW, revision=0, value=value, error="studio_error"
    )
    value["groups"] = separate
    await workspace("save", section="shows", key=SHOW, revision=0, value=value)
    vendor.settings["hub"]["pixelCount"] = [10, 10]
    await loaded_entry.async_refresh()
    # Then the saved animation is blocked at play time despite an unchanged total.
    with pytest.raises(HomeAssistantError, match="outputs changed"):
        await action(hass, "start_show", show_id=SHOW)
    assert not vendor.writes


@pytest.mark.parametrize("active", [{"timerId": "timer"}, {"playlist": {"id": "list"}}])
async def test_preview_respects_controller_playback(workspace, vendor, active):
    # Given a controller running its own timer or playlist.
    (key,) = (await workspace())["controllers"]
    vendor.states["hub"] = {"onState": True, "color": 123, **active}
    # When an admin requests a valid preview.
    error = await workspace("preview", value=design(key), error="studio_error")
    # Then Studio refuses the preview without taking ownership or writing.
    assert "timer or playlist" in error
    assert not vendor.writes and (await workspace())["session"] is None


async def test_shuffle_uses_one_interval_and_no_repeat_at_boundary(
    workspace, vendor, hass, freezer
):
    # Given three shows and one preset interval, without an explicit order.
    (key,) = (await workspace())["controllers"]
    ids = [SHOW, SECOND, "4" * 32]
    for rev, item in enumerate(ids):
        value = {**design(key), "name": f"Show {rev}"}
        await workspace("save", section="shows", key=item, revision=rev, value=value)
    preset = {"name": "Mix", "minutes": 2, "shows": ids}
    saved = await workspace(
        "save", section="schedules", key=SCHEDULE, revision=3, value=preset
    )
    assert saved["schedules"][SCHEDULE]["order"] == "random"
    assert saved["selection"]["current"] == SCHEDULE and not vendor.writes
    # When the current preset plays two full cycles.
    started = await workspace(
        "play_current", section="schedules", key=SCHEDULE, revision=4
    )
    await elapse(hass, freezer, 119)
    assert len(vendor.writes) == 1
    await elapse(hass, freezer, 2)
    for _ in range(4):
        await elapse(hass, freezer, 121)
    # Then each pass covers every member once and consecutive members differ.
    names = [write[3]["architectural"]["name"] for write in vendor.writes]
    assert sorted(names[:3]) == sorted(names[3:]) == ["Show 0", "Show 1", "Show 2"]
    assert names[2] != names[3]
    freezer.tick(timedelta(seconds=3))
    with pytest.raises(HomeAssistantError, match="does not own"):
        await action(hass, "stop_schedule", schedule_id=SCHEDULE)
    await workspace("stop", token=started["session"]["token"])


async def save_calendar(workspace, *presets):
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    for revision, item in enumerate(presets, 1):
        await workspace(
            "save",
            section="schedules",
            key=str(revision) * 32,
            revision=revision,
            value={"name": "Season", "shows": [SHOW], **item},
        )


async def test_home_calendar_uses_local_date_and_default_gap(
    workspace, vendor, freezer, hass
):
    # Given a recurring season across New Year and an undated default.
    await hass.config.async_set_time_zone("America/Los_Angeles")
    freezer.move_to("2027-01-04 07:59:00")
    await save_calendar(
        workspace,
        {"start": "2023-12-28", "end": "2024-01-03", "annual": True},
        {"default": True, "name": "Regular"},
        {"start": "2027-01-04", "end": "2027-01-10", "enabled": False},
    )
    # When UTC is already a day ahead, the last local day remains inclusive.
    before = await workspace()
    season = {"key": SHOW, "start": "2026-12-28", "end": "2027-01-03"}
    regular = {"key": SECOND, "start": "2027-01-04", "end": "2027-12-27"}
    assert before["calendar"] == {"current": season, "upcoming": regular}
    assert before["selection"]["date"] == "2027-01-03"
    # Then the same default range moves into Current at HA midnight.
    freezer.move_to("2027-01-04 08:00:00")
    assert (await workspace("status"))["selection"]["date"] == "2027-01-04"
    assert (await workspace())["calendar"] == {
        "current": regular,
        "upcoming": {"key": SHOW, "start": "2027-12-28", "end": "2028-01-03"},
    }
    assert not vendor.writes


async def test_home_calendar_distinguishes_equal_names_and_skips_empty_days(
    workspace, vendor, freezer
):
    # Given adjacent schedules with identical names and a later one-day season.
    freezer.move_to("2027-05-05 12:00:00")
    await save_calendar(
        workspace,
        {"start": "2027-05-01", "end": "2027-05-08"},
        {"start": "2027-05-09", "end": "2027-05-12"},
        {"start": "2024-02-29", "end": "2024-02-29", "annual": True},
    )
    # When the next preset starts the day after the first one ends.
    next_range = {"key": SECOND, "start": "2027-05-09", "end": "2027-05-12"}
    assert (await workspace())["calendar"] == {
        "current": {"key": SHOW, "start": "2027-05-01", "end": "2027-05-08"},
        "upcoming": next_range,
    }
    # Then a gap leads to the next real leap day, never another copy of itself.
    leap = {"key": SCHEDULE, "start": "2028-02-29", "end": "2028-02-29"}
    freezer.move_to("2027-05-10 12:00:00")
    assert (await workspace())["calendar"] == {"current": next_range, "upcoming": leap}
    freezer.move_to("2027-05-13 12:00:00")
    assert (await workspace())["calendar"] == {"current": None, "upcoming": leap}
    freezer.move_to("2028-02-29 12:00:00")
    assert (await workspace())["calendar"] == {"current": leap, "upcoming": None}
    assert not vendor.writes


async def test_home_calendar_follows_overlap_selection(workspace, vendor, freezer):
    # Given a default and overlapping seasons, including one already underway.
    freezer.move_to("2027-06-08 12:00:00")
    await save_calendar(
        workspace,
        {"default": True},
        {"start": "2027-06-01", "end": "2027-06-12"},
        {"start": "2027-06-07", "end": "2027-06-30"},
    )
    # When two dated schedules tie, the default fills only the overlap.
    data = await workspace()
    assert data["selection"]["candidates"] == [SECOND, SCHEDULE]
    assert data["calendar"]["current"] == {
        "key": SHOW,
        "start": "2027-06-07",
        "end": "2027-06-12",
    }
    # Then the other schedule takes over for its remaining dates.
    assert data["calendar"]["upcoming"] == {
        "key": SCHEDULE,
        "start": "2027-06-13",
        "end": "2027-06-30",
    }
    assert not vendor.writes


async def test_current_preset_resolves_dates_without_starting(
    workspace, vendor, freezer, hass
):
    # Given an undated fallback and two overlapping seasonal presets.
    freezer.move_to("2027-01-03 12:00:00")
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    preset = {"name": "Base", "minutes": 3, "shows": [SHOW]}
    seasonal = {**preset, "start": "2026-12-28", "end": "2027-01-03", "annual": True}
    for rev, item in enumerate([preset, seasonal, seasonal], 1):
        result = await workspace(
            "save", section="schedules", key=str(rev) * 32, revision=rev, value=item
        )
        if rev == 2:
            assert result["selection"]["current"] == SECOND
    # When both seasonal presets are eligible, no arbitrary selection can play.
    assert result["selection"]["current"] is None
    assert result["selection"]["candidates"] == [SECOND, SCHEDULE]
    with pytest.raises(HomeAssistantError, match="Multiple schedules"):
        await action(hass, "start_current_schedule")
    await workspace(
        "play_current",
        section="schedules",
        key=SECOND,
        revision=4,
        error="studio_error",
    )
    freezer.move_to("2027-01-04 12:00:00")
    # Then only the undated preset is current. No playback occurs at a date change.
    assert (await workspace("status"))["selection"]["current"] == SHOW
    assert not vendor.writes
    await workspace(
        "play", section="schedules", key=SECOND, revision=4, error="studio_error"
    )
    result = await workspace(
        "play", section="schedules", key=SECOND, revision=4, confirm_manual=True
    )
    assert result["session"]["key"] == SECOND and len(vendor.writes) == 1
    freezer.tick(timedelta(seconds=3))
    await workspace("stop", token=result["session"]["token"])


async def studio_info(hass, context=None):
    return await hass.services.async_call(
        DOMAIN, "get_studio", {}, blocking=True, return_response=True, context=context
    )


async def test_admin_catalog_is_read_only_and_shared_only(
    workspace, hass, vendor, hass_read_only_user, http
):
    # Given private work alongside a shared show with one controller.
    (key,) = (await workspace())["controllers"]
    private = {**design(key), "name": "Private draft"}
    await workspace("save", section="drafts", key=SECOND, value=private, revision=0)
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=1)
    http.requests.clear()
    # When automation requests the catalog, the same action denies a non-admin.
    info = await studio_info(hass)
    with pytest.raises(Unauthorized):
        await studio_info(hass, Context(user_id=hass_read_only_user.id))
    with pytest.raises(HomeAssistantError, match="No schedule"):
        await action(hass, "start_current_schedule")
    # Then no raw controller data, drafts or control tokens are shared.
    controller = er.async_get(hass).async_get_entity_id("light", DOMAIN, "hub_light")
    assert controller and info["shows"][SHOW]["groups"][0]["controller"] == controller
    assert info["shows"][SHOW]["allow_brightness"]
    assert not info["schedules"] and info["current_schedule_id"] is None
    assert info["playback"] == {"state": "idle"}
    assert not any(
        field in json.dumps(info)
        for field in ("Private draft", "maps", "drafts", "claims", "token", "192.0.2.")
    )
    assert not http.requests and not vendor.writes


async def test_current_actions_and_sensor_preserve_session_ownership(
    workspace, hass, vendor, freezer
):
    # Given an eligible preset and another marked for manual use only.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    preset = {"name": "Accent", "minutes": 4, "shows": [SHOW]}
    for rev, schedule_id in enumerate([SCHEDULE, SECOND], 1):
        await workspace(
            "save",
            section="schedules",
            key=schedule_id,
            revision=rev,
            value={**preset, "enabled": schedule_id == SCHEDULE},
        )

    def sensor():
        entity = er.async_get(hass).async_get_entity_id(
            "sensor", DOMAIN, "hub_now_playing"
        )
        return hass.states.get(entity).attributes

    assert sensor()["studio_current_schedule_id"] == SCHEDULE
    assert sensor()["studio_playback"] == "idle"
    # When HA starts today's preset with an optional brightness override.
    await action(hass, "start_current_schedule", brightness_pct=20)
    await hass.async_block_till_done()
    info = await studio_info(hass)
    assert info["current_schedule_id"] == info["playback"]["schedule_id"] == SCHEDULE
    assert info["schedules"][SCHEDULE]["order"] == "random"
    assert info["schedules"][SCHEDULE]["minutes"] == 4
    assert not info["schedules"][SECOND]["eligible"]
    assert sensor()["studio_schedule_id"] == SCHEDULE
    assert sensor()["studio_show_id"] == SHOW
    assert vendor.writes[-1][3]["architectural"]["brightness"] == 51
    freezer.tick(timedelta(seconds=3))
    await action(hass, "stop_current_schedule")
    await hass.async_block_till_done()
    assert sensor()["studio_playback"] == "idle"
    # Then stopping today's preset cannot interrupt a different manual rotation.
    freezer.tick(timedelta(seconds=3))
    other = await workspace(
        "play", section="schedules", key=SECOND, revision=3, confirm_manual=True
    )
    with pytest.raises(HomeAssistantError, match="does not own"):
        await action(hass, "stop_current_schedule")
    assert (await studio_info(hass))["playback"]["schedule_id"] == SECOND
    freezer.tick(timedelta(seconds=3))
    await workspace("stop", token=other["session"]["token"])
    assert len(vendor.writes) == 4


async def test_date_rollover_never_replaces_or_stops_a_session(
    workspace, vendor, hass, freezer
):
    # Given a schedule nearing its last effective date in HA local time.
    freezer.move_to("2027-06-02 12:00:00")
    (key,) = (await workspace())["controllers"]
    today = dt_util.now().date()
    end = dt_util.now().replace(hour=0, minute=0) + timedelta(days=1)
    freezer.move_to(end - timedelta(seconds=30))
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        revision=1,
        value={
            "name": "Season",
            "minutes": 5,
            "shows": [SHOW],
            "start": today.isoformat(),
            "end": today.isoformat(),
        },
    )
    await action(hass, "start_current_schedule")
    # When the date changes before the rotation interval elapses.
    await elapse(hass, freezer, 60)
    info = await studio_info(hass)
    # Then Stop resolves the session that started, even with no match today.
    assert info["current_schedule_id"] is None
    assert info["playback"]["schedule_id"] == SCHEDULE and len(vendor.writes) == 1
    await action(hass, "stop_current_schedule")
    assert len(vendor.writes) == 2 and vendor.writes[-1][3] == {"onState": False}


def everyday_profile(show, name="Outline"):
    return {
        "name": name,
        "stages": {
            stage: {"show": show, "brightness_pct": level}
            for stage, level in zip(
                ("dusk", "twilight", "late", "overnight"), (60, 35, 12, 4), strict=True
            )
        },
    }


async def everyday_settings(workspace, mode="fixed"):
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    other = {**design(key, 65280, bulbs=[2]), "name": "Other", "allow_direct": False}
    await workspace("save", section="shows", key=SECOND, value=other, revision=1)
    first = everyday_profile(SHOW)
    first["stages"]["overnight"] = {"show": SECOND}
    settings = {
        "mode": mode,
        "selected": 0,
        "profiles": [first, everyday_profile(SECOND, "Other")],
    }
    await workspace("save", section="everyday", revision=2, value=settings)
    return settings


async def studio_switch(hass, on):
    entity = er.async_get(hass).async_get_entity_id("switch", DOMAIN, "roofline_studio")
    assert entity
    await hass.services.async_call(
        "switch", "turn_on" if on else "turn_off", {"entity_id": entity}, blocking=True
    )
    await hass.async_block_till_done()
    return hass.states.get(entity)


@pytest.fixture
async def rc8_library(hass, hass_storage, entry):
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(DOMAIN, "hub")}
    )
    key = f"{DOMAIN}.studio_library"
    hass_storage[key] = {
        "version": 1,
        "minor_version": 1,
        "key": key,
        "data": {
            "revision": 9,
            "users": {},
            "shows": {SHOW: design(device.id)},
            "schedules": {},
            "everyday": {
                "mode": "fixed",
                "selected": 0,
                "profiles": [everyday_profile(SHOW)],
            },
        },
    }
    return hass_storage[key]["data"]


async def test_everyday_rc8_storage(rc8_library, workspace, hass, vendor, freezer):
    # Given a previously saved RC8 library, loading does not rewrite it.
    settings = (await workspace())["everyday"]
    assert settings["profiles"] == rc8_library["everyday"]["profiles"]
    assert "stages" not in rc8_library["everyday"]
    assert settings["stages"][2] == {"id": "late", "name": "Late evening"}
    await action(hass, "start_everyday", stage="late")
    assert vendor.states["hub"]["architectural"]["brightness"] == 31
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)
    # When the original stages are renamed and reordered, old automation IDs still work.
    settings["stages"][2]["name"] = "Soft"
    settings["stages"].reverse()
    await workspace("save", section="everyday", revision=9, value=settings)
    await workspace(
        "save",
        section="everyday",
        revision=10,
        value=rc8_library["everyday"],
        error="studio_error",
    )
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_current_schedule", stage="late")
    # Then name and ID select the same step with no duplicate restart.
    await action(hass, "set_stage", stage="Soft")
    assert len(vendor.writes) == 3
    assert vendor.states["hub"]["architectural"]["brightness"] == 31
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_verified_playback_has_no_delayed_poll(workspace, vendor, hass, freezer):
    # Given a verified preview and no other pending writes.
    (key,) = (await workspace())["controllers"]
    result = await workspace("preview", value=design(key))
    reads = []

    async def observe(device, path):
        reads.append(path.rsplit("/", 1)[-1])

    vendor.on_lan_request = observe
    # When the old post-command deadline passes after Play and Stop.
    await elapse(hass, freezer, 7)
    assert not reads
    await workspace("stop", token=result["session"]["token"])
    reads.clear()
    await elapse(hass, freezer, 7)
    # Then neither operation schedules an extra controller scan.
    assert not reads and len(vendor.writes) == 2


async def test_verified_frame_exposes_new_owner_immediately(
    workspace, vendor, loaded_entry
):
    # Given a verified preview followed by an external change during the old grace period.
    (key,) = (await workspace())["controllers"]
    result = await workspace("preview", value=design(key))
    vendor.states["hub"] = {"onState": False}
    # When an explicit refresh observes the new owner.
    await loaded_entry.async_refresh()
    # Then the controller state wins immediately and Stop cannot overwrite it.
    assert loaded_entry.device_state("hub") == {"onState": False}
    await workspace("stop", token=result["session"]["token"])
    assert len(vendor.writes) == 1


async def test_ordinary_write_keeps_its_check_across_studio_play(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given an optimistic HA write on one controller and a verified Studio write on another.
    await add_controller(vendor, loaded_entry, hass)
    devices = (await workspace())["controllers"]
    key = next(k for k, c in devices.items() if c["name"] == "Second")
    other = next(c["entity_id"] for k, c in devices.items() if k != key)
    vendor.echo_writes = False
    await hass.services.async_call(
        "light", "turn_off", {"entity_id": other}, blocking=True
    )
    vendor.echo_writes = True
    assert not loaded_entry.device_state("hub")["onState"]
    result = await workspace("preview", value=design(key))
    # When the HA write reaches its settlement deadline.
    await elapse(hass, freezer, 7)
    # Then its missing change is corrected even though the preview was already verified.
    assert loaded_entry.device_state("hub")["onState"]
    await workspace("stop", token=result["session"]["token"])


async def test_periodic_poll_uses_cached_layout_until_requested(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given a valid layout, an ordinary status poll can skip the settings GET.
    calls = []

    async def observe(device, path):
        calls.append(path.rsplit("/", 1)[-1])

    vendor.on_lan_request = observe
    # When the panel loads and the controller remains idle across several intervals.
    await workspace()
    for seconds in (32, 301, 1800):
        await elapse(hass, freezer, seconds)
        await hass.async_block_till_done(wait_background_tasks=True)
    # Then only state is polled. Studio Refresh and HA Update Entity read settings.
    assert len(calls) >= 3 and set(calls) == {"currently-playing"}
    vendor.settings["hub"]["pixelCount"] = [10, 10]
    calls.clear()
    updated = await workspace(refresh=True)
    assert calls == ["currently-playing", "hub-settings"]
    poll = (await workspace("timings"))["polls"]["C1"]["recent"][0]
    assert poll["reason"] == "refresh"
    assert next(iter(updated["controllers"].values()))["counts"] == [10, 10]
    vendor.settings["hub"]["pixelCount"] = [18, 2]
    calls.clear()
    await loaded_entry.async_refresh()
    assert calls == ["currently-playing", "hub-settings"]
    assert next(iter((await workspace())["controllers"].values()))["counts"] == [18, 2]


async def test_failed_manual_refresh_keeps_last_good_settings(
    workspace, vendor, hass, freezer
):
    # Given a complete layout and a missed on-demand read.
    vendor.settings_failures["hub"] = 1
    await workspace(refresh=True)
    # When ordinary playback polls continue.
    before = (await workspace("timings"))["polls"]["C1"]["counts"]
    await elapse(hass, freezer, 32)
    await hass.async_block_till_done(wait_background_tasks=True)
    await elapse(hass, freezer, 901)
    await hass.async_block_till_done(wait_background_tasks=True)
    # Then the original settings survive without a retry loop.
    after = (await workspace("timings"))["polls"]["C1"]["counts"]
    assert before["http_5xx"] == 1
    assert after["settings"] == before["settings"]
    assert after["state"] >= before["state"] + 2
    assert next(iter((await workspace())["controllers"].values()))["counts"] == [12, 8]


async def test_missing_layout_retries_with_bounded_backoff(
    loaded_entry, vendor, hass, freezer
):
    # Given an incomplete startup response and a hub missing subsequent reads.
    vendor.settings_failures["hub"] = 5
    vendor.settings["hub"] = {"firmware": "1.1.5", "pixelCount": [12, 8]}
    calls = []

    async def observe(device, path):
        calls.append(path.rsplit("/", 1)[-1])

    vendor.on_lan_request = observe
    # When each retry window elapses, state is still read between attempts.
    for delay in (60, 120, 240, 480, 900, 900):
        calls.clear()
        await elapse(hass, freezer, 31)
        await hass.async_block_till_done(wait_background_tasks=True)
        assert calls and set(calls) == {"currently-playing"}
        await elapse(hass, freezer, max(31, delay - 29))
        await hass.async_block_till_done(wait_background_tasks=True)
        assert calls.count("hub-settings") == 1
    # Then a complete layout ends retries, including after the maximum delay.
    assert loaded_entry.settings("hub")["pixelCount"] == [12, 8]
    calls.clear()
    await elapse(hass, freezer, 901)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert calls and set(calls) == {"currently-playing"}


@pytest.fixture
def missing_initial_settings(vendor):
    vendor.settings_failures["hub"] = 1
    vendor.settings["hub"] = {"firmware": "1.1.5", "pixelCount": [12, 8]}


async def test_first_settings_failure_recovers_on_demand(
    hass, missing_initial_settings, loaded_entry, freezer
):
    # Given a controller that answers the startup state request but misses settings.
    assert loaded_entry.is_local("hub") and not loaded_entry.settings("hub")
    # When HA explicitly requests the layout before its automatic retry.
    await loaded_entry.async_refresh()
    await elapse(hass, freezer, 301)
    await hass.async_block_till_done(wait_background_tasks=True)
    # Then no further settings requests are scheduled.
    assert loaded_entry.settings("hub")["pixelCount"] == [12, 8]
    assert loaded_entry.poll_diagnostics("hub")["counts"]["settings"] == 2


@pytest.mark.parametrize("change", ["address", "firmware", "outputs"])
async def test_changed_discovery_invalidates_settings_once(
    workspace, vendor, hass, freezer, change
):
    # Given a cached layout and changed discovery information.
    device = vendor.devices[0]
    if change == "address":
        device["hub"]["localIp"] = "192.0.2.15"
    elif change == "firmware":
        device["firmware"] = "1.1.6"
    else:
        device["hub"]["pixelCount"] = [19, 1]
    vendor.settings["hub"]["pixelCount"] = [18, 2]
    before = (await workspace("timings"))["polls"]["C1"]["counts"]
    # When discovery repeats, including a possible lagging cloud layout.
    for _ in range(2):
        await elapse(hass, freezer, 310)
        await hass.async_block_till_done(wait_background_tasks=True)
    # Then the controller is checked once and the local layout wins.
    after = (await workspace("timings"))["polls"]["C1"]["counts"]
    assert after["settings"] == before["settings"] + 1
    assert next(iter((await workspace())["controllers"].values()))["counts"] == [18, 2]


async def test_background_diagnostics_separate_server_errors_from_timeouts(
    workspace, vendor, loaded_entry
):
    # Given one controller returning an HTTP error and later a missing reply.
    path = "/device-state/hub-settings"
    vendor.failures[path] = 500
    await loaded_entry.async_refresh()
    vendor.failures.clear()

    async def miss_reply(device, url):
        if url == path:
            raise TimeoutError

    vendor.on_lan_request = miss_reply
    await loaded_entry.async_refresh()
    # When an administrator reads the report twice.
    history = (await workspace("timings"))["polls"]
    assert history == (await workspace("timings"))["polls"]
    # Then the two outcomes remain distinct without collecting names, addresses or commands.
    report = history["C1"]
    assert report["counts"]["http_5xx"] == report["counts"]["timeout"] == 1
    assert report["recent"][0]["result"] == "timeout"
    assert report["recent"][2]["status"] == 500
    assert not any(
        x in json.dumps(history)
        for x in ("192.0.2.", vendor.devices[0]["name"], "onState")
    )
    assert not vendor.writes


async def test_poll_queued_during_a_verified_command(workspace, vendor, loaded_entry):
    # Given a poll queued while the controller is processing a Studio command.
    (key,) = (await workspace())["controllers"]
    queued = []
    calls = []

    async def observe(device, path):
        calls.append(path.rsplit("/", 1)[-1])
        if path.endswith("/play") and not queued:
            queued.append(asyncio.create_task(loaded_entry.async_refresh()))
            await asyncio.sleep(0)

    vendor.on_lan_request = observe
    # When Studio verifies the command and releases the device lock.
    result = await workspace("preview", value=design(key))
    await queued[0]
    # Then the waiting poll uses the verified frame without another read.
    assert calls[calls.index("play") + 1 :] == ["currently-playing"]
    assert loaded_entry.device_state("hub") == vendor.states["hub"]
    await workspace("stop", token=result["session"]["token"])


async def test_healthy_poll_finishes_before_studio(workspace, vendor, loaded_entry):
    # Given a normal in-flight playback GET.
    (key,) = (await workspace())["controllers"]
    started = asyncio.Event()
    finished = asyncio.Event()
    calls = []

    async def observe(device, path):
        calls.append(path.rsplit("/", 1)[-1])
        if not started.is_set():
            started.set()
            await asyncio.sleep(0.1)
            finished.set()

    vendor.on_lan_request = observe
    poll = asyncio.create_task(loaded_entry.async_refresh())
    await asyncio.wait_for(started.wait(), 2)
    # When a preview arrives before the GET completes.
    result = await workspace("preview", value=design(key))
    await poll
    # Then it drains the response, skips the second poll and checks its own layout.
    assert finished.is_set()
    assert calls[:3] == ["currently-playing", "hub-settings", "currently-playing"]
    recent = (await workspace("timings"))["polls"]["C1"]["recent"]
    assert recent[0]["finished_for_studio"] and recent[0]["result"] == "ok"
    await workspace("stop", token=result["session"]["token"])


@pytest.mark.parametrize("operation", ["preview", "stop"])
@pytest.mark.parametrize("endpoint", ["currently-playing", "hub-settings"])
async def test_studio_interrupts_only_poll_reads(
    workspace, vendor, loaded_entry, operation, endpoint
):
    # Given a healthy controller with a background GET that stops responding.
    (key,) = (await workspace())["controllers"]
    if operation == "stop":
        token = (await workspace("preview", value=design(key)))["session"]["token"]
    pending = asyncio.Event()
    interrupted = asyncio.Event()

    async def slow_poll(device, path):
        if not pending.is_set() and path.endswith(endpoint):
            pending.set()
            try:
                await asyncio.sleep(3)
            except asyncio.CancelledError:
                interrupted.set()
                raise

    vendor.on_lan_request = slow_poll
    poll = asyncio.create_task(loaded_entry.async_refresh())
    await asyncio.wait_for(pending.wait(), 2)
    # When a user needs the same controller, the in-flight read yields the lock.
    if operation == "preview":
        result = await workspace("preview", value=design(key))
    else:
        result = await workspace("stop", token=token)
    await poll
    # Then no route is demoted and the poll cannot overwrite the new frame.
    events = (await workspace("timings"))["operations"][0]["events"]
    assert interrupted.is_set()
    assert any(e["step"] == "poll_yield" for e in events)
    report = (await workspace("timings"))["polls"]["C1"]
    assert report["recent"][0]["result"] == "interrupted"
    assert loaded_entry.last_update_success and result["controllers"][key]["lan"]
    assert loaded_entry.device_state("hub") == vendor.states["hub"]
    assert all(write[0] == "local" for write in vendor.writes)
    if operation == "preview":
        await workspace("stop", token=result["session"]["token"])
    assert vendor.states["hub"]["colorB"]["value"] == 255


async def test_studio_short_settings_deadline_and_restore_sequence(workspace, vendor):
    # Given a controller that drops its first settings response.
    (key,) = (await workspace())["controllers"]
    calls = []
    interrupted = False

    async def stalled_read(device, path):
        nonlocal interrupted
        calls.append(path.rsplit("/", 1)[-1])
        if calls.count("hub-settings") == 1 and calls[-1] == "hub-settings":
            try:
                await asyncio.sleep(3)
            except asyncio.CancelledError:
                interrupted = True
                raise

    vendor.on_lan_request = stalled_read
    # When a preview starts, then stops after the firmware settling interval.
    session = (await workspace("preview", value=design(key)))["session"]
    await asyncio.sleep(1.6)
    await workspace("stop", token=session["token"])
    # Then retry just the read, compare after journalling, and restore with a
    # single ownership read following layout verification and write pacing.
    assert interrupted
    assert calls == [
        "hub-settings",
        "hub-settings",
        "currently-playing",
        "currently-playing",
        "play",
        "currently-playing",
        "hub-settings",
        "currently-playing",
        "play",
        "currently-playing",
    ]
    assert vendor.states["hub"]["colorB"]["value"] == 255


async def test_studio_stalled_snapshot_and_final_compare(workspace, vendor):
    # Given a slow snapshot followed by an outside change during the journal write.
    (key,) = (await workspace())["controllers"]
    reads = 0

    async def delayed_snapshot(device, path):
        nonlocal reads
        if path.endswith("currently-playing"):
            reads += 1
            if reads == 1:
                await asyncio.sleep(3)
            elif reads == 3:
                vendor.states[device] = {"onState": True, "color": 90}

    vendor.on_lan_request = delayed_snapshot
    # When the snapshot retry succeeds but the comparison shows the new owner.
    await workspace("preview", value=design(key), error="studio_error")
    # Then neither the requested show nor compensation can overwrite it.
    events = (await workspace("timings"))["operations"][0]["events"]
    assert any(
        e["step"] == "state" and e.get("error") == "TimeoutError" for e in events
    )
    assert any(e["step"] == "compare_changed" for e in events)
    assert not vendor.writes and not (await workspace())["session"]


async def test_studio_missing_layout_never_uses_cached_counts(workspace, vendor):
    # Given known-good setup data, but an unreachable settings endpoint.
    (key,) = (await workspace())["controllers"]
    vendor.settings_failures["hub"] = 2
    # When both layout reads fail before a new preview.
    message = await workspace("preview", value=design(key), error="studio_error")
    # Then playback fails closed and does not reserve a session.
    assert "verify controller outputs" in message
    assert not vendor.writes and not (await workspace())["session"]


async def test_studio_does_not_replay_a_slow_acknowledgement(workspace, vendor):
    # Given a controller that applies a command and never acknowledges it.
    (key,) = (await workspace())["controllers"]
    vendor.hold_play_reply = True
    # When the Studio acknowledgement deadline passes.
    result = await workspace("preview", value=design(key))
    # Then a direct read confirms the new design without waiting for the full
    # transport timeout, sending it twice, or starting a cloud fallback.
    events = (await workspace("timings"))["operations"][0]["events"]
    assert any(e["step"] == "ack_timeout_matched" for e in events)
    assert len([e for e in events if e["step"] == "state"]) == 3
    assert not any(e["step"] == "accepted" for e in events)
    assert [w[0] for w in vendor.writes] == ["local"]
    assert vendor.states["hub"]["architectural"]["name"] == "Sample"
    await workspace("stop", token=result["session"]["token"])


async def test_switch_turns_off_omitted_controller(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given playback on two controllers, including one that was already lit.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    vendor.states["aux"] = {"onState": True, "color": 99}
    both = design(one)
    both["groups"].extend(design(two)["groups"])
    await workspace("save", section="shows", key=SHOW, value=both, revision=0)
    await workspace("save", section="shows", key=SECOND, value=design(one), revision=1)
    first = await workspace("play", section="shows", key=SHOW, revision=2)
    await elapse(hass, freezer, 4)
    # When the next show uses only the first controller.
    second = await workspace(
        "play", section="shows", key=SECOND, revision=2, token=first["session"]["token"]
    )
    # Then the omitted controller powers off without replaying its earlier colour.
    assert vendor.states["hub"]["onState"] and not vendor.states["aux"]["onState"]
    assert [w[3] for w in vendor.writes if w[1] == "aux"][-1] == {"onState": False}
    await elapse(hass, freezer, 4)
    await workspace("light_off", token=second["session"]["token"])


async def test_same_controller_switch_uses_one_fresh_compare(
    workspace, vendor, hass, freezer
):
    # Given two shows using the same controller with the write gap elapsed.
    (key,) = (await workspace())["controllers"]
    for index, item in enumerate((SHOW, SECOND)):
        await workspace(
            "save",
            section="shows",
            key=item,
            revision=index,
            value=design(key, 255 + index),
        )
    first = await workspace("play", section="shows", key=SHOW, revision=2)
    await elapse(hass, freezer, 4)
    phases = []

    async def observe(device, path):
        if path.endswith("currently-playing"):
            phases.append(hass.data[PLAYER].timings.progress(99))

    vendor.on_lan_request = observe
    # When switching manually, track the acknowledgement during verification.
    next_show = await workspace(
        "play",
        section="shows",
        key=SECOND,
        revision=2,
        token=first["session"]["token"],
        timing_id=99,
    )
    vendor.on_lan_request = None
    events = (await workspace("timings"))["operations"][0]["events"]
    steps = [e["step"] for e in events]
    # Then one post-journal ownership read and one verification suffice.
    assert phases == ["sending", "verifying"]
    assert (
        steps.index("journal")
        < steps.index("state")
        < steps.index("handoff_compare")
        < steps.index("play")
    )
    assert (await workspace("progress", timing_id=99)) == {"phase": None}
    await elapse(hass, freezer, 4)
    await workspace("stop", token=next_show["session"]["token"])
    assert not vendor.states["hub"]["onState"]


async def test_handoff_waits_for_all_owners(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given two active controllers with another writer about to take one.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    for index, item in enumerate((SHOW, SECOND)):
        value = design(one, 255 + index)
        value["groups"] += design(two)["groups"]
        await workspace("save", section="shows", key=item, revision=index, value=value)
    active = await workspace("play", section="shows", key=SHOW, revision=2)
    await elapse(hass, freezer, 4)
    original = vendor.states["hub"].copy()
    # When a layout error blocks the switch before either controller can play.
    vendor.settings["hub"]["pixelCount"] = [20]
    args = dict(
        section="shows", key=SECOND, revision=2, token=active["session"]["token"]
    )
    await workspace("play", **args, error="studio_error")
    assert (await workspace())["session"]["token"] == args["token"]
    assert vendor.states["hub"] == original and len(vendor.writes) == 2
    vendor.settings["hub"]["pixelCount"] = [12, 8]
    foreign = {"onState": True, "color": 90}
    vendor.states["hub"] = foreign.copy()
    await workspace("play", **args, error="studio_error")
    # Then the new show is never sent, and only the owned peer is powered off.
    assert not (await workspace())["session"]
    assert vendor.states["hub"] == foreign
    assert len(vendor.writes) == 3 and vendor.writes[-1][1] != "hub"
    assert vendor.writes[-1][3] == {"onState": False}


async def test_restore_rechecks_owner_after_layout(workspace, vendor):
    # Given an active preview and a second writer using the same controller.
    (key,) = (await workspace())["controllers"]
    session = (await workspace("preview", value=design(key)))["session"]
    replacement = {"onState": True, "color": 90}

    async def change_owner(device, path):
        if path.endswith("hub-settings"):
            vendor.states[device] = replacement.copy()

    vendor.on_lan_request = change_owner
    # When the other writer changes playback during the settings read.
    result = await workspace("stop", token=session["token"])
    # Then the final fresh comparison releases ownership without a write.
    assert not result["session"] and "outside Studio" in result["notice"]
    assert len(vendor.writes) == 1 and vendor.states["hub"] == replacement


async def test_parallel_preview_and_restore_timings(
    workspace, vendor, loaded_entry, hass
):
    # Given two controllers whose LAN requests must overlap to finish.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    value = design(one)
    value["groups"] += design(two)["groups"]
    barrier = asyncio.Barrier(2)

    async def rendezvous(device, path):
        if path.endswith(("hub-settings", "/play")):
            await asyncio.wait_for(barrier.wait(), 1)

    vendor.on_lan_request = rendezvous
    # When both the initial preview and Stop perform safety checks and writes.
    started = await workspace("preview", value=value, timing_id=42)
    await workspace("stop", token=started["session"]["token"], timing_id=43)
    history = (await workspace("timings"))["operations"]
    # Then the snapshots, journal and fresh comparisons precede both writes.
    assert [row["request"] for row in history] == [43, 42]
    assert all(row["outcome"] == "ok" for row in history)
    events = history[1]["events"]
    steps = [e["step"] for e in events]
    assert steps.index("journal") > max(
        i for i, step in enumerate(steps) if step == "settings"
    )
    assert steps.index("journal") < steps.index("play")
    for action in history:
        assert (
            len({e["controller"] for e in action["events"] if e["step"] == "confirmed"})
            == 2
        )
        assert action["total_ms"] >= action["queue_ms"]
    serialized = json.dumps(history)
    assert all(
        secret not in serialized
        for secret in (
            one,
            two,
            "Sample",
            "192.0.2.",
            "Trim",
            started["session"]["token"],
        )
    )
    assert vendor.states["hub"]["colorB"]["value"] == 255
    assert not vendor.states["aux"]["onState"]


@pytest.mark.parametrize("mode", ["schedule", "preview", "off"])
async def test_distinct_output_layouts_restore_independently(
    workspace, vendor, loaded_entry, hass, freezer, hass_storage, mode
):
    # Given two controllers with different output layouts and original states.
    await add_controller(vendor, loaded_entry, hass)
    vendor.settings["aux"] = {"firmware": "1.1.5", "pixelCount": [9, 0]}
    await loaded_entry.async_refresh()
    one, two = (await workspace())["controllers"]
    value = design(one)
    value["groups"] += design(two, counts=[9, 0])["groups"]
    if mode == "preview":
        started = await workspace("preview", value=value)
    else:
        for revision, item in enumerate((SHOW, SECOND)):
            await workspace(
                "save",
                section="shows",
                key=item,
                revision=revision,
                value={**value, "name": f"Scene {revision}"},
            )
        await workspace(
            "save",
            section="schedules",
            key=SCHEDULE,
            revision=2,
            value={
                "name": "Cycle",
                "minutes": 1,
                "order": "ordered",
                "shows": [SHOW, SECOND],
            },
        )
        await studio_switch(hass, True)
        await elapse(hass, freezer, 61)
        started = await workspace()
        assert started["session"]["show_id"] == SECOND
    journal = f"{DOMAIN}.studio_session"
    claims = hass_storage[journal]["data"]["claims"]
    # When ending a preview, stopping a rotation from an older panel or turning off.
    await elapse(hass, freezer, 4)
    result = await workspace(
        "light_off" if mode == "off" else "stop", token=started["session"]["token"]
    )
    # Then no retry is necessary and no other controller's counts were used.
    assert result["session"] is None
    assert {k: claim["counts"] for k, claim in claims.items()} == {
        one: [12, 8],
        two: [9, 0],
    }
    assert not hass_storage[journal]["data"]
    assert not vendor.states["aux"]["onState"]
    assert vendor.states["hub"]["onState"] is (mode == "preview")
    if mode == "preview":
        assert vendor.states["hub"]["colorB"]["value"] == 255


async def test_changed_output_layout_blocks_only_its_own_restore(
    workspace, vendor, loaded_entry, hass, freezer, hass_storage
):
    # Given different output splits with the same total number of bulbs.
    await add_controller(vendor, loaded_entry, hass)
    vendor.settings["aux"] = {"firmware": "1.1.5", "pixelCount": [15, 5]}
    await loaded_entry.async_refresh()
    one, two = (await workspace())["controllers"]
    value = design(two, counts=[15, 5])
    value["groups"] += design(one)["groups"]
    started = await workspace("preview", value=value)
    # When the second controller's outputs change to match the first.
    vendor.settings["aux"]["pixelCount"] = [12, 8]
    await elapse(hass, freezer, 4)
    pending = await workspace("stop", token=started["session"]["token"])
    # Then only the changed device remains pending until its own layout returns.
    assert pending["session"]["restoring"]
    journal = f"{DOMAIN}.studio_session"
    assert list(hass_storage[journal]["data"]["claims"]) == [two]
    assert vendor.states["aux"]["onState"]
    assert vendor.states["hub"]["colorB"]["value"] == 255
    vendor.settings["aux"]["pixelCount"] = [15, 5]
    await elapse(hass, freezer, 31)
    assert not (await workspace("status"))["session"]
    assert not vendor.states["aux"]["onState"]
    assert [write[1] for write in vendor.writes[2:]] == ["hub", "aux"]


async def test_share_offline_still_checks_zones(workspace, vendor, loaded_entry):
    # Given an already verified animation in a schedule and a transient WAN-only route.
    (key,) = (await workspace())["controllers"]
    value = design(key, animation="wave", zone="front", bulbs=[11, 12, 13])
    await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        value={"name": "Cycle", "minutes": 1, "shows": [SHOW]},
        revision=1,
    )
    vendor.failures["/device-state/currently-playing"] = 503
    await loaded_entry.async_refresh()
    # When a valid edit is followed by a mismatching zone and a preview.
    value["name"] = "Edited"
    result = await workspace("save", section="shows", key=SHOW, value=value, revision=2)
    invalid = design(key, animation="wave", zone="front", bulbs=[1])
    error = await workspace(
        "save",
        section="shows",
        key=SHOW,
        value=invalid,
        revision=3,
        error="studio_error",
    )
    blocked = await workspace("preview", value=value, error="studio_error")
    # Then only the valid save succeeds without contacting the hardware.
    assert result["shows"][SHOW]["name"] == "Edited"
    assert not result["controllers"][key]["lan"]
    assert "native zone" in error and "unavailable locally" in blocked
    assert not vendor.writes


@pytest.mark.parametrize(
    "case",
    [
        "outage",
        "transient",
        "disabled",
        "old_failures",
        "cloud_down",
        "cooldown",
        "active",
    ],
)
async def test_fast_preview_recovery(workspace, vendor, hass, entry, freezer, case):
    # Given a controller with optional accelerated preview recovery.
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(
        flow["flow_id"],
        {
            "auto_recovery": case != "disabled",
            "fast_preview_recovery": True,
            "recovery_delay_minutes": 5,
            "recovery_cooldown_minutes": 15,
        },
    )
    await hass.async_block_till_done()
    device = entry.runtime_data
    (key,) = (await workspace())["controllers"]
    if case == "cooldown":
        await device.async_soft_reboot("hub")
        freezer.tick(timedelta(seconds=100))
        await device.async_refresh()
    if case == "active":
        started = await workspace("preview", value=design(key))
    vendor.writes.clear()
    vendor.failures["/device-state/currently-playing"] = 503
    if case == "old_failures":
        for _ in range(3):
            await device.async_refresh()
            freezer.tick(timedelta(seconds=61))
    if case == "cloud_down":
        vendor.cloud_offline = True
    # When a live preview fails to start, or a running preview loses LAN.
    if case == "active":
        await device.async_refresh()
    else:
        await workspace("preview", value=design(key), error="studio_error")
    await elapse(hass, freezer, 1)
    if case == "transient":
        vendor.failures.clear()
    for _ in range(2):
        await elapse(hass, freezer, 11)
    assert not vendor.writes
    await elapse(hass, freezer, 11)
    # Then a new 30-second window is required even with old failures.
    history = device.poll_diagnostics("hub")
    expected = case in ("outage", "active", "old_failures")
    assert [w[2] for w in vendor.writes] == (
        ["/deviceControl/softReboot"] if expected else []
    )
    if expected:
        assert history["counts"]["preview_probe"] >= 3
        assert any(
            e.get("preview") and e["event"] == "reboot_check"
            for e in history["recovery"]
        )
    if case == "disabled":
        assert not history["policy"]["fast_preview"]
    if case == "transient":
        assert any(e["event"] == "preview_probe_ok" for e in history["recovery"])
    vendor.cloud_offline = False
    vendor.failures.clear()
    await elapse(hass, freezer, 100)
    if case == "active":
        await workspace("stop", token=started["session"]["token"])
    # A failed start must never replay itself once the hub comes back.
    assert (await workspace())["session"] is None
    assert not any(w[2].endswith("/play") and case != "active" for w in vendor.writes)


async def two_controller_rotation(workspace, vendor, hass, loaded_entry):
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    for revision, item in enumerate((SHOW, SECOND)):
        value = design(one, 101 + revision)
        value["name"] = f"Member {revision}"
        value["groups"] += design(two, 201 + revision)["groups"]
        await workspace(
            "save", section="shows", key=item, value=value, revision=revision
        )
    await workspace(
        "save",
        section="everyday",
        revision=2,
        value={"mode": "fixed", "selected": 0, "profiles": [everyday_profile(SHOW)]},
    )
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        revision=3,
        value={
            "name": "Cycle",
            "minutes": 2,
            "order": "ordered",
            "shows": [SHOW, SECOND],
        },
    )
    return two


@pytest.mark.parametrize("order", ["ordered", "random"])
async def test_disjoint_rotation_owns_only_current_lighting(
    workspace, vendor, hass, loaded_entry, freezer, order
):
    # Given two shows with no shared controllers, either may be drawn first.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    shows = {SHOW: (one, "hub"), SECOND: (two, "aux")}
    for revision, (key, (device, _)) in enumerate(shows.items()):
        await workspace(
            "save", section="shows", key=key, revision=revision, value=design(device)
        )
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        revision=2,
        value={"name": "Mix", "order": order, "minutes": 1, "shows": list(shows)},
    )
    assert not vendor.writes
    # When a show is restarted, retain the original clock, queue and dark peer.
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    first = (await workspace())["session"]
    key = first["show_id"]
    device, active = shows[key]
    other_key = next(k for k in shows if k != key)
    other_device, dark = shows[other_key]
    assert vendor.states[active]["onState"] and not vendor.states[dark]["onState"]
    assert hass.data[PLAYER].playback(other_device) == {"state": "idle"}
    freezer.tick(timedelta(seconds=4))
    vendor.writes.clear()
    result = await workspace(
        "save",
        section="shows",
        key=key,
        revision=3,
        restart_id=first["restart_id"],
        value=design(device, 123),
    )
    assert result["session"]["due"] == first["due"] and "restart_error" not in result
    assert [w[1] for w in vendor.writes] == [active]
    # Then rotate to the other building and back without replaying stale shows.
    await elapse(hass, freezer, 57)
    assert not vendor.states[active]["onState"] and vendor.states[dark]["onState"]
    assert (await workspace())["session"]["show_id"] == other_key
    assert [w[3] for w in vendor.writes[1:] if w[1] == active] == [{"onState": False}]
    await elapse(hass, freezer, 61)
    assert vendor.states[active]["onState"] and not vendor.states[dark]["onState"]
    freezer.tick(timedelta(seconds=4))
    vendor.writes.clear()
    await action(hass, "stop_schedule", schedule_id=SCHEDULE)
    assert [(w[1], w[3]) for w in vendor.writes] == [(active, {"onState": False})]
    assert not (await workspace())["session"]


async def test_mixed_profile_and_override(
    workspace, vendor, hass, loaded_entry, freezer
):
    # Given a profile that drops a controller after dusk.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    both = design(one)
    both["groups"] += design(two)["groups"]
    await workspace("save", section="shows", key=SHOW, value=both, revision=0)
    await workspace("save", section="shows", key=SECOND, value=design(one), revision=1)
    profile = everyday_profile(SHOW)
    profile["stages"]["late"] = {"show": SECOND}
    await workspace(
        "save",
        section="everyday",
        revision=2,
        value={"mode": "fixed", "selected": 0, "profiles": [profile]},
    )
    await action(hass, "start_everyday", stage="dusk")
    assert vendor.states["aux"]["onState"]
    # When a temporary overlay uses both controllers in the single-controller stage.
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="late")
    assert not vendor.states["aux"]["onState"]
    freezer.tick(timedelta(seconds=4))
    await action(
        hass, "start_override", show_id=SHOW, seconds=30, preserve_unselected=True
    )
    assert vendor.states["aux"]["onState"]
    await elapse(hass, freezer, 31)
    # Then the idle peer goes dark again and participates in the next stage.
    assert vendor.states["hub"]["onState"] and not vendor.states["aux"]["onState"]
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="overnight")
    assert vendor.states["hub"]["onState"] and vendor.states["aux"]["onState"]
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


@pytest.mark.parametrize("reload_journal", [False, True])
async def test_mixed_rotation_preserves_external_playback(
    workspace, vendor, loaded_entry, hass, freezer, reload_journal
):
    # Given a two-controller rotation with a single-controller second member.
    await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    one, _ = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SECOND, value=design(one), revision=4)
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    assert "Stop this schedule" in await workspace(
        "save",
        section="shows",
        key=SHOW,
        value=design(one),
        revision=5,
        error="studio_error",
    )
    await elapse(hass, freezer, 121)
    assert not vendor.states["aux"]["onState"]
    # When another writer turns the previous design back on while that peer is dark.
    vendor.states["aux"]["onState"] = True
    vendor.writes.clear()
    if reload_journal:
        # Simulate an interrupted session by recovering only the durable journal.
        await hass.data[PLAYER].initialize()
        hass.data[PLAYER].arm()
    await elapse(hass, freezer, 121)
    # Then Studio releases it without overwriting that newer choice.
    assert vendor.states["aux"]["onState"] and not vendor.states["hub"]["onState"]
    assert not any(w[1] == "aux" for w in vendor.writes)
    assert not (await workspace())["session"]


async def lose_second(device, path):
    if device == "aux":
        raise TimeoutError


async def test_mixed_rotation_late_peer_joins_dark(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given a peer that lost its connection while playing the first member.
    two = await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    one = next(iter((await workspace())["controllers"]))
    await workspace("save", section="shows", key=SECOND, value=design(one), revision=4)
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    vendor.on_lan_request = lose_second
    await elapse(hass, freezer, 121)
    waiting = (await studio_info(hass))["playback"]
    assert waiting["waiting_controllers"] == [two] and waiting["show_id"] == SECOND
    assert vendor.states["aux"]["onState"]
    # When it returns in the single-controller slot, only its power changes.
    vendor.on_lan_request = None
    freezer.tick(timedelta(seconds=8))
    await loaded_entry.async_refresh()
    vendor.writes.clear()
    await elapse(hass, freezer, 31)
    assert [(w[1], w[3]) for w in vendor.writes] == [("aux", {"onState": False})]
    # Then it participates on time when the two-controller member returns.
    assert (await studio_info(hass))["playback"]["due"] == waiting["due"]
    await elapse(hass, freezer, 82)
    assert vendor.states["aux"]["onState"] and vendor.states["hub"]["onState"]
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


@pytest.mark.parametrize("phase", ["start", "advance", "send"])
async def test_partial_rotation_and_rejoin(
    workspace, vendor, loaded_entry, hass, freezer, phase
):
    # Given two controllers on the same automated rotation.
    two = await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    if phase == "start":
        vendor.on_lan_request = lose_second
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    # When one controller is unreachable the other still plays the next member.
    if phase == "send":
        vendor.reject_local_writes.add("aux")
    else:
        vendor.on_lan_request = lose_second
    await elapse(hass, freezer, 121)
    before = (await studio_info(hass))["playback"]
    assert before["state"] == "schedule" and before["show_id"] == SECOND
    assert before["waiting_controllers"] == [two]
    assert vendor.states["hub"]["architectural"]["name"] == "Member 1"
    assert not any(w[0] == "cloud" for w in vendor.writes)
    # Then the returning peer joins the current design without a global restart.
    vendor.on_lan_request = None
    vendor.reject_local_writes.clear()
    freezer.tick(timedelta(seconds=8))
    await loaded_entry.async_refresh()
    vendor.writes.clear()
    await elapse(hass, freezer, 31)
    after = (await studio_info(hass))["playback"]
    assert not after["waiting_controllers"] and before["due"] == after["due"]
    assert [w[1] for w in vendor.writes] == ["aux"]
    assert vendor.states["aux"]["architectural"]["name"] == "Member 1"
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_outage_rollover_and_foreign_owner(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given a peer still playing a previous member when the season ends.
    two = await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    vendor.on_lan_request = lose_second
    await elapse(hass, freezer, 121)
    freezer.tick(timedelta(seconds=4))
    # When HA hands off to the default stage, check the intended occurrence.
    with pytest.raises(HomeAssistantError, match="Playback changed"):
        await action(hass, "start_everyday", stage="overnight", replace_show_id=SHOW)
    await action(hass, "start_everyday", stage="overnight", replace_show_id=SECOND)
    active = (await studio_info(hass))["playback"]
    assert active["default"] and active["stage"] == "overnight" and not active["manual"]
    assert active["waiting_controllers"] == [two]
    assert vendor.states["hub"]["architectural"]["brightness"] == 10
    # Then recovery, stage changes and Off respect another writer.
    vendor.on_lan_request = None
    vendor.states["aux"] = {"onState": True, "color": 77}
    freezer.tick(timedelta(seconds=8))
    await loaded_entry.async_refresh()
    vendor.writes.clear()
    await elapse(hass, freezer, 31)
    assert not (await studio_info(hass))["playback"]["waiting_controllers"]
    await action(hass, "set_stage", stage="late")
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)
    assert vendor.states["aux"] == {"onState": True, "color": 77}
    assert all(w[1] == "hub" for w in vendor.writes)
    with pytest.raises(HomeAssistantError, match="Playback changed"):
        await action(hass, "start_everyday", stage="overnight", replace_show_id=SHOW)


async def test_temporary_override_during_outage(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given an automated profile that can only reach one controller.
    two = await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    vendor.on_lan_request = lose_second
    await action(hass, "start_everyday", stage="overnight")
    base = deepcopy(vendor.states["hub"])
    freezer.tick(timedelta(seconds=4))
    # When an override starts and expires during the outage.
    await action(
        hass, "start_override", show_id=SECOND, preserve_unselected=True, seconds=30
    )
    assert vendor.states["hub"]["architectural"]["brightness"] == 255
    await elapse(hass, freezer, 31)
    # Then the reachable controller returns to its exact stage, and the
    # absent controller can only join that stage, never the expired override.
    assert vendor.states["hub"] == base
    assert (await studio_info(hass))["playback"]["waiting_controllers"] == [two]
    vendor.on_lan_request = None
    freezer.tick(timedelta(seconds=8))
    await loaded_entry.async_refresh()
    vendor.writes.clear()
    await elapse(hass, freezer, 31)
    assert [w[1] for w in vendor.writes] == ["aux"]
    assert (
        vendor.states["aux"]["architectural"]["brightness"]
        == base["architectural"]["brightness"]
    )
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


@pytest.mark.parametrize(
    "fault", ["owned", "different", "cloud_down", "no_echo", "timer", "stale"]
)
async def test_explicit_shutdown_after_failed_stop(
    workspace, vendor, loaded_entry, hass, freezer, fault
):
    # Given one pending power-off after the other controller has already stopped.
    await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    if fault == "stale":
        old_member = deepcopy(vendor.states["aux"])
        await elapse(hass, freezer, 121)
        vendor.states["aux"] = old_member
    freezer.tick(timedelta(seconds=4))
    vendor.on_lan_request = lose_second
    with pytest.raises(HomeAssistantError, match="Shutdown pending"):
        await studio_switch(hass, False)
    assert (await studio_info(hass))["playback"]["shutdown_pending"]
    assert not vendor.states["hub"]["onState"]
    assert all(w[0] == "local" for w in vendor.writes)
    if fault == "different":
        vendor.states["aux"]["architectural"]["id"] = "changed"
    elif fault == "timer":
        vendor.states["aux"]["timerId"] = "external"
    vendor.cloud_offline = fault == "cloud_down"
    vendor.echo_writes = fault != "no_echo"
    vendor.writes.clear()
    # When an administrator explicitly permits a verified cloud power-off.
    if fault == "owned":
        await action(hass, "shutdown", allow_cloud_off=True)
    else:
        with pytest.raises(HomeAssistantError, match="Shutdown pending"):
            await action(hass, "shutdown", allow_cloud_off=True)
    # Then only confirmed shutdown clears the journal. A mismatched owner is never powered off.
    assert vendor.writes == (
        [("cloud", "aux", "/deviceControl/onState", {"onState": False})]
        if fault in ("owned", "no_echo")
        else []
    )
    assert vendor.states["aux"]["onState"] is (fault != "owned")
    assert ((await studio_info(hass))["playback"]["state"] == "idle") is (
        fault == "owned"
    )
    vendor.on_lan_request = None
    vendor.cloud_offline = False
    vendor.echo_writes = True
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_delayed_cloud_off_confirmation(
    workspace, vendor, loaded_entry, hass, freezer
):
    # Given an authorised shutdown where the cloud still echoes the old design.
    await two_controller_rotation(workspace, vendor, hass, loaded_entry)
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    freezer.tick(timedelta(seconds=4))
    vendor.on_lan_request = lose_second
    with pytest.raises(HomeAssistantError, match="Shutdown pending"):
        await studio_switch(hass, False)
    vendor.writes.clear()
    vendor.echo_writes = False
    with pytest.raises(HomeAssistantError, match="Shutdown pending"):
        await action(hass, "shutdown", allow_cloud_off=True)
    assert [w[:2] for w in vendor.writes if w[0] == "cloud"] == [("cloud", "aux")]
    vendor.writes.clear()
    # When Studio reloads the journal and a retry still sees On.
    player = hass.data[PLAYER]
    await player.initialize()
    await elapse(hass, freezer, 31)
    assert (await studio_info(hass))["playback"]["shutdown_pending"]
    assert not vendor.writes
    # Then a later Off releases the claim even while LAN remains down.
    vendor.states["aux"]["onState"] = False
    await elapse(hass, freezer, 61)
    assert (await studio_info(hass))["playback"]["state"] == "idle"
    assert not vendor.writes


async def test_shutdown_cannot_replace_preview_restoration(
    workspace, vendor, hass, freezer
):
    # Given a live preview that could not restore its original state.
    (key,) = (await workspace())["controllers"]
    started = await workspace("preview", value=design(key))
    vendor.failures["/device-state/currently-playing"] = 503
    await workspace("stop", token=started["session"]["token"])
    # When HA requests shutdown with cloud access.
    with pytest.raises(HomeAssistantError, match="restoration"):
        await action(hass, "shutdown", allow_cloud_off=True)
    # Then only the LAN preview was sent and normal retry restores the original state.
    assert len(vendor.writes) == 1
    vendor.failures.clear()
    await elapse(hass, freezer, 31)
    assert vendor.states["hub"]["colorB"]["value"] == 255


async def test_uncertain_rotation_retains_ownership(workspace, vendor, hass, freezer):
    # Given an automatic schedule whose next write is applied but loses its reply.
    (key,) = (await workspace())["controllers"]
    for i, item in enumerate((SHOW, SECOND)):
        await workspace(
            "save",
            section="shows",
            key=item,
            value=design(key, color=100 + i),
            revision=i,
        )
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        value={
            "name": "Cycle",
            "minutes": 1,
            "order": "ordered",
            "shows": [SHOW, SECOND],
        },
        revision=2,
    )
    await studio_switch(hass, True)
    vendor.lost_replies.add("hub")

    async def miss_first_readback(device, path):
        if path.endswith("/play"):
            vendor.post_write_readbacks[device] = [503]

    vendor.on_lan_request = miss_first_readback
    # When the scheduled advance also misses its first readback.
    await elapse(hass, freezer, 61)
    vendor.on_lan_request = None
    active = (await workspace())["session"]
    record = (await workspace("timings"))["operations"][0]
    # Then the next bounded read confirms the applied design without replay.
    assert active["schedule_id"] == SCHEDULE and not active["manual"]
    assert active["show_id"] == SECOND and not active["restoring"]
    assert len(vendor.writes) == 2
    assert any(e["step"] == "late_match" for e in record["events"])
    await elapse(hass, freezer, 4)
    await studio_switch(hass, False)


async def test_failed_save_timings_explain_rejections_without_library_data(
    workspace, vendor
):
    # Given a saved show and a new schedule whose title and member IDs are private.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    preset = {"name": "Private title", "shows": [SHOW], "minutes": 5}
    # When a stale update, reversed date range and missing member prevent saving.
    for changes, revision, error, reason in (
        ({}, 0, "studio_error", "revision_conflict"),
        (
            {"start": "2026-06-30", "end": "2026-06-01"},
            1,
            "invalid_format",
            "invalid_date_range",
        ),
        ({"shows": [SECOND]}, 1, "studio_error", "missing_show_or_schedule"),
    ):
        await workspace(
            "save",
            section="schedules",
            key=SCHEDULE,
            value={**preset, **changes},
            revision=revision,
            error=error,
        )
        # Then timings identify the section and cause without exposing the library.
        record = (await workspace("timings"))["operations"][0]
        steps = [event["step"] for event in record["events"]]
        assert "save_schedules" in steps and reason in steps
        assert not any(
            text in json.dumps(record)
            for text in (key, SHOW, SECOND, SCHEDULE, preset["name"])
        )
    assert not (await workspace())["schedules"] and not vendor.writes


async def test_shared_timings_restrict_and_record_failures(
    workspace, vendor, hass_read_only_user
):
    # Given a single missed state snapshot followed by a rejected controller write.
    (key,) = (await workspace())["controllers"]
    first = True

    async def miss_once(device, path):
        nonlocal first
        if first and path.endswith("currently-playing"):
            first = False
            raise TimeoutError

    vendor.on_lan_request = miss_once
    vendor.reject_local_writes.add("hub")
    # When the write is rejected and the user subsequently opens timing diagnostics.
    await workspace("preview", value=design(key), error="studio_error")
    await workspace("timings", user=hass_read_only_user, error="unauthorized")
    latest = (await workspace("timings"))["operations"][0]
    # Then the original HTTP rejection and bounded read retry survive restoration.
    assert latest["outcome"] == "failed"
    assert any(e["step"] == "retry_state" for e in latest["events"])
    assert any(e["step"] == "play" and e["status"] == 503 for e in latest["events"])
    assert len(vendor.writes) == 1 and not (await workspace())["session"]


async def test_everyday_profile_can_ignore_a_stage(workspace, hass, vendor, freezer):
    # Given two profiles, only the first ignores the middle signal.
    await everyday_settings(workspace, "ordered")
    settings = (await workspace())["everyday"]
    settings["profiles"][0]["stages"]["twilight"] = {"hold": True}
    await workspace("save", section="everyday", value=settings, revision=3)
    settings["stages"][0], settings["stages"][1] = (
        settings["stages"][1],
        settings["stages"][0],
    )
    await workspace(
        "save", section="everyday", value=settings, revision=4, error="studio_error"
    )
    # When explicitly starting with a skipped stage, idle stays idle and the sequence stays put.
    await action(hass, "start_everyday", stage="twilight")
    assert not vendor.writes
    assert (await studio_switch(hass, True)).attributes["profile"] == "Outline"
    await action(hass, "set_stage", stage="twilight")
    assert len(vendor.writes) == 1
    assert (await studio_info(hass))["playback"]["stage"] == "dusk"
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)
    # Then the next profile responds to that same signal.
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, True)
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="twilight")
    assert (await studio_info(hass))["playback"]["stage"] == "twilight"
    assert vendor.states["hub"]["architectural"]["brightness"] == 89
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_custom_stage_order_and_overrides(workspace, hass, vendor, freezer):
    # Given a new installation, a single editable stage can run on its own.
    initial = await workspace()
    (key,) = initial["controllers"]
    settings = initial["everyday"]
    assert settings["stages"] == [{"id": "default", "name": "Default"}]
    wave = design(key, animation="wave", zone="front", bulbs=[11, 12, 13])
    wave["allow_speed"] = True
    await workspace("save", section="shows", key=SHOW, value=wave, revision=0)
    settings["profiles"] = [{"name": "Trim", "stages": {"default": {"show": SHOW}}}]
    await workspace("save", section="everyday", value=settings, revision=1)
    assert (await studio_switch(hass, True)).attributes["stage"] == "default"
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)

    # When a new first stage is added, the original ID survives a rename.
    settings["stages"][0]["name"] = "Quiet"
    settings["stages"].insert(0, {"id": "arrival", "name": "Welcome home"})
    settings["profiles"][0]["stages"]["arrival"] = {
        "show": SHOW,
        "brightness_pct": 40,
        "speed": 0,
    }
    await workspace("save", section="everyday", value=settings, revision=2)
    assert (await studio_info(hass))["everyday"] == settings
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_everyday", brightness_pct=20, speed=50)
    first = vendor.writes[-1][3]["architectural"]
    assert first["zonePatterns"][0]["pattern"]["speed"] == 0
    assert first["brightness"] == 102
    assert (await studio_info(hass))["playback"]["stage"] == "arrival"

    # Then a name or ID targets the same stage and overrides do not leak to the next.
    before = len(vendor.writes)
    await action(hass, "set_stage", stage="  WELCOME Home ")
    assert len(vendor.writes) == before
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", mode="Quiet")
    await action(hass, "set_stage", stage="default")
    assert len(vendor.writes) == before + 1
    second = vendor.writes[-1][3]["architectural"]
    assert second["brightness"] == 51
    assert second["zonePatterns"][0]["pattern"]["speed"] == 50
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_invalid_stage_signals_are_inert(workspace, hass, vendor, freezer):
    # Given ordered RC8 profiles and no active playback.
    await everyday_settings(workspace, "ordered")
    invalid = [
        {"stage": value}
        for value in (
            "deleted",
            "",
            "  ",
            "unknown",
            "unavailable",
            False,
            3,
            None,
            [],
            {},
        )
    ] + [{"mode": "invalid"}, {"mode": "late", "stage": "dusk"}]
    # When an automation passes a stale name or bad template, starts do not consume a turn.
    for args in invalid:
        await action(hass, "start_everyday", **args)
        await action(hass, "start_current_schedule", **args)
    assert not vendor.writes
    await action(hass, "start_everyday", stage=" Late EVENING ")
    active = (await workspace())["session"]
    assert active["everyday"] == {"index": 0, "name": "Outline", "stage": "late"}
    for args in [*invalid, {}]:
        await action(hass, "set_stage", **args)
    await workspace(
        "play_everyday",
        profile=0,
        stage="gone",
        revision=3,
        token=active["token"],
        error="studio_error",
    )
    assert (await workspace())["session"]["token"] == active["token"]
    assert len(vendor.writes) == 1
    # Then the next valid action still runs and the next start advances only once.
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="OVERNIGHT")
    assert (await studio_info(hass))["playback"]["stage"] == "overnight"
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)
    freezer.tick(timedelta(seconds=4))
    assert (await studio_switch(hass, True)).attributes["profile"] == "Other"
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_everyday_stage_definitions(workspace, hass, vendor):
    # Given RC8 settings, a fifth stage can be mapped differently by each profile.
    await everyday_settings(workspace)
    settings = (await workspace())["everyday"]
    assert [s["id"] for s in settings["stages"]] == [
        "dusk",
        "twilight",
        "late",
        "overnight",
    ]
    settings["stages"].append({"id": "extra", "name": "Extra"})
    settings["profiles"][0]["stages"]["extra"] = {"show": SHOW}
    await workspace(
        "save", section="everyday", value=settings, revision=3, error="invalid_format"
    )
    settings["profiles"][1]["stages"]["extra"] = {"show": SECOND}
    await workspace("save", section="everyday", value=settings, revision=3)
    # When an edit is empty, ambiguous, reserved or violates show permissions.
    await workspace(
        "save",
        section="everyday",
        value={**settings, "stages": []},
        revision=4,
        error="invalid_format",
    )
    for name in (" DUSK ", "late", "Unavailable", "UNKNOWN", "late evening"):
        settings["stages"][-1]["name"] = name
        await workspace(
            "save", section="everyday", value=settings, revision=4, error="studio_error"
        )
    settings["stages"][-1]["name"] = "Extra"
    settings["profiles"][1]["stages"]["extra"]["speed"] = 25
    await workspace(
        "save", section="everyday", value=settings, revision=4, error="studio_error"
    )
    # Then the last valid settings survive without playing any lights.
    assert (await studio_info(hass))["everyday"]["stages"][-1]["name"] == "Extra"
    assert (await workspace())["revision"] == 4 and not vendor.writes


async def override_fixture(workspace):
    await everyday_settings(workspace, "ordered")
    fields = [{"name": "Sample", "key": "sample", "type": "boolean", "default": False}]
    d = await workspace(
        "save", section="attributes", value={"fields": fields}, revision=3
    )
    await workspace(
        "save",
        section="shows",
        key=SHOW,
        value={**d["shows"][SHOW], "properties": {"sample": True}},
        revision=4,
    )
    (key,) = d["controllers"]
    value = {
        **design(key, 4294967295, bulbs=[2, 3], level=255),
        "brightness": 255,
        "allow_direct": True,
    }
    await workspace("save", section="shows", key=SCHEDULE, value=value, revision=5)
    return {
        "show_id": SCHEDULE,
        "preserve_unselected": True,
        "required_attribute": "sample",
        "seconds": 60,
    }


async def test_temporary_stage_and_expiry(workspace, hass, vendor, freezer):
    # Given an active static profile with a second show that disallows interruptions.
    request = await override_fixture(workspace)
    await studio_switch(hass, True)
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_override", **request)
    frame = vendor.states["hub"]["architectural"]
    levels = {p: g["color"] for g in frame["staticColors"] for p in g["lights"]}
    assert levels == {0: 77, 1: 4294967295, 2: 4294967295, 3: 77}
    # When HA advances the profile and extends the override without another restart.
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="late")
    await elapse(hass, freezer, 40)
    await action(hass, "start_override", **request)
    await elapse(hass, freezer, 24)
    assert len(vendor.writes) == 3
    assert (await studio_info(hass))["playback"]["override_id"] == SCHEDULE
    # Then expiry restores the new level and the next disallowed stage cancels an override.
    await elapse(hass, freezer, 37)
    assert vendor.states["hub"]["architectural"]["brightness"] == 31
    assert (await studio_info(hass))["playback"]["stage"] == "late"
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_override", **request)
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="overnight")
    await action(hass, "start_override", **request)
    assert not (await studio_info(hass))["playback"]["override_id"]
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)
    freezer.tick(timedelta(seconds=4))
    assert (await studio_switch(hass, True)).attributes["profile"] == "Other"
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)


async def test_temporary_manual_takeover_and_clear(workspace, hass, vendor, freezer):
    # Given a manually selected show that opts into temporary lighting.
    request = await override_fixture(workspace)
    await workspace("play", section="shows", key=SHOW, revision=6)
    original = vendor.states["hub"]["architectural"]
    await action(hass, "start_override", show_id=SCHEDULE)
    assert len(vendor.writes) == 1
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_override", **request)
    await action(hass, "end_override", show_id=SECOND)
    assert len(vendor.writes) == 2
    freezer.tick(timedelta(seconds=4))
    await action(hass, "end_override", show_id=SCHEDULE)
    assert vendor.states["hub"]["architectural"] == original
    # When the operator takes over again while the override is running.
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_override", **request)
    s = (await workspace())["session"]
    freezer.tick(timedelta(seconds=4))
    await workspace("play", section="shows", key=SECOND, revision=6, token=s["token"])
    await action(hass, "end_override", show_id=SCHEDULE)
    await elapse(hass, freezer, 65)
    # Then neither the old clearance nor the old timer can interrupt it.
    assert (await studio_info(hass))["playback"]["show_id"] == SECOND
    assert len(vendor.writes) == 5
    await studio_switch(hass, False)


async def test_temporary_two_controllers_from_idle(
    workspace, hass, vendor, loaded_entry, freezer
):
    # Given a shared temporary design and two idle controllers.
    await add_controller(vendor, loaded_entry, hass)
    one, two = (await workspace())["controllers"]
    value = design(one)
    value["groups"].extend(design(two)["groups"])
    value["allow_direct"] = True
    await workspace("save", section="shows", key=SHOW, value=value, revision=0)
    await action(hass, "start_override", show_id=SHOW)
    assert not vendor.writes
    for k in ["hub", "aux"]:
        vendor.states[k] = {"onState": False}
    # When permission is explicit, both light up and the matching end returns both to off.
    await action(hass, "start_override", show_id=SHOW, allow_idle=True)
    assert (await studio_info(hass))["playback"]["override_from_idle"]
    assert all(vendor.states[k]["onState"] for k in ("hub", "aux"))
    freezer.tick(timedelta(seconds=4))
    await action(hass, "end_override", show_id=SHOW)
    assert not any(vendor.states[k]["onState"] for k in ("hub", "aux"))
    # Then a foreign controller writer prevents a new start before any write.
    vendor.states["aux"] = {"onState": True, "color": 88}
    with pytest.raises(HomeAssistantError, match="Another source"):
        await action(hass, "start_override", show_id=SHOW, allow_idle=True)
    assert len(vendor.writes) == 4


async def test_default_schedule_and_inheritance(workspace, hass, vendor, freezer):
    # Given migrated profiles and three typed attributes.
    await everyday_settings(workspace)
    fields = [
        {"name": key, "key": key, "type": kind, "default": value}
        for key, kind, value in [
            ("sample", "boolean", False),
            ("level", "number", 4),
            ("label", "text", "test"),
        ]
    ]
    d = await workspace(
        "save", section="attributes", value={"fields": fields}, revision=3
    )
    (original,) = d["schedules"]
    assert d["selection"]["default"] == original
    show = {
        **d["shows"][SHOW],
        "properties": {"sample": False, "level": 0, "label": ""},
    }
    await workspace("save", section="shows", key=SHOW, value=show, revision=4)
    await workspace(
        "save",
        section="attributes",
        value={"fields": []},
        revision=5,
        error="studio_error",
    )
    await workspace(
        "save",
        section="shows",
        key=SHOW,
        value={**show, "properties": {"level": True}},
        revision=5,
        error="studio_error",
    )
    # When a second schedule becomes default, only one retains the flag.
    timed = {
        "name": "Alternative",
        "default": True,
        "shows": [SECOND],
        "properties": {"sample": True},
    }
    result = await workspace(
        "save", section="schedules", key=SCHEDULE, value=timed, revision=5
    )
    assert not result["schedules"][original].get("default")
    assert result["selection"]["default"] == SCHEDULE
    assert result["selection"]["current"] is None
    await action(hass, "start_everyday")
    p = (await studio_info(hass))["playback"]
    assert p["schedule_id"] == SCHEDULE and p["default"]
    assert p["properties"] == {"sample": True, "label": "test", "level": 4}
    freezer.tick(timedelta(seconds=4))
    await action(hass, "stop_everyday")
    assert vendor.writes[-1][3] == {"onState": False}
    freezer.tick(timedelta(seconds=4))
    # Then a staged non-default schedule inherits unless the show supplies its own value.
    await workspace(
        "save",
        section="schedules",
        key=original,
        value={**result["schedules"][original], "properties": {"sample": True}},
        revision=6,
    )
    await action(hass, "start_schedule", schedule_id=original)
    s = (await studio_info(hass))["playback"]
    assert s["schedule_id"] == original and s["properties"] == show["properties"]
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="overnight")
    assert (await studio_info(hass))["playback"]["properties"]["sample"] is True
    freezer.tick(timedelta(seconds=4))
    await action(hass, "stop_schedule", schedule_id=original)


async def test_temporary_preserves_rotation_and_respects_takeover(
    workspace, hass, vendor, freezer
):
    # Given a timed rotation, temporarily replace its first member after 20 seconds.
    await override_fixture(workspace)
    preset = {
        "name": "Rotation",
        "shows": [SHOW, SECOND],
        "minutes": 1,
        "order": "ordered",
        "start": "2020-01-01",
        "end": "2090-01-01",
    }
    await workspace("save", section="schedules", key=SECOND, value=preset, revision=6)
    await studio_switch(hass, True)
    await elapse(hass, freezer, 20)
    await action(hass, "start_override", show_id=SCHEDULE, seconds=120)
    await elapse(hass, freezer, 50)
    await action(hass, "end_override", show_id=SCHEDULE)
    # When the remaining 40 seconds elapse, the second member advances normally.
    assert (await studio_info(hass))["playback"]["position"] == 1
    await elapse(hass, freezer, 41)
    assert (await studio_info(hass))["playback"]["position"] == 2
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_override", show_id=SCHEDULE, seconds=30)
    # Then expiry cannot overwrite later external playback.
    vendor.states["hub"] = {"onState": True, "color": 73}
    await elapse(hass, freezer, 31)
    assert vendor.states["hub"] == {"onState": True, "color": 73}
    assert (await studio_info(hass))["playback"] == {"state": "idle"}


async def test_everyday_switch_stages_and_manual_override(
    workspace, hass, vendor, freezer
):
    # Given a new switch with two profiles, no stage event can start idle lighting.
    await everyday_settings(workspace)
    await action(hass, "set_stage", stage="late")
    assert not vendor.writes
    # When the switch starts a profile, repeated On and a duplicate stage are idempotent.
    initial = await studio_switch(hass, True)
    assert initial.state == "on" and initial.attributes["profile"] == "Outline"
    assert vendor.states["hub"]["architectural"]["brightness"] == 153
    await studio_switch(hass, True)
    await action(hass, "set_stage", stage="dusk")
    assert len(vendor.writes) == 1
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="twilight")
    assert vendor.states["hub"]["architectural"]["brightness"] == 89
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="overnight")
    assert vendor.states["hub"]["architectural"]["brightness"] == 180
    assert vendor.states["hub"]["architectural"]["staticColors"][0]["lights"] == [1]
    # Then a panel takeover invalidates the old token and blocks automatic stages until Off.
    session = (await workspace("status"))["session"]
    freezer.tick(timedelta(seconds=4))
    manual = await workspace(
        "play", section="shows", key=SHOW, revision=3, token=session["token"]
    )
    assert manual["session"]["manual"] and not manual["session"]["everyday"]
    await workspace("stop", token=session["token"], error="studio_error")
    await action(hass, "set_stage", stage="late")
    await studio_switch(hass, True)
    assert len(vendor.writes) == 4
    assert vendor.states["hub"]["architectural"]["brightness"] == 180
    freezer.tick(timedelta(seconds=4))
    assert (await studio_switch(hass, False)).state == "off"
    assert vendor.states["hub"]["onState"] is False
    await action(hass, "set_stage", stage="dusk")
    assert len(vendor.writes) == 5


async def test_everyday_fallback_and_direct_permissions(
    workspace, hass, vendor, freezer
):
    # Given a shared show reserved for Studio and a uniquely eligible schedule.
    await everyday_settings(workspace, "ordered")
    with pytest.raises(HomeAssistantError, match="Direct"):
        await action(hass, "start_show", show_id=SECOND)
    preset = {
        "name": "Cycle",
        "minutes": 3,
        "shows": [SECOND],
        "start": "2020-01-01",
        "end": "2090-12-31",
    }
    await workspace("save", section="schedules", key=SCHEDULE, value=preset, revision=3)
    # When a season is unique it ignores everyday stage changes.
    await action(hass, "start_current_schedule", stage="invalid")
    assert not vendor.writes
    assert (await studio_switch(hass, True)).attributes["schedule_id"] == SCHEDULE
    await action(hass, "set_stage", stage="twilight")
    assert len(vendor.writes) == 1
    freezer.tick(timedelta(seconds=4))
    await studio_switch(hass, False)
    await workspace("save", section="schedules", key=SECOND, value=preset, revision=4)
    freezer.tick(timedelta(seconds=4))
    # Then a tie uses Everyday and reports the conflict. A new start advances once.
    first = await studio_switch(hass, True)
    assert (
        first.attributes["schedule_conflict"]
        and first.attributes["profile"] == "Outline"
    )
    assert "Multiple schedules" in (await workspace())["notice"]
    freezer.tick(timedelta(seconds=4))
    await action(hass, "stop_current_schedule")
    freezer.tick(timedelta(seconds=4))
    await action(hass, "start_everyday", stage="late")
    assert (await studio_info(hass))["playback"]["profile"] == "Other"
    assert vendor.states["hub"]["architectural"]["brightness"] == 31
    vendor.states["hub"] = {"onState": True, "color": 77}
    await studio_switch(hass, False)
    assert vendor.states["hub"] == {"onState": True, "color": 77}


async def test_everyday_validation_and_stage_audition(workspace, hass, vendor, freezer):
    # Given an RC8 profile, its original stage assignments and show references are required.
    settings = await everyday_settings(workspace, "random")
    await workspace(
        "delete", section="shows", key=SECOND, revision=3, error="studio_error"
    )
    del settings["profiles"][0]["stages"]["late"]
    await workspace(
        "save", section="everyday", value=settings, revision=3, error="invalid_format"
    )
    assert not vendor.writes
    # When an operator plays a stage, HA does not take ownership or choose a new profile.
    result = await workspace("play_everyday", profile=0, stage="late", revision=3)
    await action(hass, "start_current_schedule")
    await action(hass, "set_stage", stage="overnight")
    assert result["session"]["manual"] and len(vendor.writes) == 1
    assert vendor.states["hub"]["architectural"]["brightness"] == 31
    freezer.tick(timedelta(seconds=4))
    await workspace("stop", token=result["session"]["token"])
    # Then Stop powers off. Random choice stays fixed across stages.
    assert not vendor.states["hub"]["onState"]
    freezer.tick(timedelta(seconds=4))
    auto = await workspace("light_on", revision=3)
    freezer.tick(timedelta(seconds=4))
    await action(hass, "set_stage", stage="late")
    assert (await workspace())["session"]["everyday"]["index"] == auto["session"][
        "everyday"
    ]["index"]
    freezer.tick(timedelta(seconds=4))
    await workspace("light_off", token=auto["session"]["token"])
    assert vendor.states["hub"]["onState"] is False


async def test_manual_takeover_cancels_rotation_and_protects_preview(
    workspace, hass, vendor, freezer
):
    # Given a rotating preset selected by the switch.
    await everyday_settings(workspace)
    await workspace(
        "save",
        section="schedules",
        revision=3,
        key=SCHEDULE,
        value={
            "name": "Mix",
            "start": "2020-01-01",
            "end": "2090-12-31",
            "minutes": 1,
            "shows": [SHOW, SECOND],
            "order": "ordered",
        },
    )
    await studio_switch(hass, True)
    session = (await workspace("status"))["session"]
    # When a human selects a different show, the old rotation and stale actions yield.
    freezer.tick(timedelta(seconds=4))
    manual = await workspace(
        "play", section="shows", key=SECOND, revision=4, token=session["token"]
    )
    await elapse(hass, freezer, 65)
    await action(hass, "set_stage", stage="late")
    with pytest.raises(HomeAssistantError, match="does not own"):
        await action(hass, "stop_current_schedule")
    assert (
        len(vendor.writes) == 2
        and vendor.states["hub"]["architectural"]["name"] == "Other"
    )
    await workspace("stop", token=manual["session"]["token"])
    # Then a legacy Stop powers off, and explicit Off never takes over a preview.
    assert not vendor.states["hub"]["onState"]
    freezer.tick(timedelta(seconds=4))
    preview = await workspace("preview", value=manual["shows"][SHOW])
    with pytest.raises(HomeAssistantError, match="busy"):
        await studio_switch(hass, False)
    assert (await workspace("status"))["session"]["token"] == preview["session"][
        "token"
    ]
    freezer.tick(timedelta(seconds=4))
    await workspace("stop", token=preview["session"]["token"])


async def test_schedule_eligibility_and_stop(workspace, vendor, hass, freezer):
    # Given an annual schedule across the new year.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=0)
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        revision=1,
        value={
            "name": "Winter",
            "start": "2024-12-01",
            "end": "2025-01-10",
            "annual": True,
            "shows": [SHOW],
            "minutes": 10,
        },
    )
    # When the automation tries outside the season, then starts and stops inside it.
    freezer.move_to("2027-07-14 12:00:00")
    with pytest.raises(HomeAssistantError, match="date range"):
        await action(hass, "start_schedule", schedule_id=SCHEDULE)
    assert not vendor.writes
    freezer.move_to("2028-01-05 12:00:00")
    await action(hass, "start_schedule", schedule_id=SCHEDULE)
    freezer.tick(timedelta(seconds=4))
    await action(hass, "stop_schedule", schedule_id=SCHEDULE)
    # Then the eligible action ran once and Stop sent only a power-off command.
    assert len(vendor.writes) == 2 and vendor.writes[-1][3] == {"onState": False}


@pytest.mark.parametrize("taken_over", [False, True])
@pytest.mark.parametrize("kind", ["preview", "show", "schedule"])
async def test_recover_persisted_claim_after_restart(
    hass,
    hass_storage,
    vendor,
    entry,
    enable_custom_integrations,
    cognito_external,
    freezer,
    taken_over,
    kind,
):
    # Given a prior process interrupted between persisting and confirming a frame.
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(DOMAIN, "hub")}
    )
    vendor.devices[0]["hub"] = {"localIp": "192.0.2.10", "tcpEnabled": True}
    vendor.settings["hub"] = {"pixelCount": [12, 8], "firmware": "1.1.5"}
    sent = {
        "onState": True,
        "architectural": {
            "id": "trial",
            "name": "Test",
            "brightness": 140,
            "staticColors": [{"lights": [0], "color": 255}],
        },
    }
    vendor.states["hub"] = {"onState": True, "color": 14} if taken_over else sent
    key = f"{DOMAIN}.studio_session"
    hass_storage[key] = {
        "version": 1,
        "minor_version": 1,
        "key": key,
        "data": {
            "kind": kind,
            "user": "test",
            "index": 0,
            "token": SHOW,
            "restoring": False,
            "claims": {
                device.id: {
                    "original": {
                        "onState": True,
                        "colorB": {"value": 1, "brightness": 100},
                    },
                    "counts": [12, 8],
                    "sent": sent,
                }
            },
        },
    }
    # When HA restarts, recovery checks direct playback once the entry loads.
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    await elapse(hass, freezer, 31)
    # Then prior lighting returns only for a preview. A newer owner is never touched.
    assert len(vendor.writes) == (0 if taken_over else 1)
    if taken_over:
        assert vendor.states["hub"] == {"onState": True, "color": 14}
    elif kind == "preview":
        assert vendor.states["hub"]["colorB"]["value"] == 1
    else:
        assert vendor.writes[-1][3] == {"onState": False}
    assert not hass_storage[key]["data"]
    await hass.config_entries.async_unload(entry.entry_id)


async def test_hub_settings_changed_between_polls(workspace, vendor):
    # Given a previously discovered controller whose wiring just changed.
    (key,) = (await workspace())["controllers"]
    vendor.settings["hub"]["pixelCount"] = [10, 10]
    # When starting a show before the next coordinator refresh.
    message = await workspace("preview", value=design(key), error="studio_error")
    # Then fresh settings block the write without adopting a rejected layout.
    assert "outputs" in message and not vendor.writes
    assert (await workspace())["controllers"][key]["counts"] == [12, 8]
    vendor.settings["hub"]["pixelCount"] = [12, 8]
    result = await workspace("preview", value=design(key))
    await workspace("stop", token=result["session"]["token"])


async def test_incomplete_group_stays_private(workspace, vendor):
    # Given a named show with an unfinished group.
    (key,) = (await workspace())["controllers"]
    draft = design(key, bulbs=[])
    # When the user saves a draft and then tries sharing and previewing.
    await workspace("save", section="drafts", key=SHOW, revision=0, value=draft)
    await workspace(
        "save", section="shows", key=SHOW, revision=1, value=draft, error="studio_error"
    )
    await workspace("preview", value=draft, error="studio_error")
    # Then only the private draft persists, with no light writes.
    saved = await workspace()
    assert not saved["shows"] and not vendor.writes
    assert saved["drafts"][SHOW]["groups"][0]["bulbs"] == []


def section(start=1, end=8, **options):
    return {
        "name": "Edge",
        "side": "Front",
        "start": start,
        "end": end,
        "skip": [],
        "x": 0,
        "y": 2.5,
        "direction": 2,
        "height": 2,
        "finish": 3,
        "peak": 0,
        **options,
    }


async def test_section_measurements_and_connections(workspace, vendor):
    # Given a measured layout with a reversed anchor and a second run.
    (key,) = (await workspace())["controllers"]
    anchor = section(8, 1)
    joined = section(9, 12, join={"end": 1, "height": True})
    layout = {
        "counts": [12, 8],
        "runs": [anchor, joined],
        "measure": {"unit": "ft", "spacing": 8.5},
    }
    await workspace("save", section="maps", key=key, value=layout, revision=0)
    # When the join points at a start, a hidden end, itself or a later section.
    for runs in (
        [anchor, {**joined, "join": {"end": 8, "height": False}}],
        [{**anchor, "hidden": True}, joined],
        [anchor, {**joined, "join": {"end": 12, "height": True}}],
        [joined, anchor],
        [anchor, {**joined, "hidden": True}],
        [anchor, {**joined, "automatic": True}],
    ):
        await workspace(
            "save",
            section="maps",
            key=key,
            value={**layout, "runs": runs},
            revision=1,
            error="studio_error",
        )
    for measure in ({"unit": "m", "spacing": 0}, {"unit": "yards", "spacing": 1}):
        await workspace(
            "save",
            section="maps",
            key=key,
            value={**layout, "measure": measure},
            revision=1,
            error="invalid_format",
        )
    # Then only the original, resolvable layout persists. Saving never writes to hardware.
    assert (await workspace())["maps"][key] == layout
    assert not vendor.writes


async def test_section_ownership_and_hidden_members(workspace, vendor):
    # Given a reversed section, an excluded bulb and a separate hidden cable.
    (key,) = (await workspace())["controllers"]
    runs = [
        section(8, 1, skip=[2], direction=1.5),
        section(9, 12, hidden=True, side="Right"),
    ]
    layout = {"counts": [12, 8], "runs": runs}
    await workspace("save", section="maps", key=key, value=layout, revision=0)
    # When a section overlaps a hidden label or a Show Zone includes one.
    for label in (2, 9, 12):
        for invalid in (
            {**layout, "runs": [*runs, section(label, label)]},
            {**layout, "show_zones": [{"name": "Edge", "bulbs": [1, label]}]},
        ):
            await workspace(
                "save",
                section="maps",
                key=key,
                value=invalid,
                revision=1,
                error="studio_error",
            )
        for collection in ("drafts", "shows"):
            await workspace(
                "save",
                section=collection,
                key=SHOW,
                value=design(key, bulbs=[label]),
                revision=1,
                error="studio_error",
            )
        await workspace(
            "preview", value=design(key, bulbs=[label]), error="studio_error"
        )
    # Then native effects cannot include hidden members either. The next output is independent.
    await workspace(
        "preview",
        value=design(key, bulbs=[11, 12, 13], animation="wave", zone="front"),
        error="studio_error",
    )
    saved = await workspace(
        "save", section="shows", key=SHOW, value=design(key, bulbs=[1, 13]), revision=1
    )
    assert saved["revision"] == 2 and saved["maps"][key] == layout
    assert not vendor.writes


async def test_preserve_legacy_placement_and_protect_shared_show(
    workspace, vendor, hass, hass_admin_user
):
    # Given a pre-Setup map with measured coordinates and no recorded side.
    (key,) = (await workspace())["controllers"]
    old = section(stride=0.75)
    del old["side"]
    layout = {
        "counts": [12, 8],
        "runs": [old],
        "show_zones": [{"name": "Eave", "bulbs": [1, 2]}],
    }
    library = hass.data[PLAYER].library
    library.data["users"][hass_admin_user.id] = {"maps": {key: layout}, "drafts": {}}
    # When saving without editing the placement, and then trying to hide a shared bulb.
    await workspace("save", section="maps", key=key, value=layout, revision=0)
    await workspace("save", section="shows", key=SHOW, value=design(key), revision=1)
    for run in ({**old, "end": 7}, section(skip=[3]), section(10, 13)):
        await workspace(
            "save",
            section="maps",
            key=key,
            value={**layout, "runs": [run]},
            revision=2,
            error="studio_error",
        )
    # Then no migration, reassignment or partial change has taken place.
    result = await workspace()
    assert result["maps"][key] == layout and result["revision"] == 2
    assert not vendor.writes


async def test_identification_colors_and_restore(workspace, vendor, hass, freezer):
    # Given a reversed range with one excluded bulb.
    (key,) = (await workspace())["controllers"]
    value = {"controller": key, "counts": [12, 8], "start": 5, "end": 1, "skip": [3]}

    def colors():
        return {
            light + 1: item["color"]
            for item in vendor.writes[-1][3]["architectural"]["staticColors"]
            for light in item["lights"]
        }

    # When live edits change the section and eventually narrow it to one bulb.
    result = await workspace("identify", value=value)
    assert colors() == {1: 255, 2: 0xFFE6CC, 3: 0x0088FF, 4: 0xFFE6CC, 5: 0x00FF00}
    token = result["session"]["token"]
    freezer.tick(timedelta(seconds=3))
    await workspace(
        "identify", token=token, value={**value, "hidden": True, "skip": []}
    )
    assert colors()[2] == colors()[4] == 0x0088FF
    freezer.tick(timedelta(seconds=3))
    single = await workspace(
        "identify", token=token, value={**value, "start": 1, "skip": []}
    )
    assert colors() == {1: 0x00FF00}
    await elapse(hass, freezer, 3)
    assert colors() == {1: 255}
    await elapse(hass, freezer, 3)
    assert colors() == {1: 0x00FF00}
    # Then alternating does not renew the original idle deadline or lose the snapshot.
    assert (await workspace())["session"]["due"] == single["session"]["due"]
    await elapse(hass, freezer, 85)
    assert (await workspace())["session"] is None
    assert vendor.writes[-1][3]["colorB"]["value"] == 255


async def test_identification_validation_and_new_owner(
    workspace, vendor, hass, freezer
):
    # Given two outputs and a single-bulb identification.
    (key,) = (await workspace())["controllers"]
    value = {"controller": key, "counts": [12, 8], "start": 12, "end": 12}
    for invalid in ({"end": 13}, {"skip": [12]}, {"start": 7, "skip": [9, 9]}):
        await workspace("identify", value={**value, **invalid}, error="studio_error")
    await workspace("identify", value=value)
    # When another writer takes ownership before the next colour change.
    vendor.states["hub"] = {"onState": True, "color": 42}
    await elapse(hass, freezer, 3)
    # Then Studio releases ownership without an extra write.
    assert (await workspace())["session"] is None
    assert len(vendor.writes) == 1 and vendor.states["hub"]["color"] == 42


@pytest.mark.parametrize("order", ["ordered", "random"])
async def test_restart_member_preserves_clock_queue_and_ownership(
    workspace, hass, vendor, freezer, order
):
    # Given a running HA rotation with three minutes left in a 15 minute slot.
    (key,) = (await workspace())["controllers"]
    ids = [SHOW, SECOND, "4" * 32]
    for revision, item in enumerate(ids):
        value = {**design(key), "name": f"Member {revision}"}
        await workspace(
            "save", section="shows", key=item, revision=revision, value=value
        )
    preset = {"name": "Mix", "minutes": 15, "order": order, "shows": ids}
    await workspace("save", section="schedules", key=SCHEDULE, revision=3, value=preset)
    await action(hass, "start_schedule", schedule_id=SCHEDULE, brightness_pct=40)
    await elapse(hass, freezer, 720)
    original = (await workspace())["session"]
    expected = hass.data[PLAYER].session["remaining"][-1] if order == "random" else 1
    edited = {**design(key, 65280), "name": "Revised"}
    # When the current member is edited, the default save leaves the frame alone.
    saved = await workspace(
        "save", section="shows", key=original["show_id"], revision=4, value=edited
    )
    assert saved["session"] == original
    assert len(vendor.writes) == 1
    changed = await workspace(
        "save",
        section="shows",
        key=original["show_id"],
        revision=5,
        value={**edited, "name": "Updated"},
        restart_id=original["restart_id"],
    )
    # Then restart retains the deadline, override, owner, session and order.
    assert "restart_error" not in changed
    active = changed["session"]
    assert active["show_name"] == "Updated" and not active["manual"]
    assert active["name"] == "Mix" and active["schedule_id"] == SCHEDULE
    for field in ("due", "index", "token", "show_id"):
        assert active[field] == original[field]
    assert len(vendor.writes) == 2
    assert vendor.states["hub"]["architectural"]["brightness"] == 102
    await elapse(hass, freezer, 179)
    assert len(vendor.writes) == 2
    await elapse(hass, freezer, 2)
    current = (await workspace())["session"]
    assert current["show_id"] == ids[expected] and len(vendor.writes) == 3
    freezer.tick(timedelta(seconds=4))
    await action(hass, "stop_schedule", schedule_id=SCHEDULE)
    assert vendor.writes[-1][3] == {"onState": False}


async def test_restart_member_rejects_stale_occurrence(
    workspace, vendor, hass, freezer
):
    # Given a one-member schedule whose session token survives each turn.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, revision=0, value=design(key))
    preset = {"name": "Mix", "minutes": 1, "shows": [SHOW]}
    await workspace("save", section="schedules", key=SCHEDULE, revision=1, value=preset)
    await studio_switch(hass, True)
    original = (await workspace())["session"]
    await elapse(hass, freezer, 61)
    current = (await workspace())["session"]
    assert current["token"] == original["token"] and current["show_id"] == SHOW
    # When a late confirmation, a stale save or a schedule edit arrives.
    await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=2,
        value=design(key, 42),
        restart_id=original["restart_id"],
        error="studio_error",
    )
    await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=1,
        value=design(key, 42),
        restart_id=current["restart_id"],
        error="studio_error",
    )
    await workspace(
        "save",
        section="schedules",
        key=SCHEDULE,
        revision=2,
        value=preset,
        error="studio_error",
    )
    await workspace(
        "delete", section="shows", key=SHOW, revision=2, error="studio_error"
    )
    # Then none of these operations can edit the library or interrupt the new slot.
    result = await workspace()
    assert result["revision"] == 2 and result["session"] == current
    assert len(vendor.writes) == 2
    await elapse(hass, freezer, 4)
    await studio_switch(hass, False)


async def test_restart_member_stage_properties_and_override(
    workspace, vendor, hass, freezer
):
    # Given a staged show with an attribute permitting temporary lighting.
    request = await override_fixture(workspace)
    await studio_switch(hass, True)
    await elapse(hass, freezer, 4)
    await action(hass, "set_stage", stage="late")
    before = await workspace()
    show = {
        **before["shows"][SHOW],
        "name": "New title",
        "properties": {"sample": False},
    }
    # When the show is saved and a temporary override starts and ends.
    await workspace("save", section="shows", key=SHOW, revision=6, value=show)
    await elapse(hass, freezer, 4)
    await action(hass, "start_override", **request)
    held = (await workspace())["session"]
    assert held["override"] and held["restart_id"] is None
    await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=7,
        value=show,
        restart_id=before["session"]["restart_id"],
        error="studio_error",
    )
    await elapse(hass, freezer, 4)
    await action(hass, "end_override", show_id=SCHEDULE)
    playback = (await studio_info(hass))["playback"]
    assert (
        playback["properties"] == {"sample": True} and playback["show_name"] == "Sample"
    )
    assert len(vendor.writes) == 4
    # Then only an explicit restart applies the new policy, preserving the active stage.
    await elapse(hass, freezer, 4)
    current = (await workspace())["session"]
    saved = await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=7,
        value={**show, "brightness": 240},
        restart_id=current["restart_id"],
    )
    assert "restart_error" not in saved
    playback = (await studio_info(hass))["playback"]
    assert (
        playback["properties"] == {"sample": False}
        and playback["show_name"] == "New title"
    )
    assert playback["stage"] == "late" and not playback["manual"]
    assert vendor.states["hub"]["architectural"]["brightness"] == 31
    await elapse(hass, freezer, 4)
    await action(hass, "set_stage", stage="overnight")
    assert (await studio_info(hass))["playback"]["show_id"] == SECOND
    await elapse(hass, freezer, 4)
    await studio_switch(hass, False)


async def test_restart_member_manual_and_foreign_owner(
    workspace, vendor, hass, freezer
):
    # Given a manually playing show and a different administrator.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, revision=0, value=design(key))
    before = (await workspace("play", section="shows", key=SHOW, revision=1))["session"]
    other = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    assert (await workspace(user=other))["session"]["restart_id"] is None
    await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=1,
        value=design(key, 123),
        restart_id=before["restart_id"],
        user=other,
        error="studio_error",
    )
    # When an unrelated show is added, then the owner restarts the manual show.
    await workspace(
        "save", section="shows", key=SECOND, revision=1, value=design(key, 44)
    )
    assert len(vendor.writes) == 1
    await elapse(hass, freezer, 4)
    saved = await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=2,
        value=design(key, 65280),
        restart_id=before["restart_id"],
    )
    # Then the new frame plays and ending the same manual session turns it off.
    assert saved["session"]["mine"] and saved["session"]["manual"]
    assert len(vendor.writes) == 2
    assert vendor.states["hub"]["architectural"]["staticColors"][0]["color"] == 32768
    await elapse(hass, freezer, 4)
    await workspace("stop", token=before["token"])
    assert vendor.writes[-1][3] == {"onState": False}


async def test_restart_member_external_change_retains_save(
    workspace, vendor, hass, freezer
):
    # Given another writer has taken a controller while the editor was open.
    (key,) = (await workspace())["controllers"]
    await workspace("save", section="shows", key=SHOW, revision=0, value=design(key))
    await action(hass, "start_show", show_id=SHOW)
    original = (await workspace())["session"]
    await elapse(hass, freezer, 4)
    vendor.states["hub"] = {"onState": True, "color": 90}
    # When the library save succeeds but ownership verification blocks the restart.
    saved = await workspace(
        "save",
        section="shows",
        key=SHOW,
        revision=1,
        value={**design(key), "name": "Saved"},
        restart_id=original["restart_id"],
    )
    # Then the client receives the new revision and no light is overwritten.
    assert saved["restart_error"] and saved["revision"] == 2
    assert saved["shows"][SHOW]["name"] == "Saved"
    assert not saved["session"] and len(vendor.writes) == 1
    assert vendor.states["hub"] == {"onState": True, "color": 90}


async def test_restart_member_oversize_edit_preserves_next_turn(
    workspace, vendor, hass, freezer, loaded_entry
):
    # Given a running rotation with a large controller and small shows.
    vendor.settings["hub"]["pixelCount"] = [6000]
    await loaded_entry.async_refresh()
    (key,) = (await workspace())["controllers"]
    for revision, item in enumerate([SHOW, SECOND]):
        await workspace(
            "save",
            section="shows",
            key=item,
            revision=revision,
            value=design(key, counts=[6000]),
        )
    preset = {"name": "Mix", "minutes": 1, "order": "ordered", "shows": [SHOW, SECOND]}
    await workspace("save", section="schedules", key=SCHEDULE, revision=2, value=preset)
    await studio_switch(hass, True)
    # When a future member's replacement exceeds the LAN command limit.
    error = await workspace(
        "save",
        section="shows",
        key=SECOND,
        revision=3,
        value=design(key, counts=[6000], bulbs=list(range(1, 6001))),
        error="studio_error",
    )
    # Then the saved version still plays on time.
    assert "15 KiB" in error
    await elapse(hass, freezer, 61)
    assert (await workspace())["session"]["show_id"] == SECOND
    await elapse(hass, freezer, 4)
    await studio_switch(hass, False)


async def test_selection_upgrade_is_private_and_preserves_wire_payload(
    workspace, hass, hass_admin_user, vendor, monkeypatch
):
    # Given an RC22 store with one private map and independent palette starts.
    initial = await workspace()
    devices = initial["controllers"]
    (key,) = devices
    library = hass.data[PLAYER].library
    show = design(key)
    group = show["groups"][0]
    group.pop("bulbs")
    group["colors"] = [123, 456]
    group["targets"] = [
        {
            "controller": key,
            "counts": [12, 8],
            "bulbs": [4, 1],
            "bulb_levels": {"4": 52},
        },
        {"controller": key, "counts": [12, 8], "bulbs": [3]},
    ]
    for field in ("controller", "counts"):
        group.pop(field)
    show["groups"].append(
        design(key, animation="wave", zone="front", bulbs=[11, 12, 13])["groups"][0]
    )
    original = deepcopy(show)
    layout = {
        "runs": [],
        "counts": [12, 8],
        "show_zones": [
            {"name": "Combined", "bulbs": [1, 3, 4]},
            {"name": "Small", "bulbs": [1, 4]},
            {"name": "Alias", "bulbs": [13, 12, 11]},
            {"name": "Private label", "zone": "front", "bulbs": [11, 12, 13]},
        ],
    }
    stored = {
        "revision": 7,
        "users": {hass_admin_user.id: {"maps": {key: layout}, "drafts": {SHOW: show}}},
        "shows": {SHOW: show},
        "schedules": {},
    }
    await library.store.async_save(stored)
    library.data = None
    monkeypatch.setattr(
        "custom_components.gemstone_lights.studio_model.uuid4", lambda: "sample"
    )
    expected = compile_show(original, devices)

    # When the admin first opens Studio and again after a restart.
    migrated = await workspace()
    library.data = None
    reopened = await workspace()

    # Then only the private editing view changes, once, including for the draft.
    assert migrated["revision"] == reopened["revision"] == 8
    for section in ("shows", "drafts"):
        edited = reopened[section][SHOW]
        assert [g["sources"][0]["name"] for g in edited["groups"]] == [
            "Combined",
            "Private label",
        ]
        assert compile_show(edited, devices) == expected
    assert library.data["shows"][SHOW] == original
    other = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    assert (await workspace(user=other))["shows"][SHOW] == original
    assert not vendor.writes


async def test_private_selection_sources_and_individual_remainders(
    workspace, hass, vendor
):
    # Given a section and an individual address inside a single static target.
    (key,) = (await workspace())["controllers"]
    origin = {
        "kind": "section",
        "name": "Private run",
        "controller": key,
        "bulbs": [3, 4],
    }
    show = design(key, sources=[origin])
    first = await workspace("save", revision=0, section="shows", key=SHOW, value=show)
    other = await hass.auth.async_create_user("Other", group_ids=["system-admin"])

    # When another admin edits only the title, selection history stays private.
    public = (await workspace(user=other))["shows"][SHOW]
    assert "sources" not in public["groups"][0]
    public["name"] = "Renamed"
    await workspace(
        "save", user=other, revision=1, section="shows", key=SHOW, value=public
    )
    assert (await workspace())["shows"][SHOW]["groups"] == first["shows"][SHOW][
        "groups"
    ]

    # Then neither overlapping nor fabricated metadata can extend membership.
    for invalid in ([origin, origin], [{**origin, "bulbs": [20]}]):
        await workspace(
            "save",
            revision=2,
            section="drafts",
            key=SECOND,
            value=design(key, sources=invalid),
            error="invalid_format",
        )
    assert (await workspace())["revision"] == 2
    assert not vendor.writes


async def test_selection_upgrade_preserves_split_effects_and_ambiguous_static(
    workspace, hass, hass_admin_user, vendor
):
    # Given a legacy group with two independent sequences on the same controller.
    (key,) = (await workspace())["controllers"]
    show = design(key)
    show["groups"].append(
        {
            "name": "Two starts",
            "colors": [123],
            "level": 145,
            "animation": "wave",
            "targets": [
                {
                    "controller": key,
                    "counts": [12, 8],
                    "bulbs": [11, 12, 13],
                    "zone": "front",
                },
                {
                    "controller": key,
                    "counts": [12, 8],
                    "bulbs": [14, 15, 16],
                    "zone": "back",
                },
            ],
        }
    )
    layout = {
        "counts": [12, 8],
        "runs": [],
        "show_zones": [
            {"name": "A", "bulbs": [4, 3, 1]},
            {"name": "B", "bulbs": [1, 3, 4]},
            {"name": "Partial", "bulbs": [1, 3]},
            {"name": "Together", "bulbs": [11, 12, 13, 14, 15, 16]},
            {"name": "One", "bulbs": [11, 12, 13], "zone": "front"},
            {"name": "Two", "bulbs": [14, 15, 16], "zone": "back"},
        ],
    }
    library = hass.data[PLAYER].library
    await library.store.async_save(
        {
            "revision": 4,
            "users": {hass_admin_user.id: {"maps": {key: layout}, "drafts": {}}},
            "shows": {SHOW: show},
            "schedules": {},
        }
    )
    library.data = None

    # When the upgrade finds both ambiguous and exact matches, then a rename is saved.
    upgraded = (await workspace())["shows"][SHOW]
    upgraded["name"] = "Rename"
    await workspace("save", revision=5, section="shows", key=SHOW, value=upgraded)

    # Then the sources preserve two starts and the ambiguous static bulbs stay loose.
    assert upgraded["groups"][0]["sources"] == []
    assert [s["name"] for s in upgraded["groups"][1]["sources"]] == ["One", "Two"]
    assert (
        library.data["shows"][SHOW]["groups"][1]["targets"]
        == show["groups"][1]["targets"]
    )
    assert not vendor.writes
