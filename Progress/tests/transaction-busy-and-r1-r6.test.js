const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('三大核心云函数事务内不再使用 Promise.all 并发，防止 -501001 TransactionBusy', () => {
  const autoCode = read('cloudfunctions/autoGenerateWeeklyCode/index.js');
  assert(!/Promise\.all\s*\(\s*addPromises\s*\)/.test(autoCode), 'autoGenerateWeeklyCode 事务内不能 Promise.all 并发写入');
  assert(/for\s*\(\s*const\s+code\s+of\s+codes\s*\)/.test(autoCode), 'autoGenerateWeeklyCode 应顺序写入验证码');

  const checkCode = read('cloudfunctions/checkWeeklyCode/index.js');
  const inspectBody = checkCode.split('async function inspectWeekSubmissions')[1].split('return {')[0];
  assert(!/Promise\.all/.test(inspectBody), 'checkWeeklyCode.inspectWeekSubmissions 事务内不能 Promise.all 并发查询');
  assert(/rawWeeklyCode\.trim\(\)/.test(checkCode), 'checkWeeklyCode 应对验证码做首尾去空格');

  const audit = read('cloudfunctions/adminAuditPlaylist/index.js');
  const markExceptionBody = audit.split("if (action === 'markException')")[1].split("if (action === 'skipDay')")[0];
  assert(!/tx\.collection[\s\S]*Promise\.all\(\s*\[\s*tx\.collection/.test(markExceptionBody), 'markException 事务内不能并发 tx.collection 查询');
  assert(/fetchAll\(submissionsCollection/.test(markExceptionBody), 'markException 应通过 fetchAll 分页读取完整候选');
  assert(/source_week_key:\s*replacement\.week_key/.test(markExceptionBody), 'markException 替补曲目应保留 source_week_key');
});

test('R1: testTool.generateCodes 不再硬编码 2026-12-31 过期日期', () => {
  const src = read('cloudfunctions/testTool/index.js');
  assert(!src.includes("'2026-12-31'") && !src.includes('"2026-12-31"'), '不应保留硬编码 2026-12-31');
  assert(/bjTime\.getTime\(\)\s*\+\s*14\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/.test(src), '应动态计算测试码过期日期');
});

test('R5: verifyAdmin 超管输入普通管理员通行码时不降级', () => {
  const src = read('cloudfunctions/verifyAdmin/index.js');
  assert(/existingUser\.role\s*===\s*'superadmin'\s*&&\s*role\s*!==\s*'superadmin'/.test(src), 'verifyAdmin 应保护超管不被降级');
});

test('R3: utils/song-likes.js 单首点赞失败不影响整期歌单状态', async () => {
  const origWx = global.wx;
  let calls = 0;
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    cloud: {
      async callFunction({ data }) {
        calls++;
        if (data.action === 'getSchedule') {
          return {
            result: {
              success: true,
              data: {
                scheduleId: 'sch1',
                weekKey: '2026-12-06',
                interactive: true,
                items: [
                  { id: 'item1', title: 'A', singer: 'S1', count: 3, liked: false, version: 1, interactive: true },
                  { id: 'item2', title: 'B', singer: 'S2', count: 5, liked: true, version: 2, interactive: true }
                ]
              }
            }
          };
        }
        return { result: { success: false, code: 'RETRY_LATER', message: '当前点赞较多，请稍后再试' } };
      }
    }
  };
  try {
    delete require.cache[require.resolve('../../utils/runtime')];
    delete require.cache[require.resolve('../../utils/song-likes')];
    const likes = require('../../utils/song-likes');
    let latestState = null;
    const unsub = likes.subscribe('sch1', s => { latestState = s; });
    await likes.load('sch1', true);
    assert.equal(latestState.error, '');
    await assert.rejects(() => likes.setLike('sch1', 'item1'), /当前点赞较多/);
    assert.equal(latestState.error, '', '单首点赞失败不能污染整期 s.error');
    assert.equal(latestState.value.items[0].liked, false);
    assert.equal(latestState.value.items[0].count, 3);
    assert.equal(latestState.value.items[1].liked, true);
    assert.equal(latestState.value.items[1].count, 5);
    assert(calls >= 2);
    unsub();
  } finally {
    global.wx = origWx;
  }
});

test('R2 / R4 / R6 与审核空态刷新前端契约检查', () => {
  const playlistJs = read('pages/playlist/index.js');
  assert(!/getApp\(\)\.globalData\.userInfo\.openid/.test(playlistJs), 'playlist.js 不应无判空直读 userInfo.openid');
  assert(/开启通知失败，请稍后重试/.test(playlistJs), 'playlist.js 订阅失败应给出明确提示');

  const adminJs = read('pages/admin/admin.js');
  assert(!/getApp\(\)\.globalData\.userInfo\.openid/.test(adminJs), 'admin.js 不应无判空直读 userInfo.openid');
  assert(/_subscribingNotification/.test(adminJs), 'admin.js 订阅按钮应有防连点锁');

  const adminWxml = read('pages/admin/admin.wxml');
  assert(/暂无待审核排期[\s\S]*bindtap="retryPlaylist">刷新<\/button>/.test(adminWxml), '审核空态应提供刷新按钮');

  const indexJs = read('pages/index/index.js');
  assert(/_userStatusFailed/.test(indexJs), '首页应记录 getUserInfo 失败状态，避免猜测开放通道');
  assert(/bypassCache:\s*true/.test(indexJs), '首页下拉刷新应通过 bypassCache 校准而非先删本地缓存');

  const consoleWxml = read('pages/admin/console.wxml');
  const drawerBlock = consoleWxml.split('id="drawer-showSubmissionEditor"')[1] || '';
  assert(drawerBlock && !/adjust-position="\{\{true\}\}"/.test(drawerBlock), 'console.wxml 抽屉输入不应开启原生 adjust-position');
  assert(/data-field="special_note"[^>]*adjust-position="\{\{false\}\}"/.test(drawerBlock), 'console.wxml 抽屉备注 textarea 应显式关闭原生 adjust-position');

  const eggWxss = read('pages/admin/easter-eggs.wxss');
  assert(!/\.egg-editor-shell\s*\{[^}]*82vh/.test(eggWxss), 'easter-eggs.wxss 抽屉不应写死 82vh');
});
