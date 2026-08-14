#!/usr/bin/env python3
"""SECOND — static site + Alpha Vantage quote proxy with caching."""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
CACHE_PATH = DATA_DIR / "quotes-cache.json"
ENV_PATH = ROOT / ".env"

SYMBOLS = [
    {"symbol": "AAPL", "name": "Apple", "volatility": 0.0018},
    {"symbol": "MSFT", "name": "Microsoft", "volatility": 0.0016},
    {"symbol": "NVDA", "name": "NVIDIA", "volatility": 0.0032},
    {"symbol": "GOOGL", "name": "Alphabet", "volatility": 0.0019},
    {"symbol": "AMZN", "name": "Amazon", "volatility": 0.0021},
    {"symbol": "META", "name": "Meta", "volatility": 0.0024},
    {"symbol": "TSLA", "name": "Tesla", "volatility": 0.0038},
    {"symbol": "JPM", "name": "JPMorgan", "volatility": 0.0015},
]

# Free tier: ~25 requests/day and ~1 request/second burst guidance.
DAILY_BUDGET = 25
MIN_REQUEST_GAP_SEC = 1.2
DEFAULT_CACHE_TTL_SEC = 15 * 60


def load_env() -> None:
    if not ENV_PATH.exists():
        return
    for raw in ENV_PATH.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def empty_cache() -> dict:
    return {
        "quotes": {},
        "meta": {
            "source": "Alpha Vantage",
            "requestsToday": 0,
            "requestDate": str(date.today()),
            "dailyBudget": DAILY_BUDGET,
            "lastSyncAt": None,
            "syncing": False,
            "lastError": None,
            "message": "No quotes synced yet.",
        },
    }


class QuoteStore:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.sync_lock = threading.Lock()
        self._last_request_at = 0.0
        DATA_DIR.mkdir(exist_ok=True)
        self.cache = self._load()

    def _load(self) -> dict:
        if CACHE_PATH.exists():
            try:
                data = json.loads(CACHE_PATH.read_text())
                self._roll_request_day(data)
                return data
            except (json.JSONDecodeError, OSError):
                pass
        return empty_cache()

    def _roll_request_day(self, data: dict) -> None:
        today = str(date.today())
        meta = data.setdefault("meta", {})
        if meta.get("requestDate") != today:
            meta["requestDate"] = today
            meta["requestsToday"] = 0

    def _save(self) -> None:
        DATA_DIR.mkdir(exist_ok=True)
        tmp = CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.cache, indent=2))
        tmp.replace(CACHE_PATH)

    def snapshot(self) -> dict:
        with self.lock:
            self._roll_request_day(self.cache)
            payload = {
                "symbols": SYMBOLS,
                "quotes": self.cache.get("quotes", {}),
                "meta": dict(self.cache.get("meta", {})),
            }
            payload["meta"]["remainingToday"] = max(
                0,
                DAILY_BUDGET - int(payload["meta"].get("requestsToday", 0)),
            )
            return payload

    def ensure_fresh(self, force: bool = False) -> dict:
        snap = self.snapshot()
        quotes = snap["quotes"]
        missing = [item["symbol"] for item in SYMBOLS if item["symbol"] not in quotes]
        # Auto-fill only missing symbols to conserve the free-tier daily budget.
        # Full refreshes require an explicit force sync.
        if force or missing:
            self.start_sync(force=force)
        elif quotes:
            with self.lock:
                age_note = "Cached Alpha Vantage quotes."
                last_sync = self.cache["meta"].get("lastSyncAt")
                if last_sync:
                    try:
                        synced = datetime.fromisoformat(last_sync)
                        if synced.tzinfo is None:
                            synced = synced.replace(tzinfo=timezone.utc)
                        age = (datetime.now(timezone.utc) - synced).total_seconds()
                        if age > DEFAULT_CACHE_TTL_SEC:
                            age_note = (
                                "Cache older than 15m — tap Sync for a fresh pull."
                            )
                    except ValueError:
                        pass
                if not self.cache["meta"].get("syncing"):
                    self.cache["meta"]["message"] = age_note
        return self.snapshot()

    def start_sync(self, force: bool = False) -> bool:
        if not self.sync_lock.acquire(blocking=False):
            return False
        thread = threading.Thread(
            target=self._sync_worker,
            kwargs={"force": force},
            daemon=True,
        )
        thread.start()
        return True

    def _sync_worker(self, force: bool = False) -> None:
        try:
            api_key = os.environ.get("ALPHA_VANTAGE_API_KEY", "").strip()
            if not api_key or api_key == "your_api_key_here":
                with self.lock:
                    self.cache["meta"]["lastError"] = (
                        "Missing ALPHA_VANTAGE_API_KEY. Copy .env.example to .env."
                    )
                    self.cache["meta"]["message"] = "API key not configured."
                    self.cache["meta"]["syncing"] = False
                    self._save()
                return

            with self.lock:
                self._roll_request_day(self.cache)
                self.cache["meta"]["syncing"] = True
                self.cache["meta"]["lastError"] = None
                self.cache["meta"]["message"] = "Syncing with Alpha Vantage…"
                self._save()

            for item in SYMBOLS:
                symbol = item["symbol"]
                with self.lock:
                    self._roll_request_day(self.cache)
                    remaining = DAILY_BUDGET - int(
                        self.cache["meta"].get("requestsToday", 0)
                    )
                    already = symbol in self.cache.get("quotes", {})
                if remaining <= 0:
                    with self.lock:
                        self.cache["meta"]["lastError"] = (
                            "Daily Alpha Vantage free-tier budget reached (25/day)."
                        )
                        self.cache["meta"]["message"] = "Using cached quotes."
                        self._save()
                    break
                if already and not force:
                    # Refresh only when forced or missing; conserve quota.
                    continue

                quote = self._fetch_quote(symbol, api_key)
                if quote is None:
                    continue
                with self.lock:
                    self.cache.setdefault("quotes", {})[symbol] = quote
                    self.cache["meta"]["lastSyncAt"] = utc_now_iso()
                    self.cache["meta"]["message"] = f"Synced {symbol}."
                    self._save()

            with self.lock:
                count = len(self.cache.get("quotes", {}))
                self.cache["meta"]["syncing"] = False
                if count:
                    self.cache["meta"]["message"] = (
                        f"Alpha Vantage ready · {count}/{len(SYMBOLS)} symbols cached."
                    )
                self._save()
        finally:
            self.sync_lock.release()

    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_request_at
        if elapsed < MIN_REQUEST_GAP_SEC:
            time.sleep(MIN_REQUEST_GAP_SEC - elapsed)

    def _fetch_quote(self, symbol: str, api_key: str) -> dict | None:
        self._throttle()
        params = urllib.parse.urlencode(
            {
                "function": "GLOBAL_QUOTE",
                "symbol": symbol,
                "apikey": api_key,
            }
        )
        url = f"https://www.alphavantage.co/query?{params}"
        try:
            with urllib.request.urlopen(url, timeout=20) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            with self.lock:
                self.cache["meta"]["lastError"] = f"Request failed for {symbol}: {exc}"
                self._save()
            return None
        finally:
            self._last_request_at = time.monotonic()
            with self.lock:
                self._roll_request_day(self.cache)
                self.cache["meta"]["requestsToday"] = (
                    int(self.cache["meta"].get("requestsToday", 0)) + 1
                )
                self._save()

        if "Note" in payload or "Information" in payload:
            note = payload.get("Note") or payload.get("Information")
            with self.lock:
                self.cache["meta"]["lastError"] = note
                self.cache["meta"]["message"] = "Rate limited — try again shortly."
                self._save()
            time.sleep(15)
            return None

        raw = payload.get("Global Quote") or {}
        if not raw or "05. price" not in raw:
            with self.lock:
                self.cache["meta"]["lastError"] = f"No quote data for {symbol}."
                self._save()
            return None

        price = float(raw["05. price"])
        previous_close = float(raw.get("08. previous close") or price)
        change = float(raw.get("09. change") or (price - previous_close))
        change_percent = str(raw.get("10. change percent") or "0%").replace("%", "")
        try:
            change_percent_f = float(change_percent)
        except ValueError:
            change_percent_f = (change / previous_close * 100) if previous_close else 0.0

        return {
            "symbol": symbol,
            "price": price,
            "open": float(raw.get("02. open") or previous_close),
            "previousClose": previous_close,
            "change": change,
            "changePercent": change_percent_f,
            "volume": int(float(raw.get("06. volume") or 0)),
            "tradingDay": raw.get("07. latest trading day"),
            "updatedAt": utc_now_iso(),
            "source": "Alpha Vantage",
        }


load_env()
STORE = QuoteStore()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format: str, *args) -> None:  # noqa: A003
        sys_stderr = __import__("sys").stderr
        sys_stderr.write("%s - %s\n" % (self.address_string(), format % args))

    def _send_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/quotes":
            query = urllib.parse.parse_qs(parsed.query)
            force = query.get("force", ["0"])[0] in {"1", "true", "yes"}
            payload = STORE.ensure_fresh(force=force)
            self._send_json(payload)
            return
        if parsed.path == "/api/health":
            self._send_json({"ok": True, "service": "SECOND"})
            return
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/sync":
            started = STORE.start_sync(force=True)
            self._send_json(
                {
                    "started": started,
                    "meta": STORE.snapshot()["meta"],
                }
            )
            return
        self.send_error(404, "Not found")


def main() -> None:
    port = int(os.environ.get("PORT", "4173"))
    # Kick a non-force sync so missing symbols fill without burning quota on every restart.
    STORE.ensure_fresh(force=False)
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"SECOND running at http://localhost:{port}", flush=True)
    print("Alpha Vantage proxy: GET /api/quotes  ·  POST /api/sync", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
