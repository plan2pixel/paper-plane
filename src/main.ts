import { sfx, setMuted, isMuted, unlockAudio } from "./sound";
import { store } from "./store";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

type Mode = "classic" | "gentle";
type State = "menu" | "countdown" | "playing" | "crashing" | "paused" | "over";

interface Gap {
  x: number;
  baseY: number; // centre of the gap
  y: number;
  size: number;
  phase: number;
  sway: number; // how far the gap drifts up and down
  passed: boolean;
  clearance: number; // closest the plane came while inside this gap
  star: { y: number; taken: boolean } | null;
  seed: number;
}

const WORLD_H = 600;
const GROUND = WORLD_H - 34;
const GAP_W = 74;
const PLANE_R = 11;

const MODES: Record<Mode, { gravity: number; lift: number; speed: number; speedUp: number; maxSpeed: number; gap: number; minGap: number; stars: [number, number, number] }> = {
  classic: { gravity: 1050, lift: 2350, speed: 210, speedUp: 3, maxSpeed: 370, gap: 215, minGap: 150, stars: [10, 25, 50] },
  gentle: { gravity: 780, lift: 1750, speed: 160, speedUp: 1.2, maxSpeed: 230, gap: 270, minGap: 215, stars: [5, 15, 30] },
};

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("game");
const ctx = canvas.getContext("2d")!;
const ui = {
  hud: $("hud"), score: $("hud-score"), dist: $("hud-dist"), stars: $("hud-stars"),
  mute: $("btn-mute"), toast: $("toast"), countdown: $("countdown"), holdHint: $("hold-hint"),
  start: $("screen-start"), pauseScreen: $("screen-pause"), over: $("screen-over"),
  startBest: $("start-best"), pauseStats: $("pause-stats"),
  overTitle: $("over-title"), overStars: $("over-stars"), overScore: $("over-score"), overNewBest: $("over-newbest"), overStats: $("over-stats"),
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let WW = 1000, scale = 1, offX = 0, offY = 0, dpr = 1;
let state: State = "menu";
let mode: Mode = (store.get("mode") as Mode) || "classic";

let planeX = 260, planeY = WORLD_H / 2, vy = 0, angle = 0, spin = 0;
let holding = false;
let speed = 200, distance = 0, scroll = 0, playTime = 0;
let gaps: Gap[] = [];
let trail: { x: number; y: number }[] = [];
let puffs: { x: number; y: number; r: number; life: number }[] = [];
let score = 0, starsGot = 0, nearMisses = 0;
let countdownT = 0, countdownN = 0, crashT = 0, hintT = 0, toastTimer = 0, liftSoundT = 0;
let last = performance.now();

const cfg = () => MODES[mode];

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function layout() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth, h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  WW = Math.max(340, Math.min(1300, WORLD_H * (w / h)));
  scale = Math.min(w / WW, h / WORLD_H);
  offX = (w - WW * scale) / 2;
  offY = (h - WORLD_H * scale) / 2;
  planeX = Math.min(WW * 0.3, 280);
}

// ---------------------------------------------------------------------------
// Gaps
// ---------------------------------------------------------------------------

function gapSize() {
  const c = cfg();
  return Math.max(c.minGap, c.gap - score * 1.6);
}

function addGap(x: number) {
  const size = gapSize();
  const margin = 40 + size / 2;
  const prev = gaps[gaps.length - 1];
  // Keep each gap within reach of the last one
  const reach = 190;
  const lo = Math.max(margin, prev ? prev.baseY - reach : margin);
  const hi = Math.min(GROUND - margin, prev ? prev.baseY + reach : GROUND - margin);
  const y = lo + Math.random() * Math.max(0, hi - lo);
  const sway = mode === "classic" && score >= 15 && Math.random() < Math.min(0.6, 0.2 + score * 0.01) ? 30 + Math.random() * 30 : 0;
  const star = Math.random() < 0.45 ? { y: y + (Math.random() - 0.5) * size * 0.4, taken: false } : null;
  gaps.push({ x, baseY: y, y, size, phase: Math.random() * 6, sway, passed: false, clearance: Infinity, star, seed: Math.random() * 1000 });
}

function spacing() { return 300 + speed * 0.45; }

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

const show = (el: HTMLElement, on: boolean) => { el.hidden = !on; };

function goMenu() {
  state = "menu";
  gaps = [];
  trail = [];
  holding = false;
  speed = 160;
  show(ui.start, true); show(ui.pauseScreen, false); show(ui.over, false); show(ui.hud, false); show(ui.countdown, false); show(ui.holdHint, false);
  renderStart();
}

function startGame() {
  unlockAudio();
  const c = cfg();
  planeY = WORLD_H * 0.42; vy = 0; angle = 0; spin = 0;
  speed = c.speed; distance = 0; playTime = 0;
  score = 0; starsGot = 0; nearMisses = 0;
  gaps = []; trail = []; puffs = [];
  holding = false;
  addGap(WW + 160);
  show(ui.start, false); show(ui.over, false); show(ui.pauseScreen, false); show(ui.hud, true);
  renderHud();
  hintT = 2.5;
  beginCountdown();
}

function beginCountdown() {
  state = "countdown";
  holding = false;
  countdownN = 3;
  countdownT = 0.75;
  show(ui.countdown, true);
  ui.countdown.innerHTML = `<span>3</span>`;
  sfx.tick();
}

function pause() {
  if (state !== "playing" && state !== "countdown") return;
  state = "paused";
  holding = false;
  show(ui.countdown, false); show(ui.holdHint, false);
  ui.pauseStats.textContent = `${score} ${score === 1 ? "gap" : "gaps"} · ${Math.floor(distance)} m · ${starsGot} ★`;
  show(ui.pauseScreen, true);
  $<HTMLButtonElement>("btn-resume").focus({ preventScroll: true });
}

function resume() {
  if (state !== "paused") return;
  show(ui.pauseScreen, false);
  last = performance.now();
  beginCountdown();
}

function crash() {
  if (state !== "playing") return;
  state = "crashing";
  crashT = 0.9;
  spin = vy < 0 ? -9 : 9;
  holding = false;
  sfx.crash();
  for (let i = 0; i < 18; i++) puffs.push({ x: planeX, y: planeY, r: 4 + Math.random() * 10, life: 0.6 + Math.random() * 0.5 });
  show(ui.holdHint, false);
}

function endGame(title: string) {
  if (state === "over") return;
  state = "over";
  holding = false;
  show(ui.pauseScreen, false); show(ui.countdown, false); show(ui.hud, false); show(ui.holdHint, false);

  const key = `best-${mode}`;
  const prev = Number(store.get(key) || 0);
  const isBest = score > prev;
  if (isBest) store.set(key, String(score));
  const best = Math.max(prev, score);
  if (isBest) sfx.best(); else sfx.over();

  const [s1, s2, s3] = cfg().stars;
  const stars = score >= s3 ? 3 : score >= s2 ? 2 : score >= s1 ? 1 : 0;

  ui.overTitle.textContent = title;
  ui.overScore.textContent = String(score);
  ui.overNewBest.hidden = !isBest;
  ui.overStars.innerHTML = [0, 1, 2].map(() => `<span>⭐</span>`).join("");
  ui.overStars.querySelectorAll("span").forEach((s, i) => { if (i < stars) setTimeout(() => s.classList.add("on"), 250 + i * 280); });

  const tiles: [string, string][] = [
    ["Gaps flown", String(score)],
    ["Stars collected", String(starsGot)],
    ["Distance", `${Math.floor(distance)} m`],
    ["Near misses", String(nearMisses)],
    ["Time flying", fmtTime(playTime)],
    ["Best", String(best)],
  ];
  ui.overStats.innerHTML = tiles.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  show(ui.over, true);
  $<HTMLButtonElement>("btn-again").focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------

function update(dt: number) {
  if (toastTimer > 0 && (toastTimer -= dt) <= 0) ui.toast.classList.remove("show");
  for (const p of puffs) { p.life -= dt; p.r += 20 * dt; p.x -= speed * dt * 0.5; }
  puffs = puffs.filter((p) => p.life > 0);

  if (state === "menu") {
    scroll += 120 * dt;
    planeY = WORLD_H * 0.42 + Math.sin(performance.now() / 700) * 30;
    angle = Math.cos(performance.now() / 700) * 0.15;
    return;
  }

  if (state === "countdown") {
    planeY += Math.sin(performance.now() / 300) * 0.3;
    countdownT -= dt;
    if (countdownT <= 0) {
      countdownN--;
      if (countdownN > 0) { ui.countdown.innerHTML = `<span>${countdownN}</span>`; countdownT = 0.75; sfx.tick(); }
      else if (countdownN === 0) { ui.countdown.innerHTML = `<span>Go!</span>`; countdownT = 0.45; sfx.go(); }
      else { show(ui.countdown, false); state = "playing"; if (hintT > 0) show(ui.holdHint, true); }
    }
    return;
  }

  if (state === "crashing") {
    vy += cfg().gravity * dt;
    planeY = Math.min(GROUND - 6, planeY + vy * dt);
    angle += spin * dt;
    crashT -= dt;
    if (crashT <= 0) endGame("Crash landing!");
    return;
  }

  if (state !== "playing") return;

  const c = cfg();
  playTime += dt;
  if (hintT > 0 && (hintT -= dt) <= 0) show(ui.holdHint, false);

  // Flight
  vy += (c.gravity - (holding ? c.lift : 0)) * dt;
  vy = Math.max(-380, Math.min(470, vy));
  planeY += vy * dt;
  if (planeY < PLANE_R + 4) { planeY = PLANE_R + 4; vy = Math.max(vy, 0); }
  const target = Math.atan2(vy, speed * 1.4);
  angle += (target - angle) * Math.min(1, dt * 12);
  if (holding && (liftSoundT -= dt) <= 0) { liftSoundT = 0.25; sfx.lift(); }

  // Scroll
  const move = speed * dt;
  scroll += move;
  distance += move / 20;
  for (const g of gaps) {
    g.x -= move;
    if (g.sway) g.y = g.baseY + Math.sin(playTime * 1.4 + g.phase) * g.sway;
  }
  if (gaps.length && gaps[0].x < -GAP_W) gaps.shift();
  const lastGap = gaps[gaps.length - 1];
  if (!lastGap || lastGap.x < WW + 40 - spacing()) addGap((lastGap ? lastGap.x : WW) + spacing());

  trail.push({ x: planeX, y: planeY });
  if (trail.length > 26) trail.shift();
  for (const t of trail) t.x -= move;

  // Collisions
  if (planeY > GROUND - PLANE_R) { planeY = GROUND - PLANE_R; crash(); return; }
  for (const g of gaps) {
    const left = g.x - GAP_W / 2, right = g.x + GAP_W / 2;
    const top = g.y - g.size / 2, bottom = g.y + g.size / 2;
    if (planeX + PLANE_R > left && planeX - PLANE_R < right) {
      const clear = Math.min(planeY - PLANE_R - top, bottom - (planeY + PLANE_R));
      g.clearance = Math.min(g.clearance, clear);
      // Forgiving hit test: the corners of the clouds are soft
      if (hitsRect(left + 6, 0, right - 6, top - 4) || hitsRect(left + 6, bottom + 4, right - 6, GROUND)) { crash(); return; }
    }
    if (g.star && !g.star.taken && Math.hypot(planeX - g.x, planeY - starY(g)) < PLANE_R + 16) {
      g.star.taken = true;
      starsGot++;
      sfx.star();
      for (let i = 0; i < 8; i++) puffs.push({ x: g.x, y: starY(g), r: 3, life: 0.4 });
      renderHud();
    }
    if (!g.passed && g.x + GAP_W / 2 < planeX - PLANE_R) {
      g.passed = true;
      score++;
      if (g.clearance < 14) { nearMisses++; showToast("Close one!", 0.8); }
      sfx.pass(score);
      speed = Math.min(c.maxSpeed, speed + c.speedUp);
      if (score % 10 === 0) showToast(`${score} gaps!`, 1.2);
      renderHud();
    }
  }
  ui.dist.textContent = `${Math.floor(distance)} m`;
}

function starY(g: Gap) { return g.star ? g.y + (g.star.y - g.baseY) : 0; }

function hitsRect(x1: number, y1: number, x2: number, y2: number) {
  const cx = Math.max(x1, Math.min(planeX, x2));
  const cy = Math.max(y1, Math.min(planeY, y2));
  return Math.hypot(planeX - cx, planeY - cy) < PLANE_R;
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

function renderHud() {
  ui.score.textContent = String(score);
  ui.stars.textContent = starsGot ? `★ ${starsGot}` : "";
  ui.mute.textContent = isMuted() ? "🔇" : "🔊";
}

function renderStart() {
  document.querySelectorAll<HTMLButtonElement>(".mode").forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", String(on));
  });
  const best = Number(store.get(`best-${mode}`) || 0);
  ui.startBest.textContent = best ? `Your best${mode === "gentle" ? " in Gentle" : ""}: ${best} ${best === 1 ? "gap" : "gaps"}` : "";
}

function showToast(text: string, secs = 1.2) {
  ui.toast.textContent = text;
  ui.toast.classList.add("show");
  toastTimer = secs;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const SKIES: [string, string, string][] = [
  // top, bottom, far hills
  ["#5fb8ec", "#cdeefc", "#8cc9a8"],
  ["#ff9a76", "#ffe0a8", "#c98a8a"],
  ["#0f2a4a", "#2c5b8c", "#1d3c5c"],
  ["#5fb8ec", "#cdeefc", "#8cc9a8"],
];

function sky(): [string, string, string] {
  const cycle = 600; // metres per time of day
  const t = (distance / cycle) % 3;
  const i = Math.floor(t), f = smooth(t - i);
  return [mix(SKIES[i][0], SKIES[i + 1][0], f), mix(SKIES[i][1], SKIES[i + 1][1], f), mix(SKIES[i][2], SKIES[i + 1][2], f)];
}

function draw() {
  const w = canvas.width, h = canvas.height;
  const [top, bottom, hills] = sky();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offX, dpr * offY);
  // Allow the scene to spill into any letterbox space
  const extraL = offX / scale + 2, extraR = WW + offX / scale + 2;

  // Sun or moon
  const night = top === SKIES[2][0];
  ctx.fillStyle = night ? "rgba(255,250,230,.9)" : "rgba(255,245,200,.7)";
  circle(WW * 0.78, 110, 34);

  // Far background clouds
  ctx.fillStyle = "rgba(255,255,255,.35)";
  for (let i = 0; i < 6; i++) {
    const x = mod(i * 260 - scroll * 0.15, WW + 300) - 150;
    puffCloud(x, 70 + ((i * 53) % 160), 0.8);
  }

  // Hills, two layers
  hillLayer(hills, 0.25, 150, 0.006, 0.5);
  hillLayer(mix(hills, "#000000", 0.15), 0.5, 95, 0.011, 1);

  // Gaps: white clouds hang from the top, storm clouds rise from below
  for (const gp of gaps) drawGap(gp);

  // Ground
  ctx.fillStyle = mix(hills, "#000000", 0.3);
  ctx.fillRect(-extraL, GROUND, extraR + extraL, WORLD_H - GROUND + 200);
  ctx.fillStyle = "rgba(255,255,255,.15)";
  for (let i = 0; i < 40; i++) ctx.fillRect(mod(i * 47 - scroll, WW + 60) - 30, GROUND + 8 + (i % 3) * 7, 14, 3);

  // Trail
  ctx.fillStyle = "rgba(255,255,255,.55)";
  trail.forEach((t, i) => { if (i % 2 === 0) circle(t.x - 14, t.y, (i / trail.length) * 2.6); });

  for (const p of puffs) { ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = "#ffffff"; circle(p.x, p.y, p.r); }
  ctx.globalAlpha = 1;

  drawPlane();
}

function hillLayer(color: string, speedF: number, height: number, freq: number, phase: number) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-400, WORLD_H);
  for (let x = -400; x <= WW + 400; x += 20) {
    const wx = x + scroll * speedF;
    const y = GROUND - height * (0.55 + 0.25 * Math.sin(wx * freq + phase) + 0.2 * Math.sin(wx * freq * 2.3 + phase * 3));
    ctx.lineTo(x, y);
  }
  ctx.lineTo(WW + 400, WORLD_H);
  ctx.closePath();
  ctx.fill();
}

function puffCloud(x: number, y: number, s: number) {
  circle(x, y, 26 * s); circle(x + 26 * s, y - 10 * s, 30 * s); circle(x + 56 * s, y, 24 * s);
  ctx.fillRect(x, y, 56 * s, 22 * s);
}

function drawGap(g: Gap) {
  const top = g.y - g.size / 2, bottom = g.y + g.size / 2;
  const t = performance.now() / 1000;

  // Top: a tower of white cloud puffs. Bottom: a grey storm cloud rising from the ground.
  cloudTower(g, top, -1, "#ffffff", "rgba(170,205,232,.5)");
  cloudTower(g, bottom, 1, "#5b6b82", "rgba(255,255,255,.12)");
  if (Math.sin(t * 3 + g.seed) > 0.985) {
    ctx.strokeStyle = "#ffe66d"; ctx.lineWidth = 4; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(g.x, bottom + 40); ctx.lineTo(g.x - 10, bottom + 70); ctx.lineTo(g.x + 6, bottom + 72); ctx.lineTo(g.x - 4, bottom + 104); ctx.stroke();
  }

  // Star
  if (g.star && !g.star.taken) {
    const sy = starY(g);
    ctx.save();
    ctx.translate(g.x, sy);
    ctx.rotate(Math.sin(t * 3 + g.seed) * 0.3);
    star(0, 0, 13, 6, "#ffd23f");
    ctx.restore();
  }
}

// Draws overlapping puffs from the gap edge outwards (dir -1 = up, 1 = down)
function cloudTower(g: Gap, edge: number, dir: number, fill: string, shade: string) {
  const left = g.x - GAP_W / 2;
  const end = dir < 0 ? -60 : GROUND + 40;
  const rnd = (i: number) => { const v = Math.sin(g.seed * 12.9 + i * 78.2) * 43758.5; return v - Math.floor(v); };
  ctx.fillStyle = fill;
  ctx.fillRect(left + 10, Math.min(edge + dir * 18, end), GAP_W - 20, Math.abs(end - edge - dir * 18));
  let i = 0;
  for (let y = edge - dir * 4 + dir * 14; dir < 0 ? y > end : y < end; y += dir * 26, i++) {
    const wob = (rnd(i) - 0.5) * 10;
    circle(left + 14 + wob, y, 17 + rnd(i + 3) * 6);
    circle(left + GAP_W - 14 + wob, y + dir * 10, 17 + rnd(i + 7) * 6);
    circle(g.x + wob * 0.5, y + dir * 4, 20 + rnd(i + 11) * 5);
  }
  ctx.fillStyle = shade;
  for (let k = 0; k < 3; k++) circle(left + 16 + k * 21, edge - dir * 10 + dir * 16, 7);
}

function star(x: number, y: number, R: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r : R;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(160,110,0,.6)"; ctx.lineWidth = 1.5; ctx.stroke();
}

function drawPlane() {
  ctx.save();
  ctx.translate(planeX, planeY);
  ctx.rotate(angle);
  // shadow wing
  ctx.fillStyle = "#c9dcea";
  ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(-18, -4); ctx.lineTo(-10, 10); ctx.closePath(); ctx.fill();
  // top wing
  ctx.fillStyle = "#fffdf7";
  ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(-20, -14); ctx.lineTo(-12, 2); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#7d99b3"; ctx.lineWidth = 1.5; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(-20, -14); ctx.lineTo(-12, 2); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(-14, -3); ctx.stroke();
  // little red stripe
  ctx.strokeStyle = "#ff5f6d"; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(-6, -8); ctx.lineTo(-3, -1); ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function circle(x: number, y: number, r: number) { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2); ctx.fill(); }
function mod(a: number, n: number) { return ((a % n) + n) % n; }
function smooth(t: number) { const s = Math.max(0, Math.min(1, (t - 0.7) / 0.3)); return s * s * (3 - 2 * s); }
function mix(a: string, b: string, f: number) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - f) + ((pb >> s) & 255) * f);
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}
function fmtTime(s: number) { const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`; }

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const canHold = () => state === "playing";
canvas.addEventListener("pointerdown", (e) => { if (canHold()) { holding = true; canvas.setPointerCapture?.(e.pointerId); } });
const letGo = () => { holding = false; };
canvas.addEventListener("pointerup", letGo);
canvas.addEventListener("pointercancel", letGo);
canvas.addEventListener("lostpointercapture", letGo);

const HOLD_KEYS = new Set([" ", "Spacebar", "ArrowUp", "w", "W"]);
window.addEventListener("keydown", (e) => {
  if (HOLD_KEYS.has(e.key) && (state === "playing" || state === "countdown" || state === "crashing")) {
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (canHold()) holding = true;
  }
  if (e.key === "p" || e.key === "P" || e.key === "Escape") {
    if (state === "playing" || state === "countdown") pause();
    else if (state === "paused") resume();
  }
});
window.addEventListener("keyup", (e) => {
  if (HOLD_KEYS.has(e.key)) { holding = false; if (state === "playing" || state === "countdown" || state === "crashing") e.preventDefault(); }
});

document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
window.addEventListener("blur", () => { holding = false; pause(); });
window.addEventListener("resize", layout);

document.querySelectorAll<HTMLButtonElement>(".mode").forEach((b) =>
  b.addEventListener("click", () => { mode = b.dataset.mode as Mode; store.set("mode", mode); renderStart(); }),
);
$("btn-start").addEventListener("click", startGame);
$("btn-pause").addEventListener("click", pause);
$("btn-resume").addEventListener("click", resume);
$("btn-restart").addEventListener("click", startGame);
$("btn-end").addEventListener("click", () => endGame("Landed safely"));
$("btn-pause-menu").addEventListener("click", goMenu);
$("btn-again").addEventListener("click", startGame);
$("btn-menu").addEventListener("click", goMenu);
ui.mute.addEventListener("click", () => { unlockAudio(); setMuted(!isMuted()); renderHud(); });

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

layout();
goMenu();
requestAnimationFrame(frame);

// Handy for automated checks
(window as unknown as { __game: object }).__game = {
  get state() { return state; },
  get score() { return score; },
  hold(on: boolean) { if (canHold() || !on) holding = on; },
  autopilot() {
    const g = gaps.find((x) => x.x + GAP_W / 2 > planeX - PLANE_R);
    const targetY = g ? g.y + 8 : WORLD_H / 2;
    holding = state === "playing" && (planeY > targetY + 4 ? vy > -120 : vy > 260);
  },
};
