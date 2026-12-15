const assert = require('node:assert/strict');
const test = require('node:test');
const { playlistPresentation } = require('../../utils/playlist-presentation');
const { getTokens } = require('../../utils/theme');
const { exportText, layoutPlaylist, drawPlaylist } = require('../../utils/playlist-export');

function context() {
  const ctx = {
    labels: [], colors: [], stops: [],
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, quadraticCurveTo() {},
    fill() { this.colors.push(this.fillStyle); },
    fillRect(x, y, w, h) {
      assert.ok(x >= 0 && x + w <= 750 && w > 0);
      assert.ok(y >= 0 && y + h <= this.height && h > 0);
      this.colors.push(this.fillStyle);
    },
    createLinearGradient() { return { addColorStop: (at, color) => this.stops.push(color) }; },
    measureText(text) {
      const size = Number(this.font.match(/(\d+)px/)[1]);
      return { width: Array.from(text).reduce((sum, c) => sum + (c.charCodeAt(0) <= 127 ? .55 : 1) * size, 0) };
    },
    fillText(text, x, y) {
      const width = this.measureText(text).width;
      const start = x - width * ({ left: 0, center: .5, right: 1 }[this.textAlign]);
      assert.ok(start >= 32 && start + width <= 718, '文字越过左右边界 ' + text);
      assert.ok(y > 0 && y < this.height - 44);
      this.labels.push(text);
      this.colors.push(this.fillStyle);
    }
  };
  return ctx;
}

function render(page, tokens = getTokens()) {
  const ctx = context();
  ctx.height = page.height;
  drawPlaylist(ctx, page, tokens);
  return ctx;
}

function schedule(count, long = false) {
  const data = { admin_note: '本周播出安排', total_count: 12345 };
  for (let i = 1; i <= 5; i++) {
    data['day' + i] = Array.from({ length: count }, (_, j) => ({
      song_name: '曲目' + i + '-' + (j + 1) + (long ? '风'.repeat(40) : ''),
      singer: long ? '演唱者'.repeat(16) : '演唱者',
      special_note: long ? '音'.repeat(50) : (j === 0 ? '现场版' : '')
    }));
  }
  return playlistPresentation(data, '2026-12-27');
}

test('整期文字与图片仅用公开内容，保留跨年期次、空日、备注、说明与每日序号', () => {
  const model = playlistPresentation({
    day1: [{ song_name: '山海', singer: '小河', special_note: '现场版' }, { song_name: '月光' }],
    day5: [{ song_name: '初雪', singer: '小路' }],
    admin_note: '第一行\n第二行'
  }, '2026-12-27');
  Object.assign(model.playlistDays[0].songs[0], { likeRow: 'private', likeCount: 888, user_id: 'secret' });
  const before = JSON.stringify(model);
  const text = exportText(model);
  assert.ok(text.startsWith('每周歌单\n2026.12.28 — 2027.1.01　共 3 首\n\n周一  12月28日\n1. 山海 — 小河\n   备注  现场版\n2. 月光'));
  assert.equal(text.match(/当天暂无安排/g).length, 3);
  assert.ok(text.endsWith('周五  1月1日\n1. 初雪 — 小路\n\n广播站说明\n第一行\n第二行'));
  const pages = layoutPlaylist(context(), model);
  const labels = render(pages[0]).labels;
  assert.deepEqual(labels.slice(-8), ['周五', '1月1日', '1', '初雪', '小路', '广播站说明', '第一行', '第二行']);
  assert.doesNotMatch(text + JSON.stringify(pages) + labels.join(''), /private|secret|888|点赞|♡|♥|likeRow|user_id/);
  assert.equal(JSON.stringify(model), before);
});

test('常规 20 首为一张，长图沿用深浅色及自定义主题', () => {
  const model = schedule(4);
  const pages = layoutPlaylist(context(), model);
  assert.equal(pages.length, 1);
  // 5 个日期头、20 条曲目、5 行备注、1 行广播站说明。
  assert.equal(pages[0].height, Math.ceil(320 + 5 * 100 + 20 * 146 + 5 * 61.2 + 149 + 44.4));
  for (const tokens of [getTokens(), getTokens('dark'), getTokens('dark', 'custom', '#39c5bb')]) {
    const canvas = render(pages[0], tokens);
    assert.equal(canvas.labels.filter(label => label.startsWith('曲目')).length, 20);
    assert.equal(canvas.labels.filter(label => label === '备注').length, 5);
    assert.deepEqual(canvas.stops, [tokens['gradient-open-start'], tokens['gradient-open-mid'], tokens.bg]);
    for (const key of ['text-1', 'text-2', 'text-3', 'surface', 'accent', 'accent-weak', 'line']) {
      assert.ok(canvas.colors.includes(tokens[key]));
    }
  }
});

test('长图优先在日期之间分页，极长的单日按曲目拆分且没有丢字或重复曲目', () => {
  const pages = layoutPlaylist(context(), schedule(4), 2000);
  assert.ok(pages.length > 1);
  const days = pages.flatMap(page => render(page).labels.filter(t => /^周[一二三四五]$/.test(t)));
  assert.deepEqual(days, ['周一', '周二', '周三', '周四', '周五']);
  const last = render(layoutPlaylist(context(), schedule(4), 4150).at(-1));
  assert.ok(last.labels.includes('周五') && last.labels.includes('广播站说明'));
  const large = schedule(20, true);
  const images = layoutPlaylist(context(), large);
  assert.ok(images.length > 5);
  const labels = images.flatMap(page => {
    assert.ok(Number.isInteger(page.height) && page.height <= 5300);
    return render(page).labels;
  });
  const expected = large.playlistDays.flatMap(day => day.songs.map(song => song.title));
  assert.deepEqual(labels.filter(label => label.startsWith('曲目')).map(t => t.split('风')[0]), expected.map(t => t.split('风')[0]));
  assert.equal(labels.join('').match(/风/g).length, 4000);
  assert.equal(labels.join('').match(/音/g).length, 5000);
  assert.equal(labels.at(-1), large.playlistNote);
});

test('多行文字完整换行，表情不拆开，公告过长时仍能继续导出', () => {
  const emoji = '👩‍🎤';
  const note = Array.from({ length: 32 }, (_, i) => '段落' + i).join('\r\n');
  const model = playlistPresentation({
    day1: [{ song_name: '长'.repeat(15) + emoji, singer: '乐队', special_note: note }],
    admin_note: note
  }, '2026-12-13');
  const pages = layoutPlaylist(context(), model, 900);
  const labels = pages.flatMap(page => {
    assert.ok(page.height <= 900);
    return render(page).labels;
  });
  assert.ok(labels.includes(emoji));
  assert.deepEqual(labels.filter(t => t.startsWith('段落')), note.split('\r\n').concat(note.split('\r\n')));
  const empty = playlistPresentation({ admin_note: '本周暂停播出' }, '2026-12-13');
  const announcement = render(layoutPlaylist(context(), empty)[0]).labels;
  assert.ok(announcement.includes('共 0 首'));
  assert.equal(announcement.filter(t => t === '当天暂无安排').length, 5);
  assert.equal(announcement.at(-1), empty.playlistNote);
});
