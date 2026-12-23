// 外观的唯一颜色来源。中性色、品牌色、状态色分开；页面只消费语义变量。
const colors = require('./color-palette');
const { navigationLayout } = require('./navigation-layout');
const keyboardAvoid = require('./keyboard-avoid');
const holiday = require('./holiday');
const NEUTRALS = {
  light: {
    bg: '#f4f2ef', surface: '#ffffff', 'surface-2': '#edebe7', 'surface-3': '#e2e5df',
    line: '#e0e3dc', 'line-strong': '#c6cec5', 'text-1': '#1b1b1d', 'text-2': '#5f6066',
    'text-3': '#686b63', placeholder: '#686b63', 'text-disabled': '#777e75',
    mask: 'rgba(0, 0, 0, .5)', 'on-overlay': '#ffffff',
    'feedback-surface': '#ffffff', 'feedback-line': '#aebfb1', 'feedback-scrim': 'rgba(28, 36, 30, .18)',
    'surface-translucent': 'rgba(255, 255, 255, .96)',
    'shadow-sm': '0 2rpx 8rpx rgba(60, 50, 40, .05)',
    'shadow-md': '0 8rpx 24rpx rgba(60, 50, 40, .08)',
    'shadow-dialog': '0 26rpx 90rpx rgba(0, 0, 0, .18)'
  },
  dark: {
    bg: '#141a16', surface: '#1f2722', 'surface-2': '#2a352e', 'surface-3': '#344139',
    line: '#3d4b41', 'line-strong': '#59695c', 'text-1': '#f1f3ef', 'text-2': '#c0c9c0',
    'text-3': '#a5b2a6', placeholder: '#a5b2a6', 'text-disabled': '#9caaa0',
    mask: 'rgba(0, 0, 0, .72)', 'on-overlay': '#ffffff',
    'feedback-surface': '#344139', 'feedback-line': '#829587', 'feedback-scrim': 'rgba(0, 0, 0, .4)',
    'surface-translucent': 'rgba(31, 39, 34, .96)',
    'shadow-sm': '0 2rpx 8rpx rgba(0, 0, 0, .2)',
    'shadow-md': '0 8rpx 24rpx rgba(0, 0, 0, .28)',
    'shadow-dialog': '0 26rpx 90rpx rgba(0, 0, 0, .5)'
  }
};
const PALETTES = {
  green: {
    light: {
      accent: '#28764f', 'accent-weak': '#e8f2ec', 'accent-pressed': '#246a48',
      'accent-disabled': '#8aab98', 'on-accent': '#ffffff',
      'gradient-open-start': '#e2efe7', 'gradient-open-mid': '#eef1ea',
      'focus-ring': '0 0 0 2rpx rgba(40,118,79,.10), 0 0 14rpx 2rpx rgba(40,118,79,.22)'
    },
    dark: {
      accent: '#7ed5a1', 'accent-weak': '#233d2e', 'accent-pressed': '#a0e2b9',
      'accent-disabled': '#4c6d58', 'on-accent': '#102218',
      'gradient-open-start': '#1c2b22', 'gradient-open-mid': '#18231c',
      'focus-ring': '0 0 0 2rpx rgba(126,213,161,.16), 0 0 18rpx 3rpx rgba(126,213,161,.30)'
    }
  }
};
// 业务状态色不随将来的品牌主题换色。
const STATES = {
  light: {
    success: '#217346', 'success-weak': '#e8f2ec', 'on-success': '#ffffff',
    danger: '#bd3535', 'danger-weak': '#fbeceb', 'on-danger': '#ffffff',
    warn: '#805711', 'warn-weak': '#fdf3e3', 'on-warn': '#ffffff',
    info: '#2f6fb3', 'info-weak': '#eaf1fa', 'on-info': '#ffffff',
    carryover: '#72509e', 'carryover-weak': '#f3eaf9'
  },
  dark: {
    success: '#81d9a3', 'success-weak': '#233d2e', 'on-success': '#102218',
    danger: '#ffaaa5', 'danger-weak': '#432a29', 'on-danger': '#301311',
    warn: '#efc77b', 'warn-weak': '#3b311e', 'on-warn': '#2d210b',
    info: '#99c5f3', 'info-weak': '#233346', 'on-info': '#102337',
    carryover: '#d5b3f3', 'carryover-weak': '#352944'
  }
};
const STORAGE_KEY = 'appearance_preferences_v1';
let preference = { mode: 'system', palette: 'green', holiday: 'auto' };
let systemMode = 'light', started = false;
const listeners = new Set();
let preferenceTimer, midnightTimer, nextMidnight;
const api = () => typeof wx === 'undefined' ? null : wx;
const validMode = value => value === 'light' || value === 'dark' || value === 'system';

function getTokens(mode = 'light', palette = 'green', customColor = '#28764f') {
  const resolved = mode === 'dark' ? 'dark' : 'light';
  const seed = palette === 'custom' ? colors.normalize(customColor) : colors.PRESETS[palette];
  const neutrals = palette !== 'green' && seed ? { ...NEUTRALS[resolved], ...colors.neutralTint(resolved, seed) } : NEUTRALS[resolved];
  const paletteColors = palette !== 'green' && seed ? colors.generate(seed, resolved, neutrals) : PALETTES.green[resolved];
  // Light cards stay white. Carry the chosen hue through the page background.
  const brand = resolved === 'light' ? {...paletteColors,'gradient-open-start':colors.mix(neutrals.bg,paletteColors.accent,.20),'gradient-open-mid':colors.mix(neutrals.bg,paletteColors.accent,.075)} : paletteColors;
  const readableNeutrals = {...neutrals};
  if (resolved === 'light') for (const key of ['text-2','text-3','placeholder']) {
    for (let step=0;step<=100;step++) { const value=colors.mix(neutrals[key],'#000000',step/100);if(colors.contrast(value,brand['gradient-open-start'])>=4.5){readableNeutrals[key]=value;break;} }
  }
  const avatarSurface=colors.mix(neutrals.surface,brand.accent,.22);
  let avatarText=brand.accent;
  for(let step=0;step<=100;step++){const value=colors.mix(brand.accent,resolved==='dark'?'#ffffff':'#000000',step/100);if(colors.contrast(value,avatarSurface)>=4.5){avatarText=value;break;}}
  return { ...readableNeutrals, ...brand,
    'avatar-surface':avatarSurface,'on-avatar':avatarText,
    'gradient-closed-start': brand['gradient-open-start'], 'gradient-closed-mid': brand['gradient-open-mid'],
    'input-focused': colors.mix(resolved === 'dark' ? neutrals['surface-2'] : neutrals.surface, brand.accent, resolved === 'dark' ? .07 : .055), ...STATES[resolved] };
}
function cssVariables(tokens) {
  return Object.keys(tokens).map(key => `--${key}:${tokens[key]};`).join('');
}
function iconSources(tokens) {
  const svg = (body, color) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`);
  const bell = '<path d="M15 7a5 5 0 0 0-10 0c0 6-2 6-2 7h14c0-1-2-1-2-7M8 17h4"/>';
  const icons = {
    edit: svg('<path d="m12.5 3.5 4 4M3 17l4.5-1 10-10a2.8 2.8 0 0 0-4-4l-10 10L3 17Z"/>', tokens['text-2']),
    back: svg('<path d="m12 4-6 6 6 6"/>', tokens['text-1']),
    chevron: svg('<path d="m5.5 7.5 4.5 4.5 4.5-4.5"/>', tokens['text-3']),
    chevronRight: svg('<path d="m7.5 5.5 4.5 4.5-4.5 4.5"/>', tokens['text-3']),
    close: svg('<path d="m5 5 10 10M5 15 15 5"/>', tokens['text-2']),
    bell: svg(bell, tokens.accent), bellMuted: svg(bell, tokens['text-2']),
    appearance: svg('<circle cx="10" cy="10" r="7"/><path d="M10 3a7 7 0 0 0 0 14V3Z" fill="'+tokens.accent+'" stroke="none"/>', tokens.accent),
    feedback: svg('<path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 2v-2.5A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5Z"/><path d="M6 8h8M6 11h5"/>', tokens.accent),
    about: svg('<circle cx="10" cy="10" r="7.5"/><path d="M10 9v4.5M10 6.5h.01"/>', tokens.accent),
    help: svg('<path d="M7 13c0-2-3-3-3-6a6 6 0 0 1 12 0c0 3-3 4-3 6H7ZM7 16h6M8 18h4M10 13V9M8 7l2 2 2-2"/>', tokens.accent),
    admin: svg('<path d="m10 2 7 3v5c0 4-4 6.5-7 8-3-1.5-7-4-7-8V5l7-3Z"/><path d="m6.5 10 2.3 2.3 4.7-4.7"/>', tokens.accent),
    changelog: svg('<path d="M12 2H4v16h12V6l-4-4Zm0 0v4h4M7 9h6M7 12h6M7 15h4"/>', tokens.accent),
    journal: svg('<circle cx="10" cy="10" r="7.5"/><circle cx="10" cy="10" r="4.5"/><circle cx="10" cy="10" r="1.2"/><path d="M10 1v2M10 17v2"/>', tokens.accent),
    heart: svg('<path d="M10 17 3.7 11A4 4 0 0 1 10 5a4 4 0 0 1 6.3 6Z"/>', tokens['text-3']),
    heartFilled: svg('<path d="M10 17 3.7 11A4 4 0 0 1 10 5a4 4 0 0 1 6.3 6Z" fill="'+tokens.accent+'"/>', tokens.accent),
    musicList: svg('<path d="M3 4h10M3 8h7M3 12h5M14 15V6l3 1.5"/><ellipse cx="11.5" cy="15.5" rx="2.5" ry="2"/>', tokens.accent),
    history: svg('<path d="M3 8a7 7 0 1 1 0 5M3 4v4h4M10 6v4l3 2"/>', tokens.accent),
    messageSuccess: svg('<circle cx="10" cy="10" r="8" fill="'+tokens.accent+'" stroke="'+tokens.accent+'"/><path d="m6 10 2.5 2.5 5-5" stroke="'+tokens['on-accent']+'"/>', tokens.accent),
    messageInfo: svg('<circle cx="10" cy="10" r="8"/><path d="M10 6v5M10 14h.01"/>', tokens['text-2']),
    person: svg('<circle cx="10" cy="6" r="3"/><path d="M4 17v-2a6 6 0 0 1 12 0v2"/>', tokens.accent)
  };
  // Explicit intrinsic size avoids low-resolution decoding on large wx:image.
  for (const key of ['journal','heartFilled','about','feedback','appearance','person','help','changelog','history']) {
    const body=decodeURIComponent(icons[key].split(',')[1]).replace('<svg ','<svg width="512" height="512" ');
    icons[key+'Decor']='data:image/svg+xml,'+encodeURIComponent(body);
  }
  return icons;
}
let _cachedIcons = null;
function getState(options = {}) {
  const now = Date.now();
  const holidayMode = holiday.validHolidayPreference(preference.holiday) ? preference.holiday : 'auto';
  const holidayTheme = holiday.resolveHoliday(holidayMode, now);
  const holidayConfig = holiday.getHolidayConfig(holidayTheme, now);
  // 节日只覆盖实际渲染模式，不能把临时深色写回用户的显示偏好。
  const normalMode = preference.mode === 'system' ? systemMode : preference.mode;
  const resolved = holidayTheme === 'christmas' ? 'dark' : normalMode;
  const tokens = getTokens(resolved, preference.palette, preference.customColor);
  const icons = (options.deferIcons && _cachedIcons) ? _cachedIcons : (_cachedIcons = iconSources(tokens));
  const holidayAssets = holiday.getHolidayAssets(resolved, holidayTheme);
  return { ...preference, holiday: holidayMode, holidayTheme, holidayConfig, holidayAssets, resolved, tokens, style: cssVariables(tokens), icons };
}
function notify(options = {}) { const state = getState(options); listeners.forEach(listener => listener(state)); }
function readSystemMode() {
  const platform = api();
  if (!platform) return;
  for (const reader of ['getAppBaseInfo', 'getSystemInfoSync']) {
    if (typeof platform[reader] !== 'function') continue;
    try {
      const info = platform[reader]();
      if (info && (info.theme === 'dark' || info.theme === 'light')) { systemMode = info.theme; return; }
    } catch (_) { /* 新接口不可用或缺字段时尝试旧接口，均失败则保留最近模式。 */ }
  }
}
function start() {
  if (started || !api()) return;
  started = true;
  nextMidnight = holiday.nextBjMidnight();
  const platform = api();
  try {
    const saved = platform.getStorageSync && platform.getStorageSync(STORAGE_KEY);
    if (saved && validMode(saved.mode)) preference.mode = saved.mode;
    if (saved && Object.prototype.hasOwnProperty.call(colors.PRESETS, saved.palette)) preference.palette = saved.palette;
    if (saved && colors.normalize(saved.customColor)) {
      preference.customColor = colors.normalize(saved.customColor);
      if (saved.palette === 'custom') preference.palette = 'custom';
    }
    if (saved && holiday.validHolidayPreference(saved.holiday)) preference.holiday = saved.holiday;
  } catch (_) {}
  readSystemMode();
  try {
    if (typeof platform.onThemeChange === 'function') platform.onThemeChange(({ theme } = {}) => {
      if ((theme === 'light' || theme === 'dark') && theme !== systemMode) {
        systemMode = theme;
        if (preference.mode === 'system') notify();
      }
    });
  } catch (_) { /* 老客户端可继续使用手动选择，不让监听失败影响页面。 */ }
}
function refreshSystem(now = Date.now()) {
  start();
  const before = systemMode;
  readSystemMode();
  const midnight = holiday.nextBjMidnight(now);
  const dateChanged = nextMidnight !== midnight;
  nextMidnight = midnight;
  if ((dateChanged && preference.holiday !== 'off') || (preference.mode === 'system' && before !== systemMode)) notify();
}
// 前台只保留一个北京时间零点任务，切回前台时也补上后台错过的跨日。
function suspend() {
  clearTimeout(midnightTimer);
  midnightTimer = null;
}
function resume() {
  suspend();
  const now = Date.now();
  refreshSystem(now);
  midnightTimer = setTimeout(resume, nextMidnight - now);
}
// 微信原生确认框由系统着色；手动选择应用深色时也应按系统底色选择其按钮色。
function getNativeColors() { readSystemMode(); return getTokens(systemMode, preference.palette, preference.customColor); }
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function flushPreference() {
  const hadPending = Boolean(preferenceTimer);
  clearTimeout(preferenceTimer); preferenceTimer = null;
  try { if (api() && api().setStorageSync) api().setStorageSync(STORAGE_KEY, { ...preference }); } catch (_) {}
  if (hadPending) notify();
}
function setPreference(next, options = {}) {
  if (!next) return false;
  const mode = next.mode === undefined ? preference.mode : next.mode;
  if (!validMode(mode)) return false;
  const palette = next.palette || preference.palette, customColor = next.customColor === undefined ? preference.customColor : colors.normalize(next.customColor);
  if (!(Object.prototype.hasOwnProperty.call(colors.PRESETS, palette) || palette === 'custom' && customColor)) return false;
  if (next.customColor !== undefined && !customColor) return false;
  if (next.holiday !== undefined && !holiday.validHolidayPreference(next.holiday)) return false;
  const nextHoliday = next.holiday === undefined ? preference.holiday : next.holiday;
  preference = { mode, palette, holiday: nextHoliday, ...(customColor ? { customColor } : {}) };
  readSystemMode();
  if (options.deferSave) { clearTimeout(preferenceTimer); preferenceTimer = setTimeout(flushPreference, 120); }
  else flushPreference();
  notify({ deferIcons: Boolean(options.deferSave) });
  return true;
}
function viewData(state = getState()) {
  return { appearanceMode: state.resolved, appearanceStyle: state.style, themeIcons: state.icons, themeColors: state.tokens,
    easterEntryLeek: state.palette === 'custom' && state.customColor === '#39c5bb',
    holidayMode: state.holiday, holidayTheme: state.holidayTheme, holidayConfig: state.holidayConfig, holidayAssets: state.holidayAssets };
}
function syncNative(state) {
  const platform = api();
  if (!platform) return;
  try {
    if (platform.setNavigationBarColor) platform.setNavigationBarColor({
      frontColor: state.resolved === 'dark' ? '#ffffff' : '#000000', backgroundColor: state.tokens['gradient-open-start'],
      fail() {}
    });
    if (platform.setBackgroundColor) platform.setBackgroundColor({
      backgroundColor: state.tokens.bg, backgroundColorTop: state.tokens.bg, backgroundColorBottom: state.tokens.bg,
      fail() {}
    });
    if (platform.setBackgroundTextStyle) platform.setBackgroundTextStyle({ textStyle: state.resolved === 'dark' ? 'light' : 'dark', fail() {} });
  } catch (_) { /* 原生 API 不支持时，theme.json 与 CSS 仍负责系统跟随和页面配色。 */ }
}
function viewportMetrics() {
  let info = {}, capsule = {};
  try { info = api().getWindowInfo ? api().getWindowInfo() : api().getSystemInfoSync(); } catch (_) {}
  try { capsule = api().getMenuButtonBoundingClientRect(); } catch (_) {}
  const nav = navigationLayout(info, capsule).totalHeight;
  return { height: Number(info.windowHeight) || 667, width: Number(info.windowWidth) || 375, nav };
}
function viewportStyle(metrics, keyboard = 0, pageSpace = 0) {
  const sheetHeight = Math.max(72, metrics.height - keyboard - metrics.nav - 220);
  return '--window-height:' + metrics.height + 'px;--keyboard-inset:' + keyboard + 'px;--keyboard-page-space:' + pageSpace + 'px;--sheet-scroll-height:' + sheetHeight + 'px;--feedback-top:' + (metrics.nav + 12) + 'px;--navigation-height:' + metrics.nav + 'px;';
}
// 仅在有飘雪的页面注册滚动回调，管理页面不监听滚动。
function onHolidayScroll(event) {
  if (this.data.holidayTheme !== 'christmas' || !this._appearanceVisible) return;
  const overlay = this.selectComponent('#holidayOverlay');
  if (overlay && typeof overlay.setScrollTop === 'function') overlay.setScrollTop(event.scrollTop);
}
function page(definition) {
  const result = { ...definition, data: { ...viewData(), focusedKeyboardId: '', ...definition.data } };
  function updateKeyboard(page, metrics, height) {
    const overlap = Math.max(0, height - Math.max(0, page._viewport.height - metrics.height));
    const space = height && page._keyboardTarget && page._keyboardTarget.layer === 'page' ? height + 24 : 0;
    page.setData({ viewportStyle: viewportStyle(metrics, overlap, space) });
    keyboardAvoid.schedule(page, api(), overlap, metrics);
  }
  result.resetKeyboardAvoidance = function () {
    clearTimeout(this._keyboardBlurTimer); clearTimeout(this._keyboardZeroTimer);
    this._keyboardBlurTimer = null; this._keyboardZeroTimer = null;
    this._keyboardHeight = 0; this._keyboardTarget = null; this._keyboardFocusEnded = true;
    keyboardAvoid.clear(this);
    const patch = {};
    if (this.data && this.data.focusedKeyboardId) patch.focusedKeyboardId = '';
    if (this._appearanceVisible && this._viewport) patch.viewportStyle = viewportStyle(this._viewport);
    if (Object.keys(patch).length) this.setData(patch);
  };
  result.onKeyboardFieldFocus = function (e) {
    const data = e.currentTarget && e.currentTarget.dataset || {};
    if (!data.keyboardTarget) return;
    clearTimeout(this._keyboardBlurTimer); clearTimeout(this._keyboardZeroTimer);
    this._keyboardBlurTimer = null; this._keyboardZeroTimer = null;
    this._keyboardFocusEnded = false;
    this._keyboardTarget = { selector: data.keyboardTarget, layer: data.keyboardLayer || 'page' };
    if (this.data && this.data.focusedKeyboardId !== data.keyboardTarget) {
      this.setData({ focusedKeyboardId: data.keyboardTarget });
    }
    if (e.detail && Number(e.detail.height) > 0) this._keyboardHeight = Number(e.detail.height);
    updateKeyboard(this, viewportMetrics(), this._keyboardHeight || 0);
  };
  result.onKeyboardFieldBlur = function (e) {
    const data = e && e.currentTarget && e.currentTarget.dataset || {};
    if (data.keyboardTarget && this._keyboardTarget && data.keyboardTarget !== this._keyboardTarget.selector) return;
    if (this.data && this.data.focusedKeyboardId) this.setData({ focusedKeyboardId: '' });
    keyboardAvoid.clear(this);
    // A second field may receive focus immediately; keep the spacer until the
    // transition settles so the page does not collapse between focus events.
    clearTimeout(this._keyboardBlurTimer);
    this._keyboardBlurTimer = setTimeout(() => {
      result.resetKeyboardAvoidance.call(this);
    }, 180);
  };
  for (const name of ['onFieldFocus', 'onCommunityFieldFocus', 'onPublishNoteFocus']) {
    if (typeof definition[name] !== 'function') continue;
    result[name] = function (e) { const value = definition[name].call(this, e); this.onKeyboardFieldFocus(e); return value; };
  }
  for (const name of ['onFieldBlur', 'onCommunityFieldBlur', 'onPublishNoteBlur']) {
    if (typeof definition[name] !== 'function') continue;
    result[name] = function (e) { const value = definition[name].call(this, e); this.onKeyboardFieldBlur(e); return value; };
  }
  result.onLoad = function (...args) {
    start();
    this._viewport = viewportMetrics();
    this.setData({ viewportStyle: viewportStyle(this._viewport) });
    this._keyboardListener = event => {
      const current = viewportMetrics(), height = Math.max(0, Number(event.height) || 0);
      // Some clients omit the zero-height event or deliver a stale positive
      // height after blur. Only a new input focus may start avoidance again.
      if (this._keyboardFocusEnded) return;
      clearTimeout(this._keyboardZeroTimer);
      const apply = () => {
        this._keyboardZeroTimer = null; this._keyboardHeight = height;
        if (!height && (current.width !== this._viewport.width || current.height >= this._viewport.height)) this._viewport = current;
        if (this._appearanceVisible) updateKeyboard(this, current, height);
      };
      if (!height && this._keyboardBlurTimer) this._keyboardZeroTimer = setTimeout(apply, 180);
      else apply();
    };
    try { if (api() && api().onKeyboardHeightChange) api().onKeyboardHeightChange(this._keyboardListener); } catch (_) {}
    this._appearanceVisible = true;
    this._releaseAppearance = subscribe(state => {
      this.setData(viewData(state));
      if (this._appearanceVisible) syncNative(state);
    });
    this.setData(viewData()); syncNative(getState());
    if (definition.onLoad) return definition.onLoad.apply(this, args);
  };
  result.onShow = function (...args) {
    this._appearanceVisible = true; refreshSystem();
    this._viewport = viewportMetrics();
    this.setData({ viewportStyle: viewportStyle(this._viewport) });
    this.setData(viewData()); syncNative(getState());
    if (definition.onShow) return definition.onShow.apply(this, args);
  };
  result.onHide = function (...args) {
    this._appearanceVisible = false;
    clearTimeout(this._keyboardBlurTimer); clearTimeout(this._keyboardZeroTimer); this._keyboardBlurTimer = null; this._keyboardZeroTimer = null; this._keyboardHeight = 0;
    this._keyboardTarget = null; keyboardAvoid.clear(this);
    if (this.data && this.data.focusedKeyboardId) this.setData({ focusedKeyboardId: '' });
    if (definition.onHide) return definition.onHide.apply(this, args);
  };
  result.onResize = function (...args) {
    const current = viewportMetrics();
    // Android may resize before emitting the keyboard event. Do not replace the
    // full-height baseline with that reduced height and then lift a second time.
    if (!this._viewport || current.width !== this._viewport.width || current.height > this._viewport.height) this._viewport = current;
    updateKeyboard(this, current, this._keyboardHeight || 0);
    if (definition.onResize) return definition.onResize.apply(this, args);
  };
  result.onUnload = function (...args) {
    this._appearanceVisible = false;
    clearTimeout(this._keyboardBlurTimer); clearTimeout(this._keyboardZeroTimer); keyboardAvoid.clear(this); this._keyboardTarget = null;
    try { if (api() && api().offKeyboardHeightChange && this._keyboardListener) api().offKeyboardHeightChange(this._keyboardListener); } catch (_) {}
    if (this._releaseAppearance) this._releaseAppearance();
    this._releaseAppearance = null;
    if (definition.onUnload) return definition.onUnload.apply(this, args);
  };
  return result;
}
function component(definition) {
  const life = definition.lifetimes || {};
  return { ...definition, data: { ...viewData(), ...definition.data }, lifetimes: {
    ...life,
    attached(...args) {
      start(); this.setData(viewData());
      this._releaseAppearance = subscribe(state => this.setData(viewData(state)));
      if (life.attached) return life.attached.apply(this, args);
    },
    detached(...args) {
      if (this._releaseAppearance) this._releaseAppearance();
      this._releaseAppearance = null;
      if (life.detached) return life.detached.apply(this, args);
    }
  } };
}
module.exports = { getTokens, cssVariables, getState, getNativeColors, start, refreshSystem, resume, suspend, subscribe, setPreference, flushPreference, page, component, onHolidayScroll, STORAGE_KEY, getHolidayOptions: holiday.getHolidayOptions, getHolidayCaption: holiday.getHolidayCaption };
