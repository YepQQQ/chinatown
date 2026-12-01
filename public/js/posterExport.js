import { INITIAL_CASH, PLAYER_PALETTE } from "/shared/constants.js";
import { formatMoney } from "/shared/rules.js";

export function getCashTrend(scores, players, incomeHistory) {
  const series = scores.map((score) => {
    const player = players.find(({ id }) => id === score.playerId);
    const values = [INITIAL_CASH];
    for (let year = 1; year < 6; year++) {
      values.push(values[year - 1] + (Number(incomeHistory?.[year]?.[score.playerId]) || 0));
    }
    values.push(score.cash);
    return { name: score.name, color: PLAYER_PALETTE[player?.color || score.color]?.border || "#88694c", values };
  });
  const values = series.flatMap((entry) => entry.values);
  const min = Math.min(0, ...values);
  const step = Math.max(5, Math.ceil((Math.max(0, ...values) - min) / 15) * 5);
  return {
    ticks: [min + 3 * step, min + 2 * step, min + step, min],
    series: series.map((entry) => ({
      ...entry,
      points: entry.values.map((cash, year) => [year / 6, 1 - (cash - min) / (3 * step)]),
    })),
  };
}

export function generateEndgamePosterDataUrl({ scores, players, incomeHistory, boardCanvas, titlesByPlayerId }) {
  const canvas = document.createElement("canvas");
  canvas.width = 780;
  canvas.height = 1320;
  const ctx = canvas.getContext("2d");
  const card = (x, y, w, h, radius, color) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const label = (text, x, y, size, { color = "#514636", weight = 600, align = "left", width = 680 } = {}) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y, width);
  };

  ctx.fillStyle = "#f8efd9";
  ctx.fillRect(0, 0, 780, 1320);
  card(36, 34, 708, 114, 27, "#f5dfaa");
  label("唐人街 · 六年经营战报", 62, 78, 42, { weight: 800 });
  label(new Date().toLocaleDateString("zh-CN"), 64, 121, 21, { color: "#796340" });

  card(36, 168, 708, 376, 25, "#eee4cb");
  if (boardCanvas?.width && boardCanvas.height) {
    const scale = Math.max(696 / boardCanvas.width, 364 / boardCanvas.height);
    const width = 696 / scale;
    const height = 364 / scale;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(42, 174, 696, 364, 20);
    ctx.clip();
    ctx.drawImage(boardCanvas, (boardCanvas.width - width) / 2, (boardCanvas.height - height) / 2,
      width, height, 42, 174, 696, 364);
    ctx.restore();
  } else {
    label("六年经营落幕", 390, 327, 37, { align: "center" });
    label(`${scores.length} 位掌柜 · ${scores.reduce((sum, score) => sum + score.completeCount, 0)} 家满级连锁`,
      390, 385, 23, { align: "center", color: "#796340" });
  }

  label("掌柜排名", 50, 582, 28, { weight: 800 });
  const rowHeight = Math.min(70, 300 / Math.max(1, scores.length));
  scores.forEach((score, index) => {
    const y = 611 + index * rowHeight;
    card(36, y, 708, rowHeight - 5, 16, index === 0 ? "#f8e5b5" : "#fff9ec");
    card(51, y + 5, 40, rowHeight - 15, 12, index === 0 ? "#e7bd65" : "#e8dec7");
    label(score.rank, 71, y + (rowHeight - 5) / 2, 23, { align: "center", weight: 800 });
    label(score.name, 108, y + (rowHeight - 5) / 2, 24, { width: 200, weight: 800 });
    card(328, y + (rowHeight - 32) / 2, 160, 27, 13, "#f2e2c6");
    label(titlesByPlayerId?.[score.playerId] || "稳健掌柜", 408, y + (rowHeight - 5) / 2, 18, { align: "center", width: 145 });
    label(`¥ ${formatMoney(score.cash)}`, 725, y + (rowHeight - 5) / 2 - 10, 23, { align: "right", color: "#396445" });
    label(`满级连锁 ${score.completeCount} 家`, 725, y + (rowHeight - 5) / 2 + 11, 16, { align: "right" });
  });

  card(36, 925, 708, 322, 25, "#fff9ec");
  label("六年现金走势", 61, 958, 27, { weight: 800 });
  const { ticks, series } = getCashTrend(scores, players, incomeHistory);
  const chart = { x: 128, y: 991, w: 564, h: 143 };
  ticks.forEach((tick, index) => {
    const y = chart.y + chart.h * index / 3;
    label(formatMoney(tick), 112, y, 17, { align: "right" });
    ctx.beginPath();
    ctx.setLineDash([5, 7]);
    ctx.strokeStyle = "#dfd3bb";
    ctx.lineWidth = 1;
    ctx.moveTo(chart.x, y);
    ctx.lineTo(chart.x + chart.w, y);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  series.forEach(({ color, points, name }, index) => {
    ctx.beginPath();
    points.forEach(([x, y]) => ctx.lineTo(chart.x + x * chart.w, chart.y + y * chart.h));
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    const [, end] = points.at(-1);
    card(chart.x + chart.w - 5, chart.y + end * chart.h - 5, 10, 10, 5, color);
    const x = 64 + index % 4 * 170;
    const y = 1184 + Math.floor(index / 4) * 28;
    card(x, y - 5, 10, 10, 5, color);
    label(name, x + 18, y, 18, { width: 135 });
  });
  for (let year = 0; year <= 6; year++) {
    label(`${year}年`, chart.x + chart.w * year / 6, 1154, 17, { align: "center" });
  }
  label("唐人街 1965 · 桌游联机版", 390, 1284, 21, { align: "center", color: "#796a51" });
  return canvas.toDataURL("image/png");
}

export function downloadPoster(dataUrl, filename) {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
