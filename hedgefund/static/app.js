// Mini Hedge Fund dashboard: state, rendering and connection. The hero object (two clay towers on a plinth,
// fund against buy-and-hold) lives in scene.js: WebGL when the browser has it, the same projection drawn as
// flat SVG faces when it does not. The name plates, the gap bracket and the trophy are HTML placed at the
// screen points the scene projects; the timeline strip under the plinth is a small SVG of fund against hold.
"use strict";

const ICONS = "static/assets/icons/";
const POLL_MS = 10000;
const LIVE_VERDICT_MIN_MS = 24 * 3600e3; // before a day, the live comparison mostly measures entry fees
const ROWS = 8;
const SVG_NS = "http://www.w3.org/2000/svg";
const MINUS = "\u2212";
const $ = (id) => document.getElementById(id);

const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
const lightQuery = matchMedia("(prefers-color-scheme: light)");
const narrowQuery = matchMedia("(max-width: 640px)");
let reduced = motionQuery.matches;

const ui = {
  data: null, view: "replay", viewChosen: false, conn: "connecting", tab: null, tabChosen: false, logKind: null, showAll: false,
  lastPrices: {}, expanded: new Set(),
};

// ---------- formatting ----------
const numberFormats = {};
function fmtNum(value, minDp, maxDp) {
  const key = minDp + ":" + maxDp;
  numberFormats[key] = numberFormats[key] || new Intl.NumberFormat("en-US", { minimumFractionDigits: minDp, maximumFractionDigits: maxDp });
  return numberFormats[key].format(value);
}
const isNum = (v) => typeof v === "number" && isFinite(v);
function money(v, opts) {
  opts = opts || {};
  if (!isNum(v)) return "\u2013";
  const dp = opts.dp == null ? 2 : opts.dp;
  const tiny = Math.abs(v) < 0.5 * Math.pow(10, -dp);
  const sign = v < 0 && !tiny ? MINUS : (opts.sign && !tiny ? "+" : "");
  return sign + "$" + fmtNum(Math.abs(v), dp, dp);
}
function priceDp(v) { const a = Math.abs(v); return a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6; }
function price(v) { return isNum(v) ? "$" + fmtNum(v, priceDp(v), priceDp(v)) : "\u2013"; }
function qty(v) { return isNum(v) ? fmtNum(v, 0, Math.abs(v) >= 100 ? 2 : 4) : "\u2013"; }
function direction(v, dp) { if (!isNum(v) || Math.abs(v) < 0.5 * Math.pow(10, -dp)) return "flat"; return v > 0 ? "up" : "down"; }
function signedPct(v, dp) {
  dp = dp == null ? 2 : dp;
  if (!isNum(v)) return "\u2013";
  const dir = direction(v, dp);
  return (dir === "up" ? "+" : dir === "down" ? MINUS : "") + fmtNum(Math.abs(v), dp, dp) + "%";
}
function signedNum(v, dp) {
  const dir = direction(v, dp);
  return (dir === "up" ? "+" : dir === "down" ? MINUS : "") + fmtNum(Math.abs(v), dp, dp);
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
/** Diagonal arrow, so a gain or loss never rests on color alone. */
function arrow(dir) {
  if (dir === "flat") return '<svg class="arw" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const d = dir === "up" ? "M3 9L9 3M4.2 3H9v4.8" : "M3 3l6 6M9 4.2V9H4.2";
  return '<svg class="arw" viewBox="0 0 12 12" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
function deltaHtml(v, text, dp) {
  const dir = direction(v, dp == null ? 2 : dp);
  return '<span class="dl ' + dir + '">' + arrow(dir) + esc(text) + "</span>";
}
function pill(v, dp) {
  const dir = direction(v, dp == null ? 2 : dp);
  return '<span class="pill-delta ' + dir + '">' + arrow(dir) + esc(signedPct(v, dp)) + "</span>";
}
const toMs = (iso) => { const t = Date.parse(iso); return isNaN(t) ? null : t; };
function ago(iso) {
  const t = toMs(iso); if (t == null) return "\u2013";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return "now";
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
}
function until(iso) {
  const t = toMs(iso); if (t == null) return null;
  const s = Math.round((t - Date.now()) / 1000);
  if (s <= 0) return null;
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  return m < 60 ? m + "m " + String(s % 60).padStart(2, "0") + "s" : Math.floor(m / 60) + "h " + (m % 60) + "m";
}
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const fullFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const fullTime = (iso) => { const t = toMs(iso); return t == null ? "\u2013" : fullFmt.format(t); };
const agoTag = (iso) => '<time datetime="' + esc(iso) + '" data-ago="' + esc(iso) + '" title="' + esc(fullTime(iso)) + '">' + esc(ago(iso)) + "</time>";
const SOURCE_LABELS = { kraken: "Kraken", coinbase: "Coinbase fallback", demo: "Demo", twelvedata: "Twelve Data", twelve_data: "Twelve Data", swissquote: "Swissquote" };
const sourceLabel = (s) => SOURCE_LABELS[s] || (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : "Unknown source");
/** "synthetic" in demo mode: demo data is never described as real. */
function dataWord(d) { return d && d.mode === "demo" ? "synthetic" : "real"; }
function durationWords(ms) {
  const minutes = Math.max(1, Math.round(ms / 60e3));
  if (minutes < 60) return minutes + (minutes === 1 ? " minute" : " minutes");
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours + (hours === 1 ? " hour" : " hours");
  return Math.round(hours / 24) + " days";
}
function replaySpan(bt) {
  const ms = bt ? toMs(bt.to) - toMs(bt.from) : NaN;
  if (!isFinite(ms) || ms <= 0) return "7 days";
  return ms >= 36 * 3600e3 ? Math.round(ms / 864e5) + " days" : durationWords(ms);
}
function sameDay(a, b) { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); }
function dayLabel(t) {
  const now = Date.now();
  if (sameDay(t, now)) return "Today";
  if (sameDay(t, now - 864e5)) return "Yesterday";
  return dateFmt.format(t);
}
/** "since 06:52" today, "since Dec 18" on an older fund. */
function sinceWords(iso) {
  const t = toMs(iso);
  if (t == null) return "";
  return "since " + (sameDay(t, Date.now()) ? clockFmt.format(t) : dateFmt.format(t));
}
const strategies = () => (ui.data && ui.data.strategies) || [];
const strategyName = (id) => { const s = strategies().find((x) => x.id === id); return s ? s.name : id; };
const STRAT_ICONS = { trend: "trend", meanrev: "meanrev" };
/** Plain names on the face; the engine's names (and their jargon) live behind the (i). */
const STRAT_NAMES = { trend: "Trend follower", meanrev: "Dip buyer" };
const STRAT_SHORT = { trend: "Trends", meanrev: "Dips" };
const plainName = (s) => STRAT_NAMES[s.id] || s.name || s.id;
const shortName = (s) => STRAT_SHORT[s.id] || s.name || s.id;
const COIN_ICONS = { BTC: "coin-btc-face", ETH: "coin-eth-face", SOL: "coin-sol-face", GOLD: "gold-face" };
const coinName = (sym) => (sym === "GOLD" ? "Gold" : sym);

// ---------- Blender icons ----------
// Every icon is a <picture>: the R10 white-clay variant (-light) for the light theme, the R09 slate one otherwise.
// The source's media follows the theme button: "all" when forced light, "not all" when forced dark, and the
// system preference in auto. Animated WebP when visible and motion is allowed, still PNG otherwise.
function themeMode() { const t = document.documentElement.dataset.theme; return t === "light" || t === "dark" ? t : "auto"; }
function isLight() { const m = themeMode(); return m === "light" || (m === "auto" && lightQuery.matches); }
function lightMedia() { const m = themeMode(); return m === "light" ? "all" : m === "dark" ? "not all" : "(prefers-color-scheme: light)"; }
const iconIO = new IntersectionObserver((entries) => {
  for (const e of entries) { e.target._vis = e.isIntersecting; applyIcon(e.target); }
}, { rootMargin: "60px" });
function applyIcon(img) {
  const anim = !reduced && img._vis && !img._noAnim && (!img.hasAttribute("data-still") || (img.hasAttribute("data-hover") && img._hover));
  const ext = anim ? ".webp" : ".png";
  const want = ICONS + img.dataset.icon + ext;
  const cur = img.getAttribute("src") || "";
  if (cur !== want && cur.replace(/\?r=\d+$/, "") !== want) img.setAttribute("src", want);
  const src = img.previousElementSibling;
  if (src && src.tagName === "SOURCE") {
    const light = ICONS + img.dataset.icon + "-light" + ext;
    if ((src.getAttribute("srcset") || "").replace(/\?r=\d+$/, "") !== light) src.setAttribute("srcset", light);
    const m = lightMedia();
    if (src.getAttribute("media") !== m) src.setAttribute("media", m);
  }
}
/**
 * One footprint for every icon in a tile: the visible (alpha) bounds of the still are measured once per
 * icon variant and fitted to the same box on the same ground line, so a small safe and a tall coin read as one set.
 */
const iconBoxes = {};
function iconBox(file, solid) {
  const least = solid || 48, key = file + least; // the least alpha that counts as part of the object
  if (!iconBoxes[key]) iconBoxes[key] = new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      try {
        const W = im.naturalWidth, H = im.naturalHeight, c = document.createElement("canvas");
        c.width = W; c.height = H;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(im, 0, 0);
        const px = ctx.getImageData(0, 0, W, H).data;
        let x0 = W, y0 = H, x1 = -1, y1 = -1;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          if (px[(y * W + x) * 4 + 3] > least) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        resolve(x1 < 0 ? null : { x0: x0 / W, y0: y0 / H, x1: (x1 + 1) / W, y1: (y1 + 1) / H });
      } catch (e) { resolve(null); }
    };
    im.onerror = () => { delete iconBoxes[key]; resolve(null); }; // a busy server: the next look tries again
    im.src = ICONS + file + ".png";
  });
  return iconBoxes[key];
}
// In the light theme a face coin stands on its white slab (R10). In a small badge slot the slab would outweigh
// the coin, so those slots show the coin alone: fitted to the coin's measured disc and clipped to it.
const COIN_DISC = { cx: 126 / 256, cy: 103 / 256, r: 51 / 256 };
function fitIcon(img) {
  const name = img.dataset.icon, size = parseFloat(img.dataset.fit) || 0.62;
  const file = name + (isLight() ? "-light" : "");
  img._fitFor = file;
  if (img.hasAttribute("data-badge") && isLight() && /face$/.test(name)) {
    const d = COIN_DISC, k = 0.92 / (2 * d.r);
    img.style.transformOrigin = "0 0";
    img.style.transform = "translate(" + ((0.5 - k * d.cx) * 100).toFixed(2) + "%," + ((0.5 - k * d.cy) * 100).toFixed(2) + "%) scale(" + k.toFixed(3) + ")";
    img.style.clipPath = "circle(" + (d.r * 100).toFixed(2) + "% at " + (d.cx * 100).toFixed(2) + "% " + (d.cy * 100).toFixed(2) + "%)";
    return;
  }
  img.style.clipPath = "";
  iconBox(file).then((b) => {
    if (!b || img._fitFor !== file) return;
    // the same visual size for every icon: the geometric mean of its visible width and height, edge-capped
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const k = Math.min(size / Math.sqrt(w * h), 0.9 / w, 0.86 / h, 2.2);
    const tx = (0.5 - k * (b.x0 + b.x1) / 2) * 100, ty = (0.88 - k * b.y1) * 100;
    img.style.transformOrigin = "0 0";
    img.style.transform = "translate(" + tx.toFixed(2) + "%," + ty.toFixed(2) + "%) scale(" + k.toFixed(3) + ")";
  });
}
function markLoaded(img) {
  if (img.complete && img.naturalWidth > 0) img.classList.add("ok");
}
function watchIcons(root) {
  root.querySelectorAll("img[data-icon]").forEach((img) => {
    markLoaded(img);
    if (img.hasAttribute("data-fit") && img._fitFor !== img.dataset.icon + (isLight() ? "-light" : "")) fitIcon(img);
    if (img._watched) { applyIcon(img); return; }
    img._watched = true;
    img._vis = false;
    iconIO.observe(img);
  });
}
function icon(name, size, extra) {
  return '<picture class="icp"><source media="' + lightMedia() + '" srcset="' + ICONS + esc(name) + '-light.png">' +
    '<img class="ico" data-icon="' + esc(name) + '" src="' + ICONS + esc(name) + '.png" width="' + size + '" height="' + size + '" alt="" decoding="async"' + (extra || "") + "></picture>";
}
// An icon well is never left empty: it shows a skeleton (shimmer + the asset's name) until its image has
// decoded (.ok). A frame that fails to load (a busy server, an icon being re-rendered) falls back to the
// still, and a failed still retries with backoff.
document.addEventListener("load", (e) => {
  const img = e.target;
  if (img && img.tagName === "IMG" && img.dataset && img.dataset.icon) img.classList.add("ok");
}, true);
const RETRY_MS = [250, 800, 2000, 5000];
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!img || img.tagName !== "IMG" || !img.dataset || !img.dataset.icon) return;
  const src = img.currentSrc || img.getAttribute("src") || "";
  if (/\.webp(\?|$)/.test(src)) { img._noAnim = true; applyIcon(img); return; }
  const n = img._retries || 0;
  if (n < RETRY_MS.length) {
    img._retries = n + 1;
    setTimeout(() => {
      const light = isLight() && img.previousElementSibling && img.previousElementSibling.tagName === "SOURCE";
      if (light) img.previousElementSibling.setAttribute("srcset", ICONS + img.dataset.icon + "-light.png?r=" + (n + 1));
      img.setAttribute("src", ICONS + img.dataset.icon + ".png?r=" + (n + 1));
    }, RETRY_MS[n]);
  }
}, true);
/** Warm the image cache with the stills the first screens use, before the data (and the markup) arrives. */
function preloadIcons() {
  const suffix = isLight() ? "-light" : "";
  ["trend", "meanrev", "coin-btc-face", "coin-eth-face", "coin-sol-face", "gold-face"].forEach((n) => {
    const im = new Image();
    im.decoding = "async";
    im.src = ICONS + n + suffix + ".png";
    (preloadIcons.keep = preloadIcons.keep || []).push(im);
  });
}
function setIcon(img, name) {
  if (!img || img.dataset.icon === name) return;
  img.dataset.icon = name;
  applyIcon(img);
  if (img.hasAttribute("data-fit")) fitIcon(img);
}
function refreshIcons() {
  document.querySelectorAll("img[data-icon]").forEach((img) => { applyIcon(img); if (img.hasAttribute("data-fit")) fitIcon(img); });
}

// ---------- header, banners ----------
function statusInfo(d) {
  if (ui.conn === "offline") return { cls: "st-err", label: "Offline" };
  if (!d) return { cls: "", label: "Connecting" };
  const st = d.status ? d.status.state : null;
  if (st === "error") return { cls: "st-err", label: "Outage" };
  if (st === "degraded") return { cls: "st-warn", label: "Degraded" };
  const demo = d.mode === "demo";
  return { cls: demo ? "st-demo" : "st-live", label: demo ? "Demo" : (st === "starting" ? "Starting" : "Live") };
}
function renderHeader() {
  const d = ui.data;
  const info = statusInfo(d);
  const chip = $("mode-chip");
  chip.className = "mode " + info.cls;
  $("mode-label").textContent = info.label;
  chip.title = d && d.status
    ? (d.mode === "demo" ? "Demo: synthetic prices generated on this machine. " : "") + (d.status.message || "") + ". Paper money: no real money is ever used."
    : "Connecting to the fund";
  $("conn").hidden = !(ui.conn === "reconnecting" || ui.conn === "polling");
  updateClock();
}
function updateClock() {
  const d = ui.data;
  const prog = $("tick-prog");
  const C = 50.3;
  if (d && d.status) {
    const next = toMs(d.status.next_update), last = toMs(d.status.last_update);
    let frac = 0;
    if (next && last && next > last) frac = Math.min(1, Math.max(0, (Date.now() - last) / (next - last)));
    prog.setAttribute("stroke-dashoffset", String((C * (1 - frac)).toFixed(2)));
    const n = until(d.status.next_update);
    const label = (d.status.last_update ? "Updated " + ago(d.status.last_update) + " ago" : "No update yet") + (n ? ", next in " + n : "");
    $("tick").setAttribute("aria-label", label);
    $("tick").title = label;
  }
  document.querySelectorAll("time[data-ago]").forEach((el) => { el.textContent = ago(el.dataset.ago); });
  renderFresh();
}
function sentence(text) { text = String(text || "").trim(); return text && !/[.!?]$/.test(text) ? text + "." : text; }
function renderBanners() {
  const d = ui.data;
  const out = [];
  const add = (cls, title, body) => out.push('<div class="banner ' + cls + '">' + icon("warmup", 32, " data-still") + "<div><strong>" + esc(title) + "</strong> " + esc(body) + "</div></div>");
  if (ui.conn === "offline") add("err", "Can't reach the fund.", "Retrying every 10 seconds.");
  if (d && d.status && d.status.state === "error") {
    add("err", "Prices paused.", (sentence(d.status.message) || "Every price source failed.") + " No trades until prices return." +
      (d.status.last_good_update ? " Showing the last good update." : ""));
  } else if (d && d.status && d.status.state === "degraded") {
    add("warn", "Some markets are unavailable.", sentence(d.status.message) || "The others keep trading.");
  }
  const html = out.join("");
  if ($("banners").innerHTML !== html) { $("banners").innerHTML = html; watchIcons($("banners")); }
}
// ---------- the verdict (words for screen readers, the header chip and titles) ----------
function liveAge(d) { const t = toMs(d.account && d.account.inception); return t == null ? 0 : Math.max(0, Date.now() - t); }
/** The live result becomes the headline after a day; earlier the 7-day replay answers the question. */
function liveIsMeaningful(d) { return (d.equity_curve || []).length >= 2 && liveAge(d) >= LIVE_VERDICT_MIN_MS; }
/** The headline gap, a true percentage: how far one value sits above (+) or below (-) buy-and-hold's value. */
const gapPct = (v, hold) => (isNum(v) && isNum(hold) && hold > 0 ? (v / hold - 1) * 100 : null);
/** The same gap from two returns (in %): (1 + a) / (1 + b) - 1. */
const relGap = (ret, holdRet) => (isNum(ret) && isNum(holdRet) ? ((1 + ret / 100) / (1 + holdRet / 100) - 1) * 100 : null);
function comparison(fundPct, benchPct) {
  const gap = relGap(fundPct, benchPct);
  if (Math.abs(gap) < 0.005) return { word: "level with", cls: "flat", gap: 0 };
  return gap > 0 ? { word: "beating", cls: "up", gap: gap } : { word: "trailing", cls: "down", gap: gap };
}
const CARD_VERB = { up: "ahead of hold", down: "behind hold", flat: "level with hold" };
const VERB_WORDS = { up: "ahead of buy & hold", down: "behind buy & hold", flat: "level with buy & hold" };
function verdictSentence(d, view, fundPct, holdPct) {
  const c = comparison(fundPct, holdPct);
  const pts = Math.abs(c.gap).toFixed(2) + "% of buy-and-hold's value";
  if (view === "live") {
    return "Since the fund started, your strategies are " + c.word + " buy-and-hold" + (c.gap ? " by " + pts : "") + " (" + signedPct(fundPct) + " vs " + signedPct(holdPct) + ")." +
      (liveIsMeaningful(d) ? "" : " Under a day old, so this mostly measures entry fees.");
  }
  const verb = { beating: "beaten", trailing: "trailed", "level with": "matched" }[c.word];
  return "Over the last " + replaySpan(d.backtest) + " of " + dataWord(d) + " prices, these strategies would have " + verb + " buy-and-hold" +
    (c.gap ? " by " + pts : "") + " (" + signedPct(fundPct) + " vs " + signedPct(holdPct) + ").";
}
/** A headline figure: a true minus set tight against the digits, the unit small. */
function bigNumber(gap, cu) {
  const dir = direction(gap, 2);
  const sign = dir === "up" ? "+" : dir === "down" ? MINUS : "";
  return '<span class="sgn">' + sign + '</span><span class="val"' + (cu ? ' data-cu="' + Math.abs(gap).toFixed(2) + '"' : "") + ">" + esc(fmtNum(Math.abs(gap), 2, 2)) + "</span><small>%</small>";
}
/** Swap innerHTML only when something but the icon changed, so a playing icon never restarts. */
function patch(el, html, iconName) {
  const sig = html.replace(/<picture[\s\S]*?<\/picture>/g, "") + "|" + iconName;
  if (el._sig === sig) return;
  const oldPic = el.querySelector("picture.icp");
  el.innerHTML = html;
  const pic = el.querySelector("picture.icp");
  if (oldPic && pic && oldPic.querySelector("img").dataset.icon === pic.querySelector("img").dataset.icon) pic.replaceWith(oldPic);
  el._sig = sig;
  watchIcons(el);
}

// ---------- the hero: data ----------
const hero = {
  scene: null, state: "pending", pts: [], base: null, key: null, t0: 0, t1: 1, dom: null,
  pos: 0, anim: null, scrubbing: false, solo: null, soloPreview: null, soloTween: null, shown: null,
  yaw: 0, drag: null, introDone: false, chips: [],
};
function chooseDefaultView() {
  if (ui.viewChosen || !ui.data) return;
  // the towers show what the verdict is based on: the replay until the live fund is a day old
  const live = (ui.data.equity_curve || []).length;
  const replayReady = ui.data.backtest && (ui.data.backtest.equity_curve || []).length >= 2;
  ui.view = liveIsMeaningful(ui.data) || !replayReady ? (live >= 2 || !replayReady ? "live" : "replay") : "replay";
}
function seriesFor(view) {
  const d = ui.data;
  if (!d) return { pts: [], base: null };
  const raw = view === "live" ? d.equity_curve : d.backtest && d.backtest.equity_curve;
  const pts = (raw || []).map((p) => ({ t: toMs(p.t), f: p.equity, h: isNum(p.benchmark) ? p.benchmark : null }))
    .filter((p) => p.t != null && isNum(p.f)).sort((a, b) => a.t - b.t);
  const a = d.account || {};
  const base = view === "live" && isNum(a.starting_capital) ? a.starting_capital : (pts[0] ? pts[0].f : null);
  let last = base;
  for (const p of pts) { if (isNum(p.h)) last = p.h; else p.h = last; }
  if (pts.length === 1) pts.unshift({ t: pts[0].t - 60e3, f: base, h: base });
  return { pts, base };
}
/** Each robot on its own, as if it had run the whole fund: its return against buy-and-hold for this view. */
function strategyResults(view) {
  const d = ui.data;
  const live = view === "live";
  const replay = (d.backtest && d.backtest.strategies) || [];
  const holdRet = live ? (d.account || {}).benchmark_return_pct : d.backtest ? d.backtest.benchmark_return_pct : null;
  return strategies().map((s) => {
    const r = replay.find((x) => x.id === s.id);
    const ret = live ? s.return_pct : r ? r.return_pct : null;
    return { s, r, ret, holdRet, vs: relGap(ret, holdRet) };
  });
}
function niceStep(range) {
  const target = range / 9;
  for (const s of [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000]) if (s >= target) return s;
  return 10000;
}
/** The money domain of the towers: from zero, so tower heights are in proportion to value (a 6% gap is drawn as
 *  6% of a tower); the tallest value of the period fills the scene's height. */
function heroDomain(pts, base, extra) {
  let max = base;
  for (const p of pts) max = Math.max(max, p.f, p.h);
  for (const v of extra) max = Math.max(max, v);
  return { lo: 0, hi: max, start: base, step: niceStep(max), max };
}
function sampleAt(pos) {
  const s = hero.pts, n = s.length;
  const i = Math.max(0, Math.min(n - 1, pos));
  const a = Math.floor(i), b = Math.min(n - 1, a + 1), k = i - a;
  const A = s[a], B = s[b];
  const f = A.f + (B.f - A.f) * k, h = A.h + (B.h - A.h) * k, t = A.t + (B.t - A.t) * k;
  return { t, f, h, frac: (t - hero.t0) / (hero.t1 - hero.t0 || 1) };
}
function posAtFrac(frac) {
  const s = hero.pts, t = hero.t0 + Math.max(0, Math.min(1, frac)) * (hero.t1 - hero.t0);
  let a = 0, b = s.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (s[m].t <= t) a = m; else b = m; }
  const span = s[b].t - s[a].t || 1;
  return a + Math.max(0, Math.min(1, (t - s[a].t) / span));
}
const atEnd = () => hero.pos >= hero.pts.length - 1.001;
/** What the towers should show now: the scrubbed moment, or one robot on its own at the end. */
function heroTarget() {
  const sid = hero.soloPreview || hero.solo;
  const end = sampleAt(hero.pts.length - 1);
  if (sid) {
    const c = hero.chips.find((x) => x.s.id === sid);
    if (c && isNum(c.ret)) return { t: end.t, f: hero.base * (1 + c.ret / 100), h: isNum(c.holdRet) ? hero.base * (1 + c.holdRet / 100) : end.h, frac: 1, solo: c };
  }
  return sampleAt(hero.pos);
}

// ---------- the hero: headline, chips, overlay ----------
const sceneTheme = () => (isLight() ? "light" : "dark");
function renderHero() {
  const d = ui.data;
  renderControls();
  const { pts, base } = seriesFor(ui.view);
  const heroEl = $("hero");
  heroEl.setAttribute("data-ready", "");
  hero.chips = strategyResults(ui.view);
  if (pts.length < 2 || !isNum(base)) {
    hero.pts = []; hero.key = null;
    const outage = d.status && d.status.state === "error";
    heroEl.className = "hero flat waiting";
    patch($("h-num"), '<span class="wait">' + (outage ? "Waiting for prices" : ui.view === "live" ? "Live history starts now" : "Replaying 7 days") + "</span>", "");
    $("h-verb").innerHTML = ""; $("h-usd").innerHTML = "";
    $("verdict-sr").textContent = outage ? "No prices yet, so the 7-day replay cannot run." : "Replaying the last 7 days of " + dataWord(d) + " prices.";
    $("ov").hidden = true;
    $("scrub").hidden = true;
    renderChips();
    renderEmptyStage(outage);
    $("mini-verdict").innerHTML = ""; $("mini-verdict").hidden = true;
    return;
  }
  renderEmptyStage(null);
  const last = pts[pts.length - 1];
  const key = ui.view + "|" + pts.length + "|" + last.t + ":" + last.f + ":" + last.h + "|" + base + "|" + hero.chips.map((c) => c.ret).join(",");
  const wasEnd = !hero.pts.length || atEnd();
  const viewChanged = hero.key && hero.key.split("|")[0] !== ui.view;
  if (key !== hero.key) {
    hero.key = key;
    hero.pts = pts; hero.base = base;
    hero.t0 = pts[0].t; hero.t1 = last.t;
    hero.dom = heroDomain(pts, base, hero.chips.filter((c) => isNum(c.ret)).map((c) => base * (1 + c.ret / 100)));
    if (wasEnd || viewChanged) hero.pos = pts.length - 1;
    else hero.pos = Math.min(hero.pos, pts.length - 1);
    if (hero.scene) hero.scene.setDomain(hero.dom);
    buildStrip();
    layoutHero();
    const lastHold = last.h, fr = (last.f / base - 1) * 100, hr = (lastHold / base - 1) * 100;
    $("verdict-sr").textContent = verdictSentence(d, ui.view, fr, hr);
    $("chart-summary").textContent = (ui.view === "live" ? "Live paper fund" : "Replay") + ": fund " + money(last.f) + " (" + signedPct(fr) + "), buy and hold " + money(lastHold) + " (" + signedPct(hr) + ").";
    heroEl.title = verdictSentence(d, ui.view, fr, hr);
    if (viewChanged && hero.scene && !reduced) runReplay(900);
  }
  renderChips();
  renderMini();
  heroEl.classList.remove("waiting");
  $("stage").classList.toggle("is-live", d.mode !== "demo");
  $("ov").hidden = !hero.scene;
  $("stage").classList.toggle("has-scene", !!hero.scene);
  $("scrub").hidden = !hero.pts.length;
  renderFresh();
  if (!hero.anim && !hero.soloTween) display(heroTarget());
  maybeIntro();
}
function renderEmptyStage(outage) {
  const box = $("chart");
  let empty = box.querySelector(".race-empty");
  if (outage === null) { if (empty) empty.remove(); box.classList.remove("empty"); return; }
  box.classList.add("empty");
  const html = "<div>" + icon(outage ? "empty" : "warmup", 120) + "</div>";
  if (!empty) { empty = document.createElement("div"); empty.className = "race-empty"; box.appendChild(empty); }
  if (empty._html !== html) { empty.innerHTML = html; empty._html = html; watchIcons(empty); }
}
function renderMini() {
  const end = sampleAt(hero.pts.length - 1);
  const gap = gapPct(end.f, end.h), cls = direction(gap, 2);
  const mini = $("mini-verdict");
  mini.className = "mini-verdict " + cls;
  // the page's answer stays in view while the details scroll by: the gap, its words, and the two values it compares
  patch(mini, '<b>' + arrow(cls) + esc(signedNum(gap, 2)) + '%</b><span class="mv-w">' + esc(VERB_WORDS[cls]) + '</span>' +
    '<span class="mv-v"><i class="sw f" aria-hidden="true"></i>' + esc(money(end.f, { dp: 0 })) + '<small>vs</small><i class="sw h" aria-hidden="true"></i>' + esc(money(end.h, { dp: 0 })) + "</span>", "");
}
function renderControls() {
  const d = ui.data;
  const liveCount = (d.equity_curve || []).length;
  $("view-live").disabled = liveCount < 2;
  $("view-live").title = liveCount < 2 ? "All: the live paper fund's history starts with the next update" : "All: the live paper fund since it started" + (liveIsMeaningful(d) ? "" : " (under a day old: mostly entry fees so far)");
  $("view-replay").disabled = !(d.backtest && (d.backtest.equity_curve || []).length >= 2);
  $("view-replay").title = "7D: the last " + replaySpan(d.backtest) + " of " + dataWord(d) + " prices, replayed with the same code, fees and slippage";
  $("view-live").setAttribute("aria-pressed", String(ui.view === "live"));
  $("view-replay").setAttribute("aria-pressed", String(ui.view === "replay"));
}
/** One chip per robot: its Blender icon, its name, a signed bar from the hold line and its gap in %; hover previews it alone, a press pins it. */
function renderChips() {
  const box = $("chips");
  const ids = hero.chips.map((c) => c.s.id).join(",");
  if (box._ids !== ids) {
    box.innerHTML = (hero.chips.length ? '<div class="chip-ax" aria-hidden="true"><span class="sc"></span></div><div class="chip-rule" aria-hidden="true"><span class="sc"></span></div>' : "") +
      hero.chips.map((c) => '<button type="button" class="chip" data-sid="' + esc(c.s.id) + '" aria-pressed="false"><span class="well">' +
      icon(STRAT_ICONS[c.s.id] || "hold", 64, ' data-still data-fit="0.84"') + '</span><span class="cn"><span class="s">' + esc(shortName(c.s)) + '</span><span class="l">' + esc(plainName(c.s)) +
      '</span></span><i class="cb" aria-hidden="true"><i class="fill"></i></i><b class="cv"></b>' +
      // r19: a row is a control (it shows that robot alone in the towers): a play cue at its end says so
      '<i class="cgo" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M5.5 3.6v8.8L12.4 8z" fill="currentColor"/></svg></i></button>').join("");
    box._ids = ids;
    watchIcons(box);
  }
  // one shared scale for every row, from the hold line (zero) out to a round step past the furthest robot: numbered once
  // in the panel's header and ruled straight down through every row (the solid rule is buy-and-hold, where bars start)
  const vals = hero.chips.map((c) => c.vs).filter(isNum);
  const lo0 = Math.min(0, ...vals), hi0 = Math.max(0, ...vals);
  const reach = Math.max(0.5, hi0 - lo0);
  const step = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50].find((x) => reach / x <= 2.2) || 100;
  const lo = lo0 < 0 ? -Math.ceil(-lo0 / step - 1e-9) * step : 0, hi = hi0 > 0 ? Math.ceil(hi0 / step - 1e-9) * step : 0;
  const span = hi - lo || step;
  const z = -lo / span;
  const zPct = (z * 100).toFixed(1) + "%";
  const ticks = [];
  for (let x = lo; x <= hi + 1e-9; x += step) ticks.push(x);
  const tickPct = (x) => (((x - lo) / span) * 100).toFixed(2) + "%";
  const sc = box.querySelector(".chip-ax .sc"), rule = box.querySelector(".chip-rule .sc");
  if (sc) {
    const fmtT = (x) => (Math.abs(x) < 1e-9 ? "Hold" : (x > 0 ? "+" : MINUS) + fmtNum(Math.abs(x), 0, 1) + "%");
    const end = (x, i) => (i === 0 && ticks.length > 1 ? " first" : i === ticks.length - 1 && ticks.length > 1 ? " last" : "");
    setHtml(sc, ticks.map((x, i) => '<span class="' + (Math.abs(x) < 1e-9 ? "z" : "") + end(x, i) + '" style="left:' + tickPct(x) + '">' + fmtT(x) + "</span>").join(""));
    setHtml(rule, ticks.map((x) => '<i class="' + (Math.abs(x) < 1e-9 ? "z" : "") + '" style="left:' + tickPct(x) + '"></i>').join(""));
  }
  box.title = "Each robot on its own against buy-and-hold: how far its value ends above or below holding. The solid rule is hold.";
  hero.chips.forEach((c) => {
    const b = box.querySelector('[data-sid="' + c.s.id + '"]');
    if (!b) return;
    const dir = isNum(c.vs) ? direction(c.vs, 2) : "flat";
    const bar = b.querySelector(".cb");
    bar.className = "cb " + dir;
    bar.style.setProperty("--z", zPct);
    const w = isNum(c.vs) ? (Math.abs(c.vs) / span) * 100 : 0;
    const fill = bar.querySelector(".fill");
    fill.style.width = w.toFixed(1) + "%";
    fill.style.left = dir === "down" ? "auto" : zPct;
    fill.style.right = dir === "down" ? "calc(100% - " + zPct + ")" : "auto";
    const v = b.querySelector(".cv");
    const html = isNum(c.vs) ? arrow(dir) + esc(signedNum(c.vs, 2)) + "<small>%</small>" : "\u2013";
    if (v.innerHTML !== html) v.innerHTML = html;
    v.className = "cv " + dir;
    b.setAttribute("aria-pressed", String(hero.solo === c.s.id));
    b.setAttribute("aria-label", plainName(c.s) + (isNum(c.vs) ? ": " + signedPct(c.vs) + " against buy-and-hold on its own, for the whole period. Press to show it alone." : ": no result yet"));
    b.title = plainName(c.s) + " on its own, whole period: " + (isNum(c.ret) ? signedPct(c.ret) + " vs buy-and-hold " + signedPct(c.holdRet) : "no result yet");
    b.disabled = !isNum(c.ret);
  });
}
/** Paint one moment: the headline, the towers, the overlay and the timeline strip. */
function display(v) {
  if (!hero.pts.length || !v) return;
  hero.shown = v;
  const base = hero.base;
  const gap = gapPct(v.f, v.h), cls = direction(gap, 2);
  // the opening replay is a flourish, not a question: it moves the towers but keeps the headline free of dates
  const past = !v.solo && v.frac < 0.98 && !hero.intro;
  const heroEl = $("hero");
  heroEl.className = "hero " + cls + (past ? " past" : "") + (v.solo ? " solo" : "");
  // the moment shown is named once, in the verdict line: "on 18 Dec" while looking back, the robot's name when soloed
  const when = v.solo ? '<span class="wh">' + esc(plainName(v.solo.s)) + " alone</span>" : past ? '<span class="wh">on ' + esc(dayFmt.format(v.t)) + "</span>" : "";
  setHtml($("h-num"), bigNumber(gap));
  setHtml($("h-verb"), arrow(cls) + "<span>" + VERB_WORDS[cls] + "</span>" + when);
  const fr = (v.f / base - 1) * 100, hr = (v.h / base - 1) * 100;
  // two owned rows: what the fund is worth and what buying and holding would be worth, each with its return
  const pc = (x) => { const d = direction(x, 2); return '<i class="pc ' + d + '">' + arrow(d) + esc(signedPct(x)) + "</i>"; };
  const row = (cls, label, val, ret) => '<span class="mr ' + cls + '"><span class="lb">' + label + '</span><b class="mv">' + esc(money(val, { dp: 0 })) + "</b>" + pc(ret) + "</span>";
  setHtml($("h-usd"), row("f", "Fund", v.f, fr) + '<i class="vs" aria-hidden="true"></i>' + row("h", "Hold", v.h, hr));
  if (hero.scene) {
    hero.scene.setValues(v.f, v.h, v.frac);
    layoutOverlay(v);
    hero.scene.render();
  }
  updateStrip(v);
  updatePlayhead(v);
  const pct = Math.round(v.frac * 100);
  const chart = $("chart");
  if (chart.getAttribute("aria-valuenow") !== String(pct)) {
    chart.setAttribute("aria-valuenow", String(pct));
    chart.setAttribute("aria-valuetext", fullFmt.format(v.t) + ": fund " + signedPct(gap) + " against buy and hold");
  }
}
function setHtml(el, html) { if (el._h !== html) { el.innerHTML = html; el._h = html; } }
const isLiveMode = () => !!(ui.data && ui.data.mode !== "demo");
/** Live prices: a pulsing dot and the age of the last update under the verdict, where "right now" is answered; amber once over 2 minutes old. */
function renderFresh() {
  const el = $("fresh");
  const st = ui.data && ui.data.status;
  const last = st && (st.last_update || st.last_good_update);
  const setCls = (n, c) => { if (n.className !== c) n.className = c; };
  if (!isLiveMode() || !last) { el.hidden = true; return; }
  const age = Date.now() - (toMs(last) || 0);
  el.hidden = false;
  setCls(el, "fresh" + (age > 120e3 ? " stale" : ""));
  const a = ago(last), aw = a === "now" ? "just now" : a + " ago";
  setHtml(el, '<i class="livedot"></i>Live, updated ' + esc(aw));
  const ttl = "Prices updated " + fullTime(last) + (age > 120e3 ? ". No fresh update for over 2 minutes." : "");
  if (el.title !== ttl) el.title = ttl;
}

// the overlay: a value plaque under each tower (name with its line's swatch, value, return), on one baseline
// just under the plinth, so the towers carry their own numbers and the left column keeps only the answer
const ov = {};
function overlayEls() {
  if (ov.ready) return ov;
  for (const id of ["o-tag-f", "o-tag-h", "o-gap"]) ov[id] = $(id);
  ov.ready = true;
  return ov;
}
function at(el, x, y) { el.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)"; }
function layoutOverlay(v) {
  const A = hero.scene && hero.scene.anchors();
  if (!A) return;
  const o = overlayEls();
  const stacked = hero.scene.mode === "stacked";
  const base = hero.base;
  const tf = o["o-tag-f"], th = o["o-tag-h"];
  const fname = v.solo ? shortName(v.solo.s) : "Fund";
  const fl = tf.querySelector(".pl-n span");
  if (fl.textContent !== fname) fl.textContent = fname;
  const fr = (v.f / base - 1) * 100, hr = (v.h / base - 1) * 100;
  const fill = (el, val, ret) => {
    setHtml(el.querySelector(".pl-v"), esc(money(val, { dp: 0 })));
    const d = direction(ret, 2), pc = el.querySelector(".pc");
    setHtml(pc, arrow(d) + esc(signedPct(ret)));
    if (pc.className !== "pc " + d) pc.className = "pc " + d;
  };
  fill(tf, v.f, fr); fill(th, v.h, hr);
  tf.dataset.c = direction(v.f - v.h, 2);
  const ly = Math.max(A.footF.y, A.footH.y) + (stacked ? 8 : 18);
  at(tf, A.footF.x, ly); at(th, A.footH.x, ly);
  // the gap's dollar size, on the slice of the fund tower that is the gap (the coral glass, or the green top)
  const g = o["o-gap"], G = A.gap, dv = v.f - v.h;
  const show = !!G && Math.abs(dv) >= 0.5 && !hero.drag;
  if (g.hidden === show) g.hidden = !show;
  if (show) {
    const d = dv > 0 ? "up" : "down";
    setHtml(g, (dv > 0 ? "+" : MINUS) + esc(money(Math.abs(dv), { dp: 0 })));
    if (g.className !== "o-gap num " + d) g.className = "o-gap num " + d;
    const x = Math.min(G.lo.x, G.hi.x), y = (G.lo.y + G.hi.y) / 2;
    g.style.setProperty("--gh", Math.max(6, Math.abs(G.lo.y - G.hi.y) - 2).toFixed(1) + "px");
    at(g, x, y);
  }
  $("stage").classList.toggle("lead-up", dv > 0);
}

// ---------- the timeline strip: fund against buy-and-hold over the period, the scrubbed moment, its date ----------
const STRIP_N = 200, SVH = 64;
const dayFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
function spanWords(ms) {
  const d = Math.round(ms / 86400e3), h = Math.round(ms / 3600e3);
  return d >= 2 ? d + " days ago" : h >= 2 ? h + " hours ago" : "Start";
}
function buildStrip() {
  const svg = $("sc-svg");
  const n = hero.pts.length;
  if (n < 2) { svg.innerHTML = ""; hero.strip = null; return; }
  const smp = [];
  for (let i = 0; i < STRIP_N; i++) { const p = sampleAt(posAtFrac(i / (STRIP_N - 1))); smp.push({ x: (i / (STRIP_N - 1)) * 1000, f: p.f, h: p.h }); }
  let lo = hero.base, hi = hero.base;
  for (const p of smp) { lo = Math.min(lo, p.f, p.h); hi = Math.max(hi, p.f, p.h); }
  const r = Math.max(hi - lo, hero.base * 0.004);
  lo -= r * 0.1; hi += r * 0.1;
  const Y = (v) => 4 + (1 - (v - lo) / (hi - lo)) * (SVH - 8);
  const pt = (p, k) => p.x.toFixed(1) + "," + Y(p[k]).toFixed(2);
  // the space between the two lines, coloured by who leads at that moment
  let fills = "";
  let i = 0;
  const sgn = (p) => { const g = ((p.f - p.h) / hero.base) * 100; return Math.abs(g) < 0.005 ? 0 : g > 0 ? 1 : -1; };
  while (i < smp.length - 1) {
    const s = sgn(smp[i + 1]) || sgn(smp[i]);
    let j = i + 1;
    while (j < smp.length - 1 && (sgn(smp[j + 1]) || s) === s) j++;
    const seg = smp.slice(i, j + 1);
    if (s) { const ptsAttr = seg.map((p) => pt(p, "f")).join(" ") + " " + seg.slice().reverse().map((p) => pt(p, "h")).join(" "); fills += '<polygon class="' + (s > 0 ? "up" : "down") + '" points="' + ptsAttr + '"/>'; }
    i = j;
  }
  const line = (k, cls) => '<polyline class="' + cls + '" points="' + smp.map((p) => pt(p, k)).join(" ") + '"/>';
  const span = hero.t1 - hero.t0 || 1;
  const tickList = tickTimes(hero.t0, hero.t1, 12);
  // each day rule gets its date under the plot (axis ticks, like the % levels), clear of the start and Now labels
  const days = $("sc-days");
  if (days) setHtml(days, tickList.filter((x) => { const fx = (x.t - hero.t0) / (hero.t1 - hero.t0 || 1); return fx > 0.07 && fx < 0.94; })
    // r19: on a phone the period's own ends are hidden, so the first day tick names its month; r20: on a desktop
    // every day tick names its month, so the axis reads one way from the start date to Now
    .map((x, i) => '<span style="left:' + (((x.t - hero.t0) / (hero.t1 - hero.t0 || 1)) * 100).toFixed(2) + '%">' + esc((!narrowQuery.matches || i === 0) && !/\d:\d/.test(x.label) ? dateFmt.format(x.t) : /^\d+$/.test(x.label) || /\d:\d/.test(x.label) ? x.label : String(new Date(x.t).getDate())) + "</span>").join(""));
  const ticks = tickList.map((x) => {
    const tx = (((x.t - hero.t0) / span) * 1000).toFixed(1);
    return '<line class="tk" x1="' + tx + '" x2="' + tx + '" y1="0" y2="' + SVH + '"/>';
  }).join("");
  const by = Y(hero.base).toFixed(2);
  const end = smp[smp.length - 1];
  const fcls = direction(end.f - end.h, 2);
  // the value axis: a few round levels in % of the start, as hairlines with their figure at the right edge
  const pLo = (lo / hero.base - 1) * 100, pHi = (hi / hero.base - 1) * 100;
  const pStep = [0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50].find((x) => Math.floor(pHi / x) - Math.ceil(pLo / x) + 1 <= 3) || 100;
  const levels = [];
  for (let k = Math.ceil(pLo / pStep); k * pStep <= pHi + 1e-9; k++) levels.push(k * pStep);
  const LY = (p) => Y(hero.base * (1 + p / 100));
  const grid = levels.filter((p) => Math.abs(p) > 1e-9).map((p) => '<line class="gl" x1="0" x2="1000" y1="' + LY(p).toFixed(2) + '" y2="' + LY(p).toFixed(2) + '"/>').join("");
  hero.stripLevels = levels.map((p) => ({ p, y: LY(p) }));
  const body = grid + ticks + '<line class="zr" x1="0" x2="1000" y1="' + by + '" y2="' + by + '"/>' + fills + line("h", "hl") + line("f", "fl " + fcls);
  svg.setAttribute("viewBox", "0 0 1000 " + SVH);
  // the gap shades from faint at buy-and-hold's line to strongest at the fund's line: the fund is what fell behind (or pulled ahead)
  const grad = (id, c, top, bot) => '<linearGradient id="' + id + '" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:' + c + ';stop-opacity:' + top + '"/><stop offset="1" style="stop-color:' + c + ';stop-opacity:' + bot + '"/></linearGradient>';
  svg.innerHTML = '<defs>' + grad("sc-gd", "var(--gap-c, var(--down))", 0.03, "var(--gap-a)") + grad("sc-gu", "var(--up)", "var(--gap-a)", 0.02) + '<clipPath id="sc-past"><rect id="sc-past-r" x="0" y="-4" width="1000" height="' + (SVH + 8) + '"/></clipPath>' +
    '<clipPath id="sc-fut"><rect id="sc-fut-r" x="1000" y="-4" width="0" height="' + (SVH + 8) + '"/></clipPath></defs>' +
    '<g clip-path="url(#sc-past)">' + body + '</g><g class="fut" clip-path="url(#sc-fut)">' + body + "</g>";
  hero.strip = { smp, Y };
  $("scrub").title = "Fund (coloured) against buy-and-hold (grey) over the period; the dashed line is the " + money(hero.base, { dp: 0 }) + " start. Point or drag to look back.";
  const t0 = $("sc-t0"), d0 = dayFmt.format(hero.t0);
  if (t0.textContent !== d0) t0.textContent = d0;
  t0.title = "Start of the period: " + fullFmt.format(hero.t0) + " (" + spanWords(hero.t1 - hero.t0) + ")";
}
function updateStrip(v) {
  const st = hero.strip;
  if (!st) return;
  const f = Math.max(0, Math.min(1, v.frac));
  const cx = (f * 1000).toFixed(1);
  const past = $("sc-past-r"), fut = $("sc-fut-r");
  if (past) { past.setAttribute("width", cx); fut.setAttribute("x", cx); fut.setAttribute("width", (1000 - f * 1000).toFixed(1)); }
  const el = $("scrub"), w = $("sc-svg").clientWidth || 1, svgH = $("sc-svg").clientHeight || SVH;
  const cur = $("sc-cur");
  cur.style.transform = "translateX(" + (f * w).toFixed(1) + "px)";
  const endF = st.smp[st.smp.length - 1];
  const fy = (st.Y(v.solo ? endF.f : v.f) / SVH) * svgH, hy = (st.Y(v.solo ? endF.h : v.h) / SVH) * svgH;
  cur.querySelector(".sc-dot").style.transform = "translateY(" + fy.toFixed(1) + "px)";
  cur.querySelector(".sc-hdot").style.transform = "translateY(" + hy.toFixed(1) + "px)";
  const gdir = direction(v.f - v.h, 2);
  cur.className = "sc-cur " + gdir;
  // the value axis labels, placed at their hairlines in the plot's pixel height
  const axHtml = (hero.stripLevels || []).map((l) => '<span class="' + (Math.abs(l.p) < 1e-9 ? "z" : "") + '" style="top:' + ((l.y / SVH) * svgH).toFixed(1) + 'px">' +
    (Math.abs(l.p) < 1e-9 ? "0%" : (l.p > 0 ? "+" : MINUS) + fmtNum(Math.abs(l.p), 0, 2) + "%") + "</span>").join("");
  setHtml($("sc-ax"), axHtml);
  const gap = cur.querySelector(".sc-gap");
  gap.style.top = (Math.min(fy, hy) + 6).toFixed(1) + "px";
  gap.style.height = Math.max(0, Math.abs(fy - hy) - 4).toFixed(1) + "px";
  gap.style.transform = "translateY(2px)";
  const flag = $("sc-flag");
  const on = hero.scrubbing && !hero.drag && !v.solo;
  flag.classList.toggle("on", on);
  if (on) {
    // the moment and both values, keyed to their lines; the last 2% of the track reads "Now"
    const when = f > 0.98 ? "Now" : fullFmt.format(v.t);
    const html = "<span>" + esc(when) + '</span><span class="k f"><i></i><b>' + esc(money(v.f, { dp: 0 })) + '</b></span><span class="k h"><i></i><b>' + esc(money(v.h, { dp: 0 })) + "</b></span>";
    setHtml(flag, html);
    flag.className = "sc-flag num on " + gdir;
    const fw = flag.offsetWidth || 200;
    flag.style.transform = "translateX(" + Math.max(-14, Math.min(w - fw + 14, f * w - fw / 2)).toFixed(1) + "px)";
  }
  el.classList.toggle("at-end", f > 0.985 && !on);
}

// ---------- the hero: scene lifecycle, layout, motion ----------
function hasWebGL2() {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    if (!gl) return false;
    const lose = gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    return true;
  } catch (e) { return false; }
}
async function initScene() {
  try {
    const mod = await import("./scene.js");
    const webgl = hasWebGL2();
    try { hero.scene = mod.createTowers($("chart"), { webgl, theme: sceneTheme() }); }
    catch (err) { hero.scene = webgl ? mod.createTowers($("chart"), { webgl: false, theme: sceneTheme() }) : null; }
    hero.state = hero.scene ? (hero.scene.canvas ? "3d" : "svg") : "none";
  } catch (err) {
    hero.scene = null; hero.state = "none";
    return;
  }
  layoutHero();
  $("stage").classList.toggle("has-scene", !!hero.scene);
  if (hero.pts.length) { $("ov").hidden = false; display(heroTarget()); }
  maybeIntro();
}
function layoutHero() {
  const sc = hero.scene;
  if (!sc || !hero.dom) return;
  const box = $("chart"), w = box.clientWidth, h = box.clientHeight;
  if (w < 20 || h < 20) return;
  const mode = w >= 560 ? "wide" : "stacked";
  // the timeline has its own band under the card now: the bottom padding only holds the name labels
  // the bottom padding holds the value plaques under the plinth
  const pad = mode === "wide" ? { t: 44, r: 90, b: 104, l: 90 } : { t: 10, r: 84, b: 66, l: 84 };
  sc.layout(mode, pad, w, h);
  sc.setDomain(hero.dom);
  setBackdrop();
  if (hero.shown) display(hero.shown);
}
/** Hand the card's light to the canvas (scene.js paints it with a fixed dither), in card coordinates and theme colours. */
function setBackdrop() {
  const sc = hero.scene;
  if (!sc || !sc.canvas) return;
  const st = $("stage"), cs = getComputedStyle(st);
  const sr = st.getBoundingClientRect(), cr = sc.canvas.getBoundingClientRect();
  const rgb = (str) => {
    str = String(str || "").trim();
    let m = /^#([0-9a-f]{6})$/i.exec(str);
    if (m) { const n = parseInt(m[1], 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]; }
    m = /rgba?\(([^)]+)\)/.exec(str);
    if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : 1]; }
    return [0, 0, 0, 0];
  };
  const narrow = narrowQuery.matches;
  sc.setBackdrop({
    off: [cr.left - sr.left - st.clientLeft, cr.top - sr.top - st.clientTop], stage: [st.clientWidth, st.clientHeight],
    at: narrow ? [0.5, 0.6] : [0.66, 0.46], r: narrow ? [0.9, 0.6] : [0.6, 0.7], mid: narrow ? 0.62 : 0.58,
    hi: rgb(cs.getPropertyValue("--stage-hi")).slice(0, 3), lo: rgb(cs.getPropertyValue("--stage-lo")).slice(0, 3), end: rgb(cs.getPropertyValue("--stage-end")).slice(0, 3),
    warm: rgb(cs.getPropertyValue("--warm")), warmAt: [0.18, 0], warmR: [0.55, 0.6],
  });
}
function stopAnim() { if (hero.anim) { cancelAnimationFrame(hero.anim.raf); hero.anim = null; } }
function animatePos(target, ms) {
  stopAnim();
  if (reduced || ms <= 0) { hero.pos = target; display(heroTarget()); return; }
  const from = hero.pos, t0 = performance.now();
  const a = { raf: 0 };
  hero.anim = a;
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const step = (now) => {
    if (hero.anim !== a) return;
    const k = Math.min(1, (now - t0) / ms);
    hero.pos = from + (target - from) * ease(k);
    display(heroTarget());
    if (k < 1) a.raf = requestAnimationFrame(step); else { hero.anim = null; if (hero.intro) { hero.intro = false; display(heroTarget()); } }
  };
  a.raf = requestAnimationFrame(step);
}
function runReplay(ms) {
  if (!hero.pts.length) return;
  const end = hero.pts.length - 1;
  hero.solo = null; hero.soloPreview = null; renderChips();
  if (reduced) { hero.pos = end; display(heroTarget()); return; }
  hero.scrubbing = false;
  stopAnim();
  hero.pos = 0;
  display(heroTarget());
  animatePos(end, ms);
}
function maybeIntro() {
  if (hero.introDone || !hero.scene || !hero.pts.length) return;
  hero.introDone = true;
  if (!reduced) { hero.intro = true; runReplay(1500); }
}
/** Swap the fund tower between the whole fund and one robot alone, with a short tween. */
function setSolo(id, preview) {
  if (preview) hero.soloPreview = id; else { hero.solo = id; hero.soloPreview = null; }
  stopAnim();
  hero.scrubbing = false;
  hero.pos = hero.pts.length - 1;
  renderChips();
  const to = heroTarget(), from = hero.shown || to;
  if (reduced) { display(to); return; }
  const t0 = performance.now(), tw = {};
  hero.soloTween = tw;
  const step = (now) => {
    if (hero.soloTween !== tw) return;
    const k = Math.min(1, (now - t0) / 320), e = 1 - Math.pow(1 - k, 3);
    display({ t: to.t, f: from.f + (to.f - from.f) * e, h: from.h + (to.h - from.h) * e, frac: from.frac + (to.frac - from.frac) * e, solo: to.solo || (k < 0.5 ? from.solo : null) });
    if (k < 1) requestAnimationFrame(step); else { hero.soloTween = null; display(heroTarget()); }
  };
  requestAnimationFrame(step);
}
function scrubTo(frac) {
  if (!hero.pts.length) return;
  stopAnim();
  hero.intro = false;
  hero.soloTween = null;
  if (hero.solo || hero.soloPreview) { hero.solo = null; hero.soloPreview = null; renderChips(); }
  hero.scrubbing = true;
  $("stage").classList.add("scrubbing");
  follow(posAtFrac(frac));
}
/** Scrubbing eases the towers toward the pointer (about 200 ms), so a change in the gap reads as motion, not a jump. */
function follow(goal) {
  hero.goal = goal;
  if (reduced) { hero.pos = goal; display(heroTarget()); return; }
  if (hero.followRaf) return;
  let last = performance.now();
  const step = (now) => {
    hero.followRaf = 0;
    if (!hero.scrubbing || hero.goal == null) return;
    const dt = Math.min(64, now - last); last = now;
    const k = 1 - Math.exp(-dt / 55);
    hero.pos += (hero.goal - hero.pos) * k;
    if (Math.abs(hero.goal - hero.pos) < 0.02) hero.pos = hero.goal;
    display(heroTarget());
    if (hero.pos !== hero.goal) hero.followRaf = requestAnimationFrame(step);
  };
  hero.followRaf = requestAnimationFrame(step);
}
function releaseScrub() {
  if (!hero.scrubbing) return;
  hero.scrubbing = false;
  $("stage").classList.remove("scrubbing");
  animatePos(hero.pts.length - 1, 520);
}
/** The timeline runs under the whole card: a pointer anywhere above it scrubs the moment straight below. */
function fracFromX(clientX) {
  const r = $("sc-svg").getBoundingClientRect();
  if (!r.width) return 1;
  return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
}
function bindHero() {
  const box = $("chart"), hit = $("scrub");
  let grab = null;
  box.addEventListener("pointermove", (e) => {
    if (grab && grab.id === e.pointerId) { scrubTo(fracFromX(e.clientX)); return; }
    if (hero.drag && hero.drag.id === e.pointerId) {
      const dx = e.clientX - hero.drag.x, dy = e.clientY - hero.drag.y;
      if (!hero.drag.moved && Math.hypot(dx, dy) > 4) {
        hero.drag.moved = true;
        box.classList.add("dragging");
        // a turn is about the towers now: a scrubbed moment goes back to now instead of freezing mid-way
        if (hero.scrubbing || !atEnd()) { hero.scrubbing = true; releaseScrub(); }
      }
      if (hero.drag.moved && hero.scene) {
        // a gentle turn: never far enough to show the slab's underside, and it springs back on release
        hero.scene.setView(Math.max(-22, Math.min(22, dx * 0.13)), Math.max(-8, Math.min(8, -dy * 0.07)));
        display(hero.shown || heroTarget());
      }
      return;
    }
    if (e.pointerType === "mouse" && !e.buttons) scrubTo(fracFromX(e.clientX));
  });
  // the whole card is the scrub surface: a pointer anywhere over it (but its buttons and robot rows) looks back
  // to the moment straight below on the timeline; leaving the card springs back to now
  const stage = $("stage");
  stage.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons || grab || hero.drag) return;
    if (!e.target.closest || e.target.closest("#chart, #scrub, button, a, .chip, .chips")) return;
    scrubTo(fracFromX(e.clientX));
  });
  stage.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !grab && !hero.drag) releaseScrub(); });
  hit.addEventListener("pointermove", (e) => {
    if (grab && grab.id === e.pointerId) { scrubTo(fracFromX(e.clientX)); return; }
    if (e.pointerType === "mouse" && !e.buttons) scrubTo(fracFromX(e.clientX));
  });
  hit.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    grab = { id: e.pointerId };
    try { hit.setPointerCapture(e.pointerId); } catch (err) { /* gone */ }
    scrubTo(fracFromX(e.clientX));
  });
  hit.addEventListener("pointerup", (e) => end(e));
  hit.addEventListener("pointercancel", (e) => end(e));
  box.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || !hero.scene || !hero.scene.canvas) return;
    hero.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    try { box.setPointerCapture(e.pointerId); } catch (err) { /* gone */ }
  });
  function end(e) {
    if (grab && grab.id === e.pointerId) {
      grab = null;
      if (e.pointerType !== "mouse" || e.type === "pointercancel") releaseScrub();
      return;
    }
    if (hero.drag && hero.drag.id === e.pointerId) {
      const moved = hero.drag.moved;
      hero.drag = null;
      box.classList.remove("dragging");
      if (moved) springYaw();
    }
  }
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
  box.addEventListener("keydown", (e) => {
    const n = hero.pts.length - 1;
    if (n < 1) return;
    const stepK = Math.max(1, Math.round(n / 56));
    const cur = hero.pos;
    const next = { ArrowLeft: cur - stepK, ArrowRight: cur + stepK, ArrowDown: cur - stepK, ArrowUp: cur + stepK, PageUp: cur - stepK * 6, PageDown: cur + stepK * 6, Home: 0, End: n }[e.key];
    if (e.key === "Escape") { releaseScrub(); return; }
    if (next == null) return;
    e.preventDefault();
    const p = Math.max(0, Math.min(n, next));
    scrubTo((sampleAt(p).t - hero.t0) / (hero.t1 - hero.t0 || 1));
    const v = hero.shown;
    $("chart-live").textContent = fullFmt.format(v.t) + ": fund " + money(v.f) + ", buy and hold " + money(v.h);
  });
  box.addEventListener("blur", releaseScrub);
  $("play").addEventListener("click", () => { hero.intro = false; runReplay(2400); });
  // the page's closing action: back to the answer, and watch the period play out again
  $("f-replay").addEventListener("click", () => {
    scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
    setTimeout(() => $("play").click(), reduced ? 0 : 450);
  });
  $("view-live").addEventListener("click", () => setView("live"));
  $("view-replay").addEventListener("click", () => setView("replay"));
  const chips = $("chips");
  chips.addEventListener("pointerover", (e) => {
    const b = e.target.closest(".chip");
    if (b && e.pointerType === "mouse" && !b.disabled && hero.soloPreview !== b.dataset.sid) setSolo(b.dataset.sid, true);
  });
  chips.addEventListener("pointerout", (e) => {
    const b = e.target.closest(".chip");
    if (b && !b.contains(e.relatedTarget) && hero.soloPreview) setSolo(null, true);
  });
  chips.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || b.disabled) return;
    setSolo(hero.solo === b.dataset.sid ? null : b.dataset.sid, false);
  });
  let pending = false;
  new ResizeObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; layoutHero(); });
  }).observe(box);
}
function springYaw() {
  const sc = hero.scene;
  if (!sc) return;
  const fromY = sc.yaw, fromP = sc.pitch, t0 = performance.now();
  if (reduced || (!fromY && !fromP)) { sc.setView(0, 0); display(hero.shown || heroTarget()); return; }
  const step = (now) => {
    if (hero.drag) return;
    // a short spring: overshoots a touch past rest, then settles
    const k = Math.min(1, (now - t0) / 700);
    const e = 1 - Math.exp(-6 * k) * Math.cos(k * 7.5);
    sc.setView(k < 1 ? fromY * (1 - e) : 0, k < 1 ? fromP * (1 - e) : 0);
    display(hero.shown || heroTarget());
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function setView(view) {
  if (ui.view === view) return;
  ui.view = view; ui.viewChosen = true;
  hero.solo = null; hero.soloPreview = null; hero.scrubbing = false;
  $("stage").classList.remove("scrubbing");
  renderHero();
}
/** Date labels: whole days on a week, round hours on a day. */
function tickTimes(t0, t1, max) {
  const H = 3600e3, span = t1 - t0;
  const steps = [H, 2 * H, 3 * H, 6 * H, 12 * H, 24 * H, 48 * H, 72 * H, 168 * H];
  const off = new Date(t0).getTimezoneOffset() * 60e3;
  const pad = span * 0.04;
  const list = (step) => { const out = []; for (let t = Math.ceil((t0 + pad - off) / step) * step + off; t <= t1 - pad; t += step) out.push(t); return out; };
  const step = steps.find((s) => list(s).length <= max) || 168 * H;
  let prevMonth = null;
  return list(step).map((t) => {
    const dt = new Date(t);
    let label;
    if (step >= 24 * H) {
      label = prevMonth === dt.getMonth() ? String(dt.getDate()) : dateFmt.format(dt);
      prevMonth = dt.getMonth();
    } else label = clockFmt.format(dt);
    return { t, label };
  });
}

// ---------- small visuals ----------
/** A market's won share as a ring: the won arc (profit colour) over a lost track (loss colour), so the split reads as a shape. */
function winRing(pct) {
  const C = 2 * Math.PI * 12, p = Math.max(0, Math.min(100, pct)), on = (C * p) / 100;
  return '<svg class="wr" viewBox="0 0 32 32" aria-hidden="true"><circle class="wr-l" cx="16" cy="16" r="12"/>' +
    (p > 0 ? '<circle class="wr-w" cx="16" cy="16" r="12" stroke-dasharray="' + on.toFixed(2) + " " + C.toFixed(2) + '" transform="rotate(-90 16 16)"/>' : "") + "</svg>";
}
/** A robot's closed trades in the period, oldest first. */
function closedTrades(kind, sid) {
  return periodTrades(kind).filter((t) => t.strategy === sid && t.side === "sell" && isNum(t.realized_pnl))
    .slice().sort((a, b) => (toMs(a.time) || 0) - (toMs(b.time) || 0));
}
// ---------- clay columns: the shared stage of the Strategies and Markets sections (drawn by columns.js) ----------
// Each section is one panel: its answer on the left, its columns on the right. HTML (figures, names, buttons, the
// Blender stills) sits at the pixels the columns are drawn at. A panel redraws only when its data, size, theme or
// hover changes, and once when it first comes into view (the columns move from the line to their result).
const cols = { mod: null, panels: {} };
function columnPanel(id, layout) {
  const box = $(id), p = { box, layout, grow: reduced ? 1 : 0, glow: {}, hover: null, raf: 0, seen: false };
  cols.panels[id] = p;
  const set = (key) => { if (p.hover !== key) { p.hover = key; box.querySelectorAll(".c-g").forEach((g) => { const on = g.dataset.key === key; g.classList.toggle("on", on); hoverIcons(g, on); }); kick(p); } };
  const keyOf = (e) => { const g = e.target.closest && e.target.closest(".c-g"); return g && !g.querySelector(".c-hit").disabled ? g.dataset.key : null; };
  box.addEventListener("pointerover", (e) => { if (e.pointerType !== "touch") set(keyOf(e)); });
  box.addEventListener("pointerleave", () => set(null));
  box.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) set(keyOf(e)); });
  box.addEventListener("focusout", () => set(null));
  new ResizeObserver(() => { if (ui.data) p.layout(p); }).observe(box);
  const panel = box.closest(".ans");
  panel._line = 0.55;
  panel._onReveal = () => { p.seen = true; if (reduced) p.grow = 1; kick(p); };
  watchReveal(panel);
  if (reduced) p.seen = true;
  return p;
}
/** Ease the panel's growth and hover light to where they should be, then stop. */
function kick(p) {
  if (p.raf) return;
  let last = performance.now();
  const step = (now) => {
    p.raf = 0;
    const dt = Math.min(64, now - last);
    last = now;
    let busy = false;
    if (p.seen && p.grow < 1) { p.t0 = p.t0 || now; p.t = reduced ? 1 : Math.min(1, (now - p.t0) / 620); p.grow = 1 - Math.pow(1 - p.t, 3); busy = p.grow < 1; }
    for (const key of new Set([...Object.keys(p.glow), p.hover || ""])) {
      if (!key) continue;
      const goal = key === p.hover ? 1 : 0, v = p.glow[key] || 0;
      const next = reduced ? goal : v + Math.sign(goal - v) * Math.min(Math.abs(goal - v), dt / 150);
      if (next) p.glow[key] = next; else delete p.glow[key];
      if (next !== goal) busy = true;
    }
    p.layout(p);
    if (busy) p.raf = requestAnimationFrame(step);
  };
  p.raf = requestAnimationFrame(step);
}
function redrawColumns() { if (ui.data) Object.values(cols.panels).forEach((p) => p.layout(p)); }
async function initColumns() {
  try {
    const mod = await import("./columns.js");
    mod.config.webgl = hasWebGL2();
    cols.mod = mod;
    redrawColumns();
  } catch (err) { console.warn("The columns could not be drawn", err); }
}
function paintColumns(p, spec) {
  if (!cols.mod) return;
  spec.light = isLight();
  spec.ox = 0;
  cols.mod.drawColumns(p.box.querySelector("canvas"), spec);
}
/** columns.js exports the drawing's own proportions; the same figures before it has loaded keep the HTML in place. */
const colGeo = () => cols.mod || { HALF_W: 0.625, HALF_D: 0.361, upPx: (ppu) => ppu * 0.8165 };
const putAt = (el, x, y) => { if (el) { el.style.left = x.toFixed(1) + "px"; el.style.top = y.toFixed(1) + "px"; } };
/** Stand a Blender still on a column: its visible width `w`, the middle of its visible foot at (cx, by). */
function standIcon(img, w, cx, by) {
  const light = isLight(), name = img.dataset.icon;
  const place = (b) => {
    img.classList.add("placed");
    const k = w / (b.x1 - b.x0);
    img.style.width = img.style.height = k.toFixed(1) + "px";
    img.style.left = (cx - ((b.x0 + b.x1) / 2) * k).toFixed(1) + "px";
    img.style.top = (by - b.y1 * k).toFixed(1) + "px";
  };
  // the light theme's coins come on a white slab: the column is their stand, so only the coin's disc shows
  const disc = light && /face$/.test(name), d = COIN_DISC;
  img.style.clipPath = disc ? "circle(" + (d.r * 100).toFixed(2) + "% at " + (d.cx * 100).toFixed(2) + "% " + (d.cy * 100).toFixed(2) + "%)" : "";
  if (disc) { place({ x0: d.cx - d.r, x1: d.cx + d.r, y1: d.cy + d.r }); return; }
  const file = name + (light ? "-light" : "");
  img._stand = file + w + cx + by;
  const want = img._stand;
  if (standIcon.boxes[file]) { place(standIcon.boxes[file]); return; }
  const measure = (tries) => iconBox(file, 200).then((b) => {
    if (b) standIcon.boxes[file] = b;
    if (img._stand !== want) return;
    if (b) place(b); else if (tries < 6) setTimeout(() => measure(tries + 1), 300 * (tries + 1));
  });
  measure(0);
}
standIcon.boxes = {};
const CLAY = {
  dark: { hold: "#c2cdcf", bot: "#1c958b", up: "#35c48d", cap: "#b4c0c3", bad: "#f0574c", badQuiet: "#bd5a50", good: "#35c48d", goodQuiet: "#3c8f70", gap: "#ff4f5f", rim: "#ff7a68", gapA: 0.12 },
  light: { hold: "#b3c0c6", bot: "#21908a", up: "#2f8a62", cap: "#c3ced2", bad: "#d95a50", badQuiet: "#d6857c", good: "#2f8a62", goodQuiet: "#84b89e", gap: "#e0554c", rim: "#d0544c", gapA: 0.13 },
};
const clay = () => CLAY[isLight() ? "light" : "dark"];

// ---------- strategies: how many robots beat holding, and by how much each one missed ----------
const PARAM_NAMES = { fast: "Fast EMA", slow: "Slow EMA", atr_period: "ATR period", atr_stop: "Trailing stop (x ATR)", window: "Average window", entry_z: "Buy below z-score", exit_z: "Sell at z-score", stop_pct: "Stop-loss %" };
const PLAIN_HOW = {
  trend: "Buys when a market starts climbing and holds while it keeps going up. Sells when the climb fades.",
  meanrev: "Buys when a price drops well below its usual level and sells once it bounces back.",
};
const PLAY_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4L13 8z" fill="currentColor"></path></svg>';
const DOWN_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6.2l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const INFO_SVG = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="3.6" r="1.35" fill="currentColor"/><path d="M5.6 6.4H7.2V10.6M5.4 10.8h3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/** A small robot head. */
const BOT_SVG = '<svg class="gl bot" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6v2.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="1.6" r="1.1" fill="currentColor"/><rect x="2.6" y="4.4" width="10.8" height="8.6" rx="3" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="6" cy="8.5" r="1.15" fill="currentColor"/><circle cx="10" cy="8.5" r="1.15" fill="currentColor"/></svg>';
const MARK_SVG = { up: '<svg viewBox="0 0 12 12"><path d="M2.8 6.4l2.2 2.2 4.2-4.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 12 12"><path d="M3.4 3.4l5.2 5.2M8.6 3.4L3.4 8.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  flat: '<svg viewBox="0 0 12 12"><path d="M3 6h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' };
function renderStrategies() {
  const d = ui.data, box = $("strategies");
  const liveBasis = liveIsMeaningful(d);
  const kind = liveBasis ? "live" : "replay";
  const rows = strategyResults(kind).map((x) => {
    const r = x.r, s = x.s;
    return Object.assign(x, { trades: liveBasis ? s.trades : r ? r.trades : null, winRate: liveBasis ? s.win_rate : r ? r.win_rate : null });
  });
  rows.sort((a, b) => (isNum(b.vs) ? b.vs : -Infinity) - (isNum(a.vs) ? a.vs : -Infinity));
  const scored = rows.filter((x) => isNum(x.vs)), dirOf = (x) => (isNum(x.vs) ? direction(x.vs, 2) : "flat");
  const ahead = scored.filter((x) => dirOf(x) === "up").length;
  // the answer: a score, its words, and one robot head per robot marked beaten or missed
  setHtml($("strat-h"), scored.length ? '<span class="big">' + ahead + "<small>of</small>" + scored.length + '</span> <span class="say">' + (scored.length === 1 ? "robot beats" : "robots beat") + " buy &amp; hold</span>"
    : '<span class="say">Strategies: waiting for a first result</span>');
  setHtml($("strat-x"), scored.map((x) => '<span class="bm ' + dirOf(x) + '" title="' + esc(plainName(x.s) + " is " + CARD_VERB[dirOf(x)]) + '">' + BOT_SVG + "<i>" + MARK_SVG[dirOf(x)] + "</i></span>").join(""));
  const ids = rows.map((x) => x.s.id).join(",");
  if (box._ids !== ids) {
    box.innerHTML = '<canvas aria-hidden="true"></canvas><i class="c-line"></i>' + (rows.length
      ? '<span class="c-tag">Buy &amp; hold <b>0%</b></span>' + icon("hold", 128, ' data-still data-stand="hold"') + '<span class="c-lab c-hold"><b class="l">Buy &amp; hold</b><b class="s">Hold</b></span>'
      : '<div class="empty">' + icon("empty", 84) + "<span>No strategies yet</span></div>") +
      rows.map(({ s }) => '<div class="c-g" data-key="' + esc(s.id) + '"><button type="button" class="c-hit" data-solo="' + esc(s.id) + '"></button>' +
        icon(STRAT_ICONS[s.id] || "hold", 200, ' data-still data-hover data-stand="' + esc(s.id) + '"') + '<i class="c-br"></i><b class="c-fig num" aria-hidden="true"></b>' +
        '<div class="c-lab"><b class="l" aria-hidden="true">' + esc(plainName(s)) + '</b><b class="s" aria-hidden="true">' + esc(shortName(s)) + '</b>' +
        '<button type="button" class="info" popovertarget="pop-' + esc(s.id) + '" aria-label="How the ' + esc(plainName(s)) + ' works, and its record" title="How it works">' + INFO_SVG + '</button><i class="c-play">' + PLAY_SVG + "</i></div>" +
        '<div class="pop" popover id="pop-' + esc(s.id) + '"></div></div>').join("");
    box._ids = ids;
    watchIcons(box);
  }
  ui.robots = rows;
  rows.forEach(({ s, r, ret, holdRet, vs, trades, winRate }) => {
    const g = box.querySelector('.c-g[data-key="' + CSS.escape(s.id) + '"]'), hit = g.querySelector(".c-hit");
    hit.disabled = !isNum(ret);
    hit.setAttribute("aria-label", plainName(s) + (isNum(vs) ? ": " + signedPct(vs) + " against buy-and-hold (its return " + signedPct(ret) + ", hold's " + signedPct(holdRet) + "). Race it alone against buy-and-hold." : ": no result yet"));
    hit.title = isNum(vs) ? "Race it alone against buy-and-hold. The gaps are drawn to one scale; the columns are cut short below them." : "Waiting for its first result";
    const closed = closedTrades(kind, s.id), sum = closed.reduce((a, t) => a + t.realized_pnl, 0);
    const worst = closed.reduce((m, t) => (m && m.realized_pnl <= t.realized_pnl ? m : t), null);
    const params = s.params || {}, row = (k, v) => "<dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd>";
    const some = trades > periodTrades(kind).filter((t) => t.strategy === s.id).length ? ", latest trades" : "";
    const pop = "<h4>" + esc(plainName(s)) + ' <small class="muted">(' + esc(s.name) + ")</small></h4><p>" + esc(PLAIN_HOW[s.id] || s.description || "") + "</p><dl>" +
      (isNum(trades) ? row("Trades", String(trades)) : "") + (isNum(winRate) ? row("Made money", fmtNum(winRate, 0, 0) + "% of closed trades") : "") +
      (closed.length ? row("Realized" + some, money(sum, { sign: true, dp: 0 })) + (worst.realized_pnl < 0 ? row("Worst trade" + some, money(worst.realized_pnl, { sign: true }) + " on " + coinName(worst.symbol)) : "") : "") +
      row("Invested now", fmtNum(isNum(s.exposure_pct) ? s.exposure_pct : 0, 0, 0) + "%") +
      Object.keys(params).map((k) => row(PARAM_NAMES[k] || k.replace(/_/g, " "), String(params[k]))).join("") +
      row("Sleeve", money(s.allocation, { dp: 0 }) + " start, " + money(s.equity) + " now") + row("Live return", signedPct(s.return_pct)) +
      (r ? row("Replay return", signedPct(r.return_pct)) : "") + (r && isNum(r.max_drawdown_pct) ? row("Replay max drawdown", signedPct(r.max_drawdown_pct)) : "") +
      row("Live trades", String(s.trades || 0) + (isNum(s.closed_trades) ? " (" + s.closed_trades + " closed)" : "")) + "</dl>" +
      '<p style="margin:10px 0 0">' + esc(s.description || "") + " Long or flat only. Fees and slippage included.</p>";
    setHtml(g.querySelector(".pop"), pop);
  });
  if (cols.panels.strategies) layoutStrategies(cols.panels.strategies);
}
/** Hold's column stands at the line; each robot's stands as far below (or above) it as its value ends, on one scale. */
function layoutStrategies(p) {
  const box = p.box, rows = ui.robots || [], W = box.clientWidth, H = box.clientHeight, n = rows.length;
  if (!n || W < 40 || H < 40) return;
  const G = colGeo(), LW = 206, GAP = 54;
  let cw = Math.min(172, (W - 60 - GAP - n * LW) / (n + 1));
  const tight = cw < 100, step = W / (n + 1);
  if (tight) cw = Math.min(140, step * 0.82);
  const used = cw + GAP + n * (cw + LW), x0 = tight ? 0 : 20 + Math.max(0, (W - 60 - used) / 2);
  const X = (i) => (tight ? (i + 0.5) * step : i === 0 ? x0 + cw / 2 : x0 + cw + GAP + (i - 1) * (cw + LW) + cw / 2);
  const ppu = cw / (2 * G.HALF_W), hd = G.HALF_D * ppu, C = clay();
  const floor = H - (tight ? 128 : 156), cut = tight ? 44 : 62, top = tight ? 104 : Math.round(H * 0.235);
  const vs = rows.map((x) => (isNum(x.vs) ? x.vs : 0)), hi = Math.max(0, ...vs), lo = Math.max(0, ...vs.map((v) => -v));
  const reach = Math.max(40, floor - cut - hd - (tight ? 34 : 56) - top), scale = hi + lo > 0 ? reach / (hi + lo) : 0;
  const line = top + hi * scale, base = -(floor - line);
  box.classList.toggle("tight", tight);
  const items = [], shade = isLight() ? 0.2 : 0.6;
  const column = (x, y, color, glow) => items.push({ kind: "shadow", x, y: base, alpha: shade }, { kind: "clay", x, lo: base, hi: y, color, cut: base + cut, glow });
  column(X(0), 0, C.hold, 0);
  const holdImg = box.querySelector('[data-stand="hold"]');
  standIcon(holdImg, cw * 0.56, X(0), line + ppu * 0.2);
  putAt(box.querySelector(".c-hold"), X(0), H - (tight ? 88 : 90));
  const ln = box.querySelector(".c-line"), end = tight ? W - 8 : Math.min(W - 28, X(n) + cw / 2 + LW);
  putAt(ln, X(0), line - 1);
  ln.style.width = (end - X(0)).toFixed(1) + "px";
  const tag = box.querySelector(".c-tag");
  tag.style.left = end.toFixed(1) + "px"; tag.style.top = (line - 10).toFixed(1) + "px";
  rows.forEach((x, i) => {
    const g = box.querySelector('.c-g[data-key="' + CSS.escape(x.s.id) + '"]'), cx = X(i + 1), glow = (p.glow[x.s.id] || 0) * 0.2;
    const y = vs[i] * scale * p.grow, dir = isNum(x.vs) ? direction(x.vs, 2) : "flat";
    column(cx, Math.min(0, y), C.bot, glow);
    if (y < 0) items.push({ kind: "glass", x: cx, lo: y, hi: 0, color: C.gap, rim: C.rim, alpha: C.gapA + glow * 0.3 });
    if (y > 0) items.push({ kind: "clay", x: cx, lo: 0, hi: y, color: C.up, glow });
    standIcon(g.querySelector("img[data-stand]"), cw * 0.68, cx, line - y + ppu * 0.23);
    const br = g.querySelector(".c-br"), fig = g.querySelector(".c-fig");
    br.className = "c-br " + dir;
    putAt(br, cx + cw / 2 + 10, line - Math.max(0, y));
    br.style.height = Math.abs(y).toFixed(1) + "px";
    fig.className = "c-fig num " + dir;
    fig.style.opacity = p.grow < 1 ? p.grow.toFixed(2) : ""; // always the true figure: it fades in, it never counts through values that were not
    setHtml(fig, isNum(x.vs) ? esc(signedNum(x.vs, 2)) + "<small>%</small>" : "\u2013");
    // beside its bracket at the gap's middle, never across the line; above the rim where there is no room beside it
    if (tight) putAt(fig, cx, line - Math.max(0, y) - hd - 20);
    else putAt(fig, cx + cw / 2 + 27, line + (dir === "up" ? Math.min(-36, -y / 2) : Math.max(36, -y / 2)));
    putAt(g.querySelector(".c-lab"), cx, H - (tight ? 88 : 90));
    const hit = g.querySelector(".c-hit"), l = tight ? cx - step / 2 + 3 : cx - cw / 2 - (i ? 20 : 44), r = tight ? cx + step / 2 - 3 : cx + cw / 2 + LW - 22, t = line - Math.max(0, vs[i] * scale) - hd - (tight ? 38 : 30);
    putAt(hit, l, t);
    hit.style.width = (r - l).toFixed(1) + "px";
    hit.style.height = (H - (tight ? 6 : 24) - t).toFixed(1) + "px";
  });
  paintColumns(p, { w: W, h: H, ppu, oy: line, items });
}
function bindStrategies() {
  columnPanel("strategies", layoutStrategies);
  $("strategies").addEventListener("click", (e) => {
    const b = e.target.closest(".c-hit");
    if (!b || b.disabled) return;
    setSolo(b.dataset.solo, false);
    $("stage").scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  });
}

// ---------- markets ----------
/** A price series eased for a 300 px tile: a centred moving average, so a 15-minute jitter does not read as the trend. */
function smoothSeries(v, k) {
  if (v.length < 5) return v.slice();
  const out = [];
  for (let i = 0; i < v.length; i++) {
    let a = 0, n = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(v.length - 1, i + k); j++) { a += v[j]; n++; }
    out.push(a / n);
  }
  out[0] = v[0]; out[v.length - 1] = v[v.length - 1];
  return out;
}
/** A smooth path through points (Catmull-Rom as cubic Beziers). */
function smoothPath(p) {
  let d = "M" + p[0][0].toFixed(2) + "," + p[0][1].toFixed(2);
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], e = p[Math.min(p.length - 1, i + 2)];
    d += " C" + (b[0] + (c[0] - a[0]) / 6).toFixed(2) + "," + (b[1] + (c[1] - a[1]) / 6).toFixed(2) + " " + (c[0] - (e[0] - b[0]) / 6).toFixed(2) + "," + (c[1] - (e[1] - b[1]) / 6).toFixed(2) + " " + c[0].toFixed(2) + "," + c[1].toFixed(2);
  }
  return d;
}
/** Which trades the lower sections speak about: the replay until the live fund is a day old (the same rule as the timeline). */
function tradeKind() {
  const d = ui.data, live = d.trades || [], rep = (d.backtest && d.backtest.trades) || [];
  if (ui.tabChosen && ui.tab !== "log") return ui.tab === "trades" ? "live" : "replay";
  return (liveIsMeaningful(d) || !rep.length) && live.length ? "live" : rep.length ? "replay" : "live";
}
/** What the robots realized per market over that period (only sells carry a result). */
function netBySymbol(kind) {
  const out = {};
  for (const t of periodTrades(kind)) {
    if (!isNum(t.realized_pnl)) continue;
    out[t.symbol] = (out[t.symbol] || 0) + t.realized_pnl;
  }
  return out;
}
/** Which market the section's headline points at: the one that explains the total. */
function keyMarket(nets, total) {
  const by = Object.keys(nets).sort((a, b) => nets[a] - nets[b]);
  return total < 0 ? by[0] : by[by.length - 1];
}
function renderMarkets() {
  const d = ui.data, box = $("markets");
  const kind = tradeKind(), nets = netBySymbol(kind), syms = Object.keys(nets);
  const total = syms.reduce((x, k) => x + nets[k], 0), dir = direction(total, 0), key = syms.length ? keyMarket(nets, total) : null;
  const st = periodStats(kind), shown = periodTrades(kind).length;
  const word = dir === "down" ? "lost by the robots" : dir === "up" ? "made by the robots" : "the robots broke even";
  const figure = money(total, { sign: true, dp: 0 });
  setHtml($("mkt-h"), syms.length ? '<span class="big ' + dir + '" style="--len:' + Math.max(5, figure.length) + '">' + esc(figure) + '</span> <span class="say">' + word + (dir !== "flat" ? ', <b class="nb">most on ' + esc(coinName(key)) + "</b>" : "") + "</span>"
    : '<span class="say">Markets: no closed trades yet</span>');
  setHtml($("mkt-x"), !shown ? "" : st && st.trades > shown ? "Latest " + shown + " of " + fmtNum(st.trades, 0, 0) + " trades" : shown + (shown === 1 ? " trade" : " trades"));
  const markets = d.markets || [];
  const ids = markets.map((m) => m.symbol).join(",");
  if (box._ids !== ids) {
    box.innerHTML = '<canvas aria-hidden="true"></canvas>' + (markets.length ? '<i class="c-line"></i><b class="c-zero num" aria-hidden="true">$0</b><span class="c-bots" aria-hidden="true">' + BOT_SVG + "Robots</span>"
      : '<div class="empty">' + icon("warmup", 84) + "<span>Waiting for prices</span></div>") +
      markets.map((mk) => '<div class="c-g" data-key="' + esc(mk.symbol) + '" data-coin="' + esc(mk.symbol) + '"><button type="button" class="c-hit" data-sym="' + esc(mk.symbol) + '"></button>' +
        '<div class="m-sp"></div>' + icon(COIN_ICONS[mk.symbol] || "empty", 128, ' data-still data-hover data-stand="' + esc(mk.symbol) + '"') +
        '<div class="m-id" aria-hidden="true"></div><b class="c-fig num" aria-hidden="true"></b><span class="c-lab" aria-hidden="true"><span class="c-go"></span></span></div>').join("");
    box._ids = ids;
    watchIcons(box);
  }
  // one % scale for every market's 24 hours, so a big fall is drawn bigger than a small drift
  const series = markets.map((mk) => (mk.sparkline || []).filter(isNum));
  const rel = series.map((v) => (v.length > 1 ? smoothSeries(v.map((y) => (y / v[0] - 1) * 100), 3) : []));
  const all = rel.flat(), lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  ui.columns = markets.map((mk, i) => ({ sym: mk.symbol, net: nets[mk.symbol], key: mk.symbol === key, series: series[i], rel: rel[i], lo, hi, mk }));
  markets.forEach((mk, i) => {
    const g = box.querySelector('.c-g[data-key="' + CSS.escape(mk.symbol) + '"]'), net = nets[mk.symbol], ref = mk.reference, src = mk.source || "";
    g.classList.toggle("key", mk.symbol === key);
    const ch = mk.change_24h_pct, cdir = isNum(ch) ? direction(ch, 1) : "flat";
    // the header already says Demo; a market names its source only when prices come from a feed
    const note = mk.stale ? '<em class="stale">stale</em>' : src && src !== "demo" ? '<em class="src">' + esc(src === "coinbase" ? "Coinbase" : sourceLabel(src)) + "</em>" : "";
    const id = '<span class="n">' + esc(coinName(mk.symbol)) + note + '</span><span class="v num' + (mk.stale ? " stale" : "") + '">' + (isNum(mk.price) ? esc(price(mk.price)) : "\u2013") + "</span>" +
      '<span class="c num">' + (isNum(ch) ? arrow(cdir) + esc(cdir === "flat" ? "Flat" : signedPct(ch, 1)) + "<small>24h</small>" : "") + "</span>" +
      (ref ? '<span class="r num">spot ' + (ref.error || !isNum(ref.price) ? "\u2013" : esc(price(ref.price))) + "</span>" : "");
    const idEl = g.querySelector(".m-id");
    setHtml(idEl, id);
    const closed = periodTrades(kind).filter((t) => t.symbol === mk.symbol && isNum(t.realized_pnl)).length;
    setHtml(g.querySelector(".c-go"), (closed ? "<span>" + closed + (closed === 1 ? " closed trade" : " closed trades") + "</span>" : "<span>Trades</span>") + "<i>" + DOWN_SVG + "</i>");
    const w = mk.warming_up, sp = g.querySelector(".m-sp");
    setHtml(sp, w && !isNum(mk.price) ? '<span class="warm"><i style="width:' + Math.max(3, Math.min(100, w.pct || 0)).toFixed(0) + '%"></i></span>' : marketSpark(ui.columns[i]));
    const hit = g.querySelector(".c-hit"), name = coinName(mk.symbol);
    const refText = !ref ? "" : ref.error ? " Spot reference unavailable: " + ref.error + "." : " " + (ref.label || "Spot") + " from " + sourceLabel(ref.source) + " " + price(ref.price) + ", basis " + signedPct(ref.basis_pct) + (ref.stale ? ", market closed" : "") + ".";
    const label = name + ": the robots realized " + (isNum(net) ? money(net, { sign: true, dp: 0 }) + " over " + closed + " closed trades" : "nothing yet") + (kind === "live" ? " in the paper fund." : " in the 7-day replay.") +
      " Price " + price(mk.price) + (isNum(ch) ? ", " + signedPct(ch) + " in 24 hours" : "") + ", " + (src === "demo" ? "synthetic demo price" : "from " + sourceLabel(src)) +
      (mk.stale ? ", no fresh quote" + (mk.updated ? " since " + fullTime(mk.updated) : "") : "") + "." + refText;
    hit.setAttribute("aria-label", label + " Show its trades.");
    hit.title = label;
    const prev = ui.lastPrices[mk.symbol];
    if (isNum(prev) && isNum(mk.price) && prev !== mk.price && !reduced) {
      // a tick: the price counts to its new value while a brief tint says which way it moved
      countUp(idEl.querySelector(".v"), prev, mk.price, price, 650);
      flash(idEl.querySelector(".v"), mk.price > prev);
    }
    ui.lastPrices[mk.symbol] = mk.price;
  });
  if (cols.panels.markets) layoutMarkets(cols.panels.markets);
}
/** 24 hours of closes (eased) against the price 24 hours ago (dashed), in the market's own colour. */
function marketSpark(c) {
  const v = c.rel;
  if (v.length < 2) return "";
  const Y = (y) => 5 + (1 - (y - c.lo) / (c.hi - c.lo || 1)) * 90, pts = v.map((y, i) => [(i / (v.length - 1)) * 100, Y(y)]), last = pts[pts.length - 1], z = Y(0).toFixed(2), id = "sp-" + esc(c.sym);
  return '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="' + id + '" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity="0.24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path fill="url(#' + id + ')" d="' + smoothPath(pts) + ' L100,100 L0,100 Z"/><path class="z" d="M0,' + z + 'H100" vector-effect="non-scaling-stroke"/><path class="l" d="' + smoothPath(pts) + '" vector-effect="non-scaling-stroke"/></svg>' +
    '<i style="left:100%;top:' + last[1].toFixed(2) + '%"></i>';
}
/** What the robots realized on each market, hung from (or stood on) one $0 line at one dollar scale. */
function layoutMarkets(p) {
  const box = p.box, list = ui.columns || [], W = box.clientWidth, H = box.clientHeight, n = list.length;
  if (!n || W < 40 || H < 40) return;
  const G = colGeo(), C = clay();
  const GUT = W < 870 ? 76 : 54, END = 44;
  let step = Math.min(250, (W - GUT - END) / n);
  const tight = step < 176;
  if (tight) step = W / n;
  const x0 = tight ? 0 : GUT + (W - GUT - END - step * n) / 2;
  const cw = Math.min(112, step * (tight ? 0.7 : 0.45)), ppu = cw / (2 * G.HALF_W), hd = G.HALF_D * ppu, CAP = tight ? 6 : 9;
  const vals = list.map((c) => (isNum(c.net) ? c.net : 0)), hi = Math.max(0, ...vals), lo = Math.max(0, ...vals.map((v) => -v));
  const zero0 = tight ? 206 : Math.round(H * 0.4), reach = Math.max(40, H - (tight ? 122 : 128) - hd - zero0), scale = hi + lo > 0 ? reach / (hi + lo) : 0, zero = zero0 + hi * scale;
  box.classList.toggle("tight", tight);
  const ans = box.closest(".ans");
  if (ans._zero !== zero) { ans._zero = zero; ans.style.setProperty("--zero", zero.toFixed(0) + "px"); }
  const X = (i) => (tight ? (i + 0.5) * step : x0 + i * step + cw / 2);
  const ln = box.querySelector(".c-line"), l0 = tight ? 6 : x0 - 14;
  putAt(ln, l0, zero - 1);
  ln.style.width = ((tight ? W - 6 : Math.min(W - 24, x0 + step * n + 12)) - l0).toFixed(1) + "px";
  putAt(box.querySelector(".c-zero"), l0 - 10, zero);
  putAt(box.querySelector(".c-bots"), l0 - 10, zero + 40);
  const items = [], some = vals.some((v) => v);
  list.forEach((c, i) => {
    const g = box.querySelector('.c-g[data-key="' + CSS.escape(c.sym) + '"]'), cx = X(i), glow = (p.glow[c.sym] || 0) * 0.2;
    const full = vals[i] * scale, y = full * p.grow, dir = isNum(c.net) ? direction(c.net, 0) : "flat", up = Math.max(0, y);
    items.push({ kind: "clay", x: cx, lo: 0, hi: CAP, color: C.cap, bevel: 0.045, glow });
    const loud = c.key || !some;
    if (y < -0.5) items.push({ kind: "clay", x: cx, lo: y, hi: 0, size: 0.9, color: loud ? C.bad : C.badQuiet, fall: isLight() ? 0.2 : 0.5, glow });
    if (y > 0.5) items.push({ kind: "clay", x: cx, lo: CAP, hi: CAP + y, size: 0.9, color: loud ? C.good : C.goodQuiet, glow });
    standIcon(g.querySelector("img[data-stand]"), cw * 0.74, cx, zero - CAP - up + ppu * 0.2);
    const fig = g.querySelector(".c-fig"), text = isNum(c.net) ? money(c.net, { sign: true, dp: 0 }) : "\u2013";
    fig.className = "c-fig num " + dir;
    fig.style.opacity = p.grow < 1 ? p.grow.toFixed(2) : "";
    setHtml(fig, esc(text));
    const len = isNum(c.net) ? money(c.net, { sign: true, dp: 0 }).length : 1, wide = !tight && i === n - 1 ? END - 18 : 0, room = tight ? step - 6 : step - cw - 14 + wide;
    fig.style.fontSize = Math.min(tight ? (c.key ? 24 : 20) : c.key ? 46 : 34, room / (len * 0.55)).toFixed(1) + "px";
    // every figure on one row: beside its bar just under the line, or along the foot of the panel on a phone
    if (tight) putAt(fig, cx, H - 84); else putAt(fig, cx + cw / 2 + 9, zero + 40);
    const sp = g.querySelector(".m-sp"), id = g.querySelector(".m-id");
    const sw = tight ? step - 16 : step - 34, sh = tight ? 34 : 84, sy = tight ? 82 : zero0 - 212;
    putAt(sp, tight ? cx - sw / 2 : cx - cw / 2, sy);
    sp.style.width = sw.toFixed(1) + "px"; sp.style.height = sh + "px";
    if (tight) putAt(id, cx, 10); else putAt(id, cx + cw / 2 + 9, zero0 - 18);
    putAt(g.querySelector(".c-lab"), tight ? cx : cx - cw / 2, H - (tight ? 58 : 80));
    const hit = g.querySelector(".c-hit"), l = tight ? cx - step / 2 + 2 : cx - cw / 2 - 14, t = tight ? 2 : sy - 18;
    putAt(hit, l, t);
    hit.style.width = (step - (tight ? 4 : 5) + (wide && END + 8)).toFixed(1) + "px";
    hit.style.height = (H - (tight ? 6 : 22) - t).toFixed(1) + "px";
  });
  paintColumns(p, { w: W, h: H, ppu, oy: zero, items });
}
/** A press on a market opens its row in the trades below; pointing along its line reads the price at that time. */
function bindMarkets() {
  columnPanel("markets", layoutMarkets);
  const box = $("markets");
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".c-hit");
    if (b) focusTrades(b.dataset.sym);
  });
  const clear = () => {
    const id = box.querySelector(".m-id[data-at]");
    if (!id) return;
    id.removeAttribute("data-at");
    id.innerHTML = id._h;
    box.querySelectorAll(".m-cur").forEach((x) => x.remove());
  };
  box.addEventListener("pointermove", (e) => {
    const g = e.target.closest && e.target.closest(".c-g"), sp = g && g.querySelector(".m-sp"), c = g && (ui.columns || []).find((x) => x.sym === g.dataset.key);
    const r = sp && sp.getBoundingClientRect();
    if (!r || !c || c.rel.length < 2 || e.clientY > r.bottom + 6 || e.clientX < r.left - 4 || e.clientX > r.right + 4) { clear(); return; }
    const id = g.querySelector(".m-id");
    if (!id.hasAttribute("data-at")) { clear(); id.setAttribute("data-at", ""); }
    const last = c.rel.length - 1, k = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * last), mins = (last - k) * 15;
    id.querySelector(".v").textContent = price(c.series[k]);
    id.querySelector(".c").textContent = mins === 0 ? "now" : mins < 60 ? mins + "m ago" : Math.round(mins / 60) + "h ago";
    let cur = sp.querySelector(".m-cur");
    if (!cur) { cur = document.createElement("i"); cur.className = "m-cur"; sp.appendChild(cur); }
    cur.style.left = ((k / last) * 100).toFixed(2) + "%";
    cur.style.top = (5 + (1 - (c.rel[k] - c.lo) / (c.hi - c.lo || 1)) * 90).toFixed(2) + "%";
  });
  box.addEventListener("pointerleave", clear);
}
/** Bring one market's trades forward: scroll to them, mark its row, quiet the others until Escape or a press elsewhere. */
function focusTrades(sym) {
  if (ui.tab === "log") { ui.tab = ui.logKind === "live" ? "trades" : "replay"; ui.tabChosen = true; }
  ui.focusSym = sym;
  renderActivity();
  markTrades();
  $("activity").scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  const row = document.querySelector("#act-body .tl-row.pick");
  if (row) row.focus({ preventScroll: true });
}
function markTrades() {
  const tl = document.querySelector("#act-body .tl.ord");
  if (!tl) return;
  let hit = false;
  tl.querySelectorAll(".tl-row").forEach((r) => { const on = r.dataset.sym === ui.focusSym; hit = hit || on; r.classList.toggle("pick", on); if (on) r.tabIndex = -1; else r.removeAttribute("tabindex"); });
  tl.classList.toggle("picking", hit);
}
function clearTradesPick() { if (ui.focusSym) { ui.focusSym = null; markTrades(); } }
function flash(el, up) {
  if (!el) return;
  el.classList.remove("flash-up", "flash-down");
  void el.offsetWidth;
  el.classList.add(up ? "flash-up" : "flash-down");
  clearTimeout(el._ft);
  el._ft = setTimeout(() => el.classList.remove("flash-up", "flash-down"), 1400);
}

// ---------- motion: first-sight reveals and count-ups (every one skipped under reduced motion) ----------
function tween(ms, step, done) {
  const t0 = performance.now();
  const f = (now) => { const k = Math.min(1, (now - t0) / ms); step(1 - Math.pow(1 - k, 3)); if (k < 1) requestAnimationFrame(f); else if (done) done(); };
  requestAnimationFrame(f);
}
/** Count a number's text from one value to another; the final text is always the exact formatted value. */
function countUp(el, from, to, fmt, ms) {
  if (!el || !isNum(to)) return;
  const tok = (el._cu = (el._cu || 0) + 1);
  if (reduced || !isNum(from) || from === to) { el.textContent = fmt(to); return; }
  el.textContent = fmt(from);
  tween(ms || 700, (e) => { if (el._cu === tok) el.textContent = fmt(from + (to - from) * e); }, () => { if (el._cu === tok) el.textContent = fmt(to); });
}
const fmtVal = (v) => fmtNum(Math.abs(v), 2, 2);
/**
 * A block's charts draw in (lines wipe, bars grow, numbers count up) the first time its top passes 82% of the
 * viewport height. Checked on scroll and resize, so a jump past a block (a link, a fast fling) still reveals it.
 */
const pendingReveal = new Set();
let revealRaf = 0;
function checkReveal() {
  revealRaf = 0;
  for (const el of pendingReveal) {
    if (!el.isConnected) { pendingReveal.delete(el); continue; }
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.top < innerHeight * (el._line || 0.82) && r.left < innerWidth + 40) { pendingReveal.delete(el); reveal(el); }
  }
}
const queueReveal = () => { if (!revealRaf && pendingReveal.size) revealRaf = requestAnimationFrame(checkReveal); };
addEventListener("scroll", queueReveal, { passive: true, capture: true });
addEventListener("resize", queueReveal, { passive: true });
function reveal(el) {
  el.classList.remove("rv-wait");
  if (el._onReveal) el._onReveal();
  if (reduced) { el.classList.add("rv-done"); return; }
  el.classList.add("rv");
  el.querySelectorAll("[data-cu]").forEach((n) => countUp(n, 0, +n.dataset.cu, fmtVal, 700));
  setTimeout(() => { el.classList.add("rv-done"); el.classList.remove("rv"); }, 1300);
}
function watchReveal(el) {
  if (!el || el._rvw) return;
  el._rvw = true;
  if (reduced) { el.classList.add("rv-done"); return; }
  el.classList.add("rv-wait");
  pendingReveal.add(el);
  queueReveal();
}

// ---------- trades: a timeline per market (buys, sells, time held); the table lives behind Log ----------
const SIDE_SVG = { buy: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 11.5V2.5M3 6.5l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sell: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2.5v9M3 7.5l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' };
/** The signal behind a trade in plain words; the engine's exact rule stays in the Log. */
function signalTag(reason, side) {
  const r = String(reason || "");
  if (/^EMA .*crossed above/i.test(r)) return "Trend turned up";
  if (/^EMA .*crossed below/i.test(r)) return "Trend turned down";
  if (/^trailing stop/i.test(r)) return "Locked in after a drop";
  if (/^stop-loss/i.test(r)) return "Cut a loss";
  if (/^z-score .*below/i.test(r)) return "Price dipped";
  if (/^z-score .*above/i.test(r)) return "Price spiked";
  if (/reverted to mean|back to/i.test(r)) return "Price bounced back";
  return side === "buy" ? "Entry" : "Exit";
}
function periodTrades(kind) {
  const d = ui.data;
  return kind === "live" ? d.trades || [] : (d.backtest && d.backtest.trades) || [];
}
function periodStats(kind) {
  const d = ui.data, bt = d.backtest;
  let trades, win;
  if (kind === "replay") {
    if (!bt || !bt.account) return null;
    const ss = bt.strategies || [];
    trades = bt.account.trades;
    const tw = ss.reduce((x, s) => x + (isNum(s.win_rate) ? s.trades || 0 : 0), 0);
    win = tw ? ss.reduce((x, s) => x + (isNum(s.win_rate) ? s.win_rate * (s.trades || 0) : 0), 0) / tw : null;
  } else {
    const ss = d.strategies || [];
    trades = ss.reduce((x, s) => x + (s.trades || 0), 0);
    const closed = ss.reduce((x, s) => x + (isNum(s.win_rate) ? s.closed_trades || 0 : 0), 0);
    win = closed ? ss.reduce((x, s) => x + (isNum(s.win_rate) ? s.win_rate * (s.closed_trades || 0) : 0), 0) / closed : null;
  }
  return { trades, win };
}
/** Width of a timeline track in pixels, for clustering markers that would overlap. */
function trackWidth() {
  const tr = document.querySelector("#act-body .tl-track");
  if (tr && tr.clientWidth) return tr.clientWidth;
  const body = $("act-body");
  return Math.max(160, (body.clientWidth || 1000) - (narrowQuery.matches ? 82 : 102));
}
function timeline(kind) {
  const d = ui.data, bt = d.backtest;
  const list = periodTrades(kind).slice().sort((a, b) => (toMs(a.time) || 0) - (toMs(b.time) || 0));
  let t0, t1;
  if (kind === "replay") { t0 = toMs(bt && bt.from); t1 = toMs(bt && bt.to); }
  else { t0 = toMs(d.account && d.account.inception); t1 = toMs(d.status && d.status.last_update) || Date.now(); }
  const times = list.map((t) => toMs(t.time)).filter((x) => x != null);
  if (t0 == null && times.length) t0 = Math.min(...times);
  if (t1 == null && times.length) t1 = Math.max(...times);
  if (t0 == null || t1 == null || t1 <= t0) { ui.tlAxis = null; return emptyBlock("empty", "No trades yet"); }
  if (times.length) {
    // the axis starts at the first trade shown, so no stretch of the track is empty by construction
    const first = Math.min(...times), last = Math.max(...times);
    t1 = Math.max(t1, last);
    t0 = Math.max(t0, first - (t1 - first) * 0.03);
    t0 = Math.min(t0, first);
    // a little air after the last result, so the newest stem never sits on the card's edge
    t1 += (t1 - t0) * 0.015;
  }
  const span = t1 - t0;
  ui.tlAxis = { kind, t0, t1 };
  const X = (t) => (((t - t0) / span) * 100).toFixed(3) + "%";
  const syms = (d.markets || []).map((m) => m.symbol);
  list.forEach((t) => { if (!syms.includes(t.symbol)) syms.push(t.symbol); });
  ui.tlTrades = list;
  // r20: a win-loss strip per market (Tufte): its closed trades in order, oldest to newest, one evenly spaced bar
  // each, up for a profit and down for a loss, the bar's length its dollars on one scale for every row. Even
  // spacing fills the row, so the eye reads the red/green balance (the heading's question) without hunting for
  // marks on an empty time axis. Rows denser than one bar per 9 px merge neighbours into one bar (their net).
  const sells = list.filter((t) => t.side === "sell" && isNum(t.realized_pnl));
  const tw = trackWidth();
  const groupsBy = {};
  for (const sym of syms) {
    const mine = sells.filter((t) => t.symbol === sym);
    const per = Math.max(1, Math.ceil(mine.length / Math.max(1, Math.floor(tw / 9))));
    const groups = [];
    for (let i = 0; i < mine.length; i += per) {
      const items = mine.slice(i, i + per);
      groups.push({ items, t0: toMs(items[0].time), t1: toMs(items[items.length - 1].time), pnl: items.reduce((x, t) => x + t.realized_pnl, 0) });
    }
    groupsBy[sym] = groups;
  }
  const all = Object.values(groupsBy).flat();
  const maxPnl = Math.max(1, ...all.map((g) => Math.abs(g.pnl)));
  // r21: a linear dollar scale (the sqrt scale made every bar look alike): a $5 trade is a stub, the worst a long bar
  const H = narrowQuery.matches ? 19 : 26;
  const stemH = (v) => Math.round(4 + H * Math.min(1, Math.abs(v) / maxPnl));
  // the two results worth naming, across every row: the biggest loss and the biggest win, labelled at their bars
  const worstG = all.filter((g) => g.pnl < 0).sort((a, b) => a.pnl - b.pnl)[0] || null;
  const bestG = all.filter((g) => g.pnl > 0).sort((a, b) => b.pnl - a.pnl)[0] || null;
  let rows = "";
  for (const sym of syms) {
    const closed = sells.filter((t) => t.symbol === sym);
    const net = closed.reduce((a, t) => a + t.realized_pnl, 0);
    const wins = closed.filter((t) => t.realized_pnl > 0).length;
    const groups = groupsBy[sym], n = groups.length;
    // one bar width for the whole strip: the densest row sets it, so bars compare like for like across rows
    let track = '<i class="tl-line"></i>';
    groups.forEach((g, i) => {
      const mid = (g.t0 + g.t1) / 2, res = direction(g.pnl, 2), h = stemH(g.pnl);
      const one = g.items.length === 1;
      const label = one ? "Sold " + coinName(sym) + ", " + fullTime(g.items[0].time) + ", " + money(g.pnl, { sign: true })
        : g.items.length + " sells in " + coinName(sym) + " around " + fullTime(mid) + ", " + money(g.pnl, { sign: true }) + " realized";
      const data = one ? ' data-i="' + list.indexOf(g.items[0]) + '"' : ' data-c="' + g.items.map((t) => list.indexOf(t)).join(",") + '"';
      const lx = ((i + 0.5) / n) * 100, star = g === worstG || g === bestG;
      track += '<button type="button" class="tl-m stem ' + res + (star ? " star" : "") + '" style="left:' + lx.toFixed(3) + "%;--h:" + h + 'px" data-t="' + Math.round(mid) + '"' + data + ' aria-label="' + esc(label) + '"></button>';
      // the tag goes on the side whose neighbour bar (same side of the line) is shorter, so it never covers a bar
      const clash = (k) => { const o = groups[k]; return !o ? 0 : direction(o.pnl, 2) === res ? stemH(o.pnl) : 0; };
      const flip = lx > 90 || (lx >= 10 && clash(i - 1) < clash(i + 1));
      if (star) track += '<span class="tl-ann ' + res + (flip ? " flip" : "") + '" style="left:' + lx.toFixed(3) + "%;--h:" + h + 'px" aria-hidden="true"><b>' + arrow(res) + esc(money(g.pnl, { sign: true, dp: 0 })) + "</b>" + (g === worstG ? "worst" : "best") + "</span>";
    });
    const idTitle = coinName(sym) + (closed.length ? ": " + wins + " of " + closed.length + " closed trades made money, " + money(net, { sign: true, dp: 0 }) + " realized" : "");
    // each row answers the heading's question for its market: the share of its closed trades that made money,
    // as a ring (won arc over a lost track) beside its figure
    const wp = closed.length ? (wins / closed.length) * 100 : 0;
    // r21: a market where every closed trade lost is the strip's most telling fact, so its row says it outright
    const allLost = closed.length >= 3 && wins === 0;
    const winHtml = '<span class="tl-net' + (allLost ? " lost" : "") + '" title="' + esc(idTitle) + '">' + (closed.length ? winRing(wp) + '<span class="tn"><b>' + esc(fmtNum(wp, 0, 0)) + "%</b><span>" + esc(allLost ? "all " + closed.length + " lost" : wins + " of " + closed.length) + "</span></span>" : "\u2013") + "</span>";
    rows += '<div class="tl-row' + (allLost ? " lost" : "") + '" data-sym="' + esc(sym) + '"><div class="tl-id" title="' + esc(idTitle) + '">' + icon(COIN_ICONS[sym] || "empty", 64, ' data-still data-badge data-fit="0.84"') + '<span class="sr-only">' + esc(idTitle) + "</span>" +
      '</div><div class="tl-track" style="--bw:' + Math.max(4, Math.min(22, (tw / Math.max(1, ...Object.values(groupsBy).map((x) => x.length))) * 0.56)).toFixed(1) + 'px">' + track + "</div>" + winHtml + "</div>";
  }
  // the strip runs in trade order, so its axis says so: the first trade's day on the left, the latest on the right
  const firstT = sells.length ? Math.min(...sells.map((t) => toMs(t.time))) : t0;
  const axis = '<div class="tl-axis"><span class="tl-gut"></span><div class="tl-ax ord" aria-hidden="true"><span class="s">' + esc(dateFmt.format(firstT)) + '</span><i class="ar"></i><span class="e">' + (kind === "live" ? "Now" : "Latest") + "</span></div></div>";
  return '<div class="tl ord">' + rows + axis + "</div>";
}
/** The hero's moment on the trades timeline: a playhead that follows the towers (and moves them when the track is pointed at). */
function updatePlayhead(v) {
  const tl = document.querySelector("#act-body .tl.ord");
  if (tl) {
    // r20: the strip runs in trade order, so the hero's moment shows as the trades not yet made at that time, dimmed
    const ax = ui.tlAxis, heroKind = ui.view === "live" ? "live" : "replay";
    const on = !!(ax && v && hero.pts.length && ax.kind === heroKind && !v.solo && v.frac < 0.999);
    tl.classList.toggle("past", on);
    tl.querySelectorAll(".tl-m").forEach((b) => b.classList.toggle("later", on && +b.dataset.t > v.t));
    return;
  }
  const el = document.querySelector("#act-body .tl-play");
  if (!el) return;
  const ax = ui.tlAxis, heroKind = ui.view === "live" ? "live" : "replay";
  if (!ax || !v || !hero.pts.length || ax.kind !== heroKind || v.solo || ui.tab === "log") { el.hidden = true; return; }
  const f = (v.t - ax.t0) / (ax.t1 - ax.t0);
  // at the present the playhead says nothing new (the track already ends there): it shows only while looking back
  if (f < -0.002 || f > 1.002 || v.frac > 0.999) { el.hidden = true; return; }
  el.hidden = false;
  el.style.setProperty("--f", Math.max(0, Math.min(1, f)).toFixed(4));
  const gap = gapPct(v.f, v.h), cls = direction(gap, 2);
  const end = v.frac > 0.999;
  el.className = "tl-play " + cls + (end ? " end" : " past") + (f > 0.8 ? " flip" : "");
  setHtml(el.querySelector(".tp-flag"), end ? "Now" : "<b>" + arrow(cls) + esc(signedNum(gap, 2)) + "%</b> " + esc(fullFmt.format(v.t)));
}
function tradeTip(btn) {
  const tip = $("tl-tip");
  if (!btn) { tip.hidden = true; return; }
  if (btn.dataset.c) {
    const items = btn.dataset.c.split(",").map((i) => (ui.tlTrades || [])[+i]).filter(Boolean);
    if (!items.length) { tip.hidden = true; return; }
    const lines = items.slice(0, 5).map((t) => {
      const sell = t.side === "sell";
      return '<div class="cl"><span class="side ' + (sell ? "sell" : "buy") + '">' + SIDE_SVG[sell ? "sell" : "buy"] + (sell ? "Sell" : "Buy") + "</span>" +
        '<span class="w">' + esc(fullTime(t.time)) + "</span>" + (sell && isNum(t.realized_pnl) ? '<span class="pp ' + direction(t.realized_pnl, 2) + '">' + esc(money(t.realized_pnl, { sign: true })) + "</span>" : "") + "</div>";
    }).join("") + (items.length > 5 ? '<div class="m">and ' + (items.length - 5) + " more</div>" : "");
    tip.innerHTML = '<div class="h"><b>' + esc(coinName(items[0].symbol)) + "</b><span class=\"muted\">" + items.length + " trades</span></div>" + lines;
    placeTradeTip(tip, btn);
    return;
  }
  const t = (ui.tlTrades || [])[+btn.dataset.i];
  if (!t) { tip.hidden = true; return; }
  const sell = t.side === "sell";
  const res = isNum(t.realized_pnl) ? '<span class="pp ' + direction(t.realized_pnl, 2) + '">' + arrow(direction(t.realized_pnl, 2)) + esc(money(t.realized_pnl, { sign: true })) + "</span>" : "";
  const s = strategies().find((x) => x.id === t.strategy);
  tip.innerHTML = '<div class="h"><span class="side ' + (sell ? "sell" : "buy") + '">' + SIDE_SVG[sell ? "sell" : "buy"] + (sell ? "Sell" : "Buy") + "</span><b>" + esc(coinName(t.symbol)) + "</b>" + res + "</div>" +
    '<div class="r">' + icon(STRAT_ICONS[t.strategy] || "hold", 28, " data-still") + "<span>" + esc(s ? plainName(s) : t.strategy) + ": " + esc(signalTag(t.reason, t.side)) + "</span></div>" +
    '<div class="m num">' + esc(money(t.notional, { dp: 0 })) + " at " + esc(price(t.price)) + " \u00B7 " + esc(fullTime(t.time)) + "</div>";
  watchIcons(tip);
  placeTradeTip(tip, btn);
}
function placeTradeTip(tip, btn) {
  tip.hidden = false;
  const card = tip.parentElement.getBoundingClientRect(), b = btn.getBoundingClientRect();
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  const x = Math.max(8, Math.min(card.width - tw - 8, b.left - card.left + b.width / 2 - tw / 2));
  let y = b.top - card.top - th - 10;
  if (y < 8) y = b.bottom - card.top + 10;
  tip.style.transform = "translate(" + x.toFixed(0) + "px," + y.toFixed(0) + "px)";
}
/** Buys whose position is still open: no later sell by the same strategy in the same market. */
function openBuys(list, positions) {
  const open = new Set();
  if (positions) {
    list.forEach((t) => { if (t.side === "buy" && positions.some((p) => p.strategy === t.strategy && p.symbol === t.symbol)) open.add(t); });
    const seen = new Set();
    list.forEach((t) => { if (open.has(t)) { const k = t.strategy + "|" + t.symbol; if (seen.has(k)) open.delete(t); seen.add(k); } });
    return open;
  }
  const sold = new Set();
  list.forEach((t) => {
    const k = t.strategy + "|" + t.symbol;
    if (t.side === "sell") sold.add(k);
    else if (!sold.has(k)) { open.add(t); sold.add(k); }
  });
  return open;
}
function pnlCell(v, openWord, title) {
  if (isNum(v)) { const dir = direction(v, 2); return '<span class="pp ' + dir + '"' + (title ? ' title="' + esc(title) + '"' : "") + ">" + arrow(dir) + esc(money(v, { sign: true })) + "</span>"; }
  return '<span class="pp none" title="' + esc(title || "") + '">' + esc(openWord) + "</span>";
}
function tradeRow(t, isOpen) {
  const buy = t.side === "buy";
  const pnl = isNum(t.realized_pnl) ? pnlCell(t.realized_pnl, "", "Realized on this sell, fees included")
    : pnlCell(null, isOpen ? "open" : "closed", isOpen ? "Still held: the result is realized when it sells" : "Entry: the result shows on the sell that closed it");
  const s = strategies().find((x) => x.id === t.strategy);
  return '<li class="trow">' +
    '<span class="side ' + (buy ? "buy" : "sell") + '">' + SIDE_SVG[buy ? "buy" : "sell"] + (buy ? "Buy" : "Sell") + "</span>" +
    '<span class="asset">' + icon(COIN_ICONS[t.symbol] || "empty", 32, " data-still") + "<b>" + esc(coinName(t.symbol)) + "</b></span>" +
    '<span class="amt num" title="' + esc("Size (notional): " + qty(t.qty) + " at " + price(t.price) + ", fee " + money(t.fee)) + '">' + esc(money(t.notional, { dp: 0 })) + "</span>" +
    '<span class="px num">' + esc(price(t.price)) + "</span>" +
    '<span class="pnl num">' + pnl + "</span>" +
    '<span class="why"><b>' + esc(s ? plainName(s) : t.strategy) + "</b> " + esc(t.reason || "") + "</span>" +
    agoTag(t.time) + "</li>";
}
const THEAD = '<li class="thead" aria-hidden="true"><span>Side</span><span>Asset</span><span class="r">Size</span><span class="r">Price</span><span class="r">Result</span><span>Robot and rule</span><span class="r">Age</span></li>';
function renderActivity() {
  const d = ui.data;
  const live = d.trades || [], rep = (d.backtest && d.backtest.trades) || [], ev = d.events || [];
  // the timeline follows the verdict: replay trades until the live fund is a day old
  if (!ui.tabChosen) ui.tab = (liveIsMeaningful(d) || !rep.length) && live.length ? "trades" : rep.length ? "replay" : "trades";
  if (ui.tab !== "log") ui.logKind = ui.tab === "trades" ? "live" : "replay";
  if (!ui.logKind) ui.logKind = ui.tab === "trades" ? "live" : "replay";
  document.querySelectorAll("#act-tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === ui.tab)));
  const kind = ui.tab === "log" ? ui.logKind : ui.tab === "trades" ? "live" : "replay";
  const st = periodStats(kind);
  const shown = periodTrades(kind).length;
  setHtml($("act-h"), st && isNum(st.win) ? '<span class="big">' + fmtNum(st.win, 0, 0) + '<small>%</small></span> <span class="say">of trades made money</span>' : '<span class="say">Trades</span>');
  const partial = st && isNum(st.trades) && st.trades > shown && ui.tab !== "log";
  // the count as a glyph and a meter: "100/144" when the track holds only the latest trades
  const stats = st ? '<span title="' + (partial ? "The track shows the latest " + shown + " of the period's " + st.trades + " trades" : "Trades in this period") + '">' +
    (partial ? "latest <b>" + esc(fmtNum(shown, 0, 0)) + "</b> of " + esc(fmtNum(st.trades, 0, 0)) + " trades"
      : "<b>" + esc(isNum(st.trades) ? fmtNum(st.trades, 0, 0) : "\u2013") + "</b> trades") + "</span>" : "";
  if ($("act-stats").innerHTML !== stats) $("act-stats").innerHTML = stats;
  // r19: two keys, each a bar and its arrow; the bar's length (dollars) is told by every bar's tooltip
  const key = ui.tab === "log" ? "" : '<span class="up" title="A closed trade that made money: a bar up, taller for more dollars"><i class="k bar up"></i>' + arrow("up") + 'Profit</span><span class="down" title="A closed trade that lost money: a bar down, longer for more dollars"><i class="k bar down"></i>' + arrow("down") + "Loss</span>" +
    '<span class="sz" title="One bar per closed trade, oldest to newest; a longer bar is more dollars"><i class="k scale"><i></i><i></i><i></i></i>$ size</span>';
  setHtml($("act-key"), key);
  let html = "", total = 0;
  if (ui.tab === "log") {
    const list = kind === "live" ? live : rep;
    total = list.length;
    const open = openBuys(list, kind === "live" ? d.positions || [] : null);
    const lim = ui.showAll ? list : list.slice(0, ROWS);
    const sorted = ev.slice().sort((a, b) => (toMs(b.time) || 0) - (toMs(a.time) || 0)).slice(0, ui.showAll ? 200 : 6);
    const lv = { warning: "warn", warn: "warn", error: "err" };
    html = '<div class="log-h">' + (kind === "live" ? "Paper fund trades" : "Replay trades") + "</div>" +
      (list.length ? '<ul class="rows">' + THEAD + lim.map((t) => tradeRow(t, open.has(t))).join("") + "</ul>" : emptyBlock("empty", "No trades yet")) +
      (sorted.length ? '<div class="log-h">Engine log</div><ul class="rows">' + sorted.map((e) => '<li class="ev"><i class="d ' + (lv[e.level] || "") + '" title="' + esc(e.level || "info") + '"></i><span>' + esc(e.message) + "</span>" + agoTag(e.time) + "</li>").join("") + "</ul>" : "");
  } else {
    html = timeline(kind);
  }
  const body = $("act-body");
  if (body._html !== html) { body.innerHTML = html; body._html = html; watchIcons(body); $("tl-tip").hidden = true; updatePlayhead(hero.shown); markTrades(); }
  watchReveal($("act-card"));
  const more = $("act-more");
  more.hidden = ui.tab !== "log" || total <= ROWS;
  more.textContent = ui.showAll ? "Show fewer" : "Show all " + total;
}
function emptyBlock(name, text) { return '<div class="empty">' + icon(name, 84) + "<span>" + esc(text) + "</span></div>"; }
function bindActivity() {
  $("act-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (!b) return;
    ui.tab = b.dataset.tab; ui.tabChosen = true; ui.showAll = false;
    renderActivity();
  });
  const body = $("act-body");
  body.addEventListener("pointerover", (e) => tradeTip(e.target.closest(".tl-m")));
  body.addEventListener("pointerout", (e) => { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest(".tl-m")) tradeTip(null); });
  body.addEventListener("focusin", (e) => tradeTip(e.target.closest(".tl-m")));
  body.addEventListener("focusout", () => tradeTip(null));
  addEventListener("keydown", (e) => { if (e.key === "Escape") clearTradesPick(); });
  addEventListener("pointerdown", (e) => { if (!e.target.closest(".tl-row.pick, #markets")) clearTradesPick(); });
  $("act-more").addEventListener("click", () => { ui.showAll = !ui.showAll; renderActivity(); });
  // pointing along a track moves the hero to that moment; leaving the timeline springs it back to now
  body.addEventListener("pointermove", (e) => {
    const ax = ui.tlAxis;
    const tr = (e.target.closest && e.target.closest(".tl-track")) || body.querySelector(".tl-track");
    if (!ax || !tr || !hero.pts.length || ax.kind !== (ui.view === "live" ? "live" : "replay")) return;
    if (!e.target.closest || !e.target.closest(".tl-track, .tl-ax")) { if (ui.tlScrub) { ui.tlScrub = false; releaseScrub(); } return; }
    const r = tr.getBoundingClientRect(), fx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    // the strip is in trade order: pointing at a bar moves the hero to that trade's moment
    const bars = tr.querySelectorAll(".tl-m");
    const t = bars.length ? +bars[Math.min(bars.length - 1, Math.floor(fx * bars.length))].dataset.t : ax.t0 + fx * (ax.t1 - ax.t0);
    ui.tlScrub = true;
    scrubTo((t - hero.t0) / (hero.t1 - hero.t0 || 1));
  });
  body.addEventListener("pointerleave", () => { if (ui.tlScrub) { ui.tlScrub = false; releaseScrub(); } });
  let lastW = 0;
  new ResizeObserver(() => {
    const w = Math.round(body.clientWidth / 24);
    if (w !== lastW && ui.data) { lastW = w; try { renderActivity(); } catch (err) { console.error(err); } }
  }).observe(body);
}

function renderFooter() {
  const d = ui.data;
  $("footer-src").textContent = d.mode === "demo" ? "Demo: synthetic prices" : "Kraken, Coinbase, Swissquote prices";
  const fi = $("f-ico");
  if (fi && !fi.firstChild) { fi.innerHTML = icon("paper", 112, ' data-still data-fit="0.9"'); watchIcons(fi); }
  // the version and start time stay one hover away
  $("footer-meta").textContent = "";
  $("footer-src").title = "v" + (d.version || "?") + (d.account && d.account.inception ? ", fund started " + fullTime(d.account.inception) : "");
  $("reset-capital").textContent = money(d.account && d.account.starting_capital, { dp: 0 });
  $("reset-replay").textContent = "The replay of the last week's " + dataWord(d) + " prices is kept.";
}

// ---------- sticky header: hairline and the compact verdict once the headline scrolls away ----------
function bindHeader() {
  const bar = document.querySelector(".topbar");
  let raf = 0;
  const update = () => {
    raf = 0;
    bar.classList.toggle("scrolled", scrollY > 4);
    const head = bar.getBoundingClientRect().bottom;
    const h = $("hero").getBoundingClientRect();
    $("hero").classList.toggle("tucked", h.top < head - 2);
    $("mini-verdict").hidden = !(h.bottom < head + 8) || !$("mini-verdict").innerHTML;
    bar.classList.toggle("verdict", !$("mini-verdict").hidden);
    // the phone tab bar marks the section under the upper third of the screen
    const tabs = [...document.querySelectorAll("#tabbar a")];
    if (tabs.length && tabs[0].offsetParent) {
      let cur = tabs[0];
      for (const a of tabs.slice(1)) { const t = document.querySelector(a.getAttribute("href")); if (t && t.getBoundingClientRect().top < innerHeight * 0.35) cur = a; }
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) cur = tabs[tabs.length - 1];
      for (const a of tabs) { const on = String(a === cur); if (a.getAttribute("aria-current") !== on) a.setAttribute("aria-current", on); }
    }
  };
  addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
  addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(update); });
  update();
}

// ---------- state + connection ----------
function onState(d) {
  if (!d || typeof d !== "object") return;
  ui.data = d;
  // warm the icon cache only after the first state: the stream and the scene must not queue behind images
  if (!ui.preloaded) { ui.preloaded = true; setTimeout(preloadIcons, 0); }
  chooseDefaultView();
  const sections = [renderHeader, renderBanners, renderHero, renderStrategies, renderMarkets, renderActivity, renderFooter];
  sections.forEach((fn) => { try { fn(); } catch (err) { console.error(fn.name, err); } });
}
function setConn(conn) {
  if (ui.conn === conn) return;
  ui.conn = conn;
  renderHeader();
  renderBanners();
}
let pollTimer = null, source = null;
async function poll() {
  try {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    onState(await res.json());
    if (ui.conn !== "stream") setConn(window.EventSource ? "polling" : "stream");
  } catch (err) {
    setConn("offline");
  }
}
function startPolling() { if (!pollTimer) { poll(); pollTimer = setInterval(poll, POLL_MS); } }
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
function connect() {
  if (!window.EventSource) { startPolling(); return; }
  source = new EventSource("/api/stream");
  source.addEventListener("state", (e) => {
    try { onState(JSON.parse(e.data)); } catch (err) { console.error(err); return; }
    stopPolling();
    setConn("stream");
  });
  source.onerror = () => {
    if (ui.conn === "stream" || ui.conn === "connecting") setConn("reconnecting");
    startPolling();
    if (source.readyState === EventSource.CLOSED) { source.close(); setTimeout(connect, 5000); }
  };
}

// ---------- reset dialog, theme, toast ----------
function bindReset() {
  const dlg = $("reset-dialog"), confirmBtn = $("reset-confirm"), err = $("reset-error");
  $("reset-btn").addEventListener("click", () => { err.textContent = ""; dlg.showModal(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  confirmBtn.addEventListener("click", async () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Resetting";
    err.textContent = "";
    try {
      const res = await fetch("/api/reset", { method: "POST", headers: { "X-MHF-Action": "reset" } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "The server refused (HTTP " + res.status + ").");
      ui.viewChosen = false; ui.tabChosen = false; ui.lastPrices = {}; hero.key = null;
      onState(body);
      dlg.close();
      toast("Fund reset. Starting fresh with " + money(body.account && body.account.starting_capital, { dp: 0 }) + " of paper money.");
    } catch (e) {
      err.textContent = "Reset failed: " + (e && e.message ? e.message : "could not reach the fund") + " Your fund is unchanged.";
    } finally {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "Reset fund";
    }
  });
}
let toastTimer = null;
function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4000);
}
function themeChanged() {
  refreshIcons();
  redrawColumns();
  if (hero.scene) { hero.scene.setTheme(sceneTheme()); layoutHero(); }
}
function bindTheme() {
  const btn = $("theme-btn"), order = ["auto", "light", "dark"];
  const current = () => document.documentElement.dataset.theme || "auto";
  const label = () => btn.setAttribute("aria-label", "Theme: " + (current() === "auto" ? "automatic" : current()) + ". Switch theme");
  label();
  btn.addEventListener("click", () => {
    const next = order[(order.indexOf(current()) + 1) % order.length];
    if (next === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
    try { localStorage.setItem("mhf-theme", next); } catch (e) { /* private mode */ }
    label();
    btn.title = "Theme: " + next;
    themeChanged();
  });
  lightQuery.addEventListener("change", themeChanged);
  motionQuery.addEventListener("change", () => {
    reduced = motionQuery.matches;
    document.querySelectorAll("img[data-icon]").forEach(applyIcon);
    if (reduced) Object.values(cols.panels).forEach((p) => { p.seen = true; p.grow = 1; kick(p); });
    if (reduced) { stopAnim(); if (hero.pts.length) { hero.pos = hero.pts.length - 1; display(heroTarget()); } }
  });
}

watchIcons(document);
// robots and coins hold a steady pose and move only while their column is pointed at or focused
function hoverIcons(card, on) { card.querySelectorAll("img[data-hover]").forEach((img) => { img._hover = on; applyIcon(img); }); }
bindHero();
bindStrategies();
bindMarkets();
bindActivity();
bindReset();
bindTheme();
bindHeader();
setInterval(updateClock, 1000);
connect();
initScene().then(initColumns);
