// BEGIN shared text safety: only an explicit pass may be published.
async function checkTextSafety(cloud, openid, content, testMode = false) {
  if (testMode || !content.trim()) return { passed: true, unavailable: false };
  const unavailable = { passed: false, unavailable: true, code: 'SAFETY_UNAVAILABLE', message: '内容检查暂时不可用，请稍后重试；填写内容已保留' };
  try {
    const result = await cloud.openapi.security.msgSecCheck({ openid, scene: 2, version: 2, content });
    if (!result || (result.errCode !== undefined && result.errCode !== 0)) return unavailable;
    const suggest = result.result && result.result.suggest;
    if (suggest === 'pass') return { passed: true, unavailable: false };
    if (suggest === 'risky' || suggest === 'review') return { passed: false, unavailable: false, code: 'CONTENT_REJECTED', message: '内容未通过安全检查，请修改后重试' };
    return unavailable;
  } catch (error) {
    const sdkCode = error && Number.isInteger(error.errCode) ? error.errCode : 'UNKNOWN';
    console.warn('[内容安全] 检查未完成', { code: sdkCode });
    return { ...unavailable, sdkCode };
  }
}
// END shared text safety.

// Read-only health check: production superadmin only, never bypasses safety in test mode.
async function probeTextSafety(event, openid) {
  if (!event || event.action !== 'checkTextSafety') return null;
  if (!await isProductionSuperadmin(db, openid)) return { success: false, code: 'FORBIDDEN', message: '无权限访问' };
  if (typeof event.content !== 'string' || !event.content.trim() || event.content.length > 300) return { success: false, message: '请输入1至300字的检查内容' };
  return { success: true, data: await checkTextSafety(cloud, openid, event.content.trim(), false) };
}

// cloudfunctions/adminAuditPlaylist/index.js
const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const { createDataScope, canUseTestData , isProductionSuperadmin } = require('./dataScope');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function getSubmissionId(item) {
  return item && (item.submission_id || item._id);
}

function normalizeSongName(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

function resolveSongKey(value) {
  return normalizeSongName(value) || String(value || '').normalize('NFKC').trim();
}

function getSongKey(item) {
  return item && item.song_key
    ? item.song_key
    : resolveSongKey(item && item.song_name);
}

// 两个云函数各自独立部署，首位歌手的判断由 artist-diversity.test.js 校验一致性。
function leadArtist(singer) {
  const credit = String(singer || '').normalize('NFKC').toLowerCase().trim()
    .replace(/^(?:歌手|演唱|原唱)\s*:\s*/u, '');
  const key = credit.split(/[、,;&|]|(?<!^ac)\/|\s+×\s+|\s+(?:feat\.?|ft\.?|featuring)\s+/u, 1)[0]
    .replace(/\s+/gu, '');
  // 缺失或通用署名不占同一歌手的名额。
  return /^(?:未知(?:歌手)?|不详|佚名|无|暂无|群星|纯音乐|网络|原创|不明|多人|多人合唱|variousartists|unknown|网易云音乐|qq音乐|[-.?。~]+)$/u.test(key) ? '' : key;
}

// 仅为异常项目所在日选替补。原审核顺序不动，待移除项保留同曲占位，
// 但不计入实际播出的歌手数。每个池内优先周内未满两首、不同日、隔日。
function replacementOrder(schedule, dayIndex, pools) {
  const artistDays = new Map();
  for (let d = 0; d < 5; d++) {
    const items = schedule['day' + (d + 1)];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const artist = leadArtist(item.singer);
      if (!artist || item.audit_state === 'pending_remove') continue;
      if (!artistDays.has(artist)) artistDays.set(artist, []);
      artistDays.get(artist).push(d);
    }
  }
  return pools.flatMap(pool => {
    // 各档内保留原洗牌顺序。全都重复时仍然允许补足一个名额。
    const ranks = Array.from({ length: 6 }, () => []);
    for (const candidate of pool) {
      const days = artistDays.get(leadArtist(candidate.singer)) || [];
      const sameDay = days.includes(dayIndex);
      const adjacent = days.some(d => Math.abs(d - dayIndex) === 1);
      const rank = (days.length >= 2 ? 3 : 0) + (sameDay ? 2 : adjacent ? 1 : 0);
      ranks[rank].push(candidate);
    }
    return ranks.flat();
  });
}

function toScheduleItem(item) {
  const normalized = {
    submission_id: getSubmissionId(item),
    song_name: item.song_name,
    song_key: getSongKey(item),
    singer: item.singer,
    special_note: item.special_note || '',
    is_repeat: item.is_repeat === true
  };
  if (typeof item.source_week_key === 'string' && item.source_week_key) {
    normalized.source_week_key = item.source_week_key;
  }
  if (item.audit_state === 'pending_remove') {
    normalized.audit_state = 'pending_remove';
    normalized.removal_reason = item.removal_reason || '';
  }
  return normalized;
}

async function fetchAll(collection, where, maxRows = 500) {
  const rows = [];
  let offset = 0;
  while (rows.length < maxRows) {
    const batch = await db.collection(collection).where(where).skip(offset).limit(Math.min(100, maxRows - rows.length)).get();
    rows.push(...batch.data);
    if (batch.data.length < 100) break;
    offset += batch.data.length;
  }
  return rows;
}

function shuffleCopy(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isValidDocId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
}

function isValidDayIndex(value) {
  return Number.isInteger(value) && value >= 0 && value <= 4;
}

function isValidSongIndex(value) {
  return Number.isInteger(value) && value >= 0 && value <= 99;
}

function countScheduleItems(schedule) {
  return ['day1', 'day2', 'day3', 'day4', 'day5']
    .reduce((total, day) => total + (Array.isArray(schedule[day])
      ? schedule[day].filter(item => item.audit_state !== 'pending_remove').length
      : 0), 0);
}

function safeOperationMessage(err, fallback) {
  const allowed = new Set(['排期状态已变更', '页面数据已过期，请刷新后重试', '该日无项目', '项目索引无效']);
  return err && allowed.has(err.message) ? err.message : fallback;
}

function getPriorWeekKeys(weekKey) {
  const base = new Date(`${weekKey}T00:00:00.000Z`);
  return [1, 2].map(offset => {
    const d = new Date(base.getTime());
    d.setUTCDate(d.getUTCDate() - offset * 7);
    return d.toISOString().split('T')[0];
  });
}

async function appendSystemEvent(scope, entry) {
  try {
    await db.collection(scope.collection('system_events')).add({
      data: Object.assign({
        category: 'admin_action',
        severity: 'info',
        created_at: db.serverDate()
      }, entry)
    });
  } catch (err) {
    // 审计不可用不能让已完成的业务操作回滚；错误仍会进入云函数运行日志。
    console.warn('[审计] 写入 system_events 失败:', err.message || '未知错误');
  }
}

// ================= 订阅消息通知 =================

// 向所有已订阅的用户发送"排期已发布"通知
async function notifyStudents(weekKey, scope) {
  const STUDENT_TPL_ID = 'evJj_6Kl8CNKTf5C_j2PtJ6FPmMTbBESvuZ35DfOiGA';
  if (scope.testMode) {
    console.log('[测试模式] 已跳过真实用户订阅消息发送');
    return;
  }
  const subscriptionsCollection = scope.collection('message_subscriptions');
  try {
    let allSubs = [];
    let skip = 0;
    while (true) {
      const res = await db.collection(subscriptionsCollection)
        .where({
          template_id: STUDENT_TPL_ID,
          type: 'student',
          week_key: weekKey,
          consumed: false
        })
        .skip(skip).limit(100).get();
      allSubs = allSubs.concat(res.data);
      if (res.data.length < 100) break;
      skip += 100;
    }
    console.log(`[通知] 找到 ${allSubs.length} 条用户订阅`);

    // 构造发布时间（北京时间）
    const now = new Date();
    const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const month = bjTime.getUTCMonth() + 1;
    const day = bjTime.getUTCDate();
    const hours = String(bjTime.getUTCHours()).padStart(2, '0');
    const mins = String(bjTime.getUTCMinutes()).padStart(2, '0');
    const publishTime = `${month}月${day}日 ${hours}:${mins}`;

    // 按 openid 去重（同一用户可能有多条历史记录，只发一次）
    const sentOpenids = new Set();

    for (const sub of allSubs) {
      // 同一用户只发一次
      if (sentOpenids.has(sub.openid)) {
        await db.collection(subscriptionsCollection).doc(sub._id).update({
          data: { consumed: true }
        });
        continue;
      }

      try {
        await cloud.openapi.subscribeMessage.send({
          touser: sub.openid,
          templateId: STUDENT_TPL_ID,
          data: {
            time18: { value: publishTime },
            thing11: { value: '本周列表已发布，快来看看吧' }
          },
          page: 'pages/playlist/index'
        });
        sentOpenids.add(sub.openid);
        await db.collection(subscriptionsCollection).doc(sub._id).update({
          data: { consumed: true }
        });
      } catch (e) {
        console.warn('[通知] 发送用户消息失败:', e.errCode || '');
      }
    }
  } catch (err) {
    console.warn('[通知] 用户通知流程异常:', err.message || '未知错误');
  }
}

exports.main = async (event, context) => {
  const { action, playlistId, dayIndex, songIndex, reason } = event;
  const { OPENID } = cloud.getWXContext();
  const probe = await probeTextSafety(event, OPENID); if (probe) return probe;
  const scope = createDataScope(event);
  if (!(await canUseTestData(db, OPENID, scope))) {
    return { success: false, message: '测试数据仅限超级管理员访问' };
  }
  const usersCollection = scope.collection('users');
  const schedulesCollection = scope.collection('schedules');
  const submissionsCollection = scope.collection('submissions');
  const exceptionsCollection = scope.collection('schedule_exceptions');

  // ===== 权限校验：仅管理员可操作（定时任务无 OPENID，此处不涉及） =====
  if (OPENID) {
    const userRes = await db.collection(usersCollection)
      .where({ openid: OPENID }).limit(1).get();
    if (userRes.data.length === 0 ||
        !['admin', 'superadmin'].includes(userRes.data[0].role)) {
      return { success: false, message: '无权限访问' };
    }
  } else {
    return { success: false, message: '无权限访问' };
  }

  // 1. 获取待审核排期
  if (action === 'getPending') {
    try {
      const res = await db.collection(schedulesCollection)
        .where({ status: 'pending' })
        .orderBy('generated_at', 'desc')
        .limit(1)
        .get();

      return res.data.length > 0
        ? { success: true, data: res.data[0] }
        : { success: false, message: '暂无待审核排期' };
    } catch (err) {
      console.warn('[审核] 查询排期失败:', err.message || '未知错误');
      return { success: false, message: '查询失败，请稍后重试' };
    }
  }

  // 2. 将当天选中的项目标记为待删除；发布前可随时撤销。
  if (action === 'removeItems') {
    const songIndexes = Array.isArray(event.songIndexes)
      ? Array.from(new Set(event.songIndexes.map(Number))).filter(isValidSongIndex).slice(0, 20)
      : [];
    if (!isValidDocId(playlistId) || !isValidDayIndex(dayIndex) || songIndexes.length === 0) {
      return { success: false, message: '操作参数无效' };
    }
    if (reason !== undefined && (typeof reason !== 'string' || reason.length > 50)) {
      return { success: false, message: '原因不能超过50个字符' };
    }

    const tx = await db.startTransaction();
    try {
      const schedule = (await tx.collection(schedulesCollection).doc(playlistId).get()).data;
      if (schedule.status !== 'pending') throw new Error('排期状态已变更');
      const currentRevision = Number(schedule.revision) || 1;
      if ((Number(event.revision) || 1) !== currentRevision) {
        throw new Error('页面数据已过期，请刷新后重试');
      }

      const dayKey = `day${dayIndex + 1}`;
      const originalDay = Array.isArray(schedule[dayKey]) ? schedule[dayKey] : [];
      const beforeDay = originalDay.map(toScheduleItem);
      if (originalDay.length === 0) throw new Error('该日无项目');
      if (songIndexes.some(index => index >= originalDay.length)) throw new Error('项目索引无效');

      const selectedSet = new Set(songIndexes);
      const markedAt = new Date();
      const markedItems = [];
      const updatedDay = originalDay.map((item, index) => {
        if (!selectedSet.has(index) || item.audit_state === 'pending_remove') return item;
        markedItems.push(toScheduleItem(item));
        return Object.assign({}, item, {
          audit_state: 'pending_remove',
          removal_reason: reason || '当天安排调整',
          removal_marked_at: markedAt,
          removal_marked_by: OPENID
        });
      });
      if (markedItems.length === 0) throw new Error('项目索引无效');
      schedule[dayKey] = updatedDay;

      await tx.collection(schedulesCollection).doc(playlistId).update({
        data: {
          [dayKey]: updatedDay,
          total_count: countScheduleItems(schedule),
          revision: currentRevision + 1,
          updated_at: db.serverDate()
        }
      });

      await tx.commit();
      await appendSystemEvent(scope, {
        action: 'schedule.mark_items_for_removal', operator_openid: OPENID,
        target_type: 'schedule', target_id: playlistId, week_key: schedule.week_key,
        before: { [dayKey]: beforeDay }, after: { [dayKey]: updatedDay.map(toScheduleItem) },
        reason: reason || '当天安排调整'
      });
      return { success: true, message: `已将 ${markedItems.length} 首标记为待删除` };
    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      console.warn('[审核] 标记待删除失败:', e.message || '未知错误');
      return { success: false, message: safeOperationMessage(e, '操作失败，请稍后重试') };
    }
  }

  // 3. 撤销待删除标记。
  if (action === 'restoreItems') {
    const songIndexes = Array.isArray(event.songIndexes)
      ? Array.from(new Set(event.songIndexes.map(Number))).filter(isValidSongIndex).slice(0, 20)
      : [];
    if (!isValidDocId(playlistId) || !isValidDayIndex(dayIndex) || songIndexes.length === 0) {
      return { success: false, message: '操作参数无效' };
    }
    const tx = await db.startTransaction();
    try {
      const schedule = (await tx.collection(schedulesCollection).doc(playlistId).get()).data;
      if (schedule.status !== 'pending') throw new Error('排期状态已变更');
      const currentRevision = Number(schedule.revision) || 1;
      if ((Number(event.revision) || 1) !== currentRevision) {
        throw new Error('页面数据已过期，请刷新后重试');
      }
      const dayKey = `day${dayIndex + 1}`;
      const originalDay = Array.isArray(schedule[dayKey]) ? schedule[dayKey] : [];
      if (songIndexes.some(index => index >= originalDay.length)) throw new Error('项目索引无效');
      const selectedSet = new Set(songIndexes);
      let restored = 0;
      const updatedDay = originalDay.map((item, index) => {
        if (!selectedSet.has(index) || item.audit_state !== 'pending_remove') return item;
        restored += 1;
        const next = Object.assign({}, item);
        delete next.audit_state;
        delete next.removal_reason;
        delete next.removal_marked_at;
        delete next.removal_marked_by;
        return next;
      });
      if (restored === 0) throw new Error('项目索引无效');
      schedule[dayKey] = updatedDay;
      await tx.collection(schedulesCollection).doc(playlistId).update({ data: {
        [dayKey]: updatedDay,
        total_count: countScheduleItems(schedule),
        revision: currentRevision + 1,
        updated_at: db.serverDate()
      }});
      await tx.commit();
      await appendSystemEvent(scope, {
        action: 'schedule.restore_items', operator_openid: OPENID,
        target_type: 'schedule', target_id: playlistId, week_key: schedule.week_key,
        after: { day: dayKey, restored_count: restored }
      });
      return { success: true, message: `已撤销 ${restored} 首的删除状态` };
    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      console.warn('[审核] 撤销待删除失败:', e.message || '未知错误');
      return { success: false, message: safeOperationMessage(e, '撤销失败，请稍后重试') };
    }
  }

  // 4. 标记异常并自动替补
  if (action === 'markException') {
    if (!isValidDocId(playlistId) || !isValidDayIndex(dayIndex) || !isValidSongIndex(songIndex)) {
      return { success: false, message: '操作参数无效' };
    }
    if (reason !== undefined && (typeof reason !== 'string' || reason.length > 50)) {
      return { success: false, message: '原因不能超过50个字符' };
    }
    const tx = await db.startTransaction();
    try {
      // A. 获取当前排期
      const plRes = await tx.collection(schedulesCollection).doc(playlistId).get();
      const schedule = plRes.data;
      const beforeDay = Array.isArray(schedule[`day${dayIndex + 1}`])
        ? schedule[`day${dayIndex + 1}`].map(toScheduleItem)
        : [];
      if (schedule.status !== 'pending') throw new Error('排期状态已变更');

      // 版本校验：这里按 songIndex 定位曲目，别人刚删过一条就会错位，必须先比对版本号。
      if (event.revision !== undefined && (Number(event.revision) || 1) !== (Number(schedule.revision) || 1)) {
        throw new Error('页面数据已过期，请刷新后重试');
      }

      // B. 移除异常项目
      const dayKey = `day${dayIndex + 1}`;
      if (!Array.isArray(schedule[dayKey]) || schedule[dayKey].length === 0) {
        throw new Error('该日无项目');
      }
      if (songIndex < 0 || songIndex >= schedule[dayKey].length) {
        throw new Error('项目索引无效');
      }
      if (schedule[dayKey][songIndex].audit_state === 'pending_remove') {
        throw new Error('项目索引无效');
      }
      const removedItem = schedule[dayKey].splice(songIndex, 1)[0];
      const removedSubmissionId = getSubmissionId(removedItem);

      // C. 记录异常日志
      await tx.collection(exceptionsCollection).add({
        data: {
          schedule_id: playlistId,
          week_key: schedule.week_key,
          day: dayKey,
          original_item: toScheduleItem(removedItem),
          reason: reason || '管理员手动移除',
          operator: OPENID,
          created_at: db.serverDate()
        }
      });

      // D. 替补优先使用本周 pending；不足时再从前两周 carryover 中选择。
      // 候选集合在事务外完整分页预读（避免单事务并发触发 -501001 TransactionBusy，也避免 100 条截断），
      // 选中后在事务内逐条 doc().get() 复核当前状态仍有效再写入。
      const priorWeekKeys = getPriorWeekKeys(schedule.week_key);
      const [currentCandidates, carryoverCandidates, currentWeekRecords] = await Promise.all([
        fetchAll(submissionsCollection, { week_key: schedule.week_key, status: 'pending' }, 300),
        fetchAll(submissionsCollection, { week_key: _.in(priorWeekKeys), status: 'carryover' }, 500),
        fetchAll(submissionsCollection, { week_key: schedule.week_key }, 500)
      ]);

      // 构建当前排期已包含的项目集合
      const existingItems = new Set();
      ['day1','day2','day3','day4','day5'].forEach(d => {
        if (Array.isArray(schedule[d])) {
          schedule[d].forEach(s => existingItems.add(getSongKey(s)));
        }
      });

      // 过滤掉已在排期中的候选项目
      const currentUsers = new Set(currentWeekRecords.map(item => item.user_id).filter(Boolean));
      const filterCandidates = list => list.filter(c =>
        !existingItems.has(getSongKey(c)) && !currentUsers.has(c.user_id)
      );
      // 本周候选本身当然属于 currentUsers，不应用“本周已有提交”过滤。
      const validCurrent = shuffleCopy(currentCandidates.filter(c => !existingItems.has(getSongKey(c))));
      const validCarryover = shuffleCopy(filterCandidates(carryoverCandidates));
      const orderedCandidates = replacementOrder(schedule, dayIndex, [validCurrent, validCarryover]);

      let replacement = null;
      // 被移出排期的原提交不应继续保持 selected 状态。
      if (removedSubmissionId) {
        await tx.collection(submissionsCollection).doc(removedSubmissionId).update({
          data: { status: 'rejected', rejected_at: db.serverDate() }
        });
      }

      for (const candidate of orderedCandidates) {
        const freshRes = await tx.collection(submissionsCollection).doc(candidate._id).get();
        const fresh = freshRes && freshRes.data;
        const stillEligible = fresh && (
          (fresh.status === 'pending' && fresh.week_key === schedule.week_key) ||
          (fresh.status === 'carryover' && priorWeekKeys.includes(fresh.week_key))
        );
        if (!stillEligible) continue;
        replacement = fresh;
        // 更新替补项目状态为 selected
        await tx.collection(submissionsCollection).doc(replacement._id).update({
          data: { status: 'selected', picked_at: db.serverDate() }
        });
        // 加入排期
        schedule[dayKey].push({
          submission_id: replacement._id,
          song_name: replacement.song_name,
          song_key: getSongKey(replacement),
          singer: replacement.singer,
          special_note: replacement.special_note || '',
          is_repeat: false,
          source_week_key: replacement.week_key || ''
        });
        break;
      }

      // E. 更新排期
      await tx.collection(schedulesCollection).doc(playlistId).update({
        data: {
          [dayKey]: schedule[dayKey],
          total_count: countScheduleItems(schedule),
          revision: (Number(schedule.revision) || 1) + 1,
          updated_at: db.serverDate()
        }
      });

      await tx.commit();
      await appendSystemEvent(scope, {
        action: 'schedule.mark_exception', operator_openid: OPENID,
        target_type: 'schedule', target_id: playlistId, week_key: schedule.week_key,
        before: { [dayKey]: beforeDay }, after: { [dayKey]: schedule[dayKey].map(toScheduleItem) },
        reason: reason || '管理员手动移除'
      });
      return { success: true, message: replacement ? '已替换' : '已移除 (无替补)' };

    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      console.warn('[审核] 标记异常失败:', e.message || '未知错误');
      return { success: false, message: safeOperationMessage(e, '操作失败，请稍后重试') };
    }
  }

  // 5. 跳过某一天（清空该日所有项目）
  if (action === 'skipDay') {
    if (!isValidDocId(playlistId) || !isValidDayIndex(dayIndex)) {
      return { success: false, message: '操作参数无效' };
    }
    const tx = await db.startTransaction();
    try {
      const plRes = await tx.collection(schedulesCollection).doc(playlistId).get();
      const schedule = plRes.data;
      if (schedule.status !== 'pending') throw new Error('排期状态已变更');

      // 版本校验：与 removeItems 保持一致，避免按过期快照清空错误的日期。
      if (event.revision !== undefined && (Number(event.revision) || 1) !== (Number(schedule.revision) || 1)) {
        throw new Error('页面数据已过期，请刷新后重试');
      }

      const dayKey = `day${dayIndex + 1}`;
      const removedItems = schedule[dayKey] || [];
      const removedSubmissionIds = removedItems.map(getSubmissionId).filter(Boolean);
      schedule[dayKey] = [];

      // 清空该日项目
      await tx.collection(schedulesCollection).doc(playlistId).update({
        data: {
          [dayKey]: [],
          total_count: countScheduleItems(schedule),
          revision: (Number(schedule.revision) || 1) + 1,
          updated_at: db.serverDate()
        }
      });

      // 记录跳过操作日志
      if (removedItems.length > 0) {
        await tx.collection(exceptionsCollection).add({
          data: {
            schedule_id: playlistId,
            week_key: schedule.week_key,
            day: dayKey,
            original_item: { count: removedItems.length, items: removedItems.map(toScheduleItem) },
            reason: '管理员跳过该日',
            operator: OPENID,
            created_at: db.serverDate()
          }
        });
      }


      if (removedSubmissionIds.length > 0) {
        // 跳过某一天只是当天停播，曲目本身仍然有效：转回候补池，下周还有机会被抽到，
        // 不能打成 rejected（rejected 永不参与抽取，等于把学生的投稿永久作废）。
        for (const id of new Set(removedSubmissionIds)) {
          await tx.collection(submissionsCollection).doc(id).update({ data: { status: 'carryover', carryover_at: db.serverDate() } });
        }
      }

      await tx.commit();
      await appendSystemEvent(scope, {
        action: 'schedule.skip_day', operator_openid: OPENID,
        target_type: 'schedule', target_id: playlistId, week_key: schedule.week_key,
        before: { [dayKey]: removedItems.map(toScheduleItem) }, after: { [dayKey]: [] },
        reason: '管理员跳过该日'
      });
      const dayLabel = ['周一', '周二', '周三', '周四', '周五'][dayIndex];
      return { success: true, message: `已跳过「${dayLabel}」` };

    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      console.warn('[审核] 跳过日期失败:', e.message || '未知错误');
      return { success: false, message: safeOperationMessage(e, '操作失败，请稍后重试') };
    }
  }

  // 6. 确认发布，并最终移除审核阶段标记为待删除的项目。
  if (action === 'publish') {
    const { note } = event;
    if (!isValidDocId(playlistId)) {
      return { success: false, message: '排期记录无效' };
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > 100)) {
      return { success: false, message: '发布备注不能超过100个字符' };
    }
    const safety = await checkTextSafety(cloud, OPENID, (note || '').trim(), scope.testMode);
    if (!safety.passed) return { success: false, code: safety.code, message: safety.message };
    let weekKey;

    // 事务：读取 + 状态检查 + 状态更新（防止重复发布和中途失败）
    const tx = await db.startTransaction();
    try {
      const plRes = await tx.collection(schedulesCollection).doc(playlistId).get();
      const schedule = plRes.data;

      // 防止重复发布
      if (schedule.status !== 'pending') {
        try { await tx.rollback(); } catch (_) {}
        return { success: false, message: '该排期已发布或状态已变更' };
      }

      // 版本校验：页面停留期间别人改过排期时拒绝，避免用旧数据覆盖新数据。
      if (event.revision !== undefined && (Number(event.revision) || 1) !== (Number(schedule.revision) || 1)) {
        try { await tx.rollback(); } catch (_) {}
        return { success: false, message: '页面数据已过期，请刷新后重试' };
      }

      weekKey = schedule.week_key;

      const finalDays = {};
      const finalizedItems = [];
      ['day1', 'day2', 'day3', 'day4', 'day5'].forEach(day => {
        const source = Array.isArray(schedule[day]) ? schedule[day] : [];
        finalizedItems.push(...source.filter(item => item.audit_state === 'pending_remove'));
        finalDays[day] = source.filter(item => item.audit_state !== 'pending_remove');
      });
      const finalizedSubmissionIds = finalizedItems.map(getSubmissionId).filter(isValidDocId);
      const finalCount = Object.values(finalDays).reduce((sum, items) => sum + items.length, 0);

      // 空列表发布必须填写说明备注：否则学生端会看到“本期已发布但列表空白”，也没有任何解释。
      if (finalCount === 0 && !(typeof note === 'string' && note.trim())) {
        try { await tx.rollback(); } catch (_) {}
        return { success: false, code: 'EMPTY_NEEDS_NOTE', message: '本期列表为空，请先填写发布说明备注再发布' };
      }

      await tx.collection(schedulesCollection).doc(playlistId).update({
        data: Object.assign({}, finalDays, {
          status: 'published',
          admin_note: note || '',
          total_count: finalCount,
          revision: (Number(schedule.revision) || 1) + 1,
          publish_time: db.serverDate()
        })
      });

      if (finalizedSubmissionIds.length > 0) {
        for (const id of new Set(finalizedSubmissionIds)) {
          await tx.collection(submissionsCollection).doc(id).update({ data: { status: 'rejected', rejected_at: db.serverDate() } });
        }
        await tx.collection(exceptionsCollection).add({ data: {
          schedule_id: playlistId,
          week_key: schedule.week_key,
          operation: 'remove_items',
          original_item: { count: finalizedItems.length, items: finalizedItems.map(toScheduleItem) },
          reason: '发布时确认删除待移除项目',
          operator: OPENID,
          created_at: db.serverDate()
        }});
      }

      await tx.commit();
      await appendSystemEvent(scope, {
        action: 'schedule.publish', operator_openid: OPENID,
        target_type: 'schedule', target_id: playlistId, week_key: schedule.week_key,
        before: { status: schedule.status, admin_note: schedule.admin_note || '' },
        after: { status: 'published', admin_note: note || '', removed_count: finalizedItems.length }
      });
    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      return { success: false, message: '发布失败，请重试' };
    }

    // 事务外：未入选的当周 pending 转为 carryover，供随后两周补位。
    try {
      const pendingRes = await db.collection(submissionsCollection)
        .where({ week_key: weekKey, status: 'pending' })
        .get();

      if (pendingRes.data.length > 0) {
        await db.collection(submissionsCollection)
          .where({ week_key: weekKey, status: 'pending' })
          .update({ data: { status: 'carryover', carryover_at: db.serverDate() } });
        console.log(`[发布清理] 已将 ${pendingRes.data.length} 条 pending 标记为 carryover`);
      }
    } catch (cleanupErr) {
      console.warn('[发布] 转换历史候选失败，不影响推送:', cleanupErr.message || '');
    }

    // overflow 不参与抽取，但仍是本人提交历史；与其它投稿一同保留六个月。
    // 不在发布时删除，抽取/替补仍只查询 pending 和前两周 carryover。

    try {
      await notifyStudents(weekKey, scope);
    } catch (notifyErr) {
      console.warn('[发布] 学生通知异常，不影响发布:', notifyErr.message || '');
    }

    return { success: true, message: '发布成功' };
  }

  // 7. 更新单个项目的特殊备注
  if (action === 'updateNote') {
    const { songIndex, note } = event;
    if (!isValidDocId(playlistId) || !isValidDayIndex(dayIndex) || !isValidSongIndex(songIndex)) {
      return { success: false, message: '操作参数无效' };
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > 50)) {
      return { success: false, message: '备注不能超过50个字符' };
    }
    let tx;
    try {
      const safety = await checkTextSafety(cloud, OPENID, (note || '').trim(), scope.testMode);
      if (!safety.passed) return { success: false, code: safety.code, message: safety.message };

      tx = await db.startTransaction();
      const plRes = await tx.collection(schedulesCollection).doc(playlistId).get();
      const schedule = plRes.data;
      if (schedule.status !== 'pending') {
        throw new Error('排期状态已变更');
      }

      if (event.revision !== undefined && (Number(event.revision) || 1) !== (Number(schedule.revision) || 1)) {
        throw new Error('页面数据已过期，请刷新后重试');
      }
      const dayKey = `day${dayIndex + 1}`;
      if (!Array.isArray(schedule[dayKey]) || songIndex < 0 || songIndex >= schedule[dayKey].length) {
        throw new Error('项目索引无效');
      }
      if (schedule[dayKey][songIndex].audit_state === 'pending_remove') {
        try { await tx.rollback(); } catch (_) {} tx = null;
        return { success: false, message: '待删除项目请先撤销删除状态' };
      }

      const savedNote = (note || '').substring(0, 50);
      const previousNote = schedule[dayKey][songIndex].special_note || '';
      schedule[dayKey][songIndex].special_note = savedNote;

      await tx.collection(schedulesCollection).doc(playlistId).update({
        data: {
          [dayKey]: schedule[dayKey],
          revision: (Number(schedule.revision) || 1) + 1,
          updated_at: db.serverDate()
        }
      });

      await tx.commit(); tx = null;

      await appendSystemEvent(scope, {
        action: 'schedule.update_note', operator_openid: OPENID,
        target_type: 'schedule', target_id: playlistId, week_key: schedule.week_key,
        before: { day: dayKey, song_index: songIndex, special_note: previousNote },
        after: { day: dayKey, song_index: songIndex, special_note: savedNote }
      });

      return {
        success: true,
        message: '备注已更新',
        data: { special_note: savedNote, revision: (Number(schedule.revision) || 1) + 1 }
      };
    } catch (err) {
      if (tx) { try { try { await tx.rollback(); } catch (_) {} } catch (_) { /* 保留原错误。 */ } }
      console.warn('[审核] 更新备注失败:', err.message || '未知错误');
      return { success: false, message: safeOperationMessage(err, '更新失败，请稍后重试') };
    }
  }

  return { success: false, message: '未知操作' };
};
