// 节日装扮注册表与解析工具。
// 新增节日时只需在 HOLIDAY_THEMES 中登记，并在 getHolidayAssets 中补充对应 SVG 资源，
// 外观设置抽屉的「节日装扮」选项与本地偏好校验会自动同步。

const HOLIDAY_THEMES = [
  {
    id: 'christmas',
    label: '圣诞节',
    greeting: '圣诞快乐',
    dateLabel: '12.24–12.27',
    songPlaceholder: '例如：Last Christmas / 圣诞星',
    playlistSign: 'Merry Christmas · 祝你冬日平安喜乐',
    aboutWhisper: '圣诞快乐，愿下一首歌刚好温暖你',
    matchesBjDate(month, day) {
      return month === 12 && day >= 24 && day <= 27;
    },
    homeTitle(month, day) {
      return month === 12 && day === 24 ? '平安夜，想听什么？' : '圣诞快乐，想听什么？';
    }
  }
];

function findHoliday(id) {
  return HOLIDAY_THEMES.find(item => item.id === id) || null;
}

const BJ_OFFSET = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function nextBjMidnight(nowMs = Date.now()) {
  return (Math.floor((nowMs + BJ_OFFSET) / DAY_MS) + 1) * DAY_MS - BJ_OFFSET;
}

function getBjMonthDay(nowMs = Date.now()) {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  const bj = new Date(ts + BJ_OFFSET);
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
    greeting: item.greeting,
    dateLabel: item.dateLabel,
    homeTitle: typeof item.homeTitle === 'function' ? item.homeTitle(month, day) : item.greeting,
    songPlaceholder: item.songPlaceholder,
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
    if (active) return `${active.label} · ${active.dateLabel}`;
    return HOLIDAY_THEMES.map(item => `${item.label} · ${item.dateLabel}`).join('　');
  }
  const pinned = findHoliday(pref);
  if (pinned) return `已固定展示「${pinned.label}」装扮，随时可切回跟随节日或关闭`;
  return '将在节日当天自动开启对应装扮，平日保持常规样式';
}

function toDataUri(svg) {
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const _assetCache = Object.create(null);

// 每种雪堆的视口高 20，卡片上沿对应 y=12。长短不一的雪堆在边缘处收拢，
// 下沿留在卡片内，受光面叠在背光面上。入口用独立轮廓，避免把宽卡片等比压缩。
const SNOW_DRIFTS = {
  snowWideA: {
    width: 340,
    body: 'M1 15Q3 8 13 8Q18 4 25 5C32 1 41 2 47 5Q51 4 58 7C65 9 72 5 80 7C89 11 95 8 101 10C108 12 117 10 125 12C116 14 104 12 100 13Q94 15 89 14C79 12 74 16 67 15Q58 13 50 15Q45 18 37 16C27 13 25 16 17 15Q11 14 5 17Q0 19 1 15Z ' +
      'M237 12C248 9 255 12 265 9S279 6 290 8C301 10 309 4 322 7Q335 8 338 15C325 11 316 16 307 15S296 13 282 14C266 16 254 12 237 12Z',
    crest: 'M3 13Q5 8 14 8Q20 5 25 6C34 2 42 3 47 6Q56 6 65 9C50 11 45 7 35 10C26 13 18 8 3 13Z M294 9C307 10 310 5 321 7Q334 8 336 13C323 6 311 13 294 9Z',
    dust: 'M130 12q5 -3 11 0q-5 1 -11 0Z M227 12q3 -3 6 0q-3 2 -6 0Z'
  },
  snowWideB: {
    width: 340,
    body: 'M3 13C9 8 14 9 21 8S32 5 44 9C56 12 62 9 75 12C64 13 56 12 45 14C33 16 32 13 22 14Q11 13 5 15Q1 16 3 13Z ' +
      'M174 12C187 9 199 12 210 9S226 6 236 7C250 8 253 3 265 5Q273 1 284 4Q289 3 296 7C305 10 312 5 321 8Q336 7 339 15Q340 19 336 17Q332 14 325 15C319 17 311 13 303 15Q298 17 292 15Q286 14 280 16Q273 18 268 15Q265 14 261 15C250 12 245 16 232 14C214 12 211 16 197 13Q185 12 174 12Z',
    crest: 'M9 11Q18 10 23 8Q32 6 45 11Q31 9 24 11Q15 13 9 11Z M213 9C231 4 233 12 254 6Q260 5 265 6Q273 2 284 5Q291 5 298 9C282 8 272 12 261 10C242 9 240 13 213 9Z',
    dust: 'M82 12q3 -2 7 0q-4 1 -7 0Z M157 12q5 -4 11 0q-4 2 -11 0Z'
  },
  snowEntry: {
    width: 270,
    body: 'M141 12C155 9 164 12 178 8C189 5 197 9 208 7S226 2 239 6C248 9 260 5 268 15C259 13 255 17 245 15C234 12 228 18 215 15S195 15 185 14S158 14 141 12Z',
    crest: 'M175 11C188 5 196 12 212 7C226 3 234 5 246 9C228 6 226 11 211 11Q184 9 175 11Z',
    dust: 'M125 12q5 -3 10 0q-5 1 -10 0Z'
  },
  snowSquare: {
    width: 54,
    body: 'M2 15C5 8 10 9 15 6C23 2 26 8 32 9Q41 10 43 12C36 13 33 16 26 15C16 13 11 17 5 16Q1 18 2 15Z',
    crest: 'M7 12Q16 4 23 6Q28 7 30 10Q22 8 16 11Q11 12 7 12Z'
  }
};

function snowCap(shape, dark) {
  const { width, body, crest, dust } = shape;
  const [top, face, base] = dark ? ['#f2f8ff', '#d6e6f5', '#9ab4cc'] : ['#ffffff', '#f6faff', '#bdd3e8'];
  return toDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 20" preserveAspectRatio="none">` +
      '<defs><linearGradient id="snow" gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="0" y2="17">' +
        `<stop stop-color="${top}"/><stop offset=".58" stop-color="${face}"/><stop offset="1" stop-color="${base}"/>` +
      '</linearGradient></defs>' +
      `<path d="${body}" fill="url(#snow)" fill-opacity="${dark ? .77 : 1}"/>` +
      `<path d="${crest}" fill="#fff" fill-opacity="${dark ? .31 : .94}"/>` +
      (dust ? `<path d="${dust}" fill="${face}" fill-opacity=".78"/>` : '') +
    '</svg>'
  );
}

function buildChristmasAssets(resolvedMode) {
  const dark = resolvedMode === 'dark';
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

  const assets = { tree };
  for (const key of Object.keys(SNOW_DRIFTS)) assets[key] = snowCap(SNOW_DRIFTS[key], dark);
  return assets;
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
  nextBjMidnight,
  getBjMonthDay,
  validHolidayPreference,
  resolveHoliday,
  getHolidayConfig,
  getHolidayOptions,
  getHolidayCaption,
  getHolidayAssets
};
