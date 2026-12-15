const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fixture } = require('./helpers/transactional-cloud');

const week = '2026-11-01', prior = '2026-10-25';
const users = { admin: { _id: 'admin', openid: 'admin', role: 'admin' } };
const days = ['day1', 'day2', 'day3', 'day4', 'day5'];
const song = (id, singer, status = 'pending', week_key = week) => ({
  _id: id, user_id: 'u' + id, song_name: '歌曲' + id, singer, status, week_key
});
const submissions = rows => Object.fromEntries(rows.map(row => [row._id, row]));
const series = (n, build) => Array.from({ length: n }, (_, i) => build(i));

// 在独立部署的入口里直接检查纯函数，不给线上入口增加测试参数。
function helpers(name) {
  const src = fs.readFileSync(path.resolve(__dirname, '../../cloudfunctions', name, 'index.js'), 'utf8');
  const ctx = { exports: {}, require: key => key === 'wx-server-sdk' ? { init() {}, database: () => ({}) } : {} };
  vm.runInNewContext(src, ctx);
  return ctx;
}
const draw = helpers('drawWeeklyPlaylist');
const audit = helpers('adminAuditPlaylist');

test('两个云函数采用相同的首位歌手口径，通用署名不合并', () => {
  assert.equal(draw.leadArtist.toString(), audit.leadArtist.toString());
  for (const value of ['演唱： Ａ ＢＣ / 乙', 'abc feat. 丁', 'ABC，甲', '原唱: Abc × 乙', 'ABC & h']) {
    assert.equal(draw.leadArtist(value), 'abc');
  }
  assert.equal(draw.leadArtist('AC/DC / 嘉宾'), 'ac/dc');
  for (const value of [null, undefined, '', '  ', '群星', '未知歌手', 'Various Artists', '纯音乐', '佚名']) {
    assert.equal(draw.leadArtist(value), '');
  }
  const pool = series(22, i => song(String(i), i < 10 ? '群星' : '未知歌手'));
  assert.deepEqual(Array.from(draw.selectForWeek([pool.slice().reverse()])), pool.slice(0, 20));
});

test('同池先跳过第三首，再按原抽取顺序回填，不提前使用下一池', () => {
  const first = series(2, i => song('a' + i, '甲'));
  const second = series(20, i => song('b' + i, i < 3 ? '甲 & 乙' : '独立' + i));
  const recent = [song('recent', '丙')];
  const chosen = draw.selectForWeek([first.slice().reverse(), second.slice().reverse(), recent, []]);
  assert.deepEqual(Array.from(chosen), [...first, ...second.slice(3), second[0]]);
  assert.equal(recent.length, 1);
});

test('同一周十组双曲均可隔日，已满足间距的排期不改变曲目顺序', () => {
  const pairs = series(20, i => song(String(i), '歌手' + Math.floor(i / 2)));
  const arranged = draw.spreadByArtist(pairs);
  const positions = new Map();
  arranged.forEach((rows, day) => {
    assert.equal(rows.length, 4);
    for (const row of rows) {
      if (positions.has(row.singer)) assert.ok(day - positions.get(row.singer) >= 2);
      positions.set(row.singer, day);
    }
  });
  assert.deepEqual(new Set(arranged.flat()), new Set(pairs));
  assert.deepEqual(Array.from(draw.spreadByArtist(arranged.flat()).flat()), Array.from(arranged.flat()));
});

test('各种可用曲目数量保持每日原容量，不重复、不漏曲，超额也尽量均分', () => {
  for (let n = 0; n <= 20; n++) {
    const source = series(n, i => song(String(i), '同一人'));
    const arranged = draw.spreadByArtist(source);
    assert.deepEqual(Array.from(arranged, d => d.length), days.map((_, i) => Math.min(4, Math.max(0, n - 4 * i))));
    assert.deepEqual(Array.from(arranged.flat()), source);
  }
  for (let n = 2; n < 20; n++) {
    const source = series(20, i => song(String(i), i < n ? '同一人' : '独立' + i));
    const arranged = draw.spreadByArtist(source);
    const counts = arranged.map(rows => rows.filter(s => s.singer === '同一人').length);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
    assert.equal(arranged.flat().length, source.length);
    assert.deepEqual(new Set(arranged.flat()), new Set(source));
  }
});

async function runDraw(rows, schedules = {}) {
  const f = fixture('drawWeeklyPlaylist', { users, schedules, submissions: submissions(rows) });
  const result = await f.main({});
  assert.equal(result.success, true, result.message);
  const schedule = Object.values(f.state.rows.schedules).find(s => s.status === 'pending');
  return { schedule, rows: f.state.rows.submissions, items: days.flatMap(day => schedule[day]) };
}

test('正式抽取路径在同池有替代时仅选两首同一主唱，余项继续候补', async () => {
  const variants = ['主唱', '主 唱', '歌手：主唱 / 合作', '主唱 feat. 朋友'];
  const all = [...series(8, i => song('a' + i, variants[i % 4])), ...series(18, i => song('b' + i, '乙' + i))];
  const { schedule, rows, items } = await runDraw(all);
  const positions = days.flatMap((day, d) => schedule[day].filter(item => item.submission_id.startsWith('a')).map(() => d));
  assert.equal(schedule.total_count, 20);
  assert.equal(positions.length, 2);
  assert.ok(positions[1] - positions[0] >= 2);
  assert.equal(Object.values(rows).filter(r => r.status === 'pending').length, 6);
  assert.ok(items.every(s => rows[s.submission_id].status === 'selected' && !s.is_repeat && !('user_id' in s)));
});

test('单一歌手也能填满本周 20 个名额，低优先级候选不抢位', async () => {
  const current = series(22, i => song('a' + i, '同一歌手'));
  const { items, rows } = await runDraw([
    ...current, song('b', '别的歌手', 'carryover', prior), song('c', '新歌手', 'overflow')
  ]);
  assert.equal(items.length, 20);
  assert.ok(items.every(item => item.singer === '同一歌手'));
  assert.equal(rows.b.status, 'carryover');
  assert.equal(rows.c.status, 'overflow');
});

test('歌手分散不改变同曲去重、当周用户排除、历史重复降级和来源记录', async () => {
  const current = series(18, i => song('a' + i, '甲' + i));
  const past = (id) => song(id, '甲0', 'carryover', prior);
  const schedules = { old: { _id: 'old', week_key: prior, status: 'published', day1: [
    { song_name: '歌曲repeat' }, { song_name: '歌曲oldrepeat' }
  ] } };
  const { items } = await runDraw([
    ...current, song('repeat', '乙'), past('oldrepeat'), past('new'),
    { ...past('dup'), song_name: '歌曲 Ａ-0' }, { ...past('blocked'), user_id: 'ua1' }
  ], schedules);
  assert.equal(items.length, 20);
  assert.equal(items.find(s => s.submission_id === 'new').source_week_key, prior);
  assert.deepEqual(items.filter(s => s.is_repeat).map(s => s.submission_id), ['repeat']);
  assert.ok(!items.some(s => ['dup', 'blocked', 'oldrepeat'].includes(s.submission_id)));
});

test('审核自动补位只调整目标日，先避开当日、相邻日和全周已两首的歌手', async () => {
  const schedule = {
    _id: 's', week_key: week, status: 'pending', revision: 2,
    day1: [{ song_name: '移除', submission_id: 'bad', singer: '远' }, { song_name: '保留', singer: '当日' },
      { song_name: '待删除', singer: '远', audit_state: 'pending_remove' }],
    day2: [{ song_name: '周二', singer: '邻' }], day3: [{ song_name: '周三', singer: '远' }],
    day4: [{ song_name: '周四', singer: '满' }, { song_name: '另一首', singer: '满' }], day5: []
  };
  const f = fixture('adminAuditPlaylist', { users, schedules: { s: schedule }, submissions: submissions([
    song('bad', '远', 'selected'), song('today', '当日'), song('near', '邻'), song('full', '满'),
    song('winner', '远 / 合唱'), song('prev', '历史', 'carryover', prior),
    { ...song('dup', '其他'), song_name: '待删除' }
  ]) });
  const result = await f.main({ action: 'markException', playlistId: 's', revision: 2, dayIndex: 0, songIndex: 0 });
  assert.equal(result.success, true, result.message);
  const out = f.state.rows.schedules.s;
  assert.equal(out.revision, 3);
  assert.equal(out.total_count, 6);
  assert.equal(out.day1.at(-1).submission_id, 'winner');
  assert.deepEqual(out.day1.slice(0, 2), schedule.day1.slice(1));
  for (const day of days.slice(1)) assert.deepEqual(out[day], schedule[day]);
  assert.equal(f.state.rows.submissions.bad.status, 'rejected');
  assert.equal(f.state.rows.submissions.winner.status, 'selected');
});

test('审核候选不足仍先用本周候选，池内按重复程度降级', () => {
  const schedule = { day1: [{ singer: '甲' }, { singer: '乙' }], day2: [{ singer: '丙' }], day5: [{ singer: '甲' }] };
  const pool = ['甲', '乙', '丙'].map(singer => ({ singer }));
  const ordered = audit.replacementOrder(schedule, 0, [pool, [{ singer: '历史' }]]);
  assert.deepEqual(Array.from(ordered, item => item.singer), ['丙', '乙', '甲', '历史']);
});
