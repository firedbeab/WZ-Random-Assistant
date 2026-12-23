// 节日装扮注册表与解析工具。
// 新增节日时只需在 HOLIDAY_THEMES 中登记，并在 getHolidayAssets 中补充对应 SVG 资源，
// 外观设置抽屉的「节日装扮」选项与本地偏好校验会自动同步。

const HOLIDAY_THEMES = [
  {
    id: 'christmas',
    label: '圣诞节',
    chipLabel: '圣诞限定',
    greeting: '圣诞快乐',
    dateLabel: '12.24–12.25',
    songPlaceholder: '例如：Last Christmas / 圣诞星',
    homeWhisper: '愿今晚广播里的歌，刚好温暖你',
    playlistSign: 'Merry Christmas · 祝你冬日平安喜乐',
    aboutWhisper: '圣诞快乐，愿下一首歌刚好温暖你',
    matchesBjDate(month, day) {
      return month === 12 && (day === 24 || day === 25);
    },
    homeTitle(month, day) {
      return month === 12 && day === 24 ? '平安夜，想听什么？' : '圣诞快乐，想听什么？';
    }
  }
];

function findHoliday(id) {
  return HOLIDAY_THEMES.find(item => item.id === id) || null;
}

function getBjMonthDay(nowMs = Date.now()) {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  const bj = new Date(ts + 8 * 60 * 60 * 1000);
  return { month: bj.getUTCMonth() + 1, day: bj.getUTCDate() };
}

function validHolidayPreference(value) {
  return value === 'auto' || value === 'off' || Boolean(findHoliday(value));
}

function resolveHoliday(pref = 'auto', nowMs = Date.now()) {
  if (pref === 'off') return '';
  if (findHoliday(pref)) return pref;
  const { month, day } = getBjMonthDay(nowMs);
  const matched = HOLIDAY_THEMES.find(item => item.matchesBjDate(month, day));
  return matched ? matched.id : '';
}

function getHolidayConfig(holidayId, nowMs = Date.now()) {
  const item = findHoliday(holidayId);
  if (!item) return null;
  const { month, day } = getBjMonthDay(nowMs);
  return {
    id: item.id,
    label: item.label,
    chipLabel: item.chipLabel,
    greeting: item.greeting,
    dateLabel: item.dateLabel,
    homeTitle: typeof item.homeTitle === 'function' ? item.homeTitle(month, day) : item.greeting,
    songPlaceholder: item.songPlaceholder,
    homeWhisper: item.homeWhisper,
    playlistSign: item.playlistSign,
    aboutWhisper: item.aboutWhisper
  };
}

function getHolidayOptions() {
  return [
    { id: 'auto', label: '跟随节日' },
    { id: 'off', label: '关闭' },
    ...HOLIDAY_THEMES.map(item => ({ id: item.id, label: item.label }))
  ];
}

function getHolidayCaption(pref = 'auto', resolvedId = '') {
  if (pref === 'off') return '已关闭所有节日装扮与特效';
  if (pref === 'auto') {
    const active = findHoliday(resolvedId);
    if (active) return `当前为${active.label}期间（${active.dateLabel}），已自动开启限定装扮`;
    return '将在节日当天自动开启对应装扮，平日保持常规样式';
  }
  const pinned = findHoliday(pref);
  if (pinned) return `已固定展示「${pinned.label}」装扮，随时可切回跟随节日或关闭`;
  return '将在节日当天自动开启对应装扮，平日保持常规样式';
}

function toDataUri(svg) {
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const _assetCache = Object.create(null);

function buildChristmasAssets(resolvedMode) {
  const dark = resolvedMode === 'dark';
  const topColor = dark ? '#eef6fd' : '#ffffff';
  const midColor = dark ? '#d2e4f4' : '#f1f7fc';
  const botColor = dark ? '#b8d1e8' : '#e1edf7';
  const edgeStroke = dark ? '#8eb0cc' : '#c2d9ee';
  const edgeOpacity = dark ? '0.68' : '0.82';

  const tree = toDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24" fill="none">' +
      '<path d="M12 1.6l.9 1.9 2.1.3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1-1.5-1.4 2.1-.3.9-1.9z" fill="#e6b43c" stroke="#b98718" stroke-width="0.6" stroke-linejoin="round"/>' +
      '<path d="M12 5.4L6.8 11.4h10.4L12 5.4z" fill="#2f8556"/>' +
      '<path d="M12 8.9L5.4 15.2h13.2L12 8.9z" fill="#28764f"/>' +
      '<path d="M12 12.6L4.2 19.2h15.6L12 12.6z" fill="#216342"/>' +
      '<rect x="10.4" y="19.1" width="3.2" height="3.1" rx="0.6" fill="#7d4f32"/>' +
      '<circle cx="10.1" cy="10.8" r="0.9" fill="#e0614c"/>' +
      '<circle cx="14.2" cy="13.8" r="0.9" fill="#f0c857"/>' +
      '<circle cx="8.4" cy="16.9" r="0.95" fill="#f0c857"/>' +
      '<circle cx="15.3" cy="17.1" r="0.9" fill="#e0614c"/>' +
      '<circle cx="12.1" cy="15.9" r="0.7" fill="#ffffff" fill-opacity="0.92"/>' +
    '</svg>'
  );

  const snowWideA = toDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 18" preserveAspectRatio="none">` +
      `<defs><linearGradient id="sa" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="${topColor}"/>` +
        `<stop offset="68%" stop-color="${midColor}"/>` +
        `<stop offset="100%" stop-color="${botColor}"/>` +
      `</linearGradient></defs>` +
      `<path d="M0,10 C18,12 28,6 48,7 C68,8 82,14 106,12 C130,10 144,4 168,5 C192,6 206,13 232,12 C258,11 272,5 296,6 C320,7 338,13 360,10 L360,18 L0,18 Z" fill="url(#sa)"/>` +
      `<path d="M0,10 C18,12 28,6 48,7 C68,8 82,14 106,12 C130,10 144,4 168,5 C192,6 206,13 232,12 C258,11 272,5 296,6 C320,7 338,13 360,10" fill="none" stroke="${edgeStroke}" stroke-opacity="${edgeOpacity}" stroke-width="1"/>` +
    `</svg>`
  );

  const snowWideB = toDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 16" preserveAspectRatio="none">` +
      `<defs><linearGradient id="sb" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="${topColor}"/>` +
        `<stop offset="70%" stop-color="${midColor}"/>` +
        `<stop offset="100%" stop-color="${botColor}"/>` +
      `</linearGradient></defs>` +
      `<path d="M0,9 C22,6 42,12 68,10 C94,8 118,4 146,7 C174,10 198,13 226,10 C254,7 278,4 304,6 C330,8 344,12 360,9 L360,16 L0,16 Z" fill="url(#sb)"/>` +
      `<path d="M0,9 C22,6 42,12 68,10 C94,8 118,4 146,7 C174,10 198,13 226,10 C254,7 278,4 304,6 C330,8 344,12 360,9" fill="none" stroke="${edgeStroke}" stroke-opacity="${edgeOpacity}" stroke-width="1"/>` +
    `</svg>`
  );

  const snowEntry = toDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 16" preserveAspectRatio="none">` +
      `<defs><linearGradient id="se" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="${topColor}"/>` +
        `<stop offset="72%" stop-color="${midColor}"/>` +
        `<stop offset="100%" stop-color="${botColor}"/>` +
      `</linearGradient></defs>` +
      `<path d="M0,9 C20,12 38,5 62,7 C86,9 108,13 136,10 C164,7 188,5 212,7 C226,8 234,11 240,9 L240,16 L0,16 Z" fill="url(#se)"/>` +
      `<path d="M0,9 C20,12 38,5 62,7 C86,9 108,13 136,10 C164,7 188,5 212,7 C226,8 234,11 240,9" fill="none" stroke="${edgeStroke}" stroke-opacity="${edgeOpacity}" stroke-width="1"/>` +
    `</svg>`
  );

  const snowSquare = toDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 14" preserveAspectRatio="none">` +
      `<defs><linearGradient id="sq" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="${topColor}"/>` +
        `<stop offset="70%" stop-color="${midColor}"/>` +
        `<stop offset="100%" stop-color="${botColor}"/>` +
      `</linearGradient></defs>` +
      `<path d="M0,8 C14,4 28,11 44,8 C60,5 74,4 86,8 L86,14 L0,14 Z" fill="url(#sq)"/>` +
      `<path d="M0,8 C14,4 28,11 44,8 C60,5 74,4 86,8" fill="none" stroke="${edgeStroke}" stroke-opacity="${edgeOpacity}" stroke-width="1"/>` +
    `</svg>`
  );

  return { tree, snowWideA, snowWideB, snowEntry, snowSquare };
}

function getHolidayAssets(resolvedMode = 'light', holidayId = '') {
  if (holidayId !== 'christmas') return {};
  const mode = resolvedMode === 'dark' ? 'dark' : 'light';
  const key = `${mode}:${holidayId}`;
  if (!_assetCache[key]) _assetCache[key] = buildChristmasAssets(mode);
  return _assetCache[key];
}

module.exports = {
  HOLIDAY_THEMES,
  getBjMonthDay,
  validHolidayPreference,
  resolveHoliday,
  getHolidayConfig,
  getHolidayOptions,
  getHolidayCaption,
  getHolidayAssets
};
