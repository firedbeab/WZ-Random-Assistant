// cloudfunctions/autoGenerateWeeklyCode/index.js
const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const { createDataScope, canUseTestData } = require('./dataScope');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function isTransactionConflict(error) {
  if (!error || error.businessCode || error.isBusiness) return false;
  return error.code === 'DATABASE_TRANSACTION_CONFLICT' || error.errCode === 'DATABASE_TRANSACTION_CONFLICT' ||
    /\b(database transaction conflict|write conflict|transactionbusy|transaction is busy)\b/i.test(String(error.errMsg || error.message || ''));
}

async function transactionWithRetry(db, operation) {
  for (let attempt = 0; ; attempt++) {
    let transaction;
    try {
      transaction = await db.startTransaction();
      const result = await operation(transaction);
      if (result && result.__rollback) {
        try { await transaction.rollback(); } catch (_) {}
        return result.payload;
      }
      await transaction.commit();
      return result;
    } catch (error) {
      if (transaction) { try { await transaction.rollback(); } catch (_) {} }
      if (!isTransactionConflict(error) || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1) + Math.floor(Math.random() * 30)));
    }
  }
}

function generateCode() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  return code;
}

function isTrustedCodeTimer(event, source) {
  if (source === 'wx_trigger') return true;

  // CloudBase 标准触发器使用平台运行时标记，且必须匹配验证码任务名。
  return !source && !process.env.TCB_SOURCE && process.env.TRIGGER_SRC === 'timer' &&
    event?.Type === 'Timer' && event.TriggerName === 'autoGenCode';
}

exports.main = async (event = {}, context) => {
  const scope = createDataScope(event);
  const codesCollection = scope.collection('weekly_codes');
  const configsCollection = scope.collection('configs');
  // ===== 权限校验：仅管理员或定时任务可调用 =====
  const { OPENID, SOURCE } = cloud.getWXContext();
  if (OPENID) {
    if (!await canUseTestData(db, OPENID, scope)) return { success: false, code: 'TEST_ACCESS_DENIED', message: '无权限使用测试数据' };
    const userRes = await db.collection(scope.collection('users'))
      .where({ openid: OPENID }).limit(1).get();
    if (userRes.data.length === 0 ||
        !['admin', 'superadmin'].includes(userRes.data[0].role)) {
      return { success: false, message: '无权限访问' };
    }
  }
  else if (scope.testMode || !isTrustedCodeTimer(event, SOURCE)) return { success: false, code: 'FORBIDDEN', message: '无权限访问' };

  // 计算本周日日期（用于 week_key 标识，与其他云函数保持一致）
  const now = new Date();
  const bjTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const dayOfWeek = bjTime.getUTCDay(); // 0=周日 ... 6=周六
  const diff = (7 - dayOfWeek) % 7; // 距本周日的天数
  const sun = new Date(bjTime.getTime());
  sun.setUTCDate(bjTime.getUTCDate() + diff);
  const weekKey = sun.toISOString().split('T')[0];

  console.log(`[自动生成周验证码] 本周标识(周日): ${weekKey}`);

  try {
    return await transactionWithRetry(db, async tx => {
      const guardId = 'code_guard_' + weekKey;
      const guard = (await tx.collection(configsCollection).where({ _id: guardId }).limit(1).get()).data[0];
      // 检查本周是否已有验证码
      const existRes = await tx.collection(codesCollection).where({ week_key: weekKey }).limit(1).get();

      if (existRes.data.length > 0) {
        return { __rollback: true, payload: { success: false, message: '本周验证码已存在，跳过生成' } };
      }

      // 生成3个验证码
      const codes = [];
      for (let i = 0; i < 3; i++) {
        let code = generateCode();
        // 确保不重复
        while (codes.includes(code)) {
          code = generateCode();
        }
        codes.push(code);
      }

      // 计算过期时间：有效期至周日 24:00 北京时间 = 周一 0:00 UTC
      // 先将 sun 归零到周日 0:00 UTC，再加 24h 得到周一 0:00 UTC
      const sunMidnight = new Date(sun.getTime());
      sunMidnight.setUTCHours(0, 0, 0, 0);
      const expireTime = new Date(sunMidnight.getTime() + 24 * 60 * 60 * 1000);
      const expireDate = expireTime.toISOString().split('T')[0];

      // CloudBase 单事务禁止并发操作，必须逐条顺序写入，避免触发 -501001 TransactionBusy。
      for (const code of codes) {
        await tx.collection(codesCollection).add({
          data: {
            code,
            week_key: weekKey,
            expire_date: expireDate,
            is_published: true, // 自动生成的直接可用
            is_used: false,
            type: 'weekly',
            description: '系统自动生成',
            created_at: db.serverDate()
          }
        });
      }
      await tx.collection(configsCollection).doc(guardId).set({ data: { revision: (Number(guard && guard.revision) || 0) + 1, updated_at: db.serverDate() } });

      console.log('[自动生成周验证码] 已生成3个', { testMode: scope.testMode, weekKey });
      return { success: true, message: '自动生成3个周验证码', codes: codes.map(c => c.substring(0, 2) + '****') };
    });

  } catch (err) {
    const sdkCode = err && typeof err.code === 'string' && /^[A-Z_]{3,80}$/.test(err.code) ? err.code : err && Number.isInteger(err.errCode) ? err.errCode : 'UNKNOWN';
    console.warn('[自动生成周验证码] 生成结果未确认', { code: sdkCode, conflict: isTransactionConflict(err) });
    return { success: false, message: '生成结果暂未确认，请刷新验证码列表后再操作' };
  }
};
