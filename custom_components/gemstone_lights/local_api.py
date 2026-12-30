"""Local HTTP client for the Gemstone Hub2.

The controller exposes an unauthenticated HTTP API on port 80 once
"Allow Local Commands" is enabled in the Gemstone app. It is the same
interface the vendor's Control4 and Elan drivers use.

Using it avoids the round trip to Gemstone's cloud, so commands apply
immediately and keep working if the internet is down.
"""

from __future__ import annotations

import asyncio
import json
import logging
from time import monotonic
from typing import Any

import aiohttp

from .const import LOCAL_MAX_PAYLOAD, LOCAL_ORIGIN, LOCAL_TIMEOUT
from .state import matches_playback
from .studio_timings import elapsed, mark, measure
from .validation import validate_state

_LOGGER = logging.getLogger(__name__)

# Only one of these may be active at a time; the rest are sent as null.
_MODES = ("colorB", "pattern", "architectural", "impulse", "playlist")
_VERIFY_TIMEOUT = 2


class GemstoneLocalError(Exception):
    """Raised when the controller cannot be reached or refuses a request."""


class GemstoneLocalTimeout(GemstoneLocalError):
    """No usable LAN acknowledgement arrived before the deadline."""


class GemstoneLocalServerError(GemstoneLocalError):
    """The LAN server returned a 5xx error on a read."""


class GemstoneLocalApi:
    """Talks to a Hub2 directly over the LAN."""

    def __init__(self, session: aiohttp.ClientSession, host: str) -> None:
        """Initialise the client for one controller."""
        self._session = session
        self._host = host

    @property
    def host(self) -> str:
        """Return the controller's address."""
        return self._host

    async def _get(self, path: str, timeout: float | None = None) -> dict[str, Any]:
        url = f"http://{self._host}{path}"
        try:
            step = "state" if path.endswith("currently-playing") else "settings"
            start = monotonic()
            with measure(step) as event:
                async with (
                    asyncio.timeout(timeout),
                    self._session.get(
                        url,
                        headers={"Connection": "close"},
                        timeout=aiohttp.ClientTimeout(total=LOCAL_TIMEOUT),
                        trace_request_ctx=event,
                    ) as resp,
                ):
                    if event is not None:
                        event.update(status=resp.status, headers_ms=elapsed(start))
                    if 500 <= resp.status < 600:
                        raise GemstoneLocalServerError(
                            f"GET {path} returned {resp.status}"
                        )
                    if resp.status >= 400:
                        raise GemstoneLocalError(f"GET {path} returned {resp.status}")
                    raw = await resp.read()
                    if event is not None:
                        event["bytes"] = len(raw)
                    body = json.loads(raw)
                if not isinstance(body, dict):
                    raise GemstoneLocalError(f"GET {path} returned an invalid object")
                return body
        except TimeoutError as err:
            raise GemstoneLocalTimeout(f"Timeout on GET {path}") from err
        except (aiohttp.ClientError, ValueError) as err:
            raise GemstoneLocalError(f"GET {path} failed: {err}") from err

    async def async_get_state(self, *, timeout: float | None = None) -> dict[str, Any]:
        """Return the controller's ``currentlyPlaying`` object."""
        body = await self._get("/device-state/currently-playing", timeout)
        try:
            return validate_state(body["state"]["reported"]["currentlyPlaying"])
        except (KeyError, TypeError, ValueError) as err:
            raise GemstoneLocalError(
                "Controller returned invalid playing state"
            ) from err

    async def async_get_settings(
        self, *, timeout: float | None = None
    ) -> dict[str, Any]:
        """Return hub settings (firmware, pixel counts, outputs, ...)."""
        body = await self._get("/device-state/hub-settings", timeout)
        try:
            settings = body["state"]["reported"]["hubSettings"]
            if not isinstance(settings, dict):
                raise ValueError("Invalid settings")
            return settings
        except (KeyError, TypeError, ValueError) as err:
            raise GemstoneLocalError("Controller returned invalid settings") from err

    @staticmethod
    def encode_play(
        currently_playing: dict[str, Any], *, null_modes: bool = True
    ) -> str:
        """Preflight the exact LAN payload before changing any controller."""
        payload = {**currently_playing}
        if null_modes:
            for mode in _MODES:
                payload.setdefault(mode, None)
        body = {
            "state": {"desired": {"currentlyPlaying": payload, "origin": LOCAL_ORIGIN}}
        }
        encoded = json.dumps(body, separators=(",", ":"))
        if len(encoded.encode()) > LOCAL_MAX_PAYLOAD:
            raise GemstoneLocalError("Payload exceeds the controller's 15 KiB limit")
        return encoded

    async def async_play(
        self,
        currently_playing: dict[str, Any],
        *,
        null_modes: bool = True,
        ack_timeout: float | None = None,
    ) -> dict[str, Any] | None:
        """Send a ``currentlyPlaying`` object to the controller.

        With ``null_modes`` the unused modes are explicitly nulled, matching
        the vendor drivers, since the controller shows one mode at a time.
        Power changes pass ``null_modes=False`` so the hub keeps showing
        whatever it had. Return the matching readback if the acknowledgement
        timed out, so callers can avoid verifying that same frame twice.
        """
        encoded = self.encode_play(currently_playing, null_modes=null_modes)

        url = f"http://{self._host}/device-control/play"
        try:
            start = monotonic()
            with measure(
                "play" if null_modes else "power", bytes=len(encoded.encode())
            ) as event:
                async with asyncio.timeout(ack_timeout):
                    await self._post(url, encoded, event, start)
        except TimeoutError as err:
            mark("ack_timeout")
            try:
                async with asyncio.timeout(_VERIFY_TIMEOUT):
                    observed = await self.async_get_state()
            except GemstoneLocalError, TimeoutError:
                reason = "playback unavailable"
            else:
                if matches_playback(observed, currently_playing):
                    mark("ack_timeout_matched")
                    _LOGGER.info("LAN command timed out but playback was verified")
                    return observed
                reason = "playback did not match"
            raise GemstoneLocalTimeout(f"Timeout sending command ({reason})") from err
        except aiohttp.ClientError as err:
            raise GemstoneLocalError(f"Error sending command: {err}") from err
        return None

    async def _post(self, url, encoded, event, start):
        async with self._session.post(
            url,
            trace_request_ctx=event,
            data=encoded,
            headers={"Content-Type": "application/json", "Connection": "close"},
            timeout=aiohttp.ClientTimeout(total=LOCAL_TIMEOUT),
        ) as resp:
            if event is not None:
                event.update(status=resp.status, headers_ms=elapsed(start))
            if resp.status >= 400:
                try:
                    text = await resp.text()
                except TimeoutError:
                    text = "response body unavailable"
                raise GemstoneLocalError(
                    f"POST /device-control/play returned {resp.status}: {text[:160]}"
                )
            # The controller may reply with an empty or non-JSON body.
            await resp.read()

    async def async_set_power(self, on: bool) -> None:
        """Turn the lights on or off, keeping the current content."""
        await self.async_play({"onState": on}, null_modes=False)

    async def async_available(self) -> bool:
        """Return True when the controller answers locally."""
        try:
            await self.async_get_settings()
        except GemstoneLocalError:
            return False
        return True
