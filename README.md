# SECOND — Live Stock Tracker

A lightweight stock tracker website that refreshes quotes **every second**.

## Features

- Live board of major tickers with price, day change, and % move
- Sparkline history on every row
- Hero pulse chart for the focused symbol
- Filter by ticker or company name
- Sort by symbol, % change, or price
- Pause / resume the 1-second tick loop

Quotes use a realistic random-walk model so the board stays live without API keys. Demo data only — not investment advice.

## Run locally

```bash
npm start
```

Then open [http://localhost:4173](http://localhost:4173).

Or open `index.html` directly in a browser.
