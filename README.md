# SECOND — Live Stock Tracker

A stock tracker that **pulses every second**, powered by **Alpha Vantage** quotes.

## Features

- Live board with price, day change, % move, and sparklines
- Hero pulse chart for the focused symbol
- Alpha Vantage `GLOBAL_QUOTE` sync through a local proxy (API key stays server-side)
- One-second UI pulse between API syncs
- Filter, sort, pause/resume, and manual **Sync quotes**

## Setup

1. Copy the env file and add your [Alpha Vantage](https://www.alphavantage.co/support/#api-key) key:

```bash
cp .env.example .env
```

2. Start the server:

```bash
npm start
```

Open [http://localhost:4173](http://localhost:4173).

## How data works

- Free Alpha Vantage keys are limited (~**25 requests/day**, ~1 request/second).
- The server caches quotes under `data/quotes-cache.json` and only auto-fetches **missing** symbols.
- Use **Sync quotes** for a full refresh (uses one request per symbol).
- Between syncs, the board keeps a smooth 1-second pulse anchored to the last real quote.

Not investment advice.
