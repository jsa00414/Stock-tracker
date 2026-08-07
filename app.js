const STOCKS = [
  { symbol: "AAPL", name: "Apple", price: 214.32, volatility: 0.0018 },
  { symbol: "MSFT", name: "Microsoft", price: 428.17, volatility: 0.0016 },
  { symbol: "NVDA", name: "NVIDIA", price: 118.64, volatility: 0.0032 },
  { symbol: "GOOGL", name: "Alphabet", price: 176.48, volatility: 0.0019 },
  { symbol: "AMZN", name: "Amazon", price: 194.05, volatility: 0.0021 },
  { symbol: "META", name: "Meta", price: 512.73, volatility: 0.0024 },
  { symbol: "TSLA", name: "Tesla", price: 248.91, volatility: 0.0038 },
  { symbol: "JPM", name: "JPMorgan", price: 212.44, volatility: 0.0015 },
  { symbol: "V", name: "Visa", price: 289.12, volatility: 0.0014 },
  { symbol: "XOM", name: "Exxon", price: 112.87, volatility: 0.0017 },
  { symbol: "UNH", name: "UnitedHealth", price: 561.29, volatility: 0.0016 },
  { symbol: "LLY", name: "Eli Lilly", price: 796.4, volatility: 0.0022 },
];

const state = {
  rows: STOCKS.map((stock) => ({
    ...stock,
    open: stock.price,
    history: seedHistory(stock.price, stock.volatility),
    direction: 0,
  })),
  filter: "",
  sort: "symbol",
  focused: null,
  running: true,
  timer: null,
};

const boardBody = document.getElementById("boardBody");
const lastTick = document.getElementById("lastTick");
const stockCount = document.getElementById("stockCount");
const marketBias = document.getElementById("marketBias");
const filterInput = document.getElementById("filterInput");
const pauseBtn = document.getElementById("pauseBtn");
const liveStatus = document.getElementById("liveStatus");
const sortButtons = [...document.querySelectorAll("[data-sort]")];
const canvas = document.getElementById("pulseCanvas");
const ctx = canvas.getContext("2d");

function seedHistory(price, volatility) {
  const points = [price];
  let current = price;
  for (let i = 0; i < 40; i += 1) {
    current = nextPrice(current, volatility);
    points.push(current);
  }
  return points;
}

function nextPrice(price, volatility) {
  const shock = (Math.random() - 0.5) * 2;
  const drift = (Math.random() - 0.48) * volatility * 0.35;
  const move = price * (shock * volatility + drift);
  return Math.max(0.01, price + move);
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

function renderBoard() {
  const rows = visibleRows();
  stockCount.textContent = `${rows.length} name${rows.length === 1 ? "" : "s"}`;

  const avgPct =
    state.rows.reduce((sum, row) => sum + ((row.price - row.open) / row.open) * 100, 0) /
    state.rows.length;
  marketBias.textContent =
    avgPct >= 0
      ? `Bias +${avgPct.toFixed(2)}%`
      : `Bias ${avgPct.toFixed(2)}%`;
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

      return `
        <tr class="${flash} ${focused}" data-symbol="${row.symbol}">
          <td>
            <div class="symbol-cell">
              <span class="symbol">${row.symbol}</span>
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
}

function tick() {
  state.rows.forEach((row) => {
    const previous = row.price;
    row.price = nextPrice(row.price, row.volatility);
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
    state.rows.find((row) => row.symbol === state.focused) || state.rows[2];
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
    const x =
      padX + (index / (history.length - 1)) * (cssWidth - padX * 2);
    const y =
      cssHeight -
      padY -
      ((value - min) / span) * (cssHeight - padY * 2);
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
  ctx.fillText(`${focused.symbol} · ${formatPrice(focused.price)}`, padX, 16);
}

function start() {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(() => {
    if (!state.running) return;
    tick();
  }, 1000);
}

function setRunning(running) {
  state.running = running;
  pauseBtn.textContent = running ? "Pause ticks" : "Resume ticks";
  liveStatus.classList.toggle("is-paused", !running);
  liveStatus.innerHTML = running
    ? `<span class="live-dot" aria-hidden="true"></span>LIVE · 1s`
    : `<span class="live-dot" aria-hidden="true"></span>PAUSED`;
}

filterInput.addEventListener("input", (event) => {
  state.filter = event.target.value;
  renderBoard();
});

sortButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.sort = button.dataset.sort;
    sortButtons.forEach((item) => item.classList.toggle("is-active", item === button));
    renderBoard();
  });
});

pauseBtn.addEventListener("click", () => {
  setRunning(!state.running);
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
start();
