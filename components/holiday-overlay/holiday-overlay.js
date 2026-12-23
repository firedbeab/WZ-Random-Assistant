function makePellet(id, left, size, dur, delay, drift, opacity) {
  return {
    id,
    style: `left:${left}%;width:${size}rpx;height:${size}rpx;--flake-opacity:${opacity};animation-duration:${dur}s;animation-delay:${delay}s;--drift:${drift}px;`
  };
}

const FAR_PELLETS = [
  makePellet('f1', 7, 6, 17.5, -2.4, 10, 0.72),
  makePellet('f2', 21, 5, 19.0, -9.2, -8, 0.66),
  makePellet('f3', 36, 7, 16.8, -5.6, 12, 0.74),
  makePellet('f4', 52, 6, 18.2, -13.0, -10, 0.68),
  makePellet('f5', 67, 7, 17.0, -3.8, 9, 0.70),
  makePellet('f6', 81, 5, 19.4, -11.4, -7, 0.64),
  makePellet('f7', 93, 6, 18.0, -7.2, 8, 0.70)
];

const MID_PELLETS = [
  makePellet('m1', 5, 10, 14.2, -1.6, 15, 0.84),
  makePellet('m2', 16, 11, 15.6, -7.4, -12, 0.88),
  makePellet('m3', 29, 9, 13.8, -11.8, 16, 0.82),
  makePellet('m4', 43, 12, 15.0, -4.2, -14, 0.90),
  makePellet('m5', 58, 10, 14.6, -9.6, 13, 0.85),
  makePellet('m6', 71, 11, 13.4, -2.8, -15, 0.86),
  makePellet('m7', 84, 9, 15.2, -8.1, 14, 0.82),
  makePellet('m8', 95, 12, 14.4, -6.0, -11, 0.88)
];

const NEAR_PELLETS = [
  makePellet('n1', 11, 16, 11.4, -3.2, 20, 0.92),
  makePellet('n2', 26, 14, 12.6, -8.8, -18, 0.88),
  makePellet('n3', 47, 18, 10.9, -1.2, 22, 0.94),
  makePellet('n4', 63, 15, 12.1, -6.4, -19, 0.90),
  makePellet('n5', 77, 17, 11.8, -9.5, 18, 0.92),
  makePellet('n6', 89, 14, 12.9, -4.7, -16, 0.86)
];

const CONFETTI_COLORS = ['#c84b31', '#2e7d52', '#d4a238', '#e69b56', '#5b9bd5'];
const FESTIVE_COLORS = ['#e6b43c', '#e0614c', '#5ca87a', '#f2f7fc'];

// 页面只在圣诞装扮生效时挂载，组件无须再订阅整套主题和图标。
Component({
  properties: {
    dark: Boolean,
    subdued: Boolean
  },
  data: {
    paused: false,
    farPellets: FAR_PELLETS,
    midPellets: MID_PELLETS,
    nearPellets: NEAR_PELLETS,
    farStyle: '',
    midStyle: '',
    nearStyle: '',
    bursts: []
  },
  pageLifetimes: {
    hide() { this.setData({ paused: true }); },
    show() { if (this.data.paused) this.setData({ paused: false }); }
  },
  lifetimes: {
    attached() {
      this._mounted = true;
      this._burstSeq = 0;
      this._lastScrollTs = 0;
      this._pendingScrollTop = null;
    },
    detached() {
      this._mounted = false;
      clearTimeout(this._scrollTimer);
      clearTimeout(this._burstTimer);
      this._scrollTimer = null;
      this._burstTimer = null;
    }
  },
  methods: {
    applyParallax(scrollTop) {
      const y = Math.max(0, Number(scrollTop) || 0);
      // 控制视差位移，长歌单滚到底时，近处的雪仍能落到屏幕下沿。
      const farY = Math.round(Math.min(16, y * 0.06));
      const midY = Math.round(Math.min(32, y * 0.13));
      const nearY = Math.round(Math.min(52, y * 0.23));
      const last = this._layerOffsets;
      if (last && last.farY === farY && last.midY === midY && last.nearY === nearY) return;
      this._layerOffsets = { farY, midY, nearY };
      this.setData({
        farStyle: `transform:translate3d(0,-${farY}px,0);`,
        midStyle: `transform:translate3d(0,-${midY}px,0);`,
        nearStyle: `transform:translate3d(0,-${nearY}px,0);`
      });
    },
    setScrollTop(scrollTop) {
      if (!this._mounted || this.data.paused) return;
      const now = Date.now();
      const elapsed = now - (this._lastScrollTs || 0);
      if (elapsed >= 48) {
        this._lastScrollTs = now;
        this._pendingScrollTop = null;
        clearTimeout(this._scrollTimer);
        this._scrollTimer = null;
        this.applyParallax(scrollTop);
        return;
      }
      this._pendingScrollTop = scrollTop;
      if (!this._scrollTimer) {
        this._scrollTimer = setTimeout(() => {
          this._scrollTimer = null;
          if (!this._mounted || this.data.paused) return;
          this._lastScrollTs = Date.now();
          const next = this._pendingScrollTop;
          this._pendingScrollTop = null;
          if (next !== null) this.applyParallax(next);
        }, Math.max(16, 48 - elapsed));
      }
    },
    burst(kind = 'festive') {
      if (!this._mounted || this.data.paused) return;
      const seq = this._burstSeq = (this._burstSeq || 0) + 1;
      const items = [];
      if (kind === 'confetti') {
        const count = 16;
        for (let i = 0; i < count; i++) {
          const angle = (-Math.PI * 0.85) + (i / (count - 1)) * (Math.PI * 0.7);
          const speed = 110 + (i % 4) * 38;
          const dx = Math.round(Math.cos(angle) * speed);
          const dy = Math.round(Math.sin(angle) * speed - 40);
          const spin = (i % 2 === 0 ? 1 : -1) * (180 + (i % 5) * 45);
          const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
          const delay = (i % 4) * 35;
          items.push({
            id: `${seq}-r-${i}`,
            kind: 'ribbon',
            style: `left:50%;top:58%;background:${color};animation-delay:${delay}ms;--entry-x:0px;--entry-y:0px;--drift:${dx}px;--rise:${dy}px;--spin:${spin}deg;`
          });
        }
        for (let j = 0; j < 6; j++) {
          const dx = (j % 2 === 0 ? 1 : -1) * (28 + j * 18);
          const dy = -85 - (j % 3) * 32;
          items.push({
            id: `${seq}-p-${j}`,
            kind: 'pellet',
            style: `left:50%;top:56%;animation-delay:${j * 40}ms;--entry-x:0px;--entry-y:0px;--drift:${dx}px;--rise:${dy}px;--spin:0deg;`
          });
        }
      } else {
        for (let i = 0; i < 8; i++) {
          const angle = (Math.PI * 2 * i) / 8;
          const radius = 56 + (i % 3) * 26;
          const dx = Math.round(Math.cos(angle) * radius);
          const dy = Math.round(Math.sin(angle) * radius - 26);
          const isSpark = i % 2 === 0;
          const color = FESTIVE_COLORS[i % FESTIVE_COLORS.length];
          items.push({
            id: `${seq}-f-${i}`,
            kind: isSpark ? 'spark' : 'pellet',
            style: `left:50%;top:48%;${isSpark ? `background:${color};` : ''}animation-delay:${(i % 3) * 28}ms;--entry-x:0px;--entry-y:0px;--drift:${dx}px;--rise:${dy}px;--spin:${isSpark ? 160 : 0}deg;`
          });
        }
      }
      clearTimeout(this._burstTimer);
      this.setData({ bursts: items });
      this._burstTimer = setTimeout(() => {
        this._burstTimer = null;
        if (this._mounted) this.setData({ bursts: [] });
      }, 1350);
    }
  }
});
