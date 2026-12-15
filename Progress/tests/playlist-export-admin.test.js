const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const file = path.resolve(__dirname, '../../pages/admin/admin.js');
const fromAdmin = createRequire(file);

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function setup({ empty = false, testMode = false } = {}) {
  const state = { testMode, calls: [], prompts: [], stopped: 0 };
  const schedule = {
    _id: 'week-older', week_key: '2026-11-01', revision: 5,
    day1: [{ song_name: '不再播出', audit_state: 'pending_remove' }],
    day2: empty ? [] : [{ song_name: '保留曲目' }]
  };
  state.respond = action => action === 'getPending' ? { success: true, data: schedule } : { success: true };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    Page(definition) { state.page = definition; },
    wx: { stopPullDownRefresh() { state.stopped++; } },
    console, setTimeout, clearTimeout,
    require(name) {
      if (name.endsWith('/runtime')) return {
        isTestMode: () => state.testMode,
        async cloudCall({ data }) {
          state.calls.push(data.action);
          return { result: await state.respond(data.action) };
        }
      };
      if (name.endsWith('/theme')) return { page: value => value };
      return fromAdmin(name);
    }
  });
  const { page } = state;
  page.setData = patch => Object.assign(page.data, patch);
  page.selectComponent = id => id === '#playlistExport' && {
    afterPublish(result) { state.prompts.push({ ...result }); }
  };
  await page.loadPlaylist(false);
  page.onPublish();
  return state;
}

test('发布成功只提示一次，使用提交期次和实际保留数量，不传待审核内容', async () => {
  const s = await setup({ testMode: true });
  const task = deferred();
  s.respond = () => task.promise;
  const publish = s.page.confirmPublish();
  await s.page.confirmPublish();
  assert.deepEqual(s.prompts, []);
  task.resolve({ success: true });
  await publish;
  await s.page.confirmPublish();
  assert.deepEqual(s.calls, ['getPending', 'publish']);
  assert.deepEqual(s.prompts, [{ weekKey: '2026-11-01', scheduleId: 'week-older', count: 1, testMode: true }]);
  assert.equal(s.page.data.schedule, null);
  assert.equal(s.page.data.showPublishDrawer, false);
  assert.equal(s.page.data.pendingRemovalCount, 0);
  assert.equal(s.page.data.publishing, false);
  assert.ok(!s.page.data._adminFeedbackMessage);
});

test('全部标记移除时，公告发布只显示成功提示', async () => {
  const s = await setup({ empty: true });
  await s.page.confirmPublish({ detail: { value: { publishNote: '本周暂停播出' } } });
  assert.deepEqual(s.prompts, []);
  assert.equal(s.page.data._adminFeedbackMessage, '本期说明已发布');
  assert.equal(s.page.data.schedule, null);
});

test('发布失败、网络未确认或切换数据域时不打开导出', async () => {
  const s = await setup();
  s.respond = () => ({ success: false, message: '审核未完成' });
  await s.page.confirmPublish();
  assert.equal(s.page.data.publishError, '审核未完成');
  s.respond = () => { throw new Error('offline'); };
  await s.page.confirmPublish();
  assert.match(s.page.data.publishError, /发布未确认/);
  s.testMode = true;
  await s.page.confirmPublish();
  assert.equal(s.page.data.scheduleConflict, true);
  assert.deepEqual(s.calls, ['getPending', 'publish', 'publish']);
  assert.deepEqual(s.prompts, []);
});

test('发布途中页面隐藏、卸载或数据域切换时不弹窗', async () => {
  for (const change of ['hide', 'unload', 'switch']) {
    const s = await setup();
    const task = deferred();
    s.respond = () => task.promise;
    const publish = s.page.confirmPublish();
    if (change === 'hide') s.page.onHide();
    if (change === 'unload') s.page.onUnload();
    if (change === 'switch') s.testMode = true;
    task.resolve({ success: true });
    await publish;
    assert.deepEqual(s.prompts, []);
    if (change !== 'unload') assert.equal(s.page.data.schedule, null);
  }
});

test('导出组件出错不会让已发布的歌单重新进入确认流程', async () => {
  const s = await setup();
  s.page.selectComponent = () => ({ async afterPublish() { throw new Error('preview unavailable'); } });
  await s.page.confirmPublish();
  assert.match(s.page.data._adminFeedbackMessage, /歌单已发布/);
  assert.equal(s.page.data.publishError, '');
  assert.equal(s.page.data.showPublishDrawer, false);
  await s.page.confirmPublish();
  assert.deepEqual(s.calls, ['getPending', 'publish']);
});

test('发布后的旧刷新不再显示待审核排期，导出期间不能下拉刷新', async () => {
  const s = await setup();
  const previous = s.page.data.schedule;
  const pending = deferred();
  s.respond = action => action === 'getPending' ? pending.promise : { success: true };
  const refresh = s.page.loadPlaylist();
  await s.page.confirmPublish();
  assert.equal(s.page.data.auditLoading, false);
  assert.equal(s.page.data._adminFeedbackLoading, false);
  s.page.onExportVisibility({ detail: { visible: true } });
  await s.page.onPullDownRefresh();
  assert.equal(s.stopped, 1);
  pending.resolve({ success: true, data: previous });
  await refresh;
  assert.equal(s.page.data.schedule, null);
  assert.deepEqual(s.calls, ['getPending', 'getPending', 'publish']);
  s.page.onExportVisibility({ detail: { visible: false } });
  assert.equal(s.page.data.exportVisible, false);
});
