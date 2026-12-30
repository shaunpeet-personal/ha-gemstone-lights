"""Exercise the installed panel through HA's frontend and WebSocket dispatcher."""

import json
import logging

import pytest
from aiohttp.test_utils import make_mocked_request
from homeassistant.components import frontend, websocket_api
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component

from custom_components.gemstone_lights.studio import MODULE, PANEL


@pytest.fixture
async def studio(hass, enable_custom_integrations):
    assert await async_setup_component(hass, "frontend", {})
    return hass.data[frontend.DATA_PANELS]


def query(hass, user, **extra):
    messages = []
    connection = websocket_api.ActiveConnection(
        logging.getLogger(__name__), hass, messages.append, user, None, None
    )
    try:
        connection.async_handle(
            {"id": 1, "type": "gemstone_lights/studio/controllers", **extra}
        )
        return messages[0] if isinstance(messages[0], dict) else json.loads(messages[0])
    finally:
        connection.async_handle_close()


async def test_panel_discovers_without_controller_io(
    hass, studio, loaded_entry, vendor, http, hass_admin_user
):
    # Given a renamed whole light and a newly discovered controller without zones.
    registry = er.async_get(hass)
    light = registry.async_get_entity_id("light", "gemstone_lights", "hub_light")
    registry.async_update_entity(light, new_entity_id="light.renamed", name="Primary")
    vendor.devices.append({"id": "extra", "name": "Secondary", "online": True})
    vendor.states["extra"] = {"onState": False}
    loaded_entry._discovery_next = None
    await loaded_entry.async_refresh()
    await hass.async_block_till_done()
    http.requests.clear()
    # When the admin opens the packaged panel.
    panel = studio[PANEL]
    rows = query(hass, hass_admin_user)["result"]
    # Then only the two controllers appear, with current HA identities and no vendor calls.
    assert panel.require_admin and panel.sidebar_title == "Roofline Studio"
    assert panel.config["_panel_custom"]["module_url"] == MODULE
    assert len(rows) == 2
    # HA may include the device name in the entity's display name.
    assert "Primary" in rows[0]["name"]
    assert rows[0] == {
        "entity_id": "light.renamed",
        "name": hass.states.get("light.renamed").name,
        "available": True,
        "zones": 2,
    }
    assert rows[1]["entity_id"] == registry.async_get_entity_id(
        "light", "gemstone_lights", "extra_light"
    )
    assert rows[1]["zones"] == 0
    assert not http.requests and not vendor.writes


async def test_studio_rejects_untrusted_queries(
    hass, studio, loaded_entry, vendor, http, hass_admin_user, hass_read_only_user
):
    # Given an active panel and a user without administrator permission.
    http.requests.clear()
    # When a non-admin queries it or an admin tries to supply an address.
    denied = query(hass, hass_read_only_user)
    invalid = query(hass, hass_admin_user, host="example.invalid")
    # Then neither request returns data or triggers controller traffic.
    assert denied["error"]["code"] == "unauthorized"
    assert invalid["error"]["code"] == "invalid_format"
    assert not http.requests and not vendor.writes


async def add_local(hass, address):
    flow = await hass.config_entries.flow.async_init(
        "gemstone_lights", context={"source": "user"}
    )
    await hass.config_entries.flow.async_configure(
        flow["flow_id"], {"next_step_id": "local"}
    )
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"], {"host": address, "name": "Test controller"}
    )
    await hass.async_block_till_done()
    return result["result"]


async def test_panel_lifetime_and_outage(hass, studio, vendor, hass_admin_user):
    # Given separate local entries sharing one panel, with no account or zones.
    first = await add_local(hass, "192.0.2.10")
    panel = studio[PANEL]
    second = await add_local(hass, "192.0.2.11")
    assert len(query(hass, hass_admin_user)["result"]) == 2
    # When an entry reloads, one unloads, and the remaining controller stops responding.
    assert await hass.config_entries.async_reload(first.entry_id)
    assert await hass.config_entries.async_unload(second.entry_id)
    vendor.failures["/device-state/currently-playing"] = 503
    await first.runtime_data.async_refresh()
    # Then one unavailable controller remains until the final unload, with no replay.
    assert studio[PANEL] is panel
    (row,) = query(hass, hass_admin_user)["result"]
    assert not row["available"] and row["zones"] == 0
    assert await hass.config_entries.async_unload(first.entry_id)
    assert PANEL not in studio and query(hass, hass_admin_user)["result"] == []
    vendor.failures.clear()
    assert await hass.config_entries.async_setup(first.entry_id)
    assert studio[PANEL].require_admin
    assert query(hass, hass_admin_user)["result"][0]["available"]
    assert not vendor.writes


async def test_late_frontend_serves_bundled_panel(hass, loaded_entry, vendor):
    # Given a controller that was set up before the HA frontend.
    assert not frontend.async_panel_exists(hass, PANEL)
    # When frontend loads, resolve the panel URL using HA's real HTTP router.
    assert await async_setup_component(hass, "frontend", {})
    await hass.async_block_till_done()
    panel = hass.data[frontend.DATA_PANELS][PANEL]
    url = panel.config["_panel_custom"]["module_url"]
    request = make_mocked_request("GET", url, app=hass.http.app)
    match = await hass.http.app.router.resolve(request)
    response = await match.handler(request)
    # Then HA serves the bundled module without a dashboard or device request.
    assert response.status == 200
    assert response._path.name == "studio.js" and response._path.is_file()
    for name in (
        "show_zones.js",
        "setup.js",
        "scene.js",
        "designer.js",
        "selection.js",
    ):
        request = make_mocked_request(
            "GET", url.replace("studio.js", name), app=hass.http.app
        )
        match = await hass.http.app.router.resolve(request)
        response = await match.handler(request)
        assert response.status == 200
        assert response._path.name == name and response._path.is_file()
    assert not vendor.writes
