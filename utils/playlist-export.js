// 只取 playlistPresentation 的公开展示字段。画布与歌单页共用 750rpx 坐标，
// 实际像素密度、文件输出与相册授权由调用方处理。
const CARD_TOP = 228;
const PAGE_PADDING = CARD_TOP + 48 + 44;
const DAY_HEADER = 48 + 36 + 16;
const NOTE_HEADER = 56 + 1 + 40 + 36 + 16;
const NOTE_LINE = 44.4;
const FIELDS = {
  title: { size: 34, line: 51, gap: 0, x: 132, bold: true, color: 'text-1' },
  singer: { size: 26, line: 39, gap: 8, x: 132, color: 'text-2' },
  note: { size: 24, line: 43.2, gap: 18, x: 214, color: 'text-2' }
};

function exportText(model) {
  const lines = ['每周歌单', model.periodRange + '　共 ' + model.playlistTotal + ' 首'];
  for (const day of model.playlistDays) {
    lines.push('', day.label + '  ' + day.dateText);
    if (!day.songs.length) lines.push('当天暂无安排');
    for (const song of day.songs) {
      lines.push(song.number + '. ' + song.title + (song.singer ? ' — ' + song.singer : ''));
      if (song.note) lines.push('   备注  ' + song.note);
    }
  }
  if (model.playlistNote) lines.push('', '广播站说明', model.playlistNote);
  return lines.join('\n');
}

function font(ctx, size, bold) {
  ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif';
}

// 旧版 WebView 也能按 Unicode 码点遍历，避免从代理对、变体选择符、组合表情中间换行。
function wrap(ctx, text, width, size, bold) {
  if (!text) return [];
  font(ctx, size, bold);
  const lines = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    if (ctx.measureText(paragraph).width <= width) {
      lines.push(paragraph);
      continue;
    }
    const units = [];
    let line = '';
    for (const unit of Array.from(paragraph)) {
      const joined = /[\u0300-\u036f\ufe0e\ufe0f\u200d]/.test(unit) ||
        (unit.codePointAt(0) >= 0x1f3fb && unit.codePointAt(0) <= 0x1f3ff);
      const last = units.length - 1;
      if (last >= 0 && (joined || units[last].endsWith('\u200d'))) units[last] += unit;
      else units.push(unit);
    }
    for (const unit of units) {
      if (line && ctx.measureText(line + unit).width > width) {
        lines.push(line);
        line = '';
      }
      line += unit;
    }
    lines.push(line);
  }
  return lines;
}

// 每日分组优先整体放在同一张图；单日超长才在曲目之间拆分并重复日期。
function layoutDay(ctx, day, room) {
  const sections = [];
  function newDay() {
    const part = { label: day.label, dateText: day.dateText, height: DAY_HEADER, rows: [] };
    sections.push(part);
    return part;
  }
  let section = newDay();
  if (!day.songs.length) section.height += 80.2;
  function addRow(row) {
    if (section.height + row.height > room) section = newDay();
    section.rows.push(row);
    section.height += row.height;
  }
  for (const song of day.songs) {
    const newRow = () => ({ number: song.number, height: 48, lines: [] });
    let row = newRow();
    for (const key of Object.keys(FIELDS)) {
      const field = FIELDS[key];
      const lines = wrap(ctx, song[key], 686 - field.x, field.size, field.bold);
      for (let i = 0; i < lines.length; i++) {
        let gap = i === 0 ? field.gap : 0;
        // 个别记录的多行备注可能比整页更长，续页仍保留原编号。
        if (DAY_HEADER + row.height + gap + field.line > room) {
          addRow(row);
          row = newRow();
          gap = 0;
        }
        row.lines.push({ key, text: lines[i], gap });
        row.height += gap + field.line;
      }
    }
    addRow(row);
  }
  return sections;
}

function layoutPlaylist(ctx, model, maxHeight = 5300) {
  const room = Math.floor(maxHeight) - PAGE_PADDING;
  if (!Number.isFinite(room) || room < 200) throw new Error('歌单图片可用高度不足');
  const sections = [];
  for (const day of model.playlistDays) sections.push(...layoutDay(ctx, day, room));
  const notes = wrap(ctx, model.playlistNote, 622, 24);
  const perPage = Math.floor((room - NOTE_HEADER) / NOTE_LINE);
  for (let i = 0; i < notes.length; i += perPage) {
    const lines = notes.slice(i, i + perPage);
    sections.push({ notes: lines, height: NOTE_HEADER + lines.length * NOTE_LINE });
  }

  const pages = [];
  let page;
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i], next = sections[i + 1];
    // 尽量把最后一天和广播站说明放在同一张图，避免为一句说明单独分页。
    const keepNote = section.rows && next && next.notes && section.height + next.height <= room;
    const required = section.height + (keepNote ? next.height : 0);
    if (!page || page.height + required > room + PAGE_PADDING) {
      page = { range: model.periodRange, total: model.playlistTotal, height: PAGE_PADDING, sections: [] };
      pages.push(page);
    }
    page.sections.push(section);
    page.height += section.height;
  }
  for (const item of pages) item.height = Math.ceil(item.height);
  return pages;
}

function drawCard(ctx, height, tokens) {
  // 不依赖较新浏览器的 roundRect。
  const top = CARD_TOP, bottom = height - 44, r = 20;
  ctx.save();
  const shadow = (tokens['shadow-sm'] || '').match(/rgba\([^)]+\)/);
  if (shadow) {
    const scale = ctx.canvas && ctx.canvas.width ? ctx.canvas.width / 750 : 1;
    ctx.shadowColor = shadow[0];
    ctx.shadowOffsetY = 2 * scale;
    ctx.shadowBlur = 8 * scale;
  }
  ctx.fillStyle = tokens.surface;
  ctx.beginPath();
  ctx.moveTo(32 + r, top);
  ctx.lineTo(718 - r, top);
  ctx.quadraticCurveTo(718, top, 718, top + r);
  ctx.lineTo(718, bottom - r);
  ctx.quadraticCurveTo(718, bottom, 718 - r, bottom);
  ctx.lineTo(32 + r, bottom);
  ctx.quadraticCurveTo(32, bottom, 32, bottom - r);
  ctx.lineTo(32, top + r);
  ctx.quadraticCurveTo(32, top, 32 + r, top);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPlaylist(ctx, page, tokens) {
  function label(text, x, y, size, color, bold, align = 'left') {
    ctx.fillStyle = tokens[color];
    ctx.textAlign = align;
    font(ctx, size, bold);
    ctx.fillText(text, x, y);
  }
  function drawSong(row, top) {
    let y = top + 24;
    ctx.fillStyle = tokens['accent-weak'];
    ctx.beginPath();
    ctx.arc(88, y + 26, 24, 0, Math.PI * 2);
    ctx.fill();
    label(String(row.number), 88, y + 26, 24, 'accent', false, 'center');
    let showNote = true;
    for (const line of row.lines) {
      const field = FIELDS[line.key];
      y += line.gap;
      if (line.key === 'note' && showNote) {
        ctx.fillStyle = tokens['accent-weak'];
        ctx.fillRect(132, y, 4, top + row.height - 24 - y);
        label('备注', 154, y + 22, 22, 'text-3');
        showNote = false;
      }
      label(line.text, field.x, y + field.line / 2, field.size, field.color, field.bold);
      y += field.line;
    }
  }

  ctx.save();
  ctx.textBaseline = 'middle';
  const gradient = ctx.createLinearGradient(0, 0, 0, 840);
  gradient.addColorStop(0, tokens['gradient-open-start']);
  gradient.addColorStop(180 / 420, tokens['gradient-open-mid']);
  gradient.addColorStop(1, tokens.bg);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 750, page.height);
  label('每周歌单', 32, 80, 46, 'text-1', true);
  label(page.range, 32, 164, 32, 'text-1', true);
  label('共 ' + page.total + ' 首', 718, 167, 24, 'text-2', false, 'right');
  drawCard(ctx, page.height, tokens);

  let y = CARD_TOP;
  for (const section of page.sections) {
    if (section.notes) {
      ctx.fillStyle = tokens.line;
      ctx.fillRect(64, y + 56, 622, 1);
      label('广播站说明', 64, y + 115, 26, 'text-2', true);
      section.notes.forEach((line, i) => label(line, 64, y + NOTE_HEADER + (i + .5) * NOTE_LINE, 24, 'text-2'));
    } else {
      label(section.label, 64, y + 66, 26, 'text-2', true);
      label(section.dateText, 136, y + 66, 24, 'text-3');
      const start = 136 + ctx.measureText(section.dateText).width + 28;
      ctx.fillStyle = tokens.line;
      ctx.fillRect(start, y + 65.5, 686 - start, 1);
      let rowTop = y + DAY_HEADER;
      if (!section.rows.length) label('当天暂无安排', 132, rowTop + 42, 26, 'text-3');
      for (const row of section.rows) {
        drawSong(row, rowTop);
        rowTop += row.height;
      }
    }
    y += section.height;
  }
  ctx.restore();
}

module.exports = { exportText, layoutPlaylist, drawPlaylist };
