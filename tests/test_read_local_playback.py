"""The read-only playback action uses a registered controller, never a caller URL."""

from datetime import timedelta

import pytest
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import entity_registry as er
from voluptuous import Invalid


def controller(hass):
    return er.async_get(hass).async_get_entity_id(
        "light", "gemstone_lights", "hub_light"
    )


async def read(hass, *, context=None, **extra):
    return await hass.services.async_call(
        "gemstone_lights",
        "read_local_playback",
        {"controller": controller(hass), **extra},
        blocking=True,
        return_response=True,
        context=context,
    )


async def test_snapshot_reads_only_physical_state(hass, loaded_entry, vendor, http):
    # Given an optimistic HA command while hardware still reports different content.
    vendor.echo_writes = False
    await loaded_entry.async_play_color("hub", 42, 180)
    before = loaded_entry.device_state("hub")
    assert before["colorB"]["value"] == 42
    http.requests.clear()
    # When an administrator requests a fresh controller snapshot.
    result = await read(hass)
    # Then only one LAN read occurs without changing the optimistic display.
    assert result == {"currentlyPlaying": {"onState": True, "color": 255}}
    assert [(m, u.path) for m, u in http.requests] == [
        ("GET", "/device-state/currently-playing")
    ]
    assert loaded_entry.device_state("hub") == before
    assert len(vendor.writes) == 1


async def test_explicit_read_during_backoff_does_not_switch_routes(
    hass, loaded_entry, vendor, http
):
    # Given failed polling and a recovered LAN endpoint during cloud fallback.
    vendor.failures["/device-state/currently-playing"] = 503
    await loaded_entry.async_refresh()
    assert not loaded_entry.is_local("hub")
    vendor.failures.clear()
    vendor.local_states["hub"] = {"onState": False}
    http.requests.clear()
    # When a snapshot is requested before the automatic retry.
    result = await read(hass)
    # Then the LAN response wins for this read only, with no fallback or mutation.
    assert result == {"currentlyPlaying": {"onState": False}}
    assert not loaded_entry.is_local("hub")
    assert all(url.scheme == "http" for _, url in http.requests)
    assert not vendor.writes


async def test_invalid_snapshot_cannot_use_cloud_or_cache(
    hass, loaded_entry, vendor, http
):
    # Given an unusable controller response and valid cloud state.
    vendor.local_states["hub"] = {"onState": "malformed"}
    http.requests.clear()
    # When a preview requests a verified snapshot.
    with pytest.raises(HomeAssistantError, match="Could not read"):
        await read(hass)
    # Then the failure is surfaced without contacting the cloud or writing.
    assert all(url.scheme == "http" for _, url in http.requests)
    assert not vendor.writes


async def test_no_untrusted_snapshot_target(
    hass, loaded_entry, vendor, http, hass_read_only_user
):
    # Given a registered controller with a zone and a read-only HA user.
    zone = er.async_get(hass).async_get_entity_id(
        "light", "gemstone_lights", "hub_zone_front"
    )
    assert zone
    http.requests.clear()
    # When a caller supplies a host, targets a zone or lacks admin access.
    with pytest.raises(Invalid):
        await read(hass, host="example.invalid")
    with pytest.raises(HomeAssistantError, match="whole-controller"):
        await read(hass, controller=zone)
    with pytest.raises(Unauthorized):
        await read(hass, context=Context(user_id=hass_read_only_user.id))
    # Then invalid calls stop before network access.
    assert not http.requests
    assert not vendor.writes


async def test_snapshot_respects_reboot_grace(hass, loaded_entry, http):
    # Given a controller that has just been asked to reboot.
    await loaded_entry.async_soft_reboot("hub")
    http.requests.clear()
    # When a snapshot is requested during the grace period.
    with pytest.raises(HomeAssistantError, match="finish restarting"):
        await read(hass)
    # Then no LAN probe or cloud fallback is attempted.
    assert not http.requests


async def test_renamed_controller_and_disabled_lan(
    hass, loaded_entry, http, vendor, freezer
):
    # Given an entity renamed after discovery.
    renamed = f"{controller(hass)}_renamed"
    er.async_get(hass).async_update_entity(controller(hass), new_entity_id=renamed)
    await hass.async_block_till_done()
    assert controller(hass) == renamed
    assert (await read(hass))["currentlyPlaying"] == vendor.states["hub"]
    # When fresh discovery reports that LAN commands are disabled.
    vendor.devices[0]["hub"]["tcpEnabled"] = False
    freezer.tick(timedelta(minutes=6))
    await loaded_entry.async_refresh()
    http.requests.clear()
    # Then the saved client cannot be used to reach the disabled endpoint.
    with pytest.raises(HomeAssistantError, match="No active LAN"):
        await read(hass)
    assert not http.requests
    assert not vendor.writes
