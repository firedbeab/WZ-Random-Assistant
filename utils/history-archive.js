const { mondayDateText } = require('./period-label');

function weekTabLabel(weekKey) {
  const monday = mondayDateText(weekKey);
  return monday ? monday.slice(5) : '';
}

function weekRangeLabel(weekKey) {
  if (typeof weekKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) return '';
  const sunday = new Date(`${weekKey}T00:00:00Z`);
  if (!Number.isFinite(sunday.getTime()) || sunday.toISOString().slice(0, 10) !== weekKey || sunday.getUTCDay() !== 0) return '';
  const fmt = offset => {
    const d = new Date(sunday.getTime());
    d.setUTCDate(d.getUTCDate() + offset);
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
  };
  return `${fmt(1)} - ${fmt(5)}`;
}

function buildHistoryYears(items) {
  const unique = new Map();
  for (const item of (Array.isArray(items) ? items : [])) {
    const weekKey = item && typeof item.weekKey === 'string' ? item.weekKey : '';
    const monday = mondayDateText(weekKey);
    if (!monday) continue;
    const prev = unique.get(weekKey);
    const songCount = Number.isInteger(item.songCount) && item.songCount >= 0 ? item.songCount : 0;
    if (!prev || songCount > prev.songCount) {
      unique.set(weekKey, { weekKey, monday, songCount });
    }
  }

  const monthMap = new Map();
  const sortedWeeks = [...unique.values()].sort((a, b) => a.weekKey.localeCompare(b.weekKey));
  for (const entry of sortedWeeks) {
    const [yStr, mStr] = entry.monday.split('.');
    const year = Number(yStr);
    const monthNum = Number(mStr);
    const monthKey = `${yStr}-${mStr}`;
    if (!monthMap.has(monthKey)) {
      monthMap.set(monthKey, {
        monthKey,
        year,
        monthNum,
        title: `${monthNum}月`,
        weeks: [],
        weekKeys: [],
        totalSongs: 0,
        weekCount: 0
      });
    }
    const bucket = monthMap.get(monthKey);
    bucket.weeks.push({
      weekKey: entry.weekKey,
      label: entry.monday.slice(5),
      rangeLabel: weekRangeLabel(entry.weekKey),
      songCount: entry.songCount
    });
    bucket.weekKeys.push(entry.weekKey);
    bucket.totalSongs += entry.songCount;
    bucket.weekCount += 1;
  }

  const yearMap = new Map();
  for (const month of monthMap.values()) {
    if (!yearMap.has(month.year)) {
      yearMap.set(month.year, { year: month.year, label: `${month.year}年`, months: [] });
    }
    yearMap.get(month.year).months.push(month);
  }

  const years = [...yearMap.values()].sort((a, b) => b.year - a.year);
  for (const group of years) {
    group.months.sort((a, b) => b.monthNum - a.monthNum);
  }
  return years;
}

const monthCache = new Map();

function flattenHistoryMonths(years) {
  const months = [];
  for (const group of (Array.isArray(years) ? years : [])) {
    for (const m of (group && Array.isArray(group.months) ? group.months : [])) {
      if (m && m.monthKey && Array.isArray(m.weekKeys) && m.weekKeys.length) {
        months.push({
          monthKey: m.monthKey,
          year: m.year,
          monthNum: m.monthNum,
          weekKeys: m.weekKeys.slice()
        });
      }
    }
  }
  return months;
}

function setCachedArchiveMonths(scopeKey, months) {
  if (typeof scopeKey !== 'string' || !scopeKey || !Array.isArray(months)) return;
  monthCache.set(scopeKey, months.map(m => ({
    monthKey: m.monthKey,
    year: m.year,
    monthNum: m.monthNum,
    weekKeys: Array.isArray(m.weekKeys) ? m.weekKeys.slice() : []
  })));
}

function getCachedArchiveMonths(scopeKey) {
  if (typeof scopeKey !== 'string' || !scopeKey) return [];
  const cached = monthCache.get(scopeKey);
  return Array.isArray(cached) ? cached.map(m => Object.assign({}, m, { weekKeys: m.weekKeys.slice() })) : [];
}

module.exports = {
  buildHistoryYears,
  weekTabLabel,
  weekRangeLabel,
  flattenHistoryMonths,
  setCachedArchiveMonths,
  getCachedArchiveMonths
};
