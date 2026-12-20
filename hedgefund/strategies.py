"""Trading strategies. Add your own by subclassing Strategy and listing it in STRATEGIES.

A strategy only ever sees CLOSED candles (oldest first) and answers one question per candle:
buy, sell or wait. Long or flat only: "sell" closes the whole position.

``in_position`` is falsy when flat. When holding, it is the open Position (truthy), so built-in
strategies can read ``in_position.avg_entry`` and ``in_position.high_since_entry`` for stops.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .market import Candle


@dataclass(frozen=True)
class Signal:
    action: str  # "buy" or "sell"
    reason: str  # plain English, shown in the trade blotter

    def __post_init__(self):
        if self.action not in ("buy", "sell"):
            raise ValueError(f"Signal action must be 'buy' or 'sell', got {self.action!r}")


# ----- indicator math -----

def ema_series(values: list[float], period: int) -> list[float | None]:
    """Exponential moving average, seeded with the simple average of the first ``period`` values."""
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    alpha = 2 / (period + 1)
    current = sum(values[:period]) / period
    out[period - 1] = current
    for index in range(period, len(values)):
        current += alpha * (values[index] - current)
        out[index] = current
    return out


def sma(values: list[float], period: int) -> float | None:
    """Simple average of the last ``period`` values."""
    if period <= 0 or len(values) < period:
        return None
    return sum(values[-period:]) / period


def zscore(values: list[float], period: int) -> float | None:
    """How many standard deviations the last value sits from its ``period`` average (None if flat)."""
    if period <= 1 or len(values) < period:
        return None
    window = values[-period:]
    mean = sum(window) / period
    deviation = math.sqrt(sum((value - mean) ** 2 for value in window) / period)  # population stdev
    if deviation <= 1e-12 * abs(mean):
        return None
    return (window[-1] - mean) / deviation


def atr(candles: list[Candle], period: int) -> float | None:
    """Average true range: the simple mean of the last ``period`` true ranges."""
    if period <= 0 or len(candles) < period + 1:
        return None
    ranges = []
    for previous, candle in zip(candles[-period - 1:-1], candles[-period:]):
        ranges.append(max(candle.h - candle.l, abs(candle.h - previous.c), abs(candle.l - previous.c)))
    return sum(ranges) / period


def format_price(price: float) -> str:
    """47,210 / 57.93 / 0.4321: enough digits to read, no more."""
    if abs(price) >= 1000:
        return f"{price:,.0f}"
    if abs(price) >= 1:
        return f"{price:,.2f}"
    return f"{price:.4f}"


# ----- strategies -----

class Strategy:
    """Base class. Subclasses set the class attributes and implement ``signal``."""

    id = "strategy"
    name = "Strategy"
    description = ""
    warmup = 1  # closed candles needed before the first signal
    params: dict = {}

    def __init__(self, **overrides):
        unknown = set(overrides) - set(type(self).params)
        if unknown:
            raise ValueError(f"unknown params for {self.id}: {sorted(unknown)}")
        self.params = {**type(self).params, **overrides}

    def signal(self, candles: list[Candle], in_position) -> Signal | None:
        raise NotImplementedError

    def indicators(self, candles: list[Candle]) -> dict:
        """Current indicator values for the dashboard (None while warming up)."""
        return {}


class TrendFollowing(Strategy):
    id = "trend"
    name = "Trend Following"
    description = "Buys when the short-term average climbs above the long-term average, sells when it drops back."
    params = {"fast": 20, "slow": 50, "atr_period": 14, "atr_stop": 3.0}

    @property
    def warmup(self) -> int:
        return self.params["slow"] + 1  # one extra candle to see the cross

    def _averages(self, candles):
        closes = [candle.c for candle in candles]
        return ema_series(closes, self.params["fast"]), ema_series(closes, self.params["slow"])

    def signal(self, candles, in_position):
        if len(candles) < self.warmup:
            return None
        fast, slow = self._averages(candles)
        before, now = fast[-2] - slow[-2], fast[-1] - slow[-1]
        f, s = self.params["fast"], self.params["slow"]
        levels = f"{format_price(fast[-1])} vs {format_price(slow[-1])}"
        if not in_position:
            if before <= 0 < now:
                return Signal("buy", f"EMA {f} crossed above EMA {s} ({levels})")
            return None
        if before >= 0 > now:
            return Signal("sell", f"EMA {f} crossed below EMA {s} ({levels})")
        return self._trailing_stop(candles, in_position)

    def _trailing_stop(self, candles, position):
        multiple = self.params["atr_stop"]
        high = getattr(position, "high_since_entry", None)
        if not multiple or not high:
            return None
        average_range = atr(candles, self.params["atr_period"])
        close = candles[-1].c
        if average_range and close < high - multiple * average_range:
            return Signal("sell", f"trailing stop: {format_price(close)} is more than {multiple:g}x ATR "
                                  f"below the highest close since entry ({format_price(high)})")
        return None

    def indicators(self, candles):
        fast, slow = self._averages(candles)
        return {"ema_fast": fast[-1] if fast else None, "ema_slow": slow[-1] if slow else None}


class MeanReversion(Strategy):
    id = "meanrev"
    name = "Mean Reversion"
    description = "Buys when a price falls unusually far below its recent average, sells when it snaps back."
    params = {"window": 20, "entry_z": -2.0, "exit_z": 0.0, "stop_pct": 4.0}

    @property
    def warmup(self) -> int:
        return self.params["window"]

    def signal(self, candles, in_position):
        if len(candles) < self.warmup:
            return None
        window, entry_z = self.params["window"], self.params["entry_z"]
        close = candles[-1].c
        z = zscore([candle.c for candle in candles], window)
        if not in_position:
            if z is not None and z < entry_z:
                return Signal("buy", f"z-score {z:.2f} below {entry_z:g} "
                                     f"(price stretched under its {window}-bar average)")
            return None
        entry = getattr(in_position, "avg_entry", None)
        stop_pct = self.params["stop_pct"]
        if entry and stop_pct and close <= entry * (1 - stop_pct / 100):
            drop = (close / entry - 1) * 100
            return Signal("sell", f"stop-loss: {format_price(close)} is {drop:.1f}% from entry {format_price(entry)}")
        if z is None:
            return None
        if z > abs(entry_z):
            return Signal("sell", f"z-score {z:.2f} above +{abs(entry_z):g} (overshot its average)")
        if z >= self.params["exit_z"]:
            return Signal("sell", f"z-score back to {z:.2f} (reverted to mean)")
        return None

    def indicators(self, candles):
        return {"zscore": zscore([candle.c for candle in candles], self.params["window"])}


STRATEGIES: list[Strategy] = [TrendFollowing(), MeanReversion()]
