//用户信息获取
const cloud = require('wx-server-sdk');
const { createDataScope, canUseTestData, isProductionSuperadmin } = require('./dataScope');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

const STUDENT_TPL_ID = 'evJj_6Kl8CNKTf5C_j2PtJ6FPmMTbBESvuZ35DfOiGA';
const ADMIN_TPL_ID = 'G9y63KY2Q0mPOS-ML_PtxVu9wqE5xKqVnnNgEFtPC_8';
const ERROR_DEDUP_MS = 60 * 1000;
const ERROR_USER_LIMIT = 5;
const recentClientErrors = new Map();
const userErrorWindows = new Map();

function getWeekKeyBj(bjTime) {
  const day = bjTime.getUTCDay();
  const diff = (7 - day) % 7;
  const sun = new Date(bjTime.getTime());
  sun.setUTCDate(bjTime.getUTCDate() + diff);
  return sun.toISOString().split('T')[0];
}

function getLatestScheduleWeekKeyBj(bjTime) {
  const day = bjTime.getUTCDay();
  const sun = new Date(bjTime.getTime());
  sun.setUTCDate(bjTime.getUTCDate() + (day === 0 ? 0 : -day));
  return sun.toISOString().split('T')[0];
}

function expiresAtWeekKey(week) {
  if (typeof week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return 0;
  const d = new Date(week + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== week || d.getUTCDay() !== 0) return 0;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 6);
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, end));
  return d.getTime() - 8 * 3600000;
}

function isRegularOpenBj(bjTime) {
  const day = bjTime.getUTCDay();
  const hour = bjTime.getUTCHours();
  return (day === 5 && hour >= 20) || day === 6 || (day === 0 && hour < 20);
}

async function resolveUserRecord(usersCollection, openid, scope, testSuperadmin) {
  const userResult = await db.collection(usersCollection).where({ openid }).limit(1).get();
  if (userResult.data.length > 0) {
    const userData = userResult.data[0];
    if (scope.testMode && testSuperadmin && userData.role !== 'superadmin') {
      await db.collection(usersCollection).doc(userData._id).update({
        data: { role: 'superadmin', synced_from_production_at: db.serverDate() }
      });
      userData.role = 'superadmin';
    }
    return { userData, isNew: false };
  }
  const newUser = {
    openid,
    role: testSuperadmin ? 'superadmin' : 'user',
    points: 0,
    data_scope: scope.testMode ? 'test' : 'production',
    created_at: db.serverDate()
  };
  try {
    const addRes = await db.collection(usersCollection).add({ data: newUser });
    newUser._id = addRes._id;
    return { userData: newUser, isNew: true };
  } catch (addErr) {
    if (addErr.errCode === -502001 || addErr.message?.includes('duplicate')) {
      const retry = await db.collection(usersCollection).where({ openid }).limit(1).get();
      if (retry.data.length > 0) {
        return { userData: retry.data[0], isNew: false };
      }
    }
    throw addErr;
  }
}

function sanitizeClientMessage(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\bo[A-Za-z0-9_-]{20,}\b/g, '[id]')
    .replace(/\b1[3-9]\d{9}\b/g, '[phone]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(/\?[^\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function checkClientErrorRateLimit(key, userKey, now = Date.now()) {
  if (recentClientErrors.size > 500) {
    for (const [k, ts] of recentClientErrors.entries()) {
      if (now - ts >= ERROR_DEDUP_MS) recentClientErrors.delete(k);
    }
  }
  if (userErrorWindows.size > 500) {
    for (const [k, win] of userErrorWindows.entries()) {
      if (!win || now - win.start >= ERROR_DEDUP_MS) userErrorWindows.delete(k);
    }
  }
  const lastAt = recentClientErrors.get(key) || 0;
  if (now - lastAt < ERROR_DEDUP_MS) return true;
  const win = userErrorWindows.get(userKey);
  if (win && now - win.start < ERROR_DEDUP_MS) {
    if (win.count >= ERROR_USER_LIMIT) return true;
    win.count += 1;
  } else {
    userErrorWindows.set(userKey, { start: now, count: 1 });
  }
  recentClientErrors.set(key, now);
  return false;
}

async function queryUnreadFeedbackReplyCount(feedbackCollection, openid) {
  try {
    const res = await db.collection(feedbackCollection)
      .where({ owner: openid, reply_version: _.gt(0) })
      .field({ reply: true, reply_version: true, read_reply_version: true })
      .limit(50)
      .get();
    const rows = Array.isArray(res && res.data) ? res.data : [];
    return rows.reduce((count, item) => {
      const reply = item && typeof item.reply === 'string' ? item.reply.trim() : '';
      const replyVer = Number(item && item.reply_version) || 0;
      const readVer = Number(item && item.read_reply_version) || 0;
      return reply && replyVer > readVer ? count + 1 : count;
    }, 0);
  } catch (_) {
    return 0;
  }
}

async function queryHasPendingFeedback(feedbackCollection) {
  try {
    const res = await db.collection(feedbackCollection)
      .where({ status: 'received' })
      .field({ _id: true })
      .limit(1)
      .get();
    return Array.isArray(res && res.data) && res.data.length > 0;
  } catch (_) {
    return false;
  }
}

function toTimestampMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  return 0;
}

async function queryHasPendingSchedule(schedulesCollection) {
  try {
    const res = await db.collection(schedulesCollection)
      .where({ status: 'pending' })
      .field({ _id: true })
      .limit(1)
      .get();
    return Array.isArray(res && res.data) && res.data.length > 0;
  } catch (_) {
    return false;
  }
}

async function queryLatestWeeklyCodeAt(codesCollection, todayStr) {
  try {
    const res = await db.collection(codesCollection)
      .where({ expire_date: _.gte(todayStr) })
      .orderBy('created_at', 'desc')
      .field({ _id: true, created_at: true })
      .limit(1)
      .get();
    const row = res && Array.isArray(res.data) ? res.data[0] : null;
    return row ? toTimestampMs(row.created_at) : 0;
  } catch (_) {
    return 0;
  }
}

async function queryAdminBadges(role, bjTime, schedulesCollection, codesCollection, feedbackCollection) {
  if (role !== 'admin' && role !== 'superadmin') {
    return { hasPendingSchedule: false, latestWeeklyCodeAt: 0, hasPendingFeedback: false };
  }
  const todayStr = bjTime.toISOString().split('T')[0];
  const [hasPendingSchedule, latestWeeklyCodeAt, hasPendingFeedback] = await Promise.all([
    queryHasPendingSchedule(schedulesCollection),
    queryLatestWeeklyCodeAt(codesCollection, todayStr),
    role === 'superadmin' ? queryHasPendingFeedback(feedbackCollection) : Promise.resolve(false)
  ]);
  return { hasPendingSchedule, latestWeeklyCodeAt, hasPendingFeedback };
}

exports.main = async (event = {}, context) => {
  const { OPENID } = cloud.getWXContext();
  const scope = createDataScope(event);
  const usersCollection = scope.collection('users');
  const configsCollection = scope.collection('configs');
  const schedulesCollection = scope.collection('schedules');
  const submissionsCollection = scope.collection('submissions');
  const countersCollection = scope.collection('submission_counters');
  const subscriptionsCollection = scope.collection('message_subscriptions');
  const eventsCollection = scope.collection('system_events');
  const pollsCollection = scope.collection('feedback_polls');
  const feedbackCollection = scope.collection('user_feedback');
  const codesCollection = scope.collection('weekly_codes');

  if (!OPENID) return { success: false, code: 'UNAUTHENTICATED', message: '无法确认用户身份' };

  try {
    // 测试域准入：正式超管或测试白名单账号；白名单账号仍只以普通用户身份使用。
    let testSuperadmin = false;
    if (scope.testMode) {
      if (!(await canUseTestData(db, OPENID, scope))) {
        return { success: false, code: 'TEST_ACCESS_DENIED', message: '测试数据仅限超级管理员或测试白名单账号访问' };
      }
      testSuperadmin = await isProductionSuperadmin(db, OPENID);
    }

    // 身份只取云端上下文，不接受客户端传来的用户ID；只读最近一条，不查找更早的合格记录。
    if (event.action === 'getLatestSubmission') {
      if (!OPENID) return { success: false, message: '无法确认用户身份' };
      const result = await db.collection(submissionsCollection)
        .where({ user_id: OPENID }).orderBy('submit_time', 'desc')
        .field({ _id: false, song_name: true, singer: true, status: true }).limit(1).get();
      const latest = result.data[0];
      return { success: true, data: latest && latest.status !== 'removed' ? {
        song_name: typeof latest.song_name === 'string' ? latest.song_name : '',
        singer: typeof latest.singer === 'string' ? latest.singer : ''
      } : null };
    }

    // 测试版不直接开放数据库集合读取权限；这些只读操作统一经云函数鉴权。
    if (event.action === 'getPublishedSchedule') {
      const weekKey = typeof event.weekKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.weekKey)
        ? event.weekKey
        : '';
      if (!weekKey) return { success: false, message: '周标识无效' };
      const result = await db.collection(schedulesCollection)
        .where({ week_key: weekKey, status: 'published' })
        .limit(1)
        .get();
      return { success: true, data: result.data[0] || null };
    }

    if (event.action === 'listPublishedArchives') {
      const nowMs = Date.now();
      const result = await db.collection(schedulesCollection)
        .where({ status: 'published' })
        .orderBy('week_key', 'desc')
        .field({ _id: true, week_key: true, day1: true, day2: true, day3: true, day4: true, day5: true })
        .limit(40)
        .get();
      const seen = new Set();
      const items = [];
      for (const doc of (result.data || [])) {
        const weekKey = doc && doc.week_key;
        if (!weekKey || seen.has(weekKey) || expiresAtWeekKey(weekKey) <= nowMs) continue;
        seen.add(weekKey);
        let songCount = 0;
        for (let d = 1; d <= 5; d++) {
          const list = Array.isArray(doc['day' + d]) ? doc['day' + d] : [];
          for (const song of list) {
            if (song && typeof song.song_name === 'string' && song.song_name) songCount++;
          }
        }
        items.push({ _id: doc._id, weekKey, songCount });
      }
      return { success: true, data: { items } };
    }

    if (event.action === 'getMySubmission') {
      const weekKey = typeof event.weekKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.weekKey)
        ? event.weekKey
        : '';
      if (!weekKey) return { success: false, message: '周标识无效' };
      const result = await db.collection(submissionsCollection)
        .where({ user_id: OPENID, week_key: weekKey })
        .limit(1)
        .get();
      return { success: true, data: result.data[0] || null };
    }

    if (event.action === 'getSubmitCount') {
      const weekKey = typeof event.weekKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.weekKey)
        ? event.weekKey
        : '';
      if (!weekKey) return { success: false, message: '周标识无效' };
      // 缺少记录正常返回0；数据库故障交由外层catch报告，不能混为“本周无人提交”。
      const result = await db.collection(countersCollection).where({ _id: weekKey }).limit(1).get();
      const count = result.data.length ? result.data[0].count : 0;
      if (!Number.isInteger(count) || count < 0) throw new Error('INVALID_SUBMIT_COUNT');
      return { success: true, data: count };
    }

    if (event.action === 'getSubscriptionStatus') {
      const subType = event.type;
      if (!['student', 'admin'].includes(subType)) {
        return { success: false, message: '订阅类型无效' };
      }
      if (scope.testMode) {
        return { success: true, data: { subscribed: false } };
      }
      if (subType === 'student') {
        const weekKey = typeof event.weekKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.weekKey)
          ? event.weekKey
          : '';
        if (!weekKey) return { success: false, message: '周标识无效' };
        const res = await db.collection(subscriptionsCollection)
          .where({ openid: OPENID, template_id: STUDENT_TPL_ID, type: 'student', week_key: weekKey, consumed: false })
          .limit(1)
          .get();
        return { success: true, data: { subscribed: res.data.length > 0 } };
      }
      const userRes = await db.collection(usersCollection).where({ openid: OPENID }).limit(1).get();
      const role = userRes.data[0] && userRes.data[0].role;
      if (!['admin', 'superadmin'].includes(role)) {
        return { success: true, data: { subscribed: false } };
      }
      const res = await db.collection(subscriptionsCollection)
        .where({ openid: OPENID, template_id: ADMIN_TPL_ID, type: 'admin', consumed: false })
        .limit(1)
        .get();
      return { success: true, data: { subscribed: res.data.length > 0 } };
    }

    if (event.action === 'saveSubscription') {
      const subType = event.type;
      if (!['student', 'admin'].includes(subType)) {
        return { success: false, message: '订阅类型无效' };
      }
      if (scope.testMode) {
        return { success: true, data: { subscribed: true, simulated: true } };
      }
      if (subType === 'student') {
        const weekKey = typeof event.weekKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.weekKey)
          ? event.weekKey
          : '';
        if (!weekKey) return { success: false, message: '周标识无效' };
        const existing = await db.collection(subscriptionsCollection)
          .where({ openid: OPENID, template_id: STUDENT_TPL_ID, type: 'student', week_key: weekKey, consumed: false })
          .limit(1)
          .get();
        if (existing.data.length === 0) {
          await db.collection(subscriptionsCollection).add({
            data: {
              openid: OPENID,
              template_id: STUDENT_TPL_ID,
              type: 'student',
              week_key: weekKey,
              consumed: false,
              created_at: db.serverDate()
            }
          });
        }
        return { success: true, data: { subscribed: true } };
      }
      const userRes = await db.collection(usersCollection).where({ openid: OPENID }).limit(1).get();
      const role = userRes.data[0] && userRes.data[0].role;
      if (!['admin', 'superadmin'].includes(role)) {
        return { success: false, code: 'FORBIDDEN', message: '无权限操作' };
      }
      const existing = await db.collection(subscriptionsCollection)
        .where({ openid: OPENID, template_id: ADMIN_TPL_ID, type: 'admin', consumed: false })
        .limit(1)
        .get();
      if (existing.data.length === 0) {
        await db.collection(subscriptionsCollection).add({
          data: {
            openid: OPENID,
            template_id: ADMIN_TPL_ID,
            type: 'admin',
            consumed: false,
            created_at: db.serverDate()
          }
        });
      }
      return { success: true, data: { subscribed: true } };
    }

    if (event.action === 'reportClientError') {
      const page = typeof event.page === 'string' && /^[a-zA-Z0-9/_-]{1,64}$/.test(event.page)
        ? event.page
        : 'unknown';
      const errorAction = typeof event.errorAction === 'string' && /^[a-zA-Z0-9._-]{1,48}$/.test(event.errorAction)
        ? event.errorAction
        : 'runtime';
      const code = typeof event.code === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(event.code)
        ? event.code.toUpperCase()
        : 'CLIENT_ERROR';
      const appVersion = typeof event.appVersion === 'string' && /^v?\d+\.\d+(?:\.\d+)?$/.test(event.appVersion)
        ? event.appVersion
        : '';
      const reason = sanitizeClientMessage(event.message);
      const userScopeKey = `${scope.prefix}${OPENID}`;
      const dedupKey = `${userScopeKey}:${page}:${errorAction}:${code}`;
      if (checkClientErrorRateLimit(dedupKey, userScopeKey)) {
        return { success: true, throttled: true };
      }
      await db.collection(eventsCollection).add({
        data: {
          category: 'system_error',
          severity: 'error',
          source: 'client',
          module: page,
          action: `client.${errorAction}`,
          error: code,
          reason,
          app_version: appVersion,
          data_scope: scope.testMode ? 'test' : 'production',
          created_at: db.serverDate()
        }
      });
      return { success: true };
    }

    if (event.action === 'getHomeSnapshot') {
      const bjTime = new Date(Date.now() + 8 * 60 * 60 * 1000);
      const validWeek = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const currentWeekKey = validWeek(event.weekKey) ? event.weekKey : getWeekKeyBj(bjTime);
      const latestWeekKey = validWeek(event.latestScheduleWeekKey)
        ? event.latestScheduleWeekKey
        : getLatestScheduleWeekKeyBj(bjTime);
      const scheduleKeys = currentWeekKey === latestWeekKey ? [currentWeekKey] : [currentWeekKey, latestWeekKey];
      const scheduleWhere = scheduleKeys.length === 1
        ? { week_key: scheduleKeys[0], status: 'published' }
        : { week_key: _.in(scheduleKeys), status: 'published' };

      // 七路纯只读查询（无事务、无锁）内网并行，将首页网络往返压减为 1 次。
      const [userRes, overrideRes, scheduleRes, mySubmissionRes, counterRes, latestActivePollAt, unreadFeedbackReplyCount] = await Promise.all([
        resolveUserRecord(usersCollection, OPENID, scope, testSuperadmin),
        db.collection(configsCollection).doc('channel_override').get().catch(() => null),
        db.collection(schedulesCollection).where(scheduleWhere).limit(2).get()
          .then(res => ({ ok: true, rows: res.data || [] }))
          .catch(() => ({ ok: false, rows: [] })),
        db.collection(submissionsCollection).where({ user_id: OPENID, week_key: currentWeekKey }).limit(1).get()
          .then(res => ({ ok: true, row: (res.data && res.data[0]) || null }))
          .catch(() => ({ ok: false, row: null })),
        db.collection(countersCollection).where({ _id: currentWeekKey }).limit(1).get()
          .then(res => {
            const count = res.data.length ? res.data[0].count : 0;
            return Number.isInteger(count) && count >= 0 ? count : null;
          })
          .catch(() => null),
        db.collection(pollsCollection)
          .where({
            deleted: _.neq(true),
            hidden: _.neq(true),
            closed: _.neq(true),
            ends_at: _.gt(Date.now())
          })
          .orderBy('created_at', 'desc')
          .field({ _id: true, created_at: true })
          .limit(1)
          .get()
          .then(res => {
            const row = res.data && res.data[0];
            return row && typeof row.created_at === 'number' ? row.created_at : 0;
          })
          .catch(() => 0),
        queryUnreadFeedbackReplyCount(feedbackCollection, OPENID)
      ]);

      const adminBadges = await queryAdminBadges(
        userRes.userData && userRes.userData.role,
        bjTime,
        schedulesCollection,
        codesCollection,
        feedbackCollection
      );
      const channelForceOpen = !!(overrideRes && overrideRes.data && overrideRes.data.forceOpen === true);
      const channelForceClose = !!(overrideRes && overrideRes.data && overrideRes.data.forceClose === true);
      const userData = Object.assign({}, userRes.userData, {
        channelForceOpen,
        channelForceClose,
        hasPendingSchedule: adminBadges.hasPendingSchedule,
        latestWeeklyCodeAt: adminBadges.latestWeeklyCodeAt,
        hasPendingFeedback: adminBadges.hasPendingFeedback
      });
      const channelOpen = !channelForceClose && (isRegularOpenBj(bjTime) || channelForceOpen);
      const targetScheduleKey = channelOpen ? currentWeekKey : latestWeekKey;
      const publishedSchedule = scheduleRes.ok
        ? (scheduleRes.rows.find(item => item.week_key === targetScheduleKey) || null)
        : null;

      return {
        success: true,
        data: {
          userInfo: userData,
          publishedSchedule,
          scheduleLoadFailed: !scheduleRes.ok,
          mySubmission: mySubmissionRes.ok ? mySubmissionRes.row : null,
          submissionLoadFailed: !mySubmissionRes.ok,
          submitCount: counterRes,
          latestActivePollAt,
          unreadFeedbackReplyCount,
          hasPendingSchedule: adminBadges.hasPendingSchedule,
          latestWeeklyCodeAt: adminBadges.latestWeeklyCodeAt,
          hasPendingFeedback: adminBadges.hasPendingFeedback
        }
      };
    }

    // 用户资料与通道状态互不依赖，并行读取以降低首页等待时间。
    const [userRes, overrideRes] = await Promise.all([
      resolveUserRecord(usersCollection, OPENID, scope, testSuperadmin),
      db.collection(configsCollection).doc('channel_override').get().catch(() => null)
    ]);

    const adminBadges = await queryAdminBadges(
      userRes.userData && userRes.userData.role,
      new Date(Date.now() + 8 * 60 * 60 * 1000),
      schedulesCollection,
      codesCollection,
      feedbackCollection
    );
    // configs 集合或 channel_override 文档不存在 → 通道未强制
    const channelForceOpen = !!(overrideRes && overrideRes.data && overrideRes.data.forceOpen === true);
    const channelForceClose = !!(overrideRes && overrideRes.data && overrideRes.data.forceClose === true);
    const userData = Object.assign({}, userRes.userData, {
      channelForceOpen,
      channelForceClose,
      hasPendingSchedule: adminBadges.hasPendingSchedule,
      latestWeeklyCodeAt: adminBadges.latestWeeklyCodeAt,
      hasPendingFeedback: adminBadges.hasPendingFeedback
    });
    return {
      success: true,
      data: userData,
      message: userRes.isNew ? '新用户创建成功' : '获取成功'
    };
  } catch (err) {
    const action = ['getLatestSubmission', 'getPublishedSchedule', 'listPublishedArchives', 'getMySubmission', 'getSubmitCount',
      'getSubscriptionStatus', 'saveSubscription', 'reportClientError', 'getHomeSnapshot'].includes(event.action)
      ? event.action : 'getUserInfo';
    console.warn('[用户信息] 后端异常', { source: 'server', module: 'getUserInfo', action,
      data_scope: scope.testMode ? 'test' : 'production',
      error: Number.isInteger(err && err.errCode) ? `SDK_${err.errCode}` : 'BACKEND_UNAVAILABLE' });
    return {
      success: false,
      code: 'BACKEND_UNAVAILABLE',
      message: '获取用户信息失败，请稍后重试'
    };
  }
};
