"""Local editing, backups, playback and controller recovery actions."""

from __future__ import annotations

import voluptuous as vol
from homeassistant.core import SupportsResponse
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import service

from .catalog import checked_content
from .const import DOMAIN
from .studio_library import descriptions, targets
from .studio_model import FIELD_KEY, KEY, LEVEL, integer
from .studio_player import DEFAULT_STAGE, PLAYER

_KIND = vol.In(["pattern", "design", "zone"])
# Templates can produce non-text values. Resolve against saved stages under the
# player lock so a bad signal cannot abort the rest of an HA automation.
_STAGE_FIELDS = {vol.Optional("stage"): object, vol.Optional("mode"): object}


def requested_stage(data, default=None):
    """Accept mode as an alias. Two competing parameters are ambiguous."""
    if "stage" in data and "mode" in data:
        return None
    return data.get("stage", data.get("mode", default))


def register_services(hass):
    """Expose catalog editing even while a controller is unavailable."""

    async def get_studio(call):
        player = hass.data[PLAYER]
        async with player.lock:
            return player.overview(descriptions(targets(hass)))

    service.async_register_admin_service(
        hass, DOMAIN, "get_studio", get_studio, vol.Schema({}), SupportsResponse.ONLY
    )

    async def temporary_show(call):
        player = hass.data[PLAYER]
        async with player.timings.operation(player.lock, call.service):
            if call.service == "start_override":
                await player.start_override(targets(hass), **call.data)
            else:
                await player.end_override(targets(hass), call.data["show_id"])

    service.async_register_admin_service(
        hass,
        DOMAIN,
        "start_override",
        temporary_show,
        vol.Schema(
            {
                vol.Required("show_id"): KEY,
                vol.Optional("seconds", default=300): integer(5, 3600),
                vol.Optional("allow_idle"): bool,
                vol.Optional("required_attribute"): FIELD_KEY,
                vol.Optional("preserve_unselected"): bool,
            }
        ),
    )
    service.async_register_admin_service(
        hass,
        DOMAIN,
        "end_override",
        temporary_show,
        vol.Schema({vol.Required("show_id"): KEY}),
    )

    async def shutdown(call):
        player = hass.data[PLAYER]
        async with player.timings.operation(player.lock, "shutdown"):
            await player.turn_off(targets(hass), **call.data)

    service.async_register_admin_service(
        hass,
        DOMAIN,
        "shutdown",
        shutdown,
        vol.Schema({vol.Optional("allow_cloud_off"): bool}),
    )

    async def run_studio(call):
        action, item = call.service.split("_", 1)
        kind = "show" if item == "show" else "schedule"
        player = hass.data[PLAYER]
        async with player.timings.operation(player.lock, call.service):
            routed = item in ("current_schedule", "everyday")
            resolved = targets(hass)
            if action == "start":
                options = {
                    k: call.data[k]
                    for k in ("brightness_pct", "speed")
                    if k in call.data
                }
                if routed:
                    await player.turn_on(
                        resolved,
                        everyday=item == "everyday",
                        stage=requested_stage(call.data, DEFAULT_STAGE),
                        options=options,
                        replace_show_id=call.data.get("replace_show_id"),
                    )
                    return
                await player.play_saved(
                    kind, call.data[f"{kind}_id"], options, resolved
                )
                return
            session = player.session
            if not session:
                return
            if item == "current_schedule":
                owned = session.get("automatic")
            elif item == "everyday":
                owned = (
                    player.library.data["schedules"]
                    .get(session.get("source"), {})
                    .get("default")
                )
            elif kind == "schedule":
                owned = session.get("source") == call.data["schedule_id"]
            else:
                owned = (
                    session["kind"] == kind
                    and session["key"] == call.data[f"{kind}_id"]
                    and not session.get("everyday")
                )
            if not owned or session["user"] is not None:
                raise HomeAssistantError(
                    "This action does not own the active Studio session."
                )
            await player.finish(resolved)
            if player.session:
                raise HomeAssistantError(
                    "Shutdown pending. Studio will retry when the controllers respond."
                )

    async def set_stage(call):
        player = hass.data[PLAYER]
        async with player.timings.operation(player.lock, call.service):
            await player.set_stage(requested_stage(call.data), targets(hass))

    service.async_register_admin_service(
        hass,
        DOMAIN,
        "set_stage",
        set_stage,
        vol.Schema(_STAGE_FIELDS),
    )

    for kind in ("show", "schedule", "current_schedule", "everyday"):
        routed = kind in ("current_schedule", "everyday")
        fields = {} if routed else {vol.Required(f"{kind}_id"): KEY}
        service.async_register_admin_service(
            hass, DOMAIN, f"stop_{kind}", run_studio, vol.Schema(fields)
        )
        service.async_register_admin_service(
            hass,
            DOMAIN,
            f"start_{kind}",
            run_studio,
            vol.Schema(
                {
                    **fields,
                    **(_STAGE_FIELDS if routed else {}),
                    **(
                        {vol.Optional("replace_show_id"): KEY}
                        if kind == "everyday"
                        else {}
                    ),
                    vol.Optional("brightness_pct"): integer(0, 100),
                    vol.Optional("speed"): LEVEL,
                }
            ),
        )

    def controller(call):
        entity = er.async_get(hass).async_get(call.data["controller"])
        if entity and entity.platform == DOMAIN and entity.config_entry_id:
            entry = hass.config_entries.async_get_entry(entity.config_entry_id)
            coordinator = getattr(entry, "runtime_data", None)
            if coordinator:
                for device_id in coordinator.device_ids:
                    if entity.unique_id == f"{device_id}_light":
                        return coordinator, device_id
        raise HomeAssistantError("Select a loaded Gemstone whole-controller light")

    async def reboot(call):
        coordinator, device_id = controller(call)
        await coordinator.async_soft_reboot(device_id)

    async def rearm(call):
        coordinator, device_id = controller(call)
        await coordinator.async_rearm_recovery(device_id)

    async def save(call):
        coordinator, device_id = controller(call)
        await coordinator.catalog.save(
            device_id,
            call.data["kind"],
            call.data["name"],
            call.data["content"],
            call.data.get("folder", ""),
        )

    async def delete(call):
        coordinator, device_id = controller(call)
        await coordinator.catalog.delete(
            device_id, call.data["kind"], call.data["name"]
        )

    async def export(call):
        coordinator, device_id = controller(call)
        return coordinator.catalog.export(device_id)

    async def read_local_playback(call):
        coordinator, device_id = controller(call)
        state = await coordinator.async_read_local_playback(device_id)
        return {"currentlyPlaying": state}

    async def import_data(call):
        coordinator, device_id = controller(call)
        await coordinator.catalog.import_data(device_id, call.data["catalog"])

    async def snapshot(call):
        coordinator, device_id = controller(call)
        state = coordinator.device_state(device_id)
        if content := state.get("architectural"):
            kind = "design"
        elif content := state.get("pattern"):
            kind = "pattern"
        elif (color := state.get("colorB")) or state.get("color") is not None:
            kind = "pattern"
            content = coordinator.build_pattern(
                device_id,
                [(color or {}).get("value", state.get("color"))],
                "motionless",
                brightness=(color or {}).get("brightness", 255),
            )
        else:
            raise HomeAssistantError(
                "The current mode cannot be saved as a pattern or design"
            )
        await coordinator.catalog.save(device_id, kind, call.data["name"], content)

    common = {vol.Required("controller"): cv.entity_id}
    for name, handler, fields, response in (
        ("soft_reboot", reboot, {}, SupportsResponse.NONE),
        ("rearm_recovery", rearm, {}, SupportsResponse.NONE),
        (
            "save_content",
            save,
            {
                vol.Required("kind"): _KIND,
                vol.Required("name"): cv.string,
                vol.Required("content"): dict,
                vol.Optional("folder"): cv.string,
            },
            SupportsResponse.NONE,
        ),
        (
            "delete_content",
            delete,
            {vol.Required("kind"): _KIND, vol.Required("name"): cv.string},
            SupportsResponse.NONE,
        ),
        ("export_catalog", export, {}, SupportsResponse.ONLY),
        ("read_local_playback", read_local_playback, {}, SupportsResponse.ONLY),
        (
            "import_catalog",
            import_data,
            {vol.Required("catalog"): dict},
            SupportsResponse.NONE,
        ),
        (
            "save_current",
            snapshot,
            {vol.Required("name"): cv.string},
            SupportsResponse.NONE,
        ),
    ):
        service.async_register_admin_service(
            hass, DOMAIN, name, handler, vol.Schema({**common, **fields}), response
        )

    async def play(entity, call):
        kind = call.data["kind"]
        content = checked_content(kind, call.data["content"])
        if hasattr(entity, "_zone_id"):
            if kind != "pattern":
                raise HomeAssistantError(
                    "A whole design must target the controller light"
                )
            await entity.coordinator.async_play_zone_pattern(
                entity._device_id, entity._zone_id, content
            )
        elif kind == "pattern":
            await entity.coordinator.async_play_pattern(entity._device_id, content)
        else:
            await entity.coordinator.async_play_design(entity._device_id, content)

    service.async_register_platform_entity_service(
        hass,
        DOMAIN,
        "play_content",
        entity_domain="light",
        schema={
            vol.Required("kind"): vol.In(["pattern", "design"]),
            vol.Required("content"): dict,
        },
        func=play,
    )
