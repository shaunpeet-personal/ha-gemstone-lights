"""Bounded admin playback measurements. Never retain requests or response bodies."""

import asyncio
from collections import Counter, deque
from contextlib import asynccontextmanager, contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from time import monotonic

from aiohttp import TraceConfig

_current = ContextVar("studio_operation", default=None)
_lane = ContextVar("studio_controller", default=None)
_poll = ContextVar("studio_poll", default=None)


def elapsed(start):
    return round((monotonic() - start) * 1000)


class PollHistory:
    """Metadata for coordinator LAN reads, separate from interactive timings."""

    def __init__(self):
        self.recent = deque(maxlen=64)
        self.counts = Counter()
        self.recovery = deque(maxlen=128)

    def snapshot(self):
        return {
            "counts": dict(self.counts),
            "recent": list(self.recent),
            "recovery": list(self.recovery),
        }

    @contextmanager
    def record(self, step):
        start = monotonic()
        event = {
            "step": step,
            "started": datetime.now(UTC).isoformat(timespec="milliseconds"),
        }
        token = _poll.set(event)
        try:
            yield event
        except BaseException as err:
            if not event.get("finished_for_studio"):
                event.setdefault("error", type(err).__name__)
                cause = err.__cause__ or err
                if isinstance(cause, OSError) and cause.errno is not None:
                    event["errno"] = cause.errno
            raise
        finally:
            _poll.reset(token)
            event["ms"] = elapsed(start)
            status = event.get("status", 0)
            if status >= 500:
                result = "http_5xx"
            elif status >= 400:
                result = "http_4xx"
            elif event.get("yielded"):
                result = "interrupted"
            elif event.get("error") in ("GemstoneLocalTimeout", "TimeoutError"):
                result = "timeout"
            elif event.get("error"):
                result = "failed"
            else:
                result = "ok"
            event["result"] = result
            self.counts[step] += 1
            self.counts[result] += 1
            self.recent.appendleft(event)


class PlaybackTimings:
    """Keep recent operations in HA memory, including the one currently in flight."""

    def __init__(self):
        self.history = deque(maxlen=50)
        self.aliases = {}

    def label(self, device):
        return self.aliases.setdefault(device, f"C{len(self.aliases) + 1}")

    def progress(self, request_id):
        """Expose only the phase of an in-flight panel request."""
        if request_id is None:
            return None
        for row in self.history:
            if row.get("request") != request_id or "total_ms" in row:
                continue
            expected = 0
            accepted = set()
            for event in row["events"]:
                if event["step"] == "compensate":
                    return "recovering"
                if event["step"] in ("preflight", "restore"):
                    expected = event["targets"]
                    accepted.clear()
                elif (
                    event["step"] in ("accepted", "confirmed") and "controller" in event
                ):
                    accepted.add(event["controller"])
            if expected and len(accepted) == expected:
                return "verifying"
            return "sending"
        return None

    @asynccontextmanager
    async def operation(self, lock, action, request_id=None):
        if action in ("status", "load", "extend", "check_zones", "delete"):
            async with lock:
                yield
            return
        start = monotonic()
        row = {
            "action": action,
            "started": datetime.now(UTC).isoformat(timespec="milliseconds"),
            "events": [],
            "outcome": "pending",
            "loop_lag_ms": 0,
        }
        if request_id is not None:
            row["request"] = request_id
        self.history.appendleft(row)
        token = _current.set((self, start, row))
        loop = asyncio.get_running_loop()

        def sample(expected):
            nonlocal handle
            row["loop_lag_ms"] = max(row["loop_lag_ms"], elapsed(expected))
            handle = loop.call_later(0.2, sample, monotonic() + 0.2)

        handle = loop.call_later(0.2, sample, start + 0.2)
        try:
            async with lock:
                row["queue_ms"] = elapsed(start)
                yield
            if row["outcome"] == "pending":
                row["outcome"] = "ok"
        except BaseException as err:
            row["outcome"] = type(err).__name__
            raise
        finally:
            handle.cancel()
            row["total_ms"] = elapsed(start)
            _current.reset(token)


def outcome(value):
    if (active := _current.get()) and "total_ms" not in active[2]:
        active[2]["outcome"] = value


@contextmanager
def controller(device):
    token = _lane.set(device)
    try:
        yield
    finally:
        _lane.reset(token)


def mark(step, **fields):
    """Use only fixed phase labels, numbers and result codes."""
    active = _current.get()
    if not active or "total_ms" in active[2]:
        return None
    timings, start, row = active
    if len(row["events"]) >= 192:
        row["truncated"] = True
        return None
    event = {"step": step, "at_ms": elapsed(start), **fields}
    if device := _lane.get():
        event["controller"] = timings.label(device)
    row["events"].append(event)
    return event


@contextmanager
def measure(step, **fields):
    start = monotonic()
    event = _poll.get()
    if event is None or (
        event["step"] != step
        and not (event["step"] == "preview_probe" and step == "state")
    ):
        event = mark(step, **fields)
    try:
        yield event
    except BaseException as err:
        if event is not None:
            event["error"] = type(err).__name__
        raise
    finally:
        if event is not None:
            event["ms"] = elapsed(start)


def http_trace():
    """Use aiohttp's public hooks on the integration's LAN session only."""
    config = TraceConfig()

    async def connecting(_session, ctx, _params):
        if ctx.trace_request_ctx:
            ctx.connected_at = monotonic()
            ctx.trace_request_ctx["connecting"] = True

    async def connected(_session, ctx, _params):
        if ctx.trace_request_ctx:
            ctx.trace_request_ctx.pop("connecting", None)
            ctx.trace_request_ctx["connect_ms"] = elapsed(ctx.connected_at)

    async def sent(_session, ctx, _params):
        if ctx.trace_request_ctx and _poll.get() is None and (active := _current.get()):
            ctx.trace_request_ctx["sent_ms"] = elapsed(active[1])

    config.on_connection_create_start.append(connecting)
    config.on_connection_create_end.append(connected)
    config.on_request_chunk_sent.append(sent)
    config.on_request_headers_sent.append(sent)
    return config
