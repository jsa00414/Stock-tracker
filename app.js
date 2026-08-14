const FALLBACK = [
  { symbol: "AAPL", name: "Apple", price: 305.93, volatility: 0.0018 },
  { symbol: "MSFT", name: "Microsoft", price: 428.17, volatility: 0.0016 },
  { symbol: "NVDA", name: "NVIDIA", price: 118.64, volatility: 0.0032 },
  { symbol: "GOOGL", name: "Alphabet", price: 176.48, volatility: 0.0019 },
  { symbol: "AMZN", name: "Amazon", price: 194.05, volatility: 0.0021 },
  { symbol: "META", name: "Meta", price: 512.73, volatility: 0.0024 },
  { symbol: "TSLA", name: "Tesla", price: 248.91, volatility: 0.0038 },
  { symbol: "JPM", name: "JPMorgan", price: 212.44, volatility: 0.0015 },
];

const state = {
  rows: FALLBACK.map((stock) => createRow(stock)),
  filter: "",
  sort: "symbol",
  focused: null,
  running: true,
  timer: null,
  pollTimer: null,
  meta: {
    source: "Alpha Vantage",
    message: "Connecting…",
    remainingToday: null,
    lastSyncAt: null,
    syncing: false,
    lastError: null,
  },
};

const boardBody = document.getElementById("boardBody");
const lastTick = document.getElementById("lastTick");
const stockCount = document.getElementById("stockCount");
const marketBias = document.getElementById("marketBias");
const filterInput = document.getElementById("filterInput");
const pauseBtn = document.getElementById("pauseBtn");
const syncBtn = document.getElementById("syncBtn");
const liveStatus = document.getElementById("liveStatus");
const syncStatus = document.getElementById("syncStatus");
const sortButtons = [...document.querySelectorAll("[data-sort]")];
const canvas = document.getElementById("pulseCanvas");
const ctx = canvas.getContext("2d");

function createRow(stock, quote = null) {
  const price = quote?.price ?? stock.price;
  const previousClose = quote?.previousClose ?? stock.price;
  return {
    symbol: stock.symbol,
    name: stock.name,
    volatility: stock.volatility ?? 0.002,
    price,
    open: previousClose,
    previousClose,
    anchor: price,
    history: seedHistory(price, stock.volatility ?? 0.002),
    direction: 0,
    fromApi: Boolean(quote),
    tradingDay: quote?.tradingDay ?? null,
  };
}

function seedHistory(price, volatility) {
  const points = [price];
  let current = price;
  for (let i = 0; i < 40; i += 1) {
    current = nextPrice(current, volatility * 0.35, price);
    points.push(current);
  }
  return points;
}

function nextPrice(price, volatility, anchor = null) {
  const shock = (Math.random() - 0.5) * 2;
  const drift = (Math.random() - 0.5) * volatility * 0.25;
  let next = Math.max(0.01, price + price * (shock * volatility + drift));
  if (anchor != null) {
    next = next * 0.72 + anchor * 0.28;
  }
  return next;
}

function formatPrice(value) {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatSigned(value, digits = 2) {
  const abs = Math.abs(value).toFixed(digits);
  return `${value >= 0 ? "+" : "-"}${abs}`;
}

function formatTime(date) {
  return date.toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatSyncTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return formatTime(date);
}

function visibleRows() {
  const query = state.filter.trim().toLowerCase();
  let rows = state.rows.filter((row) => {
    if (!query) return true;
    return (
      row.symbol.toLowerCase().includes(query) ||
      row.name.toLowerCase().includes(query)
    );
  });

  rows = [...rows].sort((a, b) => {
    if (state.sort === "price") return b.price - a.price;
    if (state.sort === "change") {
      const aPct = ((a.price - a.open) / a.open) * 100;
      const bPct = ((b.price - b.open) / b.open) * 100;
      return bPct - aPct;
    }
    return a.symbol.localeCompare(b.symbol);
  });

  return rows;
}

function sparkPath(history, width, height) {
  if (history.length < 2) return "";
  const min = Math.min(...history);
  const max = Math.max(...history);
  const span = max - min || 1;
  return history
    .map((value, index) => {
      const x = (index / (history.length - 1)) * width;
      const y = height - ((value - min) / span) * (height - 4) - 2;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function updateStatusUi() {
  const { meta, running } = state;
  const remaining =
    meta.remainingToday == null ? "—" : String(meta.remainingToday);

  if (!running) {
    liveStatus.classList.add("is-paused");
    liveStatus.innerHTML = `<span class="live-dot" aria-hidden="true"></span>PAUSED`;
  } else {
    liveStatus.classList.remove("is-paused");
    liveStatus.innerHTML = `<span class="live-dot" aria-hidden="true"></span>LIVE · 1s · AV`;
  }

  const syncLabel = meta.syncing
    ? "Syncing Alpha Vantage…"
    : `AV sync ${formatSyncTime(meta.lastSyncAt)} · ${remaining} left today`;
  syncStatus.textContent = meta.lastError
    ? `${syncLabel} · ${meta.lastError}`
    : `${syncLabel}${meta.message ? ` · ${meta.message}` : ""}`;

  syncBtn.disabled = Boolean(meta.syncing);
  syncBtn.textContent = meta.syncing ? "Syncing…" : "Sync quotes";
}

function renderBoard() {
  const rows = visibleRows();
  stockCount.textContent = `${rows.length} name${rows.length === 1 ? "" : "s"}`;

  const avgPct =
    state.rows.reduce(
      (sum, row) => sum + ((row.price - row.open) / row.open) * 100,
      0
    ) / state.rows.length;
  marketBias.textContent =
    avgPct >= 0 ? `Bias +${avgPct.toFixed(2)}%` : `Bias ${avgPct.toFixed(2)}%`;
  marketBias.classList.toggle("is-up", avgPct >= 0);
  marketBias.classList.toggle("is-down", avgPct < 0);

  boardBody.innerHTML = rows
    .map((row) => {
      const change = row.price - row.open;
      const pct = (change / row.open) * 100;
      const tone = change >= 0 ? "is-up" : "is-down";
      const flash =
        row.direction > 0 ? "flash-up" : row.direction < 0 ? "flash-down" : "";
      const focused = state.focused === row.symbol ? "is-focused" : "";
      const path = sparkPath(row.history, 96, 28);
      const stroke = change >= 0 ? "#1f8a5b" : "#c2453a";
      const badge = row.fromApi
        ? `<span class="api-badge">AV</span>`
        : `<span class="api-badge is-fallback">demo</span>`;

      return `
        <tr class="${flash} ${focused}" data-symbol="${row.symbol}">
          <td>
            <div class="symbol-cell">
              <span class="symbol">${row.symbol} ${badge}</span>
              <span class="name">${row.name}</span>
            </div>
          </td>
          <td><span class="price">${formatPrice(row.price)}</span></td>
          <td><span class="delta ${tone}">${formatSigned(change)}</span></td>
          <td><span class="pct ${tone}">${formatSigned(pct)}%</span></td>
          <td>
            <svg class="spark" viewBox="0 0 96 28" aria-hidden="true">
              <path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </td>
        </tr>
      `;
    })
    .join("");

  updateStatusUi();
}

function applyQuotesPayload(payload) {
  const catalog = payload.symbols?.length ? payload.symbols : FALLBACK;
  const quotes = payload.quotes || {};
  state.meta = {
    ...state.meta,
    ...(payload.meta || {}),
  };

  state.rows = catalog.map((stock) => {
    const existing = state.rows.find((row) => row.symbol === stock.symbol);
    const quote = quotes[stock.symbol];
    if (!quote) {
      if (existing) return existing;
      return createRow(stock);
    }

    const price = Number(quote.price);
    const previousClose = Number(quote.previousClose ?? quote.open ?? price);
    if (existing && existing.fromApi && existing.anchor === price) {
      return {
        ...existing,
        open: previousClose,
        previousClose,
        tradingDay: quote.tradingDay ?? existing.tradingDay,
        fromApi: true,
      };
    }

    const row = createRow(stock, {
      price,
      previousClose,
      tradingDay: quote.tradingDay,
    });
    if (existing) {
      row.history = [...existing.history.slice(-40), price];
      row.direction = price === existing.price ? 0 : price > existing.price ? 1 : -1;
    }
    return row;
  });

  renderBoard();
  drawPulse();
}

async function fetchQuotes(force = false) {
  try {
    const response = await fetch(`/api/quotes${force ? "?force=1" : ""}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    applyQuotesPayload(payload);
  } catch (error) {
    state.meta.message = "API unreachable — showing local pulse.";
    state.meta.lastError = String(error.message || error);
    updateStatusUi();
  }
}

async function requestSync() {
  syncBtn.disabled = true;
  syncBtn.textContent = "Syncing…";
  try {
    await fetch("/api/sync", { method: "POST" });
  } catch (_) {
    // Polling will surface errors from /api/quotes meta.
  }
  await fetchQuotes(false);
}

function tick() {
  state.rows.forEach((row) => {
    const previous = row.price;
    const pulseVol = row.fromApi ? row.volatility * 0.22 : row.volatility;
    row.price = nextPrice(row.price, pulseVol, row.anchor);
    row.direction = row.price === previous ? 0 : row.price > previous ? 1 : -1;
    row.history.push(row.price);
    if (row.history.length > 48) row.history.shift();
  });

  lastTick.textContent = formatTime(new Date());
  renderBoard();
  drawPulse();
}

function drawPulse() {
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 1200;
  const cssHeight = Math.max(220, Math.round(cssWidth * 0.32));
  canvas.width = Math.floor(cssWidth * dpr);
  canvas.height = Math.floor(cssHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const focused =
    state.rows.find((row) => row.symbol === state.focused) || state.rows[0];
  const history = focused.history;
  const min = Math.min(...history);
  const max = Math.max(...history);
  const span = max - min || 1;
  const padX = 8;
  const padY = 18;

  ctx.strokeStyle = "rgba(18, 32, 43, 0.08)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 5; i += 1) {
    const y = padY + ((cssHeight - padY * 2) / 4) * i;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(cssWidth - padX, y);
    ctx.stroke();
  }

  const points = history.map((value, index) => {
    const x = padX + (index / (history.length - 1)) * (cssWidth - padX * 2);
    const y =
      cssHeight - padY - ((value - min) / span) * (cssHeight - padY * 2);
    return { x, y };
  });

  const gradient = ctx.createLinearGradient(0, 0, 0, cssHeight);
  gradient.addColorStop(0, "rgba(11, 110, 110, 0.28)");
  gradient.addColorStop(1, "rgba(11, 110, 110, 0)");

  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.lineTo(points[points.length - 1].x, cssHeight - padY);
  ctx.lineTo(points[0].x, cssHeight - padY);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.strokeStyle = "#0b6e6e";
  ctx.lineWidth = 2.4;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();

  const tip = points[points.length - 1];
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = "#d97706";
  ctx.fill();

  ctx.font = "600 13px IBM Plex Mono, monospace";
  ctx.fillStyle = "#3a4d5c";
  const source = focused.fromApi ? "AV" : "demo";
  ctx.fillText(
    `${focused.symbol} · ${formatPrice(focused.price)} · ${source}`,
    padX,
    16
  );
}

function start() {
  if (state.timer) clearInterval(state.timer);
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.timer = setInterval(() => {
    if (!state.running) return;
    tick();
  }, 1000);
  state.pollTimer = setInterval(() => {
    fetchQuotes(false);
  }, 8000);
}

function setRunning(running) {
  state.running = running;
  pauseBtn.textContent = running ? "Pause ticks" : "Resume ticks";
  updateStatusUi();
}

filterInput.addEventListener("input", (event) => {
  state.filter = event.target.value;
  renderBoard();
});

sortButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.sort = button.dataset.sort;
    sortButtons.forEach((item) =>
      item.classList.toggle("is-active", item === button)
    );
    renderBoard();
  });
});

pauseBtn.addEventListener("click", () => {
  setRunning(!state.running);
});

syncBtn.addEventListener("click", () => {
  requestSync();
});

boardBody.addEventListener("click", (event) => {
  const row = event.target.closest("tr[data-symbol]");
  if (!row) return;
  state.focused = row.dataset.symbol;
  renderBoard();
  drawPulse();
});

window.addEventListener("resize", () => {
  drawPulse();
});

lastTick.textContent = formatTime(new Date());
renderBoard();
drawPulse();
fetchQuotes(false);
start();
