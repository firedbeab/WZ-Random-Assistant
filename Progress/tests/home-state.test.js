const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const presentation = require('../../utils/home-presentation');
const root = path.resolve(__dirname, '../..');

// 展示方法接收已偏移到北京时间的 Date，使用 UTC getter。
const bj = value => new Date(`${value}Z`);
test('圆点行只表达通道状态，已提交与发布结果不混入通道提示', () => {
  const markup = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
  const statusRow = markup.match(/<view class="status-row">([\s\S]*?)<\/view>/)[1];
  const expression = statusRow.match(/<text>{{([\s\S]*?)}}<\/text>/)[1];
  const dotExpression = statusRow.match(/class="status-dot {{([\s\S]*?)}}"/)[1];
  for (const canSubmit of [false, true]) {
    for (const hasSubmitted of [false, true]) {
      for (const schedulePublished of [false, true]) {
        const context = { canSubmit, hasSubmitted, schedulePublished };
        const open = canSubmit && !schedulePublished;
        assert.equal(vm.runInNewContext(expression, context), open ? '点歌通道开放中' : '点歌通道已关闭');
        assert.equal(vm.runInNewContext(dotExpression, context), open ? 'is-active' : '');
      }
    }
  }
});
test('下次开放跨周、跨年、开放前及强制关闭文案', () => {
  assert.equal(presentation.nextOpenText(bj('2026-10-23T19:59:00')), '10 月 23 日 周五 20:00');
  assert.equal(presentation.nextOpenText(bj('2026-10-23T20:00:00')), '10 月 30 日 周五 20:00');
  assert.equal(presentation.nextOpenText(bj('2026-10-25T07:59:00')), '10 月 30 日 周五 20:00');
  assert.equal(presentation.nextOpenText(bj('2026-10-25T20:00:00')), '10 月 30 日 周五 20:00');
  assert.equal(presentation.nextOpenText(bj('2026-10-26T09:00:00')), '10 月 30 日 周五 20:00');
  assert.equal(presentation.nextOpenText(bj('2026-12-31T09:00:00')), '1 月 1 日 周五 20:00');
  assert.equal(presentation.nextOpenText(bj('2026-10-26T09:00:00'), true), '通道暂时关闭，恢复时间待定');
});
test('剩余时间进入最后一小时前不显示分钟，超过24小时按天和小时展示', () => {
  assert.equal(presentation.hoursLeftText(bj('2026-10-23T19:59:00')), '');
  assert.equal(presentation.hoursLeftText(bj('2026-10-23T20:00:00')), '还剩 2 天');
  assert.equal(presentation.hoursLeftText(bj('2026-10-23T20:30:00')), '还剩 1 天 23 小时');
  assert.equal(presentation.hoursLeftText(bj('2026-10-24T20:00:00')), '还剩 1 天');
  assert.equal(presentation.hoursLeftText(bj('2026-10-24T20:30:00')), '还剩 23 小时');
  assert.equal(presentation.hoursLeftText(bj('2026-10-25T00:00:00')), '还剩 20 小时');
  assert.equal(presentation.hoursLeftText(bj('2026-10-25T08:00:00')), '还剩 12 小时');
  assert.equal(presentation.hoursLeftText(bj('2026-10-25T18:59:00')), '还剩 1 小时');
  assert.equal(presentation.hoursLeftText(bj('2026-10-25T19:01:00')), '还剩 59 分钟');
  assert.equal(presentation.hoursLeftText(bj('2026-10-25T19:59:00')), '还剩 1 分钟');
  assert.equal(presentation.hoursLeftText(bj('2026-10-25T20:00:00')), '');
  assert.equal(presentation.hoursLeftText(bj('2026-10-26T10:00:00')), '');
});
test('预览按播出日排序，最多四首真实曲目，不足四首不补行，总数不硬编码', () => {
  const schedule = { week_key: '2026-10-25', day1: [{ song_name: '甲', singer: 'A' }, null], day2: [{ song_name: '乙' }, { song_name: '丙' }], day5: [{ song_name: '丁' }] };
  const preview = presentation.schedulePreview(schedule);
  assert.equal(preview.previewTotal, 4);
  assert.deepEqual(preview.previewSongs.map(s => s.title), ['甲', '乙', '丙', '丁']);
  assert.equal(preview.previewSongs[3].day,'周五');
  assert.equal(presentation.schedulePreview({day1:[{song_name:'一'}]}).previewSongs.length,1);
  assert.equal(preview.previewSongs[1].day, '周二');
  assert.equal(preview.previewWeekText, '2026.10.26');
  assert.equal(presentation.schedulePreview({ admin_note: '本周暂停播出' }).previewNote, '本周暂停播出');
  assert.equal(presentation.schedulePreview(null).previewTotal, 0);
});

function fixture(options = {}) {
  let page;
  const calls = [], routes = [], toasts = [], disk = new Map();
  const FixedDate = class extends Date { constructor(...args) { super(...(args.length ? args : [options.now || '2026-10-25T04:00:00Z'])); } };
  const runtime = {
    isTestMode: () => options.prod !== true, storageKey: key => `${options.prod ? 'prod' : 'test'}_${key}`,
    collectionName: key => key,
    async cloudCall(request) {
      calls.push(request);
      if (options.call) return options.call(request);
      if (request.data && request.data.action === 'getPublishedSchedule') {
        if (options.readFails) return { result: { success: false } };
        return { result: { success: true, data: options.schedule || null } };
      }
      if (request.name === 'checkWeeklyCode') return { result: { success: true, totalSubmissions: 12 } };
      return { result: { success: true, data: null } };
    }
  };
  const wx = {
    getStorageSync: key => disk.get(key), removeStorageSync: key => disk.delete(key), setStorageSync: (key, value) => disk.set(key, value),
    navigateTo: route => { routes.push(route.url); if (options.navigateFails && route.fail) route.fail({ errMsg: 'navigateTo:fail page limit exceed' }); },
    showToast: value => toasts.push(value), stopPullDownRefresh() {},
    cloud: { database() { return { collection() { const query = { where() { return query; }, limit() { return query; }, async get() { return { data: options.schedule ? [options.schedule] : [] }; } }; return query; } }; } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8'), {
    Page: value => { page = value; }, Date: FixedDate, wx, console,
    getApp: () => ({ globalData: { userInfo: { openid: 'fixture-user' } } }),
    setTimeout: () => 1, clearTimeout() {},
    require: name => name.endsWith('/admin-feedback') ? require('../../utils/admin-feedback') : name.endsWith('/theme') ? require('../../utils/theme') : name.endsWith('/runtime') ? runtime : name.endsWith('/home-presentation') ? presentation : {}
  });
  page.data = structuredClone(page.data);
  page.data.userInfo = { openid: 'fixture-user', ...options.userInfo };
  page.setData = patch => Object.assign(page.data, patch);
  return { page, calls, routes, toasts, disk };
}
test('开放、已提交缓存及发布预览均能完成状态检查', async () => {
  const open = fixture();
  await open.page.checkTimeAndSubmission();
  assert.equal(open.page.data.canSubmit, true);
  assert.equal(open.page.data.statusReady, true);
  const cached = fixture();
  cached.disk.set('test_last_submission', { week_key: '2026-10-25', song_name: '稻香', remark: '周杰伦', special_note: '' });
  await cached.page.checkTimeAndSubmission();
  assert.equal(cached.page.data.hasSubmitted, true);
  assert.equal(cached.page.data.submittedTitle, '稻香');
  assert.equal(cached.page.data.submittedSinger, '周杰伦');
  for (const prod of [false, true]) {
    const published = fixture({ prod, schedule: { week_key: '2026-10-25', day1: [{ song_name: '稻香', singer: '周杰伦' }] } });
    await published.page.checkTimeAndSubmission();
    assert.equal(published.page.data.schedulePublished, true);
    assert.equal(published.page.data.previewSongs[0].title, '稻香');
    assert.equal(published.page.data.hasSubmitted, false);
  }
});

test('后台路由仍按真实角色选择，导航失败有明确反馈', () => {
  for (const role of ['admin', 'superadmin', 'user']) {
    const f = fixture({ userInfo: { role }, navigateFails: true });
    f.page.goAdmin();
    assert.equal(f.routes[0], role === 'user' ? '/pages/admin/login' : '/pages/admin/admin');
    assert.match(f.page.data._adminFeedbackMessage, /页面未能打开/);
  }
});
test('强制开关优先级不变，关闭文案不承诺管理员恢复日期', async () => {
  const closed = fixture({ userInfo: { channelForceClose: true, channelForceOpen: true } });
  await closed.page.checkTimeAndSubmission();
  assert.equal(closed.page.data.canSubmit, false);
  assert.equal(closed.page.data.channelForceClosed, true);
  assert.match(closed.page.data.nextOpenText, /恢复时间待定/);
  const opened = fixture({ now: '2026-10-26T04:00:00Z', userInfo: { channelForceOpen: true } });
  await opened.page.checkTimeAndSubmission();
  assert.equal(opened.page.data.canSubmit, true);
  assert.equal(opened.page.data.hoursLeftText, '');
});
test('排期读取失败与未发布区分，清除旧预览', async () => {
  const { page } = fixture({ readFails: true });
  page.setData({ schedulePublished: true, previewSongs: [{ title: '旧歌' }] });
  await page.checkTimeAndSubmission();
  assert.equal(page.data.scheduleLoadFailed, true);
  assert.equal(page.data.schedulePublished, false);
  assert.equal(page.data.previewSongs.length, 0);
  assert.equal(page.data.statusReady, true);
});
test('迟到的状态响应不能清除新状态或本地投稿缓存', async () => {
  let resolve;
  const { page, disk } = fixture({ call: () => new Promise(done => { resolve = done; }) });
  const pending = page.checkTimeAndSubmission();
  disk.set('test_last_submission', { song_name: '新投稿' });
  page._statusToken++;
  page.setData({ hasSubmitted: true, submittedTitle: '新投稿' });
  resolve({ result: { success: true, data: { day1: [] } } });
  await pending;
  assert.equal(page.data.hasSubmitted, true);
  assert.ok(disk.has('test_last_submission'));
});

test('首页卸载作废在途状态响应，不再更新卡片或启动后续刷新',async()=>{
 let resolve;const f=fixture({call:()=>new Promise(done=>{resolve=done;})});const task=f.page.checkTimeAndSubmission();
 f.page.onUnload();const snapshot=structuredClone(f.page.data);resolve({result:{success:true,data:{day1:[{song_name:'迟到'}]}}});await task;
 assert.deepEqual(f.page.data,snapshot);const count=f.calls.length;await f.page.checkTimeAndSubmission();assert.equal(f.calls.length,count);
});
test('输入焦点竞争、说明/往期入口及原提交字段契约', async () => {
  const { page, routes, calls, disk } = fixture();
  page.onFieldFocus({ currentTarget: { dataset: { field: 'title' } } });
  page.onFieldBlur({ currentTarget: { dataset: { field: 'weeklyCode' } } });
  assert.equal(page.data.focusedField, 'title');
  page.onFieldBlur({ currentTarget: { dataset: { field: 'title' } } });
  assert.equal(page.data.focusedField, '');
  page.goHelp(); page.goAbout(); page.goHistory(); page.goPlaylist();
  assert.deepEqual(routes, ['/pages/help/index', '/pages/about/index', '/pages/playlist/index?tab=1', '/pages/playlist/index']);
  page.setData({ weeklyCode: 'fixture-code', title: '稻香', remark: '周杰伦', specialNote: '现场版' });
  await page.submitRequest();
  const sent = calls.find(c => c.name === 'checkWeeklyCode').data;
  assert.equal(sent.title, '稻香'); assert.equal(sent.remark, '周杰伦'); assert.equal(sent.specialNote, '现场版');
  assert.equal(page.data.hasSubmitted, true); assert.equal(page.data.loading, false);
  assert.equal(disk.get('test_last_submission').song_name, '稻香');
  assert.equal(disk.get('test_last_submission').special_note, '现场版');
  assert.equal(page.data.submittedNote, '现场版');
});
test('往期入口参数有边界，默认仍展示最新一期', () => {
  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/playlist/index.js'), 'utf8'), { Page: value => { definition = value; }, require: name => name.endsWith('/admin-feedback') ? require('../../utils/admin-feedback') : name.endsWith('/theme') ? require('../../utils/theme') : name.endsWith('/playlist-presentation') ? require('../../utils/playlist-presentation') : name.endsWith('/tab-swipe') ? require('../../utils/tab-swipe') : ({ isTestMode: () => true }) });
  for (const [tab, expected] of [[undefined, 0], ['1', 1], ['2', 2], ['-1', 0], ['100', 0]]) {
    const page = { data: {}, setData(patch) { Object.assign(this.data, patch); }, loadWeekPlaylist(offset) { this.loaded = offset; }, checkSubStatus() {} };
    definition.onLoad.call(page, { tab });
    assert.equal(page.loaded, expected); assert.equal(page.data.activeTab, expected);
  }
});

test('投稿确认丢失或已提交时只同步读取，不重复写入，保留原输入', async () => {
  for (const failure of ['network', 'SUBMISSION_UNCERTAIN', 'ALREADY_SUBMITTED']) {
    const f = fixture({ call: async request => {
      if (request.name === 'checkWeeklyCode') {
        if (failure === 'network') throw Error('timeout after commit');
        return { result: { success:false, code:failure, message:'请刷新查看' } };
      }
      return { result: { success:true, data: request.data.action === 'getMySubmission' ? { song_name:'已收到的歌', singer:'歌手', special_note:'备注' } : null } };
    } });
    f.page.setData({weeklyCode:'ABC123', title:'已收到的歌', remark:'歌手', specialNote:'备注'});
    await f.page.submitRequest();
    assert.equal(f.calls.filter(c => c.name === 'checkWeeklyCode').length, 1);
    assert(f.calls.some(c => c.data.action === 'getMySubmission'));
    assert.equal(f.page.data.hasSubmitted, true);
    assert.equal(f.page.data.submittedTitle, '已收到的歌');
    assert.equal(f.page.data.title, '已收到的歌');
    assert.equal(f.page.data.specialNote, '备注');
    assert.equal(f.page.data.loading, false);
  }
});

test('投稿加载和结果通知互不覆盖，重复提交受保护，失败后可重试', async () => {
  for(const success of [true,false]) {
    let resolve;
    const f=fixture({call:()=>new Promise(done=>{resolve=done;})}),page=f.page;
    page.setData({weeklyCode:'ABC123',title:'歌名',remark:'歌手',specialNote:''});
    const task=page.submitRequest();assert.equal(page.data._adminFeedbackLoading,true);assert.equal(page.data._adminFeedbackMask,true);
    await page.submitRequest();
    resolve({result:success?{success:true,totalSubmissions:1}:{success:false,message:'验证码无效'}});await task;
    assert.equal(page.data.loading,false);assert.equal(page.data._adminFeedbackLoading,false);
    assert.equal(page.data._adminFeedbackMessage,success?'提交成功':'验证码无效');
    if(!success)assert.equal(page.data.weeklyCode,'ABC123');
  }
});

test('长歌名、歌手和备注分开呈现，不截断；计数固定在提示语下方且只出现一次', () => {
  const source = { song_name: '超长歌名'.repeat(20), singer: '超长歌手'.repeat(20), special_note: '备注\n第二行' };
  assert.deepEqual(presentation.submissionView(source), { submittedTitle: source.song_name, submittedSinger: source.singer, submittedNote: source.special_note });
  assert.deepEqual(presentation.submissionView(null), { submittedTitle: '', submittedSinger: '', submittedNote: '' });
  const xml = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
  assert.ok(xml.includes('{{submittedTitle}}')); assert.ok(xml.includes('{{submittedSinger}}')); assert.ok(xml.includes('wx:if="{{submittedNote}}"'));
  assert.equal(xml.includes('{{submittedInfo}}'), false);
  const count = xml.indexOf('class="submission-count"');
  assert.ok(count > xml.indexOf('本周无需再次提交。') && count < xml.indexOf('class="home-main"'));
  assert.equal((xml.match(/本周已有/g) || []).length, 1);
});
test('旧缓存回源补齐备注；离线仍保留已提交展示，新缓存不重复查本人投稿', async () => {
  for (const fails of [false, true]) {
    const f = fixture({ call: async request => {
      if (request.data && request.data.action === 'getMySubmission') {
        if (fails) throw Error('offline');
        return { result: { success: true, data: { song_name: '长歌名', singer: '歌手', special_note: '完整备注' } } };
      }
      return { result: { success: true, data: null } };
    } });
    f.disk.set('test_last_submission', { week_key: '2026-10-25', song_name: '长歌名', remark: '歌手' });
    await f.page.checkTimeAndSubmission();
    assert.equal(f.page.data.hasSubmitted, true); assert.equal(f.page.data.statusError, false);
    assert.equal(f.page.data.submittedTitle, '长歌名'); assert.equal(f.page.data.submittedNote, fails ? '' : '完整备注');
    if (!fails) {
      assert.equal(f.disk.get('test_last_submission').special_note, '完整备注');
      f.calls.length = 0; await f.page.checkTimeAndSubmission();
      assert.equal(f.calls.some(call => call.data && call.data.action === 'getMySubmission'), false);
    }
  }
});


test('周五晚开放切换到本周日周期，周六与周日共享投稿缓存，关闭后保留最近歌单',async()=>{
 for(const [now,open,key,queried]of [
 ['2026-11-06T11:59:59Z',false,'2026-11-08','2026-11-01'],
 ['2026-11-06T12:00:00Z',true,'2026-11-08','2026-11-08'],
 ['2026-11-07T00:00:00Z',true,'2026-11-08','2026-11-08'],
 ['2026-11-08T00:00:00Z',true,'2026-11-08','2026-11-08'],
 ['2026-11-08T12:00:00Z',false,'2026-11-08','2026-11-08']]){
  const f=fixture({now});await f.page.checkTimeAndSubmission();assert.equal(f.page.data.canSubmit,open,now);assert.equal(f.page.getWeekKey(),key);assert.equal(f.calls.find(c=>c.data&&c.data.action==='getPublishedSchedule').data.weekKey,queried);
 }
 const f=fixture({now:'2026-11-07T04:00:00Z'});f.disk.set('test_last_submission',{week_key:'2026-11-08',song_name:'周五点的歌',remark:'歌手',special_note:''});await f.page.checkTimeAndSubmission();assert.equal(f.page.data.hasSubmitted,true);assert.equal(f.page.data.submittedTitle,'周五点的歌');
});
