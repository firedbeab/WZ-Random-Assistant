'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const parser = require('../../utils/song-link-parser');
const root = path.resolve(__dirname, '../..');

test('song-link-parser: 8 条各平台真实分享文案解析准确且含候选词块', () => {
  // 1. 网易云 多V家歌手 + 日文原名与括号中文译名
  const s1 = parser.parseSongShareText(
    '分享初音ミク/鏡音リン/GUMI/れるりり的单曲《神のまにまに (神的随波逐流；随神之侧；随神流)》:\u00a0https://163cn.tv/blZqmfmE\u00a0(来自@网易云音乐)'
  );
  assert.equal(s1.status, 'matched');
  assert.equal(s1.title, '神のまにまに (神的随波逐流；随神之侧；随神流)');
  assert.equal(s1.singer, '初音ミク/鏡音リン/GUMI/れるりり');
  assert(s1.titleChips.includes('神のまにまに'));
  assert(s1.titleChips.includes('神的随波逐流'));
  assert(s1.singerChips.includes('初音ミク'));
  assert(s1.singerChips.includes('鏡音リン'));

  // 2. 网易云 超 50 字歌名
  const s2 = parser.parseSongShareText(
    '分享Céline Dion/James Horner的单曲《My Heart Will Go On (Love Theme from "Titanic") (我心永恒)》:\u00a0https://163cn.tv/blZulQXn\u00a0(来自@网易云音乐)'
  );
  assert.equal(s2.status, 'matched');
  assert.equal(s2.singer, 'Céline Dion/James Horner');
  assert.equal(s2.title, 'My Heart Will Go On (Love Theme from "Titanic") (我心永恒)');
  assert.equal(s2.titleTooLong, true);
  assert(s2.titleChips.includes('My Heart Will Go On'));
  assert(s2.titleChips.includes('我心永恒'));

  // 3. 酷我音乐 纯链接
  const s3 = parser.parseSongShareText(
    'https://m.kuwo.cn/yinyue/1168165?f=arphone&t=usercopy&isstar=0&loginuid=0inoQsjEONbp6BTRJar/4w=='
  );
  assert.equal(s3.status, 'url_only');
  assert.equal(s3.title, '');
  assert.equal(s3.singer, '');
  assert.match(s3.hint, /纯链接/);

  // 4 & 5. 汽水音乐 无歌手仅书名号
  const s4 = parser.parseSongShareText('《八千里路明月照（氛围版）》@汽水音乐 https://qishui.douyin.com/s/i4eVkDq6/');
  assert.equal(s4.status, 'missing_singer');
  assert.equal(s4.title, '八千里路明月照（氛围版）');
  assert.equal(s4.singer, '');
  assert(s4.titleChips.includes('八千里路明月照'));

  const s5 = parser.parseSongShareText('《Bostu 8(The Last Dance Song)》@汽水音乐 https://qishui.douyin.com/s/i4eV5D66/');
  assert.equal(s5.status, 'missing_singer');
  assert.equal(s5.title, 'Bostu 8(The Last Dance Song)');
  assert(s5.titleChips.includes('Bostu 8'));

  // 6 & 7. QQ音乐 歌手 + 《歌名》
  const s6 = parser.parseSongShareText('昨夜派对（L.N Party）《A Sad Me In Your Eyes (你眼中悲伤的我)》https://c6.y.qq.com/base/fcgi-bin/u?__=umhEn2ZxqdFA @QQ音乐');
  assert.equal(s6.status, 'matched');
  assert.equal(s6.singer, '昨夜派对（L.N Party）');
  assert.equal(s6.title, 'A Sad Me In Your Eyes (你眼中悲伤的我)');
  assert(s6.singerChips.includes('昨夜派对'));
  assert(s6.singerChips.includes('L.N Party'));
  assert(s6.titleChips.includes('A Sad Me In Your Eyes'));

  const s7 = parser.parseSongShareText('薛之谦《丑八怪》https://c6.y.qq.com/base/fcgi-bin/u?__=n19E18Zxqv77 @QQ音乐');
  assert.equal(s7.status, 'matched');
  assert.equal(s7.singer, '薛之谦');
  assert.equal(s7.title, '丑八怪');

  // 8. 酷狗音乐
  const s8 = parser.parseSongShareText('分享彭路迪、滨滨zbb的单曲《沈园外 (释然版)》https://m.kugou.com/share/song.html?chain=6Hc9Xb9G7V2 （@酷狗音乐）');
  assert.equal(s8.status, 'matched');
  assert.equal(s8.singer, '彭路迪、滨滨zbb');
  assert.equal(s8.title, '沈园外 (释然版)');
  assert(s8.singerChips.includes('彭路迪'));
  assert(s8.singerChips.includes('滨滨zbb'));
  assert(s8.titleChips.includes('沈园外'));
});

test('首页识别分享链接抽屉：不主动读取剪贴板，支持解析、互换、词块替换、超过50字拦截与确认填入', () => {
  const indexWxml = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
  const indexJs = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8');
  assert(!/getClipboardData/.test(indexJs), '不应主动读取系统剪贴板');
  assert(/id="keyboard-share-raw"[^>]*fixed="\{\{true\}\}"/.test(indexWxml));
  assert(/bindtap="openShareDrawer"[^>]*>识别分享链接<\/button>/.test(indexWxml));
  assert(/<view class="request-help-row">[\s\S]*点歌说明/.test(indexWxml));

  let def;
  vm.runInNewContext(indexJs, {
    Page: v => { def = v; },
    Date,
    wx: { getStorageSync: () => null, setStorageSync() {}, removeStorageSync() {}, stopPullDownRefresh() {}, hideKeyboard() {} },
    console,
    getApp: () => ({ globalData: { userInfo: { openid: 'u1' } } }),
    setTimeout: () => 1,
    clearTimeout() {},
    require: name => {
      if (name.endsWith('/admin-feedback')) return require('../../utils/admin-feedback');
      if (name.endsWith('/theme')) return require('../../utils/theme');
      if (name.endsWith('/home-presentation')) return require('../../utils/home-presentation');
      if (name.endsWith('/song-link-parser')) return parser;
      if (name.endsWith('/runtime')) return { isTestMode: () => false, storageKey: k => k, cloudCall: async () => ({ result: { success: true, data: null } }) };
      return {};
    }
  });

  const p = Object.assign({}, def, {
    data: structuredClone(def.data),
    setData(patch) { Object.assign(this.data, patch); }
  });
  p.openShareDrawer();
  assert.equal(p.data.shareDrawerVisible, true);
  assert.equal(p.data.shareStep, 'input');

  p.parseShareInput();
  assert.notEqual(p.data.shareError, '');

  p.onShareRawInput({ detail: { value: '分享Céline Dion/James Horner的单曲《My Heart Will Go On (Love Theme from "Titanic") (我心永恒)》: https://163cn.tv/blZulQXn (来自@网易云音乐)' } });
  p.parseShareInput();
  assert.equal(p.data.shareStep, 'preview');
  assert.equal(p.data.sharePreviewTitle.length > 50, true);

  // 超过50字禁止确认填入并明确提示
  p.confirmShareResult();
  assert.match(p.data.shareError, /50 字/);
  assert.equal(p.data.title, '');

  // 点选简洁词块并测试互换
  p.selectShareChipTarget({ currentTarget: { dataset: { target: 'title' } } });
  p.applyShareChip({ currentTarget: { dataset: { value: '我心永恒' } } });
  assert.equal(p.data.sharePreviewTitle, '我心永恒');
  p.swapShareFields();
  assert.equal(p.data.sharePreviewTitle, 'Céline Dion/James Horner');
  assert.equal(p.data.sharePreviewSinger, '我心永恒');
  p.swapShareFields();

  p.confirmShareResult();
  assert.equal(p.data.title, '我心永恒');
  assert.equal(p.data.remark, 'Céline Dion/James Horner');
  assert.equal(p.data.shareDrawerClosing, true);
});
