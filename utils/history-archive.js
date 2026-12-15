const { mondayDateText } = require('./period-label');

function weekTabLabel(weekKey) {
  const monday = mondayDateText(weekKey);
  return monday ? monday.slice(5) : '';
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
  const sortedWeeks = [...unique.values()].sort((a, b) => b.weekKey.localeCompare(a.weekKey));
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
        title: `${monthNum} 月`,
        weeks: [],
        weekKeys: [],
        totalSongs: 0,
        weekCount: 0
      });
    }
    const bucket = monthMap.get(monthKey);
    bucket.weeks.push({ weekKey: entry.weekKey, label: entry.monday.slice(5), songCount: entry.songCount });
    bucket.weekKeys.push(entry.weekKey);
    bucket.totalSongs += entry.songCount;
    bucket.weekCount += 1;
  }

  const yearMap = new Map();
  for (const month of monthMap.values()) {
    if (!yearMap.has(month.year)) {
      yearMap.set(month.year, { year: month.year, label: `${month.year} 年`, months: [] });
    }
    yearMap.get(month.year).months.push(month);
  }

  const years = [...yearMap.values()].sort((a, b) => b.year - a.year);
  for (const group of years) {
    group.months.sort((a, b) => b.monthNum - a.monthNum);
  }
  return years;
}

module.exports = { buildHistoryYears, weekTabLabel };
