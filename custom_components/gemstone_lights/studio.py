"""Roofline Studio panel shared by loaded Gemstone entries."""

import asyncio
import logging
from pathlib import Path

import voluptuous as vol
from homeassistant.components import frontend, panel_custom, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util.hass_dict import HassKey

from .const import DOMAIN
from .studio_library import DOCUMENTS, check_visibility, descriptions, targets
from .studio_model import EFFECTS, KEY, NAME, compile_show, identification, integer
from .studio_player import PLAYER
from .studio_timings import mark, outcome

PANEL = "gemstone-roofline-studio"
MODULE = f"/{DOMAIN}/studio.js"
_PANEL_ENTRIES = HassKey[set[str]]("gemstone_lights.studio_entries")
_LOGGER = logging.getLogger(__name__)


async def async_setup_studio(hass: HomeAssistant, _component: str) -> None:
    """Register the bundled panel and admin commands once per process."""
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(
                f"/{DOMAIN}/{name}", str(Path(__file__).with_name(name)), False
            )
            for name in (
                "studio.js",
                "editor.js",
                "setup.js",
                "geometry.js",
                "preview.js",
                "scene.js",
                "designer.js",
                "selection.js",
                "show_zones.js",
            )
        ]
    )
    websocket_api.async_register_command(hass, websocket_controllers)
    websocket_api.async_register_command(hass, websocket_workspace)
    hass.data[_PANEL_ENTRIES] = set()
    # Frontend can finish loading after the controller platforms.
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        await async_add_panel(hass, entry)


async def async_add_panel(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Keep one sidebar item until the final entry unloads."""
    if (entries := hass.data.get(_PANEL_ENTRIES)) is None:
        return
    if entry.entry_id in entries:
        return
    if not entries:
        if frontend.async_panel_exists(hass, PANEL):
            _LOGGER.warning(
                "Cannot display Roofline Studio: panel path %s is already in use", PANEL
            )
            return
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL,
            webcomponent_name=PANEL,
            sidebar_title="Roofline Studio",
            sidebar_icon="mdi:string-lights",
            module_url=MODULE,
            require_admin=True,
        )
    entries.add(entry.entry_id)

    @callback
    def remove_panel() -> None:
        entries.discard(entry.entry_id)
        if not entries:
            frontend.async_remove_panel(hass, PANEL)

    entry.async_on_unload(remove_panel)


@websocket_api.websocket_command({"type": "gemstone_lights/studio/controllers"})
@websocket_api.require_admin
@callback
def websocket_controllers(hass, connection, msg):
    """Read only the loaded coordinators and whole-light registry entries."""
    controllers = [
        {k: target.details[k] for k in ("entity_id", "name", "available", "zones")}
        for target in targets(hass).values()
    ]
    connection.send_result(msg["id"], controllers)


@websocket_api.websocket_command(
    {
        "type": "gemstone_lights/studio/workspace",
        vol.Required("op"): vol.In(
            (
                "load",
                "check_zones",
                "save",
                "delete",
                "play",
                "play_current",
                "play_everyday",
                "light_on",
                "light_off",
                "identify",
                "preview",
                "extend",
                "stop",
                "status",
                "progress",
                "timings",
            )
        ),
        vol.Optional("timing_id"): integer(1, 2147483647),
        vol.Optional("refresh"): bool,
        vol.Optional("section"): vol.In(DOCUMENTS),
        vol.Optional("key"): KEY,
        vol.Optional("revision"): integer(0, 2**53 - 1),
        vol.Optional("token"): KEY,
        vol.Optional("restart_id"): KEY,
        vol.Optional("stage"): NAME,
        vol.Optional("profile"): integer(0, 63),
        vol.Optional("confirm_manual"): bool,
        vol.Optional("value"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_workspace(hass, connection, msg):
    """Never take a user ID, host, raw device command or storage path from a browser."""
    player = hass.data[PLAYER]
    user = connection.user.id
    op = msg["op"]
    if op == "progress":
        # A progress read must never queue behind the command it is observing.
        connection.send_result(
            msg["id"], {"phase": player.timings.progress(msg.get("timing_id"))}
        )
        return
    if op == "timings":
        # Diagnostics must remain readable while an operation holds the player lock.
        resolved = targets(hass)
        connection.send_result(
            msg["id"],
            {
                "operations": list(player.timings.history),
                "controllers": {
                    player.timings.label(key): value.details["name"]
                    for key, value in resolved.items()
                },
                "polls": {
                    player.timings.label(key): value.coordinator.poll_diagnostics(
                        value.device
                    )
                    for key, value in resolved.items()
                },
            },
        )
        return
    if op == "load" and msg.get("refresh"):
        # The Controllers button requests one refresh per entry. Keep ordinary
        # panel loads passive and never hold the playback lock during network I/O.
        coordinators = {target.coordinator for target in targets(hass).values()}
        await asyncio.gather(*(c.async_refresh() for c in coordinators))
    if op == "check_zones":
        # A slow catalog read must never hold up Stop or automatic restoration.
        target = targets(hass).get(msg.get("key"))
        if target is None:
            connection.send_error(
                msg["id"], "invalid_format", "Choose a registered controller."
            )
            return
        try:
            await target.coordinator.async_refresh_native_zones(target.device)
        except HomeAssistantError as err:
            connection.send_error(msg["id"], "studio_error", str(err))
            return
    action = "save_restart" if "restart_id" in msg else op
    async with player.timings.operation(player.lock, action, msg.get("timing_id")):
        await player.library.load()
        if op == "status":
            connection.send_result(
                msg["id"],
                {
                    "session": player.status(user),
                    "notice": player.notice,
                    "selection": player.selection(),
                    "revision": player.library.data["revision"],
                },
            )
            return
        mark("resolve")
        resolved = targets(hass)
        devices = descriptions(resolved)
        mark("dispatch")
        restart_error = None
        try:
            if op == "load":
                await player.library.upgrade_sources(devices)
            if "restart_id" in msg:
                player.check_restart(user, msg)
            if op in ("save", "delete"):
                if op == "save" and msg.get("section") in DOCUMENTS:
                    # The schema restricts section to fixed library labels. Never
                    # include item keys, user input or exceptions in the report.
                    mark("save_" + msg["section"])
                await player.library.change(user, msg, devices, player.session)
                if "restart_id" in msg:
                    # The save is durable. Even if a controller then fails, the
                    # browser needs the new revision and the actual session.
                    try:
                        await player.restart_show(resolved)
                    except HomeAssistantError as err:
                        outcome("saved_restart_failed")
                        restart_error = str(err)
                if msg["section"] in ("schedules", "everyday", "attributes"):
                    player.changed()
            elif op == "light_off":
                player.verify_token(msg["token"])
                await player.turn_off(resolved)
            elif op in ("play_everyday", "light_on"):
                if msg["revision"] != player.library.data["revision"]:
                    raise HomeAssistantError("Refresh the library before playing.")
                if op == "play_everyday":
                    await player.turn_on(
                        resolved,
                        everyday=True,
                        stage=msg["stage"],
                        user=user,
                        profile=msg["profile"],
                        schedule_id=msg.get("key"),
                        manual=msg.get("confirm_manual", False),
                        takeover=msg.get("token"),
                    )
                else:
                    await player.turn_on(resolved)
            elif op in ("play", "play_current"):
                if msg["revision"] != player.library.data["revision"]:
                    raise HomeAssistantError(
                        "The library changed. Refresh before playing."
                    )
                kind = {"shows": "show", "schedules": "schedule"}[msg["section"]]
                if op == "play_current" and (
                    kind != "schedule"
                    or (player.selection()["current"] or player.selection()["default"])
                    != msg["key"]
                ):
                    raise HomeAssistantError("Current schedule changed. Refresh first.")
                await player.play_saved(
                    kind,
                    msg["key"],
                    {},
                    resolved,
                    user=user,
                    manual=op == "play" and msg.get("confirm_manual", False),
                    takeover=msg.get("token"),
                )
            elif op in ("preview", "identify"):
                builder = compile_show if op == "preview" else identification
                commands = builder(msg["value"], devices)
                blink = None
                if op == "preview":
                    check_visibility(player.library.data, msg["value"], owner=user)
                elif msg["value"]["start"] == msg["value"]["end"]:
                    blink = {"section": msg["value"], "alternate": False}
                await player.apply(
                    op,
                    commands,
                    resolved,
                    options=blink,
                    user=user,
                    token=msg.get("token"),
                )
            elif op == "extend":
                await player.extend(msg["token"], user)
            elif op == "stop":
                player.verify_token(msg["token"])
                # Also handle retries and older panels with a Stop button.
                await player.finish(resolved)
        except KeyError, vol.Invalid:
            outcome("invalid")
            if op == "save":
                mark("invalid_fields")
            connection.send_error(
                msg["id"],
                "invalid_format",
                "Check the item name, groups and bulb numbers.",
            )
            return
        except HomeAssistantError as err:
            outcome("failed")
            connection.send_error(msg["id"], "studio_error", str(err))
            return
        mark("reply")
        if any(device["can_retry"] for device in devices.values()):
            devices = descriptions(targets(hass))
        connection.send_result(
            msg["id"],
            {
                **player.library.view(user),
                **({"restart_error": restart_error} if restart_error else {}),
                **player.panel_schedules(),
                "controllers": devices,
                "effects": EFFECTS,
                "session": player.status(user),
                "notice": player.notice,
            },
        )
