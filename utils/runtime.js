const PROD_ENV_ID = 'cloud1-d4g1y0o4n24d45fe6';
const TEST_PREFIX = 'test_';
const TEST_MODE_STORAGE_KEY = 'dgzs_test_mode_override';

function getEnvVersion() {
  try {
    const info = wx.getAccountInfoSync();
    return info && info.miniProgram && info.miniProgram.envVersion
      ? info.miniProgram.envVersion
      : 'develop';
  } catch (err) {
    // 无法确认版本时按开发版本处理；数据域默认仍以正式环境为主。
    return 'develop';
  }
}

function canSwitchTestMode() {
  return getEnvVersion() !== 'release';
}

function isTestMode() {
  if (!canSwitchTestMode()) return false;
  try {
    return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function'
      ? wx.getStorageSync(TEST_MODE_STORAGE_KEY) === true
      : false;
  } catch (_) {
    return false;
  }
}

function setTestMode(enabled) {
  const next = canSwitchTestMode() && Boolean(enabled);
  try {
    if (typeof wx !== 'undefined') {
      if (next && typeof wx.setStorageSync === 'function') {
        wx.setStorageSync(TEST_MODE_STORAGE_KEY, true);
      } else if (!next && typeof wx.removeStorageSync === 'function') {
        wx.removeStorageSync(TEST_MODE_STORAGE_KEY);
      }
    }
  } catch (_) {}
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    if (app && app.globalData) {
      app.globalData.isTestMode = next;
      app.globalData.runtime = runtimeInfo();
    }
  } catch (_) {}
  return next;
}

function collectionName(baseName) {
  if (typeof baseName !== 'string' || !/^[a-z][a-z0-9_]*$/.test(baseName)) {
    throw new Error('集合名称无效');
  }
  return `${isTestMode() ? TEST_PREFIX : ''}${baseName}`;
}

function storageKey(baseName) {
  if (typeof baseName !== 'string' || !baseName) throw new Error('缓存名称无效');
  return `${isTestMode() ? 'test' : 'prod'}_${baseName}`;
}

function cloudCall(options) {
  const safeOptions = options || {};
  return wx.cloud.callFunction({
    ...safeOptions,
    data: {
      ...(safeOptions.data || {}),
      _testMode: isTestMode()
    }
  });
}

function runtimeInfo() {
  const envVersion = getEnvVersion();
  const testMode = isTestMode();
  return {
    cloudEnvId: PROD_ENV_ID,
    envVersion,
    isTestMode: testMode,
    canSwitchTestMode: envVersion !== 'release',
    collectionPrefix: testMode ? TEST_PREFIX : ''
  };
}

module.exports = {
  PROD_ENV_ID,
  TEST_PREFIX,
  TEST_MODE_STORAGE_KEY,
  getEnvVersion,
  canSwitchTestMode,
  isTestMode,
  setTestMode,
  collectionName,
  storageKey,
  cloudCall,
  runtimeInfo
};
