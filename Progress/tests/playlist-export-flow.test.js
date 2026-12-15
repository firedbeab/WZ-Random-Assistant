const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const theme = require('../../utils/theme');
const { createRequire } = require('node:module');
const component = path.resolve(__dirname, '../../components/playlist-export/playlist-export.js');
const local = createRequire(component);
const tick = () => new Promise(resolve => setImmediate(resolve));
const target = { weekKey: '2026-12-13', scheduleId: 'doc', testMode: false, count: 1 };
function fixture() {
  const state = {
    scope: false, files: [], copies: [], calls: [], outputs: [], events: [],
    row: { _id: target.scheduleId, week_key: target.weekKey, status: 'published', revision: 3,
      day1: [{ song_name: '风', singer: '松', submission_id: 'PRIVATE', note: 'PRIVATE' }], updated_by: 'PRIVATE' }
  };
  const ctx = new Proxy({
    measureText: s => ({ width: s.length * 29 }),
    createLinearGradient: () => ({ addColorStop() {} })
  }, { get: (obj, prop) => prop in obj ? obj[prop] : () => {} });
  const canvas = { getContext: () => ctx };
  const runtime = {
    isTestMode: () => state.scope,
    async cloudCall(request) {
      state.calls.push(request);
      if (state.deferred) await state.deferred;
      return { result: { success: !state.offline, data: state.row } };
    }
  };
  const wx = {
    canvasToTempFilePath(options) {
      state.outputs.push([options.width, options.height]);
      if (state.limit && options.width > state.limit) options.fail(new Error('memory'));
      else options.success({ tempFilePath: 'page-' + state.outputs.length });
    },
    saveImageToPhotosAlbum(args) {
      state.files.push(args.filePath);
      if (state.denied) args.fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' });
      else args.success();
    },
    openSetting(args) { args.success({ authSetting: { 'scope.writePhotosAlbum': true } }); },
    setClipboardData(args) { state.copies.push(args.data); args.success(); }
  };
  let config;
  vm.runInNewContext(fs.readFileSync(component, 'utf8'), {
    Component: c => { config = c; }, wx, require: id => id.endsWith('/runtime') ? runtime : local(id)
  });
  state.c = {
    ...config.methods, data: { ...config.data, themeColors: theme.getTokens() },
    setData(values, cb) { Object.assign(this.data, values); if (cb) cb(); },
    triggerEvent(...args) { state.events.push(args); },
    createSelectorQuery: () => ({ select: () => ({ fields: () => ({ exec: cb => cb([{ node: canvas }]) }) }) })
  };
  return state;
}
test('发布后先询问，不自动读写相册，取消即返回', () => {
  const f = fixture();
  f.c.afterPublish(target);
  assert.equal(f.c.data.stage, 'prompt');
  assert.equal(f.c.data.range, '2026.12.14 — 12.18');
  f.c.close();
  assert.deepEqual(f.events.map(e => e[1].visible), [true, false]);
  assert.equal(f.calls.length + f.files.length + f.outputs.length, 0);
});
test('发布预览按原周读取最终排期，图片与复制均在主动操作时执行', async () => {
  const f = fixture();
  f.c.afterPublish(target);
  await f.c.readPublished();
  await tick();
  assert.equal(f.c.data.path, 'page-1');
  assert.equal(f.files.length, 0);
  assert.doesNotMatch(f.c.data.text, /PRIVATE|点赞/);
  await f.c.save();
  assert.deepEqual(f.files, ['page-1']);
  f.c.selectText();
  await f.c.copy();
  assert.match(f.copies[0], /风 — 松/);
  assert.ok(f.calls.every(q => q.name === 'getUserInfo' && q.data.action === 'getPublishedSchedule' && q.data.weekKey === target.weekKey));
});
test('回读失败只重试读取，云端排期被替换、撤回、改版或切域时禁止导出', async () => {
  const retry = fixture();
  retry.offline = true;
  retry.c.afterPublish(target);
  await retry.c.readPublished();
  assert.match(retry.c.data.error, /无需再次发布/);
  retry.offline = false;
  await retry.c.readPublished();
  await tick();
  assert.equal(retry.c.data.stage, 'ready');
  for (const update of [{_id:'other'}, {week_key:'2026-12-20'}, {status:'withdrawn'}, {revision:4}, {day1:[]}, null]) {
    const f = fixture();
    await f.c.open(target);
    await tick();
    if (update) Object.assign(f.row, update);
    else f.scope = true;
    await f.c.save();
    assert.equal(f.c.data.stage, 'stale');
    assert.equal(f.files.length, 0);
    assert.equal(f.events.at(-1)[0], 'stale');
  }
});
test('离开弹窗后迟到的响应失效，重试小画布，拒绝相册可重新设置', async () => {
  const f = fixture();
  let resolve;
  f.deferred = new Promise(done => { resolve = done; });
  const load = f.c.open(target);
  f.c.close();
  resolve(); await load;
  assert.equal(f.c.data.stage, '');
  f.limit = 800;
  await f.c.open(target); await tick();
  assert.deepEqual(f.outputs.map(([w]) => w), [1125, 750]);
  f.denied = true;
  await f.c.save();
  assert.equal(f.c.data.denied, true);
  f.c.settings();
  assert.equal(f.c.data.denied, false);
  assert.equal(f.files.length, 1);
});
test('超长歌单按页预览保存，长图异常仍能导出全文', async () => {
  const f = fixture();
  for (let d = 1; d <= 5; d++) f.row['day' + d] = Array.from({ length:20 }, (_, i) => ({song_name:'曲目' + d + '-' + i,singer:'松'}));
  await f.c.open(target); await tick();
  assert.ok(f.c.data.pages > 1);
  f.c.next(); await tick();
  assert.equal(f.c.data.index, 1);
  await f.c.save();
  assert.deepEqual(f.files, ['page-2']);
  f.limit = 100;
  f.c.prev(); await tick();
  assert.equal(f.c.data.renderError, true);
  f.c.selectText(); await f.c.copy();
  assert.match(f.copies[0], /曲目5-19/);
});
