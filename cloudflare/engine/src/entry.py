"""Runs the paper fund on Cloudflare: one Durable Object holds the engine and its SQLite data.

The web Worker calls ``/tick`` once a minute. The engine, strategies and accounting are the ones in
``hedgefund/``; this file only swaps the parts that need an operating system (HTTP, the database file).
"""

import json
import sys
import types

# hedgefund.store locks a data folder with fcntl; a Durable Object is already single-instance.
sys.modules.setdefault("fcntl", types.ModuleType("fcntl"))

from workers import DurableObject, Response, WorkerEntrypoint  # noqa: E402

from hedgefund.server import to_json, trades_to_csv  # noqa: E402
from hosted import open_engine, save_runtime  # noqa: E402


class Fund(DurableObject):
    def __init__(self, ctx, env):
        super().__init__(ctx, env)
        self.storage = ctx.storage
        self.engine = None
        self.busy = False

    async def fetch(self, request):
        if not request.url.endswith("/tick"):
            return Response("Not found", status=404)
        if self.busy:  # the previous poll is still waiting on a slow feed
            return Response("busy", status=409)
        self.busy = True
        try:
            if self.engine is None:
                self.engine = open_engine(self.storage)
            state = self.engine.tick()
            if self.engine.save_error:  # never publish a poll that would be forgotten on the next one
                raise RuntimeError(f"Could not save the fund: {self.engine.save_error}")
            save_runtime(self.storage, self.engine)
            body = {"state": to_json(state).decode(), "csv": trades_to_csv(self.engine.all_trades()).decode()}
            return Response(json.dumps(body), headers={"Content-Type": "application/json"})
        except BaseException:
            self.engine = None  # rebuild from the saved fund next time rather than trust half a tick
            raise
        finally:
            self.busy = False


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        return Response("Not found", status=404)
