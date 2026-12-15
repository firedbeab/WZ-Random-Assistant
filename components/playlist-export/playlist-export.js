const theme = require('../../utils/theme');
const { isTestMode, cloudCall } = require('../../utils/runtime');
const { playlistPresentation } = require('../../utils/playlist-presentation');
const { exportText, layoutPlaylist, drawPlaylist } = require('../../utils/playlist-export');

const initial = {
  stage: '', range: '', count: 0, published: false, format: 'image', text: '',
  path: '', index: 0, pages: 0, busy: false, renderError: false, denied: false, notice: '', error: ''
};

function findCanvas(owner) {
  return new Promise((resolve, reject) => {
    owner.createSelectorQuery().select('#exportCanvas').fields({ node: true, size: true }).exec(results => {
      const canvas = results && results[0] && results[0].node;
      if (!canvas || !canvas.getContext) reject(new Error('CANVAS_UNAVAILABLE'));
      else resolve(canvas);
    });
  });
}

function renderFile(owner, canvas, page, tokens, scale) {
  const width = canvas.width = Math.round(750 * scale);
  const height = canvas.height = Math.ceil(page.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawPlaylist(ctx, page, tokens);
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height, fileType: 'png',
      success: res => res.tempFilePath ? resolve(res.tempFilePath) : reject(new Error('EMPTY_FILE')),
      fail: reject
    }, owner);
  });
}

// 不复用待审核的曲目或未校验的本地缓存。身份、周次和当前数据域须一致。
async function readModel(target) {
  if (target.testMode !== isTestMode()) return null;
  const response = await cloudCall({
    name: 'getUserInfo', data: { action: 'getPublishedSchedule', weekKey: target.weekKey }
  });
  const result = response && response.result;
  if (!result || !result.success) throw new Error('SCHEDULE_READ_FAILED');
  const row = result.data;
  if (target.testMode !== isTestMode() || !row || row.status !== 'published' ||
      !row._id || row._id !== target.scheduleId || row.week_key !== target.weekKey) return null;
  const revision = Number(row.revision) || 1;
  if (target.revision && revision !== target.revision) return null;
  return { model: playlistPresentation(row, target.weekKey), revision };
}

Component(theme.component({
  data: initial,
  lifetimes: {
    detached() { this._target = null; this._model = null; this._render = null; }
  },
  methods: {
    noop() {},
    open(target) { return this.begin(target, false); },
    afterPublish(target) { return this.begin(target, true); },
    begin(target, published) {
      if (this.data.stage || target.testMode !== isTestMode()) return;
      this._target = { ...target };
      const range = playlistPresentation(null, target.weekKey).periodRange;
      this.setData({ ...initial, range, count: target.count || 0, published, stage: published ? 'prompt' : 'loading' });
      this.triggerEvent('visibility', { visible: true });
      if (!published) return this.readPublished();
    },
    close() {
      if (this.data.busy || !this.data.stage) return;
      this._target = null;
      this._model = null;
      this._render = null;
      this.setData({ ...initial });
      this.triggerEvent('visibility', { visible: false });
    },
    stale() {
      this._render = null;
      this._model = null;
      this.setData({ stage: 'stale', busy: false, path: '', text: '', error: '歌单已变化或已撤回，请回到歌单页重新核对。' });
      if (!this.data.published) this.triggerEvent('stale');
    },
    async readPublished() {
      const target = this._target;
      if (!target) return;
      this.setData({ stage: 'loading', error: '' });
      try {
        const current = await readModel(target);
        if (target !== this._target) return;
        if (!current) return this.stale();
        target.revision = current.revision;
        this._model = current.model;
        this.setData({ stage: 'ready', count: current.model.playlistTotal, text: exportText(current.model) });
        this.selectImage();
      } catch (_) {
        if (target !== this._target) return;
        this.setData({ stage: 'error', error: this.data.published
          ? '歌单已经发布，暂时无法读取长图内容。无需再次发布。' : '读取失败，请联网后重试。' });
      }
    },
    selectText() {
      if (this.data.busy) return;
      this._render = null;
      this.setData({ format: 'text', notice: '', renderError: false });
    },
    selectImage() {
      if (this.data.busy || !this._model || this._render) return;
      if (this.data.path) return this.setData({ format: 'image', notice: '' });
      this.renderPage(this.data.index);
    },
    prev() { if (this.data.index > 0) this.renderPage(this.data.index - 1); },
    next() { if (this.data.index + 1 < this.data.pages) this.renderPage(this.data.index + 1); },
    renderPage(index) {
      if (this._render || this.data.busy || !this._model) return;
      const job = this._render = {};
      this.setData({ format: 'image', path: '', index, notice: '', renderError: false }, async () => {
        if (job !== this._render) return;
        let canvas;
        try {
          canvas = await findCanvas(this);
          if (job !== this._render) return;
          const pages = layoutPlaylist(canvas.getContext('2d'), this._model);
          const page = pages[index];
          // 页面按需绘制，最多持有一张大图。低内存设备尝试较小的画布。
          let path;
          for (const scale of [1.5, 1, 0.75]) {
            try {
              path = await renderFile(this, canvas, page, this.data.themeColors, scale);
              break;
            } catch (err) {
              if (job !== this._render || scale === 0.75) throw err;
            }
          }
          if (job === this._render) this.setData({ path, pages: pages.length });
        } catch (_) {
          if (job === this._render) this.imageError();
        } finally {
          if (job === this._render) {
            if (canvas) { canvas.width = 1; canvas.height = 1; }
            this._render = null;
          }
        }
      });
    },
    imageError() {
      if (this.data.format === 'image') this.setData({ path: '', renderError: true });
    },
    enlarge() {
      const path = this.data.path;
      if (path) wx.previewImage({ current: path, urls: [path] });
    },
    // 保存前再确认，避免预览停留期间排期被撤回或改版。
    async deliver(image) {
      const target = this._target;
      if (!target || this.data.stage !== 'ready' || this.data.busy || (image && !this.data.path)) return;
      this.setData({ busy: true, notice: '' });
      try {
        const current = await readModel(target);
        if (target !== this._target) return;
        if (!current || exportText(current.model) !== this.data.text) return this.stale();
      } catch (_) {
        if (target === this._target) this.setData({ busy: false, notice: '暂时无法核对歌单，请联网后重试。' });
        return;
      }
      const finish = patch => {
        if (target === this._target) this.setData({ busy: false, ...patch });
      };
      const fail = err => {
        const message = String((err && err.errMsg) || '');
        if (image && /auth deny|auth denied|authorize:fail|permission denied/i.test(message)) {
          finish({ denied: true, notice: '未获相册写入权限，可在设置中允许保存图片。' });
        } else {
          finish({ notice: /cancel/i.test(message) ? '已取消' : (image ? '图片未保存，请重试。' : '复制失败，可长按文字手动复制。') });
        }
      };
      try {
        if (image) {
          wx.saveImageToPhotosAlbum({
            filePath: this.data.path, fail,
            success: () => finish({ notice: this.data.pages > 1 ? '第 ' + (this.data.index + 1) + ' 张已保存' : '已保存到相册' })
          });
        } else {
          wx.setClipboardData({
            data: this.data.text, fail,
            success: () => { if (wx.hideToast) wx.hideToast(); finish({ notice: '已复制完整歌单' }); }
          });
        }
      } catch (err) { fail(err); }
    },
    save() { return this.deliver(true); },
    copy() { return this.deliver(false); },
    settings() {
      const target = this._target;
      wx.openSetting({ success: result => {
        if (this._target === target && result.authSetting && result.authSetting['scope.writePhotosAlbum']) {
          this.setData({ denied: false, notice: '已获得权限，请再次点击保存。' });
        }
      } });
    }
  }
}));
