"""One Studio switch for the shared library, independent of controller count."""

from homeassistant.components.switch import SwitchEntity
from homeassistant.core import callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .studio_library import targets
from .studio_player import PLAYER, STUDIO_CHANGED


async def async_setup_entry(hass, entry, async_add_entities):
    """Transfer the switch to another loaded account if its platform unloads."""
    platforms = hass.data[PLAYER].switch_platforms
    platforms[entry.entry_id] = async_add_entities
    if len(platforms) == 1:
        async_add_entities([RooflineSwitch()])

    @callback
    def release():
        owner = next(iter(platforms)) == entry.entry_id
        platforms.pop(entry.entry_id)
        if owner and platforms:
            next(iter(platforms.values()))([RooflineSwitch()])

    entry.async_on_unload(release)


class RooflineSwitch(SwitchEntity):
    """Reflect Studio lighting only. Previews retain their own controls."""

    _attr_unique_id = "roofline_studio"
    _attr_name = "Roofline Studio"
    _attr_icon = "mdi:string-lights"
    _attr_should_poll = False

    async def async_added_to_hass(self):
        self.async_on_remove(
            async_dispatcher_connect(
                self.hass, STUDIO_CHANGED, self.async_write_ha_state
            )
        )

    @property
    def is_on(self):
        session = self.hass.data[PLAYER].session
        return bool(session and session["kind"] in ("show", "schedule"))

    @property
    def extra_state_attributes(self):
        player = self.hass.data[PLAYER]
        selection = player.selection()
        playback = player.playback()
        return {
            "playback": playback.pop("state"),
            **playback,
            "current_schedule_id": selection["current"],
            "default_schedule_id": selection["default"],
            "selected_schedule_id": selection["current"] or selection["default"],
            "schedule_conflict": len(selection["candidates"]) > 1,
        }

    async def async_turn_on(self, **kwargs):
        player = self.hass.data[PLAYER]
        async with player.timings.operation(player.lock, "switch_on"):
            await player.turn_on(targets(self.hass))

    async def async_turn_off(self, **kwargs):
        player = self.hass.data[PLAYER]
        async with player.timings.operation(player.lock, "switch_off"):
            await player.turn_off(targets(self.hass))
