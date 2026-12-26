"""The engine's operating-system parts, provided by a Durable Object instead."""

import base64
import json
import pickle
import time
from contextlib import contextmanager
from pathlib import Path

import js
from pyodide.ffi import create_once_callable, run_sync

from hedgefund import __version__
from hedgefund.config import Config
from hedgefund.engine import Engine
from hedgefund.market import USER_AGENT, FeedError, MarketFeed
from hedgefund.store import SCHEMA, Store

HTTP_TIMEOUT_MS = 10_000

# What the engine keeps only in memory. Cloudflare drops an idle object between polls, so these are
# saved too: without them every poll would download all candles and re-run the 7-day replay.
ENGINE_FIELDS = (
    "_candle_refresh", "_candle_errors", "_quotes", "_quote_errors", "_marked_at", "_restored", "_references",
    "_reference_errors", "_backtest", "_backtest_key", "_backtest_at", "_status", "_message", "_failures",
    "_last_update", "_last_good_update", "_next_update", "_status_key", "_save_error")
FEED_FIELDS = ("_ticker_failures", "_ohlc_failures", "_on_coinbase", "_candles_on_coinbase")
RUNTIME_FORMAT = f"1:{__version__}"  # raise the number when a class saved inside these fields changes

SNAPSHOT_DETAIL_SECONDS = 90 * 86_400  # older snapshots are thinned to one per hour: all are reloaded every poll


# ----- HTTP -----

async def _get_json(url: str):
    options = js.JSON.parse(json.dumps({"headers": {"User-Agent": USER_AGENT, "Accept": "application/json"}}))
    # Cancelled below: a timer left running would keep the Durable Object awake, and billed, until it fires.
    controller = js.AbortController.new()
    timer = js.setTimeout(controller.abort.bind(controller, js.Error.new("Timeout")), HTTP_TIMEOUT_MS)
    options.signal = controller.signal
    try:
        response = await js.fetch(url, options)
        text = await response.text()
    except Exception as exc:
        raise FeedError("timed out" if "Timeout" in str(exc) else "can't connect") from exc
    finally:
        js.clearTimeout(timer)
    if not response.ok:
        raise FeedError(f"HTTP {response.status}")
    try:
        return json.loads(text)
    except ValueError as exc:
        raise FeedError("unreadable response") from exc


def fetch_json(url: str):
    """The engine asks for prices synchronously; wait for the asynchronous fetch here."""
    return run_sync(_get_json(url))


# ----- storage -----

class Rows(list):
    def fetchone(self):
        return self[0] if self else None

    def fetchall(self):
        return self


class Connection:
    """The few sqlite3 calls the store uses, on Durable Object SQL.

    Values cross as JSON because it keeps NULL as None and floats exact in both directions.
    """

    def __init__(self, sql):
        self._sql = sql

    def execute(self, statement: str, params=()) -> Rows:
        arguments = js.JSON.parse(json.dumps([statement, *params]))
        cursor = js.Reflect.apply(self._sql.exec, self._sql, arguments)
        return Rows(tuple(row) for row in json.loads(js.JSON.stringify(cursor.raw().toArray())))

    def executemany(self, statement: str, rows) -> None:
        for row in rows:
            self.execute(statement, row)


class DurableStore(Store):
    def __init__(self, storage):
        self.path = Path("durable-object/fund.db")  # only ever named in messages
        self._storage = storage
        self._conn = Connection(storage.sql)
        self._conn.execute(SCHEMA)
        self._conn.execute("CREATE TABLE IF NOT EXISTS runtime (key TEXT PRIMARY KEY, value TEXT NOT NULL)")

    @contextmanager
    def _connect(self):
        yield self._conn

    def _atomically(self, work) -> None:
        """All of ``work`` or none of it, like the local store's single transaction."""
        failure = []

        def run():
            try:
                work()
            except Exception as exc:
                failure.append(exc)
                raise

        try:
            self._storage.transactionSync(create_once_callable(run))
        except Exception as exc:
            raise (failure[0] if failure else exc)

    def save(self, **fund) -> None:
        self._atomically(lambda: super(DurableStore, self).save(**fund))

    def wipe_fund(self) -> None:
        self._atomically(super().wipe_fund)

    def save_candles(self, symbol, candles) -> None:
        """Each fetch returns a week of candles; write only the new and corrected ones."""
        stored = {candle.t: candle for candle in self.load_candles(symbol, 2 * len(candles))}
        changed = [candle for candle in candles if stored.get(candle.t) != candle]
        self._atomically(lambda: super(DurableStore, self).save_candles(symbol, changed))

    def prune_candles(self, before_t) -> None:
        """Runs with each new replay, so also the moment to thin very old snapshots."""
        super().prune_candles(before_t)
        cutoff = time.time() - SNAPSHOT_DETAIL_SECONDS
        self._conn.execute(
            "DELETE FROM snapshots WHERE t < ? AND rowid NOT IN ("
            " SELECT MIN(rowid) FROM snapshots WHERE t < ? GROUP BY CAST(t / 3600 AS INTEGER))", (cutoff, cutoff))

    def load_runtime(self) -> dict | None:
        row = self._conn.execute("SELECT value FROM runtime WHERE key = ?", (RUNTIME_FORMAT,)).fetchone()
        if row is None:
            return None
        try:
            runtime = pickle.loads(base64.b64decode(row[0]))
            if set(runtime["engine"]) == set(ENGINE_FIELDS) and set(runtime["feed"]) == set(FEED_FIELDS):
                return runtime
            print("Saved runtime state is from another version; resuming from the saved fund alone")
        except Exception as exc:
            print(f"Saved runtime state ignored: {exc}")
        return None

    def save_runtime(self, runtime: dict) -> None:
        value = base64.b64encode(pickle.dumps(runtime)).decode()
        self._conn.execute("INSERT OR REPLACE INTO runtime (key, value) VALUES (?, ?)", (RUNTIME_FORMAT, value))


# ----- engine -----

class HostedEngine(Engine):
    """An engine that carries on after Cloudflare unloads it, without announcing a restart each time."""

    def __init__(self, config, feed, store):
        self._runtime = store.load_runtime()
        super().__init__(config, feed, store)
        if self._runtime:
            for name in ENGINE_FIELDS:
                setattr(self, name, self._runtime["engine"][name])
            for name in FEED_FIELDS:
                setattr(feed, name, self._runtime["feed"][name])

    def _load_or_create_fund(self) -> None:
        self._waking = self._runtime is not None
        try:
            super()._load_or_create_fund()
        finally:
            self._waking = False

    def _log(self, now, level, message) -> None:
        if not self._waking:
            super()._log(now, level, message)

    def _save(self, now, snapshot=None) -> None:
        if not self._waking:
            super()._save(now, snapshot)


def open_engine(storage) -> HostedEngine:
    return HostedEngine(Config(open_browser=False), MarketFeed(fetch_json=fetch_json), DurableStore(storage))


def save_runtime(storage, engine: HostedEngine) -> None:
    engine.store.save_runtime({
        "engine": {name: getattr(engine, name) for name in ENGINE_FIELDS},
        "feed": {name: getattr(engine.feed, name) for name in FEED_FIELDS},
    })
