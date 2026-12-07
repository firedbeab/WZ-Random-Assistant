const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  const calls = [];
  const timers = new Map();
  let seq = 0;
  const state = {
    handler: async action => action === 'getSchedule'
      ? { scheduleId: 's', items: [{ id: 'a', row: '1-0', title: '稻香', singer: '周杰伦', count: 2, liked: false, interactive: true, version: 0 }] }
      : { id: 'a', count: 3, liked: true, interactive: true, version: 1 }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../utils/song-likes.js'), 'utf8'), {
    module,
    Date,
    Map,
    Set,
    Error,
    Promise,
    setTimeout(fn) { const id = ++seq; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    require: () => ({
      storageKey: s => s,
      async cloudCall({ data }) {
        calls.push(data);
        return { result: { success: true, data: await state.handler(data.action, data) } };
      }
    })
  });
  return {
    ...module.exports,
    calls,
    state,
    async flush() {
      const fns = [...timers.values()];
      timers.clear();
      for (const fn of fns) await fn();
    }
  };
}

test('整期请求去重，快速连点即时变化且仅在停手后静默同步，来回取消不发请求，失败还原', async () => {
  const f = fixture();
  let latest;
  const releases = Array.from({ length: 20 }, () => f.subscribe('s', s => { latest = s; }));
  await Promise.all(Array.from({ length: 20 }, () => f.load('s')));
  assert.equal(f.calls.length, 1);

  // 快速点赞再取消：UI 立即变化，停手后 0 次 setLike 网络请求
  const tap1 = f.setLike('s', 'a');
  assert.equal(latest.value.items[0].liked, true);
  assert.equal(latest.value.items[0].count, 3);
  assert.equal(latest.pending.size, 0);
  const tap2 = f.setLike('s', 'a');
  assert.equal(latest.value.items[0].liked, false);
  assert.equal(latest.value.items[0].count, 2);
  await tap1;
  await f.flush();
  await tap2;
  assert.equal(f.calls.filter(c => c.action === 'setLike').length, 0);

  // 单次点击：停手后发 1 次 setLike
  let finish;
  f.state.handler = () => new Promise(resolve => { finish = resolve; });
  const tap3 = f.setLike('s', 'a');
  assert.equal(latest.value.items[0].liked, true);
  const flushing = f.flush();
  assert.equal(f.calls.filter(c => c.action === 'setLike').length, 1);
  finish({ id: 'a', count: 3, liked: true, version: 1, interactive: true });
  await tap3;
  await flushing;

  // 网络失败后回滚到服务确认态
  f.state.handler = () => { throw Error('网络断开'); };
  const tap4 = f.setLike('s', 'a');
  assert.equal(latest.value.items[0].liked, false);
  await Promise.allSettled([f.flush(), assert.rejects(tap4)]);
  assert.equal(latest.value.items[0].liked, true);
  assert.equal(latest.value.items[0].count, 3);
  releases.forEach(release => release());
});

test('等待读取期间的点击会等读取完成后进入防抖同步', async () => {
  const f = fixture();
  let resolveRead;
  f.state.handler = action => action === 'getSchedule' ? new Promise(resolve => { resolveRead = resolve; }) : new Promise(() => {});
  const loading = f.load('s');
  const a = f.setLike('s', 'a');
  resolveRead({ items: [{ id: 'a', liked: false, count: 0, version: 0, interactive: true }] });
  await loading;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.filter(c => c.action === 'setLike').length, 0);
  await f.flush();
  assert.equal(f.calls.filter(c => c.action === 'setLike').length, 1);
  void a;
});
