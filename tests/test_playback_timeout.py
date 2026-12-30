"""Playback acknowledgements can be lost even when a Hub2 applies the write."""

import asyncio
from contextlib import contextmanager
from copy import deepcopy
from datetime import timedelta
from unittest.mock import patch

import aiohttp
import pytest
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed

from custom_components.gemstone_lights.api import GemstoneError
from custom_components.gemstone_lights.coordinator import GemstoneCoordinator

LAN = "http://192.0.2.10"
PLAY = LAN + "/device-control/play"
STATE = LAN + "/device-state/currently-playing"
DESIGN = {
    "id": "design-1",
    "name": "Evening",
    "brightness": 130,
    "zonePatterns": [
        {
            "zoneId": "front",
            "pattern": {
                "id": "pattern-1",
                "name": "Blue chase",
                "animation": "chase",
                "colors": [0xFF0000, 0],
                "brightness": 80,
                "speed": 110,
            },
        }
    ],
}


def reported_transport(hass, platform="light"):
    """Read the simulated controller by registry identity, independent of its name."""
    suffix = "light" if platform == "light" else "now_playing"
    entity_id = er.async_get(hass).async_get_entity_id(
        platform, "gemstone_lights", f"hub_{suffix}"
    )
    return hass.states.get(entity_id).attributes["control"]


@contextmanager
def lost_reply(*, stalled_read=False):
    """Let the simulated controller handle a LAN write, then lose the response."""
    request = aiohttp.ClientSession._request
    traffic = []

    async def network(session, method, url, **kwargs):
        traffic.append(str(url))
        if stalled_read and str(url) == STATE:
            await asyncio.Event().wait()
        response = await request(session, method, url, **kwargs)
        if str(url) == PLAY:
            response.close()
            raise TimeoutError
        return response

    with patch.object(aiohttp.ClientSession, "_request", network):
        yield traffic


async def advance(hass, freezer, seconds):
    """Run HA's real delayed callbacks using the simulated clock."""
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()


@pytest.mark.parametrize("animation", ["chase", "motionless"])
async def test_lost_design_ack_verified_on_wire(hass, loaded_entry, vendor, animation):
    # Given an animated design or a static palette expanded to individual pixels.
    design = deepcopy(DESIGN)
    design["zonePatterns"][0]["pattern"]["animation"] = animation
    # When the Hub2 applies the local design but never acknowledges it.
    with lost_reply() as traffic:
        await loaded_entry.async_play_design("hub", design)
    # Then one physical read confirms playback without restarting it via cloud.
    assert traffic == [PLAY, STATE]
    assert [write[0] for write in vendor.writes] == ["local"]
    assert reported_transport(hass, "sensor") == "local"
    assert (
        loaded_entry.device_state("hub")["architectural"]["zonePatterns"]
        == design["zonePatterns"]
    )


@pytest.mark.parametrize("mismatch", ["speed", "power", "id", "timer", "unreadable"])
async def test_unconfirmed_play_retries_once_then_returns_to_lan(
    hass, loaded_entry, vendor, freezer, mismatch
):
    # Given an old show with a similar name, or an unreadable response.
    stale = {"onState": True, "architectural": deepcopy(DESIGN)}
    if mismatch == "speed":
        stale["architectural"]["zonePatterns"][0]["pattern"]["speed"] = 109
    elif mismatch == "power":
        stale["onState"] = False
    elif mismatch == "id":
        stale["architectural"]["id"] = "other"
    elif mismatch == "timer":
        stale["timerId"] = "timer"
    else:
        stale = {"onState": "invalid"}
    vendor.local_states["hub"] = stale
    # When local playback cannot be verified before fallback.
    with lost_reply() as traffic:
        await loaded_entry.async_play_design("hub", DESIGN)
    # Then cloud receives one correctly encoded design after the fresh LAN read.
    assert traffic[:2] == [PLAY, STATE]
    assert [write[0] for write in vendor.writes] == ["local", "cloud"]
    assert vendor.writes[-1][3]["architectural"]["zonePatterns"][0]["pattern"][
        "colors"
    ] == [0x500000, 0]
    assert reported_transport(hass) == "cloud"
    # When the next delayed check finds a healthy controller.
    vendor.local_states.clear()
    await advance(hass, freezer, 7)
    # Then no new command or reboot is needed to resume local control.
    assert reported_transport(hass) == "local"
    assert len(vendor.writes) == 2


async def test_lost_power_ack_strict_local(hass, entry, vendor):
    # Given a LAN-only controller that retains different playback metadata.
    controller = GemstoneCoordinator(
        hass, entry, None, host_override="192.0.2.10", host_device_id="hub"
    )
    controller._known_devices = [{"id": "hub"}]
    try:
        await controller.async_refresh()
        vendor.states["hub"]["color"] = 42
        # When power off is applied without its HTTP response.
        with lost_reply() as traffic:
            await controller.async_set_power("hub", False)
        # Then the requested power bit alone confirms this power-only write.
        assert traffic == [PLAY, STATE]
        assert controller.device_state("hub")["onState"] is False
        assert controller.is_local("hub")
        # When the next command times out and the controller still reports off.
        vendor.echo_writes = False
        with lost_reply() as traffic, pytest.raises(GemstoneError, match="disabled"):
            await controller.async_set_power("hub", True)
        # Then an unverified write cannot be published or sent through the cloud.
        assert traffic == [PLAY, STATE]
        assert controller.device_state("hub")["onState"] is False
    finally:
        await controller.async_shutdown()


async def test_read_timeout_gets_one_early_retry(hass, loaded_entry, vendor, freezer):
    # Given a previously healthy LAN endpoint that stops answering.
    request = aiohttp.ClientSession._request
    reads = []

    async def network(session, method, url, **kwargs):
        if str(url) == STATE:
            reads.append(str(url))
            raise TimeoutError
        return await request(session, method, url, **kwargs)

    with patch.object(aiohttp.ClientSession, "_request", network):
        # When a poll times out and the endpoint stays down.
        await loaded_entry.async_refresh()
        await advance(hass, freezer, 7)
        # Then one early probe runs, followed by the usual outage backoff.
        assert reads == [STATE, STATE]
        await advance(hass, freezer, 8)
        await loaded_entry.async_refresh()
        assert reads == [STATE, STATE]
        assert reported_transport(hass) == "cloud"
        assert vendor.writes == []


@pytest.mark.parametrize("persistent", [False, True])
async def test_server_error_rechecks_once(
    hass, loaded_entry, vendor, freezer, persistent
):
    # Given a healthy endpoint that returns a server error on a poll.
    path = "/device-state/currently-playing"
    vendor.failures[path] = 500
    await loaded_entry.async_refresh()
    assert reported_transport(hass) == "cloud"
    # When the one early check runs during a brief or persistent outage.
    if not persistent:
        vendor.failures.clear()
    await advance(hass, freezer, 7)
    vendor.failures.clear()
    await advance(hass, freezer, 8)
    await loaded_entry.async_refresh()
    # Then a second failure respects normal backoff. Neither retry sends a write.
    assert reported_transport(hass) == ("cloud" if persistent else "local")
    assert not vendor.writes


async def test_stalled_read_cannot_block_fallback(loaded_entry, vendor):
    # Given a controller that loses the write and stalls the verification read.
    vendor.echo_writes = False
    # When a new colour is requested and no response arrives on either LAN call.
    with lost_reply(stalled_read=True) as traffic:
        async with asyncio.timeout(4):
            await loaded_entry.async_play_color("hub", 255, 100)
    # Then verification has its own short budget and cloud gets just one write.
    assert traffic[:2] == [PLAY, STATE]
    assert [w[0] for w in vendor.writes] == ["local", "cloud"]
    assert vendor.writes[-1][3] == {"color": 100}


async def test_other_commands_cannot_postpone_probe(hass, coordinator, vendor, freezer):
    # Given two controllers in one account and a lost first-controller command.
    vendor.devices[0]["hub"] = {"localIp": "192.0.2.10", "tcpEnabled": True}
    vendor.devices.append(
        {"id": "second", "hub": {"localIp": "192.0.2.11", "tcpEnabled": True}}
    )
    vendor.states["second"] = {"onState": True, "color": 123}
    await coordinator.async_refresh()
    vendor.local_states["hub"] = {"onState": False}
    with lost_reply():
        await coordinator.async_play_design("hub", DESIGN)
    assert not coordinator.is_local("hub")
    assert coordinator.is_local("second")
    # When another command resets the ordinary post-command refresh timer.
    vendor.local_states.clear()
    await advance(hass, freezer, 4)
    await coordinator.async_set_power("second", False)
    await advance(hass, freezer, 3)
    # Then the original timeout still gets its own early recovery opportunity.
    assert coordinator.is_local("hub")
    assert [(w[0], w[1]) for w in vendor.writes] == [
        ("local", "hub"),
        ("cloud", "hub"),
        ("local", "second"),
    ]
