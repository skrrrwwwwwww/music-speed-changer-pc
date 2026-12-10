/**
 * UI Music Speed Changer.
 *
 * Renderer ничего не знает про DSP: он шлёт команды аудиодвижку (python) и
 * рисует состояние, которое тот присылает событиями.
 */

const SPEED_MIN = 0.25;
const SPEED_MAX = 4.0;
const PITCH_MIN = -12;
const PITCH_MAX = 12;

/* ------------------------------------------------------------------ state */
const state = {
  track: null,
  peaks: null, // {buckets, channels, data: Int16Array (buckets*3*ch)}
  playing: false,
  position: 0,
  duration: 0,
  speed: 1,
  pitch: 0,
  linkPitch: true,
  volume: 0.9,
  loop: { enabled: false, start: 0, end: 0 },
  hasTrack: false,
  silent: false,
  silentMark: 0, // позиция A/B, взятая пользователем
  silentMarkB: null,
  dragging: null,
};

const el = {};
function byId(id) {
  return document.getElementById(id);
}

function cacheDom() {
  [
    'engine-status', 'track-title', 'track-sub', 'btn-open', 'btn-export',
    'wave', 'wave-hint', 'time-cur', 'time-total', 'loop-label',
    'knob', 'speed-value', 'speed-presets', 'pitch', 'pitch-value', 'pitch-presets',
    'link-pitch', 'pitch-panel', 'pitch-note',
    'btn-play', 'btn-stop', 'btn-prev', 'btn-next',
    'loop-toggle', 'btn-loop-mark', 'btn-loop-mark-b', 'btn-loop-clear',
    'device', 'theme', 'colors', 'bpm-row', 'bpm', 'bpm-apply', 'opt-autoplay',
    'btn-lib', 'library', 'lib-search', 'lib-refresh', 'lib-add', 'lib-close',
    'lib-list', 'lib-roots', 'lib-status', 'library-backdrop',
    'volume', 'volume-value', 'repeat-toggle', 'status-audio', 'status-engine', 'status-ffmpeg',
    'status-msg', 'export-overlay', 'export-bar', 'export-text',
  ].forEach((id) => {
    el[id] = byId(id);
  });
}

/* ---------------------------------------------------- выпадающие списки */
/**
 * Родной <select> на Linux рисует всплывающий список системными цветами:
 * светлый фон и синяя подсветка, которые не подчиняются ни теме
 * приложения, ни палитре рабочего стола. Поэтому показываем свой список
 * на CSS-переменных, а сам <select> остаётся хранилищем значения.
 */
const customSelects = [];

function setupCustomSelect(select) {
  if (!select || select.dataset.customSelect) return null;
  select.dataset.customSelect = '1';

  const wrap = document.createElement('span');
  wrap.className = 'cselect';
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add('cselect-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cselect-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const btnLabel = document.createElement('span');
  btnLabel.className = 'cselect-label';
  const arrow = document.createElement('span');
  arrow.className = 'cselect-arrow';
  arrow.textContent = '▾';
  arrow.setAttribute('aria-hidden', 'true');
  btn.append(btnLabel, arrow);
  wrap.appendChild(btn);

  const menu = document.createElement('div');
  menu.className = 'cselect-menu hidden';
  menu.setAttribute('role', 'listbox');
  document.body.appendChild(menu);

  const api = { select, wrap, btn, menu, open: false };
  customSelects.push(api);

  const render = () => {
    const current = select.selectedOptions[0] || select.options[0];
    btnLabel.textContent = current ? current.textContent : '';
    btn.disabled = select.disabled;
    btn.title = select.title || wrap.parentElement?.title || '';
    menu.replaceChildren();
    for (const opt of select.options) {
      const active = opt.selected || opt.value === select.value;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'cselect-item';
      item.dataset.value = opt.value;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(active));
      item.classList.toggle('is-active', active);

      const text = document.createElement('span');
      text.className = 'cselect-item-text';
      text.textContent = opt.textContent;
      const check = document.createElement('span');
      check.className = 'cselect-check';
      check.textContent = '✓';
      check.setAttribute('aria-hidden', 'true');
      item.append(text, check);

      item.addEventListener('click', () => {
        closeCustomSelect(api);
        if (select.value !== opt.value) {
          select.value = opt.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        btn.focus();
      });
      menu.appendChild(item);
    }
  };

  // Программное `select.value = ...` не шлёт событий — обновляем подпись сами.
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(select, 'value', {
    configurable: true,
    get() {
      return valueDesc.get.call(this);
    },
    set(v) {
      valueDesc.set.call(this, v);
      render();
    },
  });

  // Устройства пересобираются через innerHTML, disabled/title меняются кодом.
  new MutationObserver(() => render()).observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'title'],
  });

  api.render = render;
  api.close = () => closeCustomSelect(api);
  api.onDocPointerDown = (e) => {
    if (api.wrap.contains(e.target) || api.menu.contains(e.target)) return;
    closeCustomSelect(api);
  };
  api.onWindowChange = () => closeCustomSelect(api);

  btn.addEventListener('click', () => {
    if (api.open) closeCustomSelect(api);
    else openCustomSelect(api);
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openCustomSelect(api, e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openCustomSelect(api);
    } else if (e.key === 'Escape') {
      closeCustomSelect(api);
    }
  });

  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll('.cselect-item')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[Math.min(items.length - 1, i + 1)]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[Math.max(0, i - 1)]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCustomSelect(api);
      btn.focus();
    } else if (e.key === 'Tab') {
      closeCustomSelect(api);
    }
  });

  render();
  return api;
}

function openCustomSelect(api, direction = 0) {
  if (!api || api.open || api.select.disabled) return;
  for (const other of customSelects) if (other !== api) closeCustomSelect(other);
  api.render();
  api.menu.classList.remove('hidden');
  api.open = true;
  api.btn.setAttribute('aria-expanded', 'true');

  const r = api.btn.getBoundingClientRect();
  const margin = 8;
  // Длинные имена звуковых карт показываем целиком хотя бы в меню.
  const width = Math.max(120, Math.min(Math.max(r.width, 180), window.innerWidth - margin * 2, 360));
  api.menu.style.width = `${width}px`;
  const height = api.menu.offsetHeight;
  const left = Math.max(margin, Math.min(r.left, window.innerWidth - width - margin));
  // В нижней панели места снизу нет — раскрываем вверх, а если не влезло,
  // то вниз.
  let top = r.top - height - 6;
  if (top < margin) top = r.bottom + 6;
  api.menu.style.left = `${Math.round(left)}px`;
  api.menu.style.top = `${Math.round(top)}px`;

  const items = [...api.menu.querySelectorAll('.cselect-item')];
  let idx = items.findIndex((item) => item.classList.contains('is-active'));
  if (idx < 0) idx = 0;
  if (direction < 0) idx = Math.max(0, idx - 1);
  else if (direction > 0) idx = Math.min(items.length - 1, idx + 1);
  items[idx]?.focus();

  document.addEventListener('pointerdown', api.onDocPointerDown, true);
  window.addEventListener('resize', api.onWindowChange);
  window.addEventListener('blur', api.onWindowChange);
  window.addEventListener('scroll', api.onWindowChange, true);
}

function closeCustomSelect(api) {
  if (!api || !api.open) return;
  api.open = false;
  api.menu.classList.add('hidden');
  api.btn.setAttribute('aria-expanded', 'false');
  document.removeEventListener('pointerdown', api.onDocPointerDown, true);
  window.removeEventListener('resize', api.onWindowChange);
  window.removeEventListener('blur', api.onWindowChange);
  window.removeEventListener('scroll', api.onWindowChange, true);
}

function setupCustomSelects() {
  for (const select of document.querySelectorAll('select.select')) setupCustomSelect(select);
}

/* ------------------------------------------------------------------ utils */
function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec * 100) % 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function setStatus(text, kind = '') {
  el['status-msg'].textContent = text || '';
  el['status-msg'].style.color = kind === 'bad' ? 'var(--bad)' : kind === 'good' ? 'var(--good)' : '';
}

let statusTimer = null;
function flash(text, kind = '') {
  setStatus(text, kind);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => setStatus(''), 4000);
}

function send(cmd, args = {}) {
  return window.msc.cmd(cmd, args).catch((err) => {
    flash(err.message || String(err), 'bad');
    throw err;
  });
}

/* --------------------------------------------------------------- палитра */
/**
 * Цвета для canvas. Берём их из CSS-переменных, а не из констант: тогда
 * при смене темы (в т.ч. системной на лету) ручка и волна перекрашиваются
 * вместе с остальным интерфейсом.
 */
const palette = {};

function refreshPalette() {
  const cs = getComputedStyle(document.documentElement);
  const read = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  palette.accent = read('--accent', '#4ea1ff');
  palette.accent2 = read('--accent-2', '#7c5cff');
  palette.text = read('--text', '#e8ecf5');
  palette.waveBg = read('--canvas-bg', '#141824');
  palette.waveLine = read('--canvas-line', '#232a3a');
  palette.waveGrid = read('--canvas-grid', 'rgba(255,255,255,0.045)');
  palette.waveIdle = read('--wave-idle', '#3d4660');
  palette.playhead = read('--playhead', '#ffffff');
  palette.knobTrack = read('--knob-track', '#262c3a');
  palette.knobTick = read('--knob-tick', '#39415a');
  palette.knobCenter = read('--knob-center', '#171b26');
  palette.loopFill = read('--loop-fill', 'rgba(255,255,255,0.06)');
  palette.loopStroke = read('--loop-stroke', 'rgba(255,255,255,0.25)');
  palette.loopFillOn = read('--loop-fill-on', 'rgba(255,180,84,0.14)');
  palette.loopStrokeOn = read('--loop-stroke-on', 'rgba(255,180,84,0.85)');
}

function redrawThemedCanvases() {
  refreshPalette();
  drawKnob();
  drawWave();
}

/* ------------------------------------------------------- системные цвета */
/**
 * Режим «цвета как в системе»: main.js отдаёт Material-палитру рабочего
 * стола (rice/matugen, KDE, GNOME и т.п.), здесь она раскладывается по
 * токенам приложения. Если у палитры нет второй половины (светлой или
 * тёмной), она выводится из имеющейся — так тема и цвета остаются
 * независимыми настройками.
 */
const SYSTEM_VARS = [
  '--bg', '--bg-glow', '--panel', '--panel-2', '--line', '--text', '--muted',
  '--accent', '--accent-2', '--accent-down', '--accent-soft', '--accent-text',
  '--on-accent', '--on-good', '--good', '--good-down', '--warn', '--bad',
  '--btn-hover', '--btn-hover-line', '--chrome-bg', '--field-hover', '--backdrop',
  '--overlay-bg', '--panel-shadow', '--progress-track', '--library-bg',
  '--canvas-bg', '--canvas-line', '--canvas-grid', '--wave-idle', '--playhead',
  '--knob-track', '--knob-tick', '--knob-center', '--range-from', '--range-to',
  '--thumb-border', '--loop-fill', '--loop-stroke', '--loop-fill-on', '--loop-stroke-on',
];
const systemColors = { raw: null, tokens: null };

function parseColor(value) {
  if (typeof value !== 'string') return null;
  let v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(v)) v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  if (!/^#[0-9a-f]{6}$/.test(v)) return null;
  return { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16) };
}

function colorToHex(rgb) {
  const p = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${p(rgb.r)}${p(rgb.g)}${p(rgb.b)}`;
}

function mixColor(a, b, t) {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return a;
  return colorToHex({
    r: x.r + (y.r - x.r) * t,
    g: x.g + (y.g - x.g) * t,
    b: x.b + (y.b - x.b) * t,
  });
}

function colorAlpha(color, alpha) {
  const c = parseColor(color);
  return c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})` : color;
}

function colorLuminance(color) {
  const c = parseColor(color);
  if (!c) return 0;
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

function colorContrast(a, b) {
  const la = colorLuminance(a);
  const lb = colorLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function readableOn(color) {
  return colorContrast(color, '#ffffff') >= colorContrast(color, '#000000') ? '#ffffff' : '#000000';
}

function ensureContrast(color, bg, ratio = 4.5) {
  if (colorContrast(color, bg) >= ratio) return color;
  const toward = colorContrast('#ffffff', bg) >= colorContrast('#000000', bg) ? '#ffffff' : '#000000';
  for (let i = 1; i <= 20; i += 1) {
    const c = mixColor(color, toward, i / 20);
    if (colorContrast(c, bg) >= ratio) return c;
  }
  return toward;
}

/** Достраивает светлую или тёмную палитру из имеющейся. */
function derivePalette(p, target) {
  if (p.mode === target) return p;
  if (target === 'light') {
    const surface = mixColor(p.surface, '#ffffff', 0.94);
    const q = {
      mode: 'light',
      surface,
      surface_low: mixColor(p.surface_low, '#ffffff', 0.97),
      surface_container: mixColor(p.surface_container, '#ffffff', 0.985),
      surface_high: mixColor(p.surface_high, '#ffffff', 0.9),
      surface_highest: mixColor(p.surface_highest, '#ffffff', 0.85),
      on_surface: mixColor(p.on_surface, '#000000', 0.88),
      on_surface_variant: mixColor(p.on_surface_variant, '#000000', 0.58),
      outline: ensureContrast(mixColor(p.outline, '#000000', 0.3), surface, 2.5),
      outline_variant: mixColor(p.outline_variant, '#ffffff', 0.58),
      primary: ensureContrast(p.primary, surface, 4.5),
      secondary: ensureContrast(p.secondary, surface, 4.5),
      tertiary: ensureContrast(p.tertiary, surface, 4.5),
      error: ensureContrast(p.error, surface, 4.5),
    };
    q.on_primary = readableOn(q.primary);
    q.primary_container = mixColor(q.primary, '#ffffff', 0.8);
    q.on_primary_container = ensureContrast(q.primary, q.primary_container, 4.5);
    q.secondary_container = mixColor(q.secondary, '#ffffff', 0.82);
    return q;
  }
  const surface = mixColor(p.surface, '#000000', 0.93);
  const q = {
    mode: 'dark',
    surface,
    surface_low: mixColor(p.surface_low, '#000000', 0.9),
    surface_container: mixColor(p.surface_container, '#000000', 0.85),
    surface_high: mixColor(p.surface_high, '#000000', 0.72),
    surface_highest: mixColor(p.surface_highest, '#000000', 0.62),
    on_surface: mixColor(p.on_surface, '#ffffff', 0.87),
    on_surface_variant: mixColor(p.on_surface_variant, '#ffffff', 0.5),
    outline: mixColor(p.outline, '#ffffff', 0.2),
    outline_variant: mixColor(p.outline_variant, '#000000', 0.45),
    primary: ensureContrast(p.primary, surface, 4.5),
    secondary: ensureContrast(p.secondary, surface, 4.5),
    tertiary: ensureContrast(p.tertiary, surface, 4.5),
    error: ensureContrast(p.error, surface, 4.5),
  };
  q.on_primary = readableOn(q.primary);
  q.primary_container = mixColor(q.primary, surface, 0.7);
  q.on_primary_container = ensureContrast(q.primary, q.primary_container, 4.5);
  q.secondary_container = mixColor(q.secondary, surface, 0.75);
  return q;
}

/** Палитра -> CSS-переменные приложения. */
function paletteToTokens(p, mode) {
  const dark = mode === 'dark';
  const accent = p.primary;
  const accent2 = p.tertiary || p.secondary;
  const good = p.tertiary || p.secondary;
  return {
    '--bg': p.surface,
    '--bg-glow': dark ? mixColor(p.surface, p.on_surface, 0.07) : mixColor(p.surface, '#ffffff', 0.65),
    '--panel': p.surface_container,
    '--panel-2': p.surface_high,
    '--line': p.outline_variant,
    '--text': p.on_surface,
    '--muted': mixColor(p.on_surface_variant, p.surface, dark ? 0.22 : 0.3),
    '--accent': accent,
    '--accent-2': accent2,
    '--accent-down': dark ? mixColor(accent, p.surface, 0.3) : mixColor(accent, '#000000', 0.18),
    '--accent-soft': colorAlpha(accent, dark ? 0.16 : 0.12),
    '--accent-text': ensureContrast(accent, p.surface_container, 4.5),
    '--on-accent': ensureContrast(p.on_primary || readableOn(accent), accent, 4.5),
    '--on-good': readableOn(good),
    '--good': ensureContrast(good, p.surface, 4.5),
    '--good-down': mixColor(good, dark ? p.surface : '#000000', 0.25),
    '--warn': dark ? '#ffb454' : '#a86a0b',
    '--bad': ensureContrast(p.error, p.surface, 4.5),
    '--btn-hover': p.surface_high,
    '--btn-hover-line': p.outline,
    '--chrome-bg': colorAlpha(p.surface, dark ? 0.6 : 0.76),
    '--field-hover': colorAlpha(p.on_surface, dark ? 0.03 : 0.04),
    '--backdrop': dark ? 'rgba(0, 0, 0, 0.5)' : 'rgba(24, 34, 54, 0.25)',
    '--overlay-bg': colorAlpha(p.surface, dark ? 0.72 : 0.8),
    '--panel-shadow': dark ? '-8px 0 24px rgba(0, 0, 0, 0.45)' : '0 12px 32px rgba(30, 45, 80, 0.18)',
    '--progress-track': p.surface_high,
    '--library-bg': p.surface_low,
    '--canvas-bg': p.surface_low,
    '--canvas-line': p.outline_variant,
    '--canvas-grid': colorAlpha(p.on_surface, dark ? 0.045 : 0.07),
    '--wave-idle': mixColor(p.on_surface_variant, p.surface, dark ? 0.42 : 0.52),
    '--playhead': p.on_surface,
    '--knob-track': p.surface_highest,
    '--knob-tick': p.outline,
    '--knob-center': p.surface_low,
    '--range-from': p.surface_high,
    '--range-to': p.outline_variant,
    '--thumb-border': p.surface,
    '--loop-fill': colorAlpha(p.on_surface, dark ? 0.06 : 0.05),
    '--loop-stroke': colorAlpha(p.on_surface, dark ? 0.25 : 0.22),
    '--loop-fill-on': colorAlpha(accent2, dark ? 0.14 : 0.12),
    '--loop-stroke-on': colorAlpha(accent2, 0.8),
  };
}

function buildSystemTokens(raw) {
  const base = raw.palette;
  const light = derivePalette(base, 'light');
  const dark = derivePalette(base, 'dark');
  return { light: paletteToTokens(light, 'light'), dark: paletteToTokens(dark, 'dark') };
}

function applySystemTokens() {
  if (!systemColors.tokens) return;
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const tokens = systemColors.tokens[dark ? 'dark' : 'light'];
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(tokens)) style.setProperty(name, value);
}

function clearSystemTokens() {
  const style = document.documentElement.style;
  for (const name of SYSTEM_VARS) style.removeProperty(name);
}

/** Применяет выбранный режим цветов и перерисовывает канвасы. */
function syncSystemColors() {
  if (el.colors && el.colors.value === 'system' && systemColors.tokens) applySystemTokens();
  else clearSystemTokens();
  redrawThemedCanvases();
}

async function loadSystemColors() {
  if (!window.msc.systemColors) return false;
  try {
    const raw = await window.msc.systemColors();
    if (!raw || !raw.palette) {
      systemColors.raw = null;
      systemColors.tokens = null;
      return false;
    }
    systemColors.raw = raw;
    systemColors.tokens = buildSystemTokens(raw);
    return true;
  } catch {
    systemColors.raw = null;
    systemColors.tokens = null;
    return false;
  }
}

/* ------------------------------------------------------------------ knob */
const knob = {
  a0: Math.PI * 0.75, // начало дуги (225°)
  span: Math.PI * 1.5,
  dragging: false,
  startY: 0,
  startSpeed: 1,
};

function speedFromAngle(t) {
  // t: 0..1 по дуге ручки
  const v = SPEED_MIN * Math.pow(SPEED_MAX / SPEED_MIN, t);
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, v));
}

function angleToT(angle) {
  let a = angle;
  const a0 = knob.a0;
  const span = knob.span;
  while (a < a0) a += Math.PI * 2;
  return Math.min(1, Math.max(0, (a - a0) / span));
}

function drawKnob() {
  const c = el.knob;
  const dpr = window.devicePixelRatio || 1;
  const size = Math.round(c.getBoundingClientRect().width) || 200;
  if (c.width !== size * dpr) {
    c.width = size * dpr;
    c.height = size * dpr;
  }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.42;
  const t = angleToTInv(state.speed);

  // дуга
  ctx.lineWidth = 12;
  ctx.lineCap = 'round';
  ctx.strokeStyle = palette.knobTrack;
  ctx.beginPath();
  ctx.arc(cx, cy, R, knob.a0, knob.a0 + knob.span);
  ctx.stroke();

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, palette.accent);
  grad.addColorStop(1, palette.accent2);
  ctx.strokeStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, R, knob.a0, knob.a0 + knob.span * t);
  ctx.stroke();

  // деления
  ctx.strokeStyle = palette.knobTick;
  ctx.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    const a = knob.a0 + (knob.span * i) / 8;
    const r1 = R - 11;
    const r2 = R - (i % 4 === 0 ? 21 : 17);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
  }

  // указатель
  const a = knob.a0 + knob.span * t;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(a);
  ctx.fillStyle = palette.text;
  ctx.beginPath();
  ctx.moveTo(R - 3, 0);
  ctx.lineTo(R - 23, -5.5);
  ctx.lineTo(R - 23, 5.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // подложка круга
  ctx.fillStyle = palette.knobCenter;
  ctx.beginPath();
  ctx.arc(cx, cy, R - 30, 0, Math.PI * 2);
  ctx.fill();
}

/** Скорость -> положение на дуге ручки (логарифмическая шкала). */
function angleToTInv(speed) {
  const lo = Math.log(SPEED_MIN);
  const hi = Math.log(SPEED_MAX);
  return Math.min(1, Math.max(0, (Math.log(Math.max(SPEED_MIN, speed)) - lo) / (hi - lo)));
}

function setSpeed(value, { silentUi = false } = {}) {
  const v = Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(value * 100) / 100));
  state.speed = v;
  // Не затираем значение, пока пользователь его набирает.
  if (document.activeElement !== el['speed-value']) {
    el['speed-value'].value = fmt2(v);
  }
  drawKnob();
  el['speed-presets'].querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('is-active', Math.abs(Number(chip.dataset.speed) - v) < 0.005);
  });
  if (!silentUi) send('set', { param: 'speed', value: v });
}

function setupKnob() {
  const c = el.knob;
  const angleFromEvent = (e) => {
    const r = c.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };

  c.addEventListener('pointerdown', (e) => {
    // Клик по самой цифре — это ввод, а не вращение ручки.
    if (e.target !== c) return;
    c.setPointerCapture(e.pointerId);
    knob.dragging = true;
    knob.startY = e.clientY;
    knob.startSpeed = state.speed;
    c.style.cursor = 'ns-resize';
  });

  c.addEventListener('pointermove', (e) => {
    if (!knob.dragging) return;
    const dy = knob.startY - e.clientY;
    const fine = e.shiftKey ? 0.25 : 1;
    const travel = c.getBoundingClientRect().height || 200;
    // Полный диапазон шкалы — за `travel` пикселей.
    const t = angleToTInv(knob.startSpeed) + (dy / travel) * fine;
    const v = SPEED_MIN * Math.pow(SPEED_MAX / SPEED_MIN, Math.min(1, Math.max(0, t)));
    setSpeed(Math.round(v * 1000) / 1000);
  });

  const stop = (e) => {
    if (!knob.dragging) return;
    knob.dragging = false;
    try {
      c.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  c.addEventListener('pointerup', stop);
  c.addEventListener('pointercancel', stop);

  // Щелчок по дуге — переход к значению под курсором.
  c.addEventListener('dblclick', () => setSpeed(1));

  // Ввод скорости с клавиатуры прямо на цифре ручки.
  setupNumberField(el['speed-value'], {
    get: () => state.speed,
    set: (v) => setSpeed(v),
    min: SPEED_MIN,
    max: SPEED_MAX,
    bigStep: 0.1,
  });

  c.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const step = e.shiftKey ? 0.005 : 0.02;
      const mult = e.deltaY > 0 ? 1 - step : 1 + step;
      setSpeed(Math.round(state.speed * mult * 1000) / 1000);
    },
    { passive: false },
  );

  c.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') setSpeed(state.speed + 0.05);
    else if (e.key === 'ArrowDown') setSpeed(state.speed - 0.05);
    else return;
    e.preventDefault();
  });
  c.tabIndex = 0;

  // При изменении окна ручка меняет размер по CSS — перерисовываем её
  // в новом разрешении, иначе канвас растягивается и выглядит мыльным.
  new ResizeObserver(() => drawKnob()).observe(c);
}

/* ------------------------------------------------------------------ wave */
const wave = {
  ctx: null,
  w: 0,
  h: 0,
  dpr: 1,
  dragMode: null, // 'seek' | 'move' | 'a' | 'b'
  dragOffset: 0,
};

function setupWave() {
  const c = el.wave;
  wave.ctx = c.getContext('2d');
  const resize = () => {
    const r = c.getBoundingClientRect();
    wave.dpr = window.devicePixelRatio || 1;
    wave.w = Math.max(1, Math.floor(r.width));
    wave.h = Math.max(1, Math.floor(r.height));
    c.width = wave.w * wave.dpr;
    c.height = wave.h * wave.dpr;
    drawWave();
  };
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(c);

  const timeAt = (clientX) => {
    const r = c.getBoundingClientRect();
    const x = Math.min(r.width - 1, Math.max(0, clientX - r.left));
    return (x / r.width) * state.duration;
  };
  const nearHandle = (clientX) => {
    const r = c.getBoundingClientRect();
    const toX = (t) => (t / Math.max(0.001, state.duration)) * r.width + r.left;
    if (Math.abs(clientX - toX(state.loop.start)) < 6) return 'a';
    if (Math.abs(clientX - toX(state.loop.end)) < 6) return 'b';
    return null;
  };
  const inLoop = (clientX) => {
    const t = timeAt(clientX);
    return t >= state.loop.start && t <= state.loop.end && state.loop.end > state.loop.start;
  };

  c.addEventListener('pointerdown', (e) => {
    if (!state.hasTrack) return;
    c.setPointerCapture(e.pointerId);
    const handle = nearHandle(e.clientX);
    if (handle) {
      wave.dragMode = handle;
    } else if (inLoop(e.clientX)) {
      wave.dragMode = 'move';
      wave.dragOffset = timeAt(e.clientX) - state.loop.start;
    } else {
      wave.dragMode = 'seek';
      send('seek', { position: timeAt(e.clientX) });
    }
  });

  c.addEventListener('pointermove', (e) => {
    if (!state.hasTrack) return;
    if (!wave.dragMode) {
      c.style.cursor = nearHandle(e.clientX) || inLoop(e.clientX) ? 'ew-resize' : 'pointer';
      return;
    }
    const t = timeAt(e.clientX);
    if (wave.dragMode === 'seek') {
      send('seek', { position: t });
    } else if (wave.dragMode === 'a') {
      applyLoop(Math.min(t, state.loop.end - 0.2), state.loop.end);
    } else if (wave.dragMode === 'b') {
      applyLoop(state.loop.start, Math.max(t, state.loop.start + 0.2));
    } else if (wave.dragMode === 'move') {
      const len = state.loop.end - state.loop.start;
      let s = Math.min(Math.max(0, t - wave.dragOffset), Math.max(0, state.duration - len));
      applyLoop(s, s + len);
    }
  });

  const stopDrag = (e) => {
    if (!wave.dragMode) return;
    wave.dragMode = null;
    try {
      c.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  c.addEventListener('pointerup', stopDrag);
  c.addEventListener('pointercancel', stopDrag);
  c.addEventListener('dblclick', () => {
    if (state.hasTrack) send('seek', { position: 0 });
  });
}

function applyLoop(a, b) {
  state.loop.start = Math.max(0, Math.min(a, state.duration));
  state.loop.end = Math.max(0, Math.min(b, state.duration));
  send('set', { param: 'loopRange', value: [state.loop.start, state.loop.end] });
  drawWave();
}

function drawWave() {
  const ctx = wave.ctx;
  if (!ctx) return;
  const { w, h, dpr } = wave;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // фон и центральная линия
  ctx.fillStyle = palette.waveBg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = palette.waveLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  // сетка каждые 10 секунд
  if (state.duration > 0) {
    ctx.strokeStyle = palette.waveGrid;
    const stepSec = state.duration > 600 ? 60 : state.duration > 120 ? 10 : 5;
    for (let t = stepSec; t < state.duration; t += stepSec) {
      const x = Math.round((t / state.duration) * w) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }

  const peaks = state.peaks;
  if (peaks) {
    const ch = peaks.channels;
    const mid = h / 2;
    const half = h / 2 - 6;
    const playedTo = state.duration > 0 ? (state.position / state.duration) * w : 0;
    for (let c = 0; c < ch; c++) {
      const rows = ch === 1 ? [mid] : [mid - half / 2, mid + half / 2];
      const amp = ch === 1 ? half : half / 2;
      for (let pass = 0; pass < 2; pass++) {
        // сначала рисуем «непрозвучавшую» часть, затем прозвучавшую поверх
        ctx.beginPath();
        for (let i = 0; i < peaks.buckets; i++) {
          const x0 = (i / peaks.buckets) * w;
          const x1 = ((i + 1) / peaks.buckets) * w;
          const mx = peaks.data[i * 3 * ch + 0 * ch + c] / 32768;
          const mn = peaks.data[i * 3 * ch + 1 * ch + c] / 32768;
          const yTop = rows[c] - mx * amp;
          const yBot = rows[c] - mn * amp;
          if (pass === 0) {
            if (x0 >= playedTo) {
              ctx.rect(x0, yTop, Math.max(1, x1 - x0), Math.max(1, yBot - yTop));
            }
          } else if (x1 <= playedTo) {
            ctx.rect(x0, yTop, Math.max(1, x1 - x0), Math.max(1, yBot - yTop));
          } else if (x0 < playedTo) {
            const mid2 = ((playedTo - x0) / (x1 - x0)) * (x1 - x0);
            ctx.rect(x0, yTop, mid2, Math.max(1, yBot - yTop));
          }
        }
        ctx.fillStyle = pass === 0 ? palette.waveIdle : palette.accent;
        ctx.globalAlpha = pass === 0 ? 0.55 : 0.95;
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // петля
  if (state.loop.end > state.loop.start) {
    const x0 = (state.loop.start / state.duration) * w;
    const x1 = (state.loop.end / state.duration) * w;
    ctx.fillStyle = state.loop.enabled ? palette.loopFillOn : palette.loopFill;
    ctx.fillRect(x0, 0, x1 - x0, h);
    ctx.strokeStyle = state.loop.enabled ? palette.loopStrokeOn : palette.loopStroke;
    ctx.lineWidth = 1.5;
    for (const x of [x0, x1]) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    }
  }

  // playhead
  if (state.duration > 0) {
    const x = Math.round((state.position / state.duration) * w) + 0.5;
    ctx.strokeStyle = palette.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.fillStyle = palette.playhead;
    ctx.beginPath();
    ctx.moveTo(x - 5, 0);
    ctx.lineTo(x + 5, 0);
    ctx.lineTo(x, 8);
    ctx.closePath();
    ctx.fill();
  }
}

/* --------------------------------------------------------------- peaks b64 */
function decodePeaks(payload) {
  const bin = atob(payload.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return {
    buckets: payload.buckets,
    channels: payload.channels,
    data: new Int16Array(bytes.buffer),
  };
}

/* -------------------------------------------------------------- события */
function applyState(s) {
  state.playing = s.playing;
  state.position = s.position;
  state.duration = s.duration;
  state.volume = s.volume;
  state.hasTrack = s.hasTrack;
  state.loop = s.loop;
  state.silent = s.silent;
  if (Math.abs(s.speed - state.speed) > 1e-6) setSpeed(s.speed, { silentUi: true });
  if (typeof s.linkPitch === 'boolean' && s.linkPitch !== state.linkPitch) {
    state.linkPitch = s.linkPitch;
    el['link-pitch'].checked = s.linkPitch;
    syncLinkUi();
  }
  if (Math.abs(s.pitch - state.pitch) > 1e-6) setPitch(s.pitch, { silentUi: true });
  el['time-cur'].textContent = fmtTime(s.position);
  el['time-total'].textContent = fmtTime(s.duration);
  el['btn-play'].textContent = s.playing ? '❚❚' : '▶';
  el['btn-play'].classList.toggle('playing', s.playing);
  el['loop-toggle'].checked = s.loop.enabled;
  el['repeat-toggle'].checked = s.repeat;
  el['loop-label'].textContent = s.loop.end > s.loop.start
    ? `A–B петля: ${fmtTime(s.loop.start)} – ${fmtTime(s.loop.end)}`
    : 'A–B петля: выключена';
  el['loop-label'].classList.toggle('on', s.loop.enabled);
  el['btn-export'].disabled = !s.hasTrack;
  drawWave();
}

/** Форматирует число до сотых без хвостовых нулей: 1 → "1", 6.7 → "6.7". */
function fmt2(v) {
  return (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '') || '0';
}

/**
 * Разбирает то, что пользователь набирает в поле.
 * Промежуточные состояния («-», «6.», «6,7») не считаем ошибкой — это нормальный
 * набор. Возвращает null, если число ещё не набрано.
 */
function parseTyped(text) {
  const raw = String(text).trim().replace(',', '.').replace(/\s/g, '');
  if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return null;
  const v = Number.parseFloat(raw);
  return Number.isFinite(v) ? v : null;
}

/**
 * Общий обработчик числового поля: Enter — применить, Esc — отмена,
 * стрелки и колесо — шаг 0.01 (с Shift — 1), потеря фокуса — применить.
 */
function setupNumberField(input, { get, set, min, max, bigStep = 1 }) {
  const commit = () => {
    const v = parseTyped(input.value);
    if (v === null) {
      input.value = fmt2(get());
      return;
    }
    set(v);
    input.value = fmt2(get());
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
      input.blur();
      return;
    }
    if (e.key === 'Escape') {
      input.value = fmt2(get());
      input.blur();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = e.shiftKey ? bigStep : 0.01;
      const cur = parseTyped(input.value);
      set((cur === null ? get() : cur) + (e.key === 'ArrowUp' ? step : -step));
      input.value = fmt2(get());
    }
  });

  input.addEventListener('blur', commit);

  // Клик выделяет содержимое, чтобы можно было сразу печатать.
  input.addEventListener('click', () => input.select());

  // Колесо мыши над полем.
  input.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const step = e.shiftKey ? 0.01 : bigStep / 20;
      set(get() + (e.deltaY > 0 ? -step : step));
      input.value = fmt2(get());
    },
    { passive: false },
  );

  return { commit };
}

function setPitch(v, { silentUi = false } = {}) {
  // При привязке тон задаёт темп, руками его менять нельзя.
  if (state.linkPitch && !silentUi) return;
  // В режиме «винил» тон может уйти за ±12: 4× это +24 полутона.
  const lo = state.linkPitch ? -24 : PITCH_MIN;
  const hi = state.linkPitch ? 24 : PITCH_MAX;
  const val = Math.min(hi, Math.max(lo, Math.round(v * 100) / 100));
  state.pitch = val;
  el.pitch.value = String(val);
  // Не затираем то, что пользователь прямо сейчас набирает.
  if (document.activeElement !== el['pitch-value']) {
    el['pitch-value'].value = fmt2(val);
  }
  el['pitch-presets'].querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('is-active', Math.abs(Number(chip.dataset.pitch) - val) < 0.005);
  });
  if (!silentUi) send('set', { param: 'pitch', value: val });
}

/** Блокирует ручной тон, пока он привязан к темпу. */
function syncLinkUi() {
  const on = !!state.linkPitch;
  el['pitch-panel'].classList.toggle('is-linked', on);
  el.pitch.disabled = on;
  el['pitch-value'].disabled = on;
  el['pitch-value'].title = on
    ? 'Тон задаётся темпом'
    : 'Кликните и введите значение с точностью до сотых';
  el['pitch-presets'].querySelectorAll('.chip').forEach((chip) => {
    chip.disabled = on;
  });
  el['pitch-note'].textContent = on
    ? 'Тон следует за темпом: 2× поднимает на октаву. Снимите галочку «Тон вместе с темпом», чтобы менять темп без смены тона.'
    : 'Отрицательные значения опускают голос/скрипку, положительные — поднимают. Тон и темп независимы.';
}

const VOLUME_MIN = 0;
const VOLUME_MAX = 1.4;

/**
 * Громкость: ползунок, подпись и движок всегда меняются вместе.
 * Возвращает итоговое значение (с округлением до процента).
 */
function setVolume(v, { silent = false } = {}) {
  const val = Math.min(VOLUME_MAX, Math.max(VOLUME_MIN, Math.round(v * 100) / 100));
  state.volume = val;
  el.volume.value = String(val);
  el['volume-value'].textContent = `${Math.round(val * 100)}%`;
  if (!silent) send('set', { param: 'volume', value: val });
  return val;
}

/** Панель статуса: устройство вывода, частота, наличие ffmpeg. */
function showEngineInfo(info) {
  if (!info) return;
  const dev = info.device || {};
  el['status-audio'].textContent = info.silent
    ? 'аудио: нет (режим --silent)'
    : dev.name
      ? `аудио: ${dev.name}`
      : 'аудио: по умолчанию';
  el['status-engine'].textContent = `частота: ${info.rate} Гц · каналов: ${info.channels}`;
  el['status-ffmpeg'].textContent = `ffmpeg: ${
    info.ffmpeg ? (info.rubberband ? 'есть, rubberband' : 'есть, без rubberband') : 'нет (экспорт недоступен)'
  }`;
  if (info.silent) el['engine-status'].textContent = 'движок готов · без звуковой карты';
}

function onEngineEvent(ev) {
  if (window.__MSC_DEBUG) console.log(`[ev] ${ev.ev}`);
  switch (ev.ev) {
    case 'ready': {
      el['engine-status'].textContent = `движок готов · pid ${ev.pid}`;
      showEngineInfo(ev);
      // Движок стартует с привязкой тона по умолчанию. После перезапуска
      // (смена звуковой карты, падение) возвращаем выбор пользователя.
      const linked = el['link-pitch'].checked;
      window.msc.cmd('set', { param: 'linkPitch', value: linked }).catch(() => {});
      break;
    }
    case 'state':
      applyState(ev.state);
      break;
    case 'peaks':
      state.peaks = decodePeaks(ev);
      el['wave-hint'].classList.add('hidden');
      drawWave();
      break;
    case 'library':
      library.tracks = ev.tracks || [];
      library.roots = ev.roots || [];
      library.home = ev.home || library.home || '';
      library.scanning = false;
      // Длительности из кэша показываем сразу, не дожидаясь фонового прохода.
      if (ev.duration_cache) {
        const fromCache = {};
        for (const [p, v] of Object.entries(ev.duration_cache)) {
          if (Array.isArray(v) && v.length === 3) fromCache[p] = v[0];
        }
        if (Object.keys(fromCache).length) library.durations = { ...fromCache, ...library.durations };
      }
      if (library.open) renderLibrary();
      else if (library.tracks.length) {
        el['btn-lib'].textContent = `Библиотека (${library.tracks.length})`;
      }
      break;
    case 'libraryDurations': {
      // Фоновая досчитка длительностей: обновляем список на ходу.
      library.durations = { ...(ev.durations || {}), ...library.durations };
      if (library.open) renderLibrary();
      if (ev.done) {
        el['lib-status'].textContent = library.tracks.length
          ? `Найдено: ${library.tracks.length} в ${new Set(library.tracks.map((t) => t.dir)).size} папках`
          : '';
      }
      break;
    }
    case 'exportStarted':
      el['export-overlay'].classList.remove('hidden');
      el['export-bar'].style.width = '0%';
      el['export-text'].textContent = 'Обработка…';
      break;
    case 'exportProgress':
      el['export-bar'].style.width = `${Math.round(ev.value * 100)}%`;
      break;
    case 'exported':
      el['export-bar'].style.width = '100%';
      el['export-text'].textContent = `Готово: ${ev.path}`;
      setTimeout(() => el['export-overlay'].classList.add('hidden'), 900);
      flash('Файл сохранён', 'good');
      break;
    case 'exportFailed':
      el['export-overlay'].classList.add('hidden');
      flash(`Ошибка экспорта: ${ev.message}`, 'bad');
      break;
    case 'error':
      flash(ev.message, 'bad');
      break;
    case 'smokeSetup': {
      // Тестовый сценарий для скриншота.
      if (ev.speed) setSpeed(ev.speed);
      if (ev.pitch) setPitch(ev.pitch);
      if (ev.volume) {
        el.volume.value = String(ev.volume);
        el['volume-value'].textContent = `${Math.round(ev.volume * 100)}%`;
        send('set', { param: 'volume', value: ev.volume });
      }
      if (ev.loop) {
        state.loop = { start: ev.loop[0], end: ev.loop[1], enabled: true };
        el['loop-toggle'].checked = true;
        el['loop-label'].textContent = `A–B петля: ${fmtTime(ev.loop[0])} – ${fmtTime(ev.loop[1])}`;
        el['loop-label'].classList.add('on');
        send('set', { param: 'loopRange', value: ev.loop });
        send('set', { param: 'loop', value: true });
        drawWave();
      }
      if (ev.bpm) {
        el['bpm-row'].classList.remove('hidden');
        el.bpm.value = String(ev.bpm);
      }
      break;
    }
    case 'openFile':
      // Файл открыт из файлового менеджера или передан аргументом.
      showTrack(ev.info);
      if (ev.autoplay) flash(`Играет: ${ev.info.file || ev.info.name}`, 'good');
      break;
    case 'smokeLoaded': {
      // Автотест: подставляем трек в UI так же, как это делает диалог открытия.
      showTrack(ev.info);
      break;
    }
    case 'crash':
      el['engine-status'].textContent = 'аудиодвижок упал';
      flash(`Аудиодвижок завершился (код ${ev.code}). Перезапуск…`, 'bad');
      setTimeout(() => window.msc.restartEngine().catch(() => {}), 1200);
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------- библиотека */
const library = {
  tracks: [],
  roots: [],
  filter: '',
  open: false,
  current: null,
  scanning: false,
  collapsed: new Set(), // папки, свёрнутые пользователем
  home: '', // домашний каталог — приходит из движка, нужен для «~/…»
  durations: {}, // path -> длительность в секундах (считает фон)
};

const NUM_RE = /(\d+)/g;

/** Сортировка, где числа идут по величине: «2» раньше «10». */
function naturalKey(text) {
  const out = [];
  for (const part of String(text ?? '').toLowerCase().split(NUM_RE)) {
    if (!part) continue;
    out.push(/^\d+$/.test(part) ? [0, Number(part), ''] : [1, 0, part]);
  }
  return out;
}

function cmpNatural(a, b) {
  const ka = naturalKey(a);
  const kb = naturalKey(b);
  const n = Math.min(ka.length, kb.length);
  for (let i = 0; i < n; i++) {
    if (ka[i][0] !== kb[i][0]) return ka[i][0] - kb[i][0];
    if (ka[i][1] !== kb[i][1]) return ka[i][1] - kb[i][1];
    if (ka[i][2] !== kb[i][2]) return ka[i][2] < kb[i][2] ? -1 : 1;
  }
  return ka.length - kb.length;
}

/** Переключатели папок: что сканируется, что нет, что вообще есть. */
function renderRoots() {
  const box = el['lib-roots'];
  box.replaceChildren();
  const list = (library.roots || []).filter((r) => r && r.path);

  for (const root of list) {
    const row = document.createElement('label');
    row.className = 'root-row';
    row.title = root.exists ? root.path : `папки нет: ${root.path}`;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!root.enabled;
    cb.disabled = !root.exists;
    cb.addEventListener('change', async () => {
      cb.disabled = true;
      try {
        const res = await send('librarySetRoot', { path: root.path, enabled: cb.checked });
        library.roots = res.roots || library.roots;
        library.scanning = true;
        renderLibrary();
      } catch (err) {
        flash(`Не удалось переключить папку: ${err.message || err}`, 'bad');
        cb.checked = !cb.checked;
        cb.disabled = false;
      }
    });

    const name = document.createElement('span');
    name.className = 'root-name';
    name.textContent = root.name || root.path;

    const n = document.createElement('span');
    n.className = 'root-count';
    n.textContent = root.enabled ? 'сканируется' : root.exists ? 'выключена' : 'нет папки';

    row.append(cb, name, n);
    if (!root.exists) row.classList.add('is-missing');
    box.append(row);
  }
}

/** Группировка по папке: треки внутри папки тоже по-человечески. */
function groupTracks(tracks) {
  const groups = new Map();
  for (const t of tracks) {
    if (!groups.has(t.dir)) groups.set(t.dir, []);
    groups.get(t.dir).push(t);
  }
  const dirs = [...groups.keys()].sort(cmpNatural);
  for (const tracksInDir of groups.values()) tracksInDir.sort((a, b) => cmpNatural(a.name, b.name));
  return dirs.map((dir) => ({ dir, tracks: groups.get(dir) }));
}

function trackRow(t) {
  const row = document.createElement('div');
  row.className = 'lib-item' + (t.path === library.current ? ' is-current' : '');
  row.title = t.path;

  const title = document.createElement('div');
  title.className = 't';
  title.textContent = t.artist ? `${t.artist} — ${t.name}` : t.name;

  const meta = document.createElement('div');
  meta.className = 'd';
  // Длительность приходит фоновым проходом и может появиться позже списка.
  const dur = library.durations[t.path];
  const bits = [];
  if (dur) bits.push(fmtTime(dur));
  if (t.ext) bits.push(t.ext.toUpperCase());
  meta.textContent = bits.join(' · ');

  row.append(title, meta);
  row.addEventListener('click', () => loadFile(t.path));
  row.addEventListener('dblclick', async () => {
    await loadFile(t.path);
    await send('play');
  });
  return row;
}

function renderLibrary() {
  const list = el['lib-list'];
  renderRoots();

  if (library.scanning) {
    el['lib-status'].textContent = 'Сканирую библиотеку…';
    list.replaceChildren();
    return;
  }

  const q = library.filter.trim().toLowerCase();
  const items = q
    ? library.tracks.filter(
        (t) =>
          (t.name || '').toLowerCase().includes(q) ||
          (t.artist || '').toLowerCase().includes(q) ||
          (t.album || '').toLowerCase().includes(q) ||
          (t.dir || '').toLowerCase().includes(q),
      )
    : library.tracks;

  const enabled = (library.roots || []).filter((r) => r.enabled);
  const offButExists = (library.roots || []).filter((r) => !r.enabled && r.exists);

  list.replaceChildren();

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'lib-empty';
    if (q) {
      empty.textContent = 'Ничего не найдено';
    } else if (!enabled.length) {
      empty.append('Включите папку выше, чтобы начать сканирование.');
    } else if (!library.tracks.length && offButExists.length) {
      // Самая частая ситуация: музыка лежит в «Загрузках», а они выключены.
      empty.append(
        'В выбранных папках аудио не найдено. ',
        'Если музыка лежит в «Загрузках» — включите её:',
      );
      const btn = document.createElement('button');
      btn.className = 'lib-inline-btn';
      btn.textContent = offButExists.map((r) => r.name).join(', ');
      btn.addEventListener('click', () => toggleRoot(offButExists[0].path, true));
      empty.append(btn);
    } else {
      empty.textContent = 'В выбранных папках аудио не найдено';
    }
    list.append(empty);
    el['lib-status'].textContent = '';
    return;
  }

  const frag = document.createDocumentFragment();
  let shown = 0;
  for (const group of groupTracks(items)) {
    if (shown >= 3000) break;
    const collapsed = !q && library.collapsed.has(group.dir);

    const head = document.createElement('button');
    head.className = 'lib-group';
    head.title = group.dir;
    const caret = document.createElement('span');
    caret.className = 'caret' + (collapsed ? '' : ' open');
    const label = document.createElement('span');
    label.className = 'g-name';
    label.textContent = shortPath(group.dir);
    const count = document.createElement('span');
    count.className = 'g-count';
    count.textContent = String(group.tracks.length);
    head.append(caret, label, count);
    head.addEventListener('click', () => {
      if (library.collapsed.has(group.dir)) library.collapsed.delete(group.dir);
      else library.collapsed.add(group.dir);
      renderLibrary();
    });
    frag.append(head);

    if (!collapsed) {
      const box = document.createElement('div');
      box.className = 'lib-group-items';
      const take = Math.min(group.tracks.length, 3000 - shown);
      box.append(...group.tracks.slice(0, take).map(trackRow));
      frag.append(box);
      shown += take;
    }
  }
  list.append(frag);

  el['lib-status'].textContent =
    items.length > shown
      ? `Найдено: ${items.length} (показано ${shown})`
      : `Найдено: ${items.length} в ${new Set(items.map((t) => t.dir)).size} папках`;
}

/** Включает/выключает папку и пересканирует. */
async function toggleRoot(path, enabled) {
  const res = await send('librarySetRoot', { path, enabled });
  library.roots = res.roots || library.roots;
  library.scanning = true;
  renderLibrary();
}

/** «~/Музыка/Рок/песня.mp3» -> «Музыка/Рок» */
function shortPath(p) {
  const home = library.home || '';
  const s = String(p || '');
  if (home && s.startsWith(home)) return '~' + s.slice(home.length);
  return s;
}

function setLibraryOpen(open) {
  library.open = open;
  el.library.classList.toggle('hidden', !open);
  el['library-backdrop'].classList.toggle('hidden', !open);
  el['btn-lib'].classList.toggle('is-active', open);
  if (open) {
    renderLibrary();
    el['lib-search'].focus();
    // Первый раз подгружаем список с диска.
    if (!library.tracks.length && !library.scanning) {
      library.scanning = true;
      renderLibrary();
      send('library').then((st) => {
        if (st) {
          library.tracks = st.tracks || [];
          library.roots = st.roots || [];
          library.scanning = !!st.scanning;
          renderLibrary();
        }
      }).catch(() => {
        library.scanning = false;
        renderLibrary();
      });
    }
  }
}

async function pickFolder() {
  const dir = await window.msc.pickDirectory();
  if (!dir) return;
  const res = await send('libraryAddRoot', { path: dir });
  library.roots = res.roots || [];
  renderLibrary();
  el['lib-status'].textContent = 'Сканирую…';
}

/** Следующий/предыдущий трек в отфильтрованном списке. */
async function stepTrack(delta) {
  if (!library.tracks.length) return;
  const q = library.filter.trim().toLowerCase();
  const items = q
    ? library.tracks.filter((t) => (t.name || '').toLowerCase().includes(q) || (t.dir || '').toLowerCase().includes(q))
    : library.tracks;
  if (!items.length) return;
  const cur = items.findIndex((t) => t.path === library.current);
  const next = items[((cur + delta) % items.length + items.length) % items.length];
  await loadFile(next.path);
  renderLibrary();
}

/* ------------------------------------------------------------- команды UI */

/** Показывает загруженный трек в шапке и сбрасывает состояние под него. */
function showTrack(info, { notify = true } = {}) {
  if (!info) return;
  state.track = info;
  state.peaks = null;
  state.position = 0;
  state.loop = { enabled: false, start: 0, end: 0 };
  state.silentMark = 0;
  state.silentMarkB = null;

  el['track-title'].textContent = info.name || info.file;
  const m = info.meta || {};
  el['track-sub'].textContent = [
    m.artist,
    m.album,
    `${info.samplerate} Гц`,
    `${info.channels} кан.`,
    fmtTime(info.duration),
    m.codec,
  ]
    .filter(Boolean)
    .join(' · ');

  el['wave-hint'].classList.remove('hidden');
  el['wave-hint'].textContent = 'считаем волну…';
  setSpeed(1, { silentUi: true });
  setPitch(0, { silentUi: true });
  library.current = info.path || null;
  if (library.open) renderLibrary();

  const bpm = Number(m.bpm);
  if (Number.isFinite(bpm) && bpm > 0) {
    el.bpm.value = String(bpm);
    el['bpm-row'].classList.remove('hidden');
  } else {
    el['bpm-row'].classList.add('hidden');
  }
  drawWave();
  if (notify) flash(`Загружено: ${info.file}`, 'good');
}

async function loadFile(path) {
  if (!path) return;
  try {
    showTrack(await window.msc.loadPath(path));
  } catch (err) {
    flash(`Не удалось открыть файл: ${err.message || err}`, 'bad');
  }
}

async function togglePlay() {
  if (!state.hasTrack) {
    await openFile();
    return;
  }
  await send(state.playing ? 'pause' : 'play');
}

async function openFile() {
  const p = await window.msc.openFile();
  if (p) await loadFile(p);
}

async function doExport() {
  if (!state.hasTrack) return;
  const base = (state.track?.file || 'track').replace(/\.[^.]+$/, '');
  const suffix = `${state.speed.toFixed(2)}x${state.pitch >= 0 ? '+' : ''}${state.pitch.toFixed(1)}st`;
  const dst = await window.msc.saveFile(`${base}_${suffix}.mp3`);
  if (!dst) return;
  await send('export', {
    path: dst,
    speed: state.speed,
    pitch: state.pitch,
    mode: 'rubberband',
    linked: state.linkPitch,
  });
}

window.addEventListener('error', (e) => {
  console.error('[renderer error]', e.message, e.filename, e.lineno);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('[renderer rejection]', e.reason);
});

function setupUi() {
  el['btn-open'].addEventListener('click', openFile);
  el['btn-lib'].addEventListener('click', () => setLibraryOpen(!library.open));
  el['lib-close'].addEventListener('click', () => setLibraryOpen(false));
  el['library-backdrop'].addEventListener('click', () => setLibraryOpen(false));
  el['lib-refresh']?.addEventListener?.('contextmenu', (e) => e.preventDefault());
  el['lib-search'].addEventListener('input', (e) => {
    library.filter = e.target.value;
    renderLibrary();
  });
  el['lib-refresh'].addEventListener('click', async () => {
    el['lib-status'].textContent = 'Сканирую…';
    await send('libraryScan', { force: true });
  });
  el['lib-add'].addEventListener('click', pickFolder);
  library.current = null;

  // Тема: main.js переключает nativeTheme, CSS реагирует на
  // prefers-color-scheme. Канвасы перерисовываем после смены палитры.
  el.theme.addEventListener('change', async (e) => {
    const value = el.theme.value;
    try {
      await window.msc.setSetting('theme', value);
      // prefers-color-scheme переключится в следующем кадре; для режима
      // системных цветов берём уже другую (светлую/тёмную) половину палитры.
      requestAnimationFrame(() => syncSystemColors());
      const names = { system: 'как в системе', dark: 'тёмная', light: 'светлая' };
      flash(`Тема: ${names[value] || value}`);
    } catch (err) {
      flash(`Не сохранилась тема: ${err.message || err}`, 'bad');
    }
  });

  // Цвета: стандартные или из палитры рабочего стола.
  el.colors.addEventListener('change', async () => {
    const value = el.colors.value;
    if (value === 'system') {
      const ok = await loadSystemColors();
      if (!ok) {
        el.colors.value = 'standard';
        syncSystemColors();
        flash('Не нашёл палитру системы — оставил стандартные цвета', 'bad');
        return;
      }
    }
    try {
      await window.msc.setSetting('colors', value);
      syncSystemColors();
      flash(value === 'system' ? 'Цвета: как в системе' : 'Цвета: стандартные');
    } catch (err) {
      flash(`Не сохранились цвета: ${err.message || err}`, 'bad');
    }
  });

  // Автозапуск файлов, открытых двойным кликом в проводнике.
  el['opt-autoplay'].addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      await window.msc.setSetting('autoplayExternal', on);
      flash(on ? 'Файлы из проводника будут запускаться сразу' : 'Файлы из проводника будут только загружаться');
    } catch (err) {
      e.target.checked = !on; // не сохранилось — возвращаем галку
      flash(`Не сохранилась настройка: ${err.message || err}`, 'bad');
    }
  });
  // Подгонка темпа под заданный BPM (исходный BPM берётся из метаданных, если есть).
  el['bpm-apply'].addEventListener('click', () => {
    const target = Number(el.bpm.value);
    const src = Number(state.track?.meta?.bpm);
    if (!Number.isFinite(target) || target <= 0) {
      flash('Укажите корректный BPM', 'bad');
      return;
    }
    if (!Number.isFinite(src) || src <= 0) {
      flash('Исходный BPM неизвестен — укажите скорость вручную', 'bad');
      return;
    }
    setSpeed(Math.round((target / src) * 1000) / 1000);
    flash(`Темп: ${src} → ${target} BPM (${(target / src).toFixed(3)}×)`);
  });
  el['btn-export'].addEventListener('click', doExport);
  el['btn-play'].addEventListener('click', togglePlay);
  el['btn-stop'].addEventListener('click', () => send('stop'));
  el['btn-prev'].addEventListener('click', () => stepTrack(-1));
  el['btn-next'].addEventListener('click', () => stepTrack(1));

  el.pitch.addEventListener('input', (e) => setPitch(Number(e.target.value)));
  el['pitch-presets'].addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) setPitch(Number(chip.dataset.pitch));
  });

  // Привязка тона к темпу: сохраняется и уходит в движок.
  el['link-pitch'].addEventListener('change', (e) => {
    const on = e.target.checked;
    state.linkPitch = on;
    syncLinkUi();
    send('set', { param: 'linkPitch', value: on });
    window.msc.setSetting('linkPitch', on).catch(() => {});
  });

  // Колесо мыши над ползунком тона (и подписями −12/+12) — шаг 0.1,
  // с Shift — 0.01. Пока тон привязан к темпу, колесо ничего не делает.
  el.pitch.closest('.slider-row').addEventListener(
    'wheel',
    (e) => {
      if (state.linkPitch || !e.deltaY) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.01 : 0.1;
      setPitch(state.pitch + (e.deltaY > 0 ? -step : step));
    },
    { passive: false },
  );

  // Ввод тона с клавиатуры: применяем по Enter или при потере фокуса.
  setupNumberField(el['pitch-value'], {
    get: () => state.pitch,
    set: (v) => setPitch(v),
    min: PITCH_MIN,
    max: PITCH_MAX,
    bigStep: 1,
  });
  el['speed-presets'].addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) setSpeed(Number(chip.dataset.speed));
  });

  el.volume.addEventListener('input', (e) => setVolume(Number(e.target.value)));

  // Колесо мыши над ползунком (и подписью/иконкой рядом) — громкость.
  // Shift делает шаг мельче, чтобы можно было подстроить точно.
  el.volume.closest('.volume-row').addEventListener(
    'wheel',
    (e) => {
      if (!e.deltaY) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.01 : 0.05;
      setVolume(Number(el.volume.value) + (e.deltaY > 0 ? -step : step));
    },
    { passive: false },
  );

  setVolume(state.volume, { silent: true });

  el['loop-toggle'].addEventListener('change', (e) => {
    if (e.target.checked && state.loop.end <= state.loop.start) {
      const dur = state.duration || 1;
      applyLoop(Math.max(0, dur - 8), dur);
    }
    send('set', { param: 'loop', value: e.target.checked });
  });
  el['repeat-toggle'].addEventListener('change', (e) =>
    send('set', { param: 'repeat', value: e.target.checked }),
  );

  // Смена звуковой карты требует перезапуска аудиодвижка.
  el.device.addEventListener('change', async (e) => {
    const name = e.target.value;
    el.device.title = `Устройство вывода: ${name}`;
    try {
      localStorage.setItem('msc.device', name);
      await window.msc.cmd('selectDevice', { name });
      flash(`Аудиодвижок перезапущен для «${name}»`, 'good');
    } catch (err) {
      flash(`Не удалось сменить устройство: ${err.message || err}`, 'bad');
    }
  });

  (async () => {
    try {
      const list = await window.msc.devices();
      const saved = localStorage.getItem('msc.device');
      const outs = (list || []).filter((d) => d.out > 0);
      if (!outs.length) {
        el.device.innerHTML = '<option value="">(не найдено)</option>';
        el.device.disabled = true;
        return;
      }
      el.device.innerHTML = outs
        .map((d, i) => `<option value="${d.name}">${d.name} · ${Math.round(d.rate)} Гц</option>`)
        .join('');
      el.device.disabled = false;
      if (saved && outs.some((d) => d.name === saved)) {
        el.device.value = saved;
        await window.msc.cmd('selectDevice', { name: saved });
      } else {
        el.device.value = outs[0].name;
      }
      el.device.title = `Устройство вывода: ${el.device.value}`;
    } catch {
      el.device.innerHTML = '<option value="">(неизвестно)</option>';
    }
  })();

  el['btn-loop-mark'].addEventListener('click', () => {
    state.silentMark = state.position;
    const b = state.silentMarkB && state.silentMarkB > state.silentMark + 0.2 ? state.silentMarkB : state.position + 5;
    state.silentMarkB = b;
    applyLoop(state.silentMark, b);
    flash(`A = ${fmtTime(state.silentMark)}, B = ${fmtTime(b)}`);
  });
  el['btn-loop-mark-b'].addEventListener('click', () => {
    state.silentMarkB = state.position;
    const a = Math.min(state.silentMark, state.silentMarkB - 0.2);
    applyLoop(Math.max(0, a), state.silentMarkB);
    flash(`A = ${fmtTime(Math.max(0, a))}, B = ${fmtTime(state.silentMarkB)}`);
  });
  el['btn-loop-clear'].addEventListener('click', () => {
    state.silentMark = 0;
    state.silentMarkB = null;
    applyLoop(0, 0);
    send('set', { param: 'loop', value: false });
  });

  // drag & drop
  const area = document.querySelector('.wave-area');
  ['dragenter', 'dragover'].forEach((type) =>
    area.addEventListener(type, (e) => {
      e.preventDefault();
      area.style.outline = '2px dashed var(--accent)';
    }),
  );
  ['dragleave', 'drop'].forEach((type) =>
    area.addEventListener(type, (e) => {
      e.preventDefault();
      area.style.outline = 'none';
    }),
  );
  area.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const path = window.msc.pathForFile(file);
    if (path) await loadFile(path);
  });

  // клавиатура
  window.addEventListener('keydown', (e) => {
    // Escape закрывает библиотеку. В полях ввода Escape уже занят под отмену
    // правки, поэтому там не перехватываем.
    if (e.key === 'Escape' && library.open && e.target.tagName !== 'INPUT') {
      e.preventDefault();
      setLibraryOpen(false);
      return;
    }
    if (e.target.tagName === 'INPUT') return;
    switch (e.key) {
      case ' ':
        e.preventDefault();
        togglePlay();
        break;
      case 'ArrowRight':
        e.preventDefault();
        send('seek', { position: Math.min(state.duration, state.position + (e.shiftKey ? 10 : 3)) });
        break;
      case 'ArrowLeft':
        e.preventDefault();
        send('seek', { position: Math.max(0, state.position - (e.shiftKey ? 10 : 3)) });
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSpeed(state.speed + (e.shiftKey ? 0.01 : 0.05));
        break;
      case 'ArrowDown':
        e.preventDefault();
        setSpeed(state.speed - (e.shiftKey ? 0.01 : 0.05));
        break;
      case '[':
        setPitch(state.pitch - (e.shiftKey ? 0.1 : 1));
        break;
      case ']':
        setPitch(state.pitch + (e.shiftKey ? 0.1 : 1));
        break;
      case 'l':
      case 'L':
      case 'д':
      case 'Д':
        el['loop-toggle'].click();
        break;
      case 'b':
      case 'B':
      case 'и':
      case 'И':
        setLibraryOpen(!library.open);
        break;
      case '0':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          setSpeed(1);
        }
        break;
      default:
        break;
    }
  });

  window.msc.onMenu(async ({ action }) => {
    switch (action) {
      case 'open':
        await openFile();
        break;
      case 'toggle':
        await togglePlay();
        break;
      case 'stop':
        await send('stop');
        break;
      case 'seekStart':
        await send('seek', { position: 0 });
        break;
      case 'loop':
        el['loop-toggle'].click();
        break;
      case 'resetSpeed':
        setSpeed(1);
        break;
      case 'resetPitch':
        setPitch(0);
        break;
      default:
        break;
    }
  });
}

/* ------------------------------------------------------------------ init */
function init() {
  cacheDom();
  setupCustomSelects();
  refreshPalette();
  setupWave();
  setupKnob();
  setupUi();
  setSpeed(1, { silentUi: true });
  setPitch(0, { silentUi: true });
  syncLinkUi();
  drawKnob();
  drawWave();

  // Система сменила светлую/тёмную тему: CSS обновится сам по
  // prefers-color-scheme. Для системных цветов берём другую половину
  // палитры, канвасы перерисовываем в любом случае.
  const scheme = window.matchMedia('(prefers-color-scheme: dark)');
  const onSchemeChange = () => syncSystemColors();
  if (scheme.addEventListener) scheme.addEventListener('change', onSchemeChange);
  else scheme.addListener(onSchemeChange);

  window.__MSC_DEBUG = new URLSearchParams(location.search).has('debug');
  window.msc.onEvent((ev) => {
    if (window.__MSC_DEBUG) console.log(`[ev] ${ev.ev}`, JSON.stringify(ev).slice(0, 400));
    onEngineEvent(ev);
  });
  window.msc.onLog((line) => console.debug(line));

  // Движок мог послать 'ready'/'state' до загрузки окна — забираем состояние сами.
  (async () => {
    try {
      showEngineInfo(await window.msc.cmd('capabilities'));
      // Сохранённый выбор «тон вместе с темпом»; по умолчанию включён.
      let linked = true;
      try {
        linked = (await window.msc.getSettings()).linkPitch !== false;
      } catch {
        /* настройки недоступны — остаётся значение по умолчанию */
      }
      await window.msc.cmd('set', { param: 'linkPitch', value: linked });
      el['link-pitch'].checked = linked;
      applyState(await window.msc.cmd('state'));
      setStatus('Готов. Откройте аудиофайл (Ctrl+O).');
    } catch (err) {
      el['engine-status'].textContent = 'аудиодвижок недоступен';
      flash(`Аудиодвижок не отвечает: ${err.message || err}`, 'bad');
    }
  })();

  window.msc.appInfo().then((info) => {
    el['engine-status'].textContent = `v${info.version} · Electron ${info.electron}`;
  });

  // Обои сменились — палитра переписана. Обновляем цвета, если включены.
  if (window.msc.onSystemColors) {
    window.msc.onSystemColors((raw) => {
      if (!raw || !raw.palette) {
        systemColors.raw = null;
        systemColors.tokens = null;
        if (el.colors.value === 'system') {
          el.colors.value = 'standard';
          syncSystemColors();
          flash('Системная палитра пропала — вернул стандартные цвета', 'bad');
        }
        return;
      }
      systemColors.raw = raw;
      systemColors.tokens = buildSystemTokens(raw);
      if (el.colors.value === 'system') syncSystemColors();
    });
  }

  // Сохранённые настройки: автозапуск из проводника, тема и цвета.
  window.msc
    .getSettings()
    .then((s) => {
      el['opt-autoplay'].checked = s.autoplayExternal !== false;
      el.theme.value = s.theme || 'system';
      el.colors.value = s.colors === 'system' ? 'system' : 'standard';
      if (el.colors.value === 'system') {
        loadSystemColors().then((ok) => {
          if (!ok) {
            el.colors.value = 'standard';
            setStatus('Системная палитра не найдена — стандартные цвета', 'bad');
          }
          syncSystemColors();
        });
      }
    })
    .catch(() => {
      el['opt-autoplay'].checked = true;
    });
}

document.addEventListener('DOMContentLoaded', init);
