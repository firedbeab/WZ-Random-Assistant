const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const holiday = require('../../utils/holiday');

function makeThemeFixture(disk = new Map()) {
  const wx = {
    getStorageSync: key => disk.get(key),
    setStorageSync: (key, value) => disk.set(key, structuredClone(value)),
    getAppBaseInfo: () => ({ theme: 'light' }),
    onThemeChange() {},
    getWindowInfo: () => ({ windowHeight: 800, windowWidth: 390, statusBarHeight: 44 }),
    getMenuButtonBoundingClientRect: () => ({ top: 50, height: 32, left: 290 }),
    onKeyboardHeightChange() {},
    offKeyboardHeightChange() {},
    setNavigationBarColor() {},
    setBackgroundColor() {},
    setBackgroundTextStyle() {}
  };
  const sandbox = {
    module: { exports: {} },
    wx,
    setTimeout,
    clearTimeout,
    require: name =>
      name.includes('navigation-layout')
        ? require('../../utils/navigation-layout')
        : name.includes('keyboard-avoid')
          ? require('../../utils/keyboard-avoid')
          : name.includes('holiday')
            ? require('../../utils/holiday')
            : require('../../utils/color-palette')
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/theme.js'), 'utf8'), sandbox);
  return { theme: sandbox.module.exports, disk };
}

test('holiday date window matches Beijing Dec 24-25 boundaries', () => {
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-23T15:59:59Z')), '');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-23T16:00:00Z')), 'christmas');
  assert.equal(holiday.getHolidayConfig('christmas', Date.parse('2026-12-23T16:00:00Z')).homeTitle, '平安夜，想听什么？');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-25T15:59:59Z')), 'christmas');
  assert.equal(holiday.getHolidayConfig('christmas', Date.parse('2026-12-25T15:59:59Z')).homeTitle, '圣诞快乐，想听什么？');
  assert.equal(holiday.resolveHoliday('auto', Date.parse('2026-12-25T16:00:00Z')), '');
});

test('holiday preference supports auto, off, and pinned christmas', () => {
  assert.equal(holiday.resolveHoliday('off', Date.parse('2026-12-24T12:00:00Z')), '');
  assert.equal(holiday.resolveHoliday('christmas', Date.parse('2026-06-15T12:00:00Z')), 'christmas');
  assert.equal(holiday.validHolidayPreference('auto'), true);
  assert.equal(holiday.validHolidayPreference('off'), true);
  assert.equal(holiday.validHolidayPreference('christmas'), true);
  assert.equal(holiday.validHolidayPreference('halloween'), false);

  const options = holiday.getHolidayOptions();
  assert.deepEqual(options.map(item => item.id), ['auto', 'off', ...holiday.HOLIDAY_THEMES.map(item => item.id)]);
  assert.match(holiday.getHolidayCaption('off', ''), /已关闭/);
  assert.match(holiday.getHolidayCaption('christmas', 'christmas'), /圣诞节/);
});

test('christmas assets differ between light and dark modes and stay empty when inactive', () => {
  assert.deepEqual(holiday.getHolidayAssets('light', ''), {});
  const light = holiday.getHolidayAssets('light', 'christmas');
  const dark = holiday.getHolidayAssets('dark', 'christmas');
  for (const key of ['tree', 'snowWideA', 'snowWideB', 'snowEntry', 'snowSquare']) {
    assert.ok(light[key] && light[key].startsWith('data:image/svg+xml,'), `light.${key}`);
    assert.ok(dark[key] && dark[key].startsWith('data:image/svg+xml,'), `dark.${key}`);
  }
  assert.notEqual(light.snowWideA, dark.snowWideA);
});

test('theme persists holiday preference, broadcasts changes, and preserves palette/customColor', () => {
  const f = makeThemeFixture();
  f.theme.start();
  assert.equal(f.theme.getState().holiday, 'auto');

  assert.equal(f.theme.setPreference({ mode: 'light', palette: 'custom', customColor: '#39c5bb', holiday: 'christmas' }), true);
  assert.equal(f.theme.getState().holidayTheme, 'christmas');
  assert.equal(f.theme.getState().palette, 'custom');
  assert.equal(f.theme.getState().customColor, '#39c5bb');

  // Changing mode alone preserves holiday and customColor
  assert.equal(f.theme.setPreference({ mode: 'dark' }), true);
  assert.equal(f.theme.getState().holiday, 'christmas');
  assert.equal(f.theme.getState().customColor, '#39c5bb');

  // Changing holiday alone preserves mode and palette
  assert.equal(f.theme.setPreference({ holiday: 'off' }), true);
  assert.equal(f.theme.getState().resolved, 'dark');
  assert.equal(f.theme.getState().holidayTheme, '');
  assert.equal(f.theme.setPreference({ holiday: 'invalid' }), false);
  assert.equal(f.theme.getState().holiday, 'off');

  // Restores from storage on fresh instance
  const f2 = makeThemeFixture(f.disk);
  f2.theme.start();
  assert.equal(f2.theme.getState().holiday, 'off');
  assert.equal(f2.theme.setPreference({ holiday: 'christmas' }), true);
  const restored = makeThemeFixture(f.disk);
  restored.theme.start();
  assert.equal(restored.theme.getState().holidayTheme, 'christmas');
});

test('holiday-overlay is mounted only on ordinary user pages and never on admin pages', () => {
  const userPages = ['pages/index/index', 'pages/playlist/index', 'pages/my/index', 'pages/about/index'];
  for (const page of userPages) {
    const json = JSON.parse(fs.readFileSync(path.join(root, page + '.json'), 'utf8'));
    const wxml = fs.readFileSync(path.join(root, page + '.wxml'), 'utf8');
    assert.ok(json.usingComponents && json.usingComponents['holiday-overlay'], `${page}.json missing holiday-overlay`);
    assert.ok(wxml.includes('<holiday-overlay id="holidayOverlay"'), `${page}.wxml missing holiday-overlay`);
  }

  const myWxml = fs.readFileSync(path.join(root, 'pages/my/index.wxml'), 'utf8');
  assert.ok(myWxml.includes('selectHoliday'));
  assert.ok(myWxml.includes('holidayOptions'));

  const adminDir = path.join(root, 'pages/admin');
  for (const file of fs.readdirSync(adminDir)) {
    const full = path.join(adminDir, file);
    if (!fs.statSync(full).isFile()) continue;
    if (file.endsWith('.json') || file.endsWith('.wxml')) {
      const content = fs.readFileSync(full, 'utf8');
      assert.ok(!content.includes('holiday-overlay'), `admin page must not include holiday-overlay: ${file}`);
    }
  }
});
