// 本地歌曲分享文案解析器：不读取系统剪贴板、不发起网络请求。

const PLATFORM_PATTERNS = [
  /[(（]\s*来自\s*@\s*[^()（）]+\s*[)）]/gi,
  /[(（]\s*@\s*[^()（）]+\s*[)）]/gi,
  /@[\u4e00-\u9fa5A-Za-z0-9_]*音乐/gi,
  /@Spotify\b/gi
];

function dedupe(items) {
  const result = [];
  const seen = new Set();
  for (const raw of items) {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val || seen.has(val)) continue;
    seen.add(val);
    result.push(val);
  }
  return result;
}

function cleanShareText(raw) {
  let text = String(raw || '').replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');
  text = text.replace(/https?:\/\/[^\s\u3000]+/gi, ' ');
  for (const pattern of PLATFORM_PATTERNS) {
    text = text.replace(pattern, ' ');
  }
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s:：,，;；]+|[\s:：,，;；]+$/g, '')
    .trim();
}

function extractTitleChips(title) {
  if (!title) return [];
  const list = [title];
  const base = title.replace(/\s*[(（][^()（）]*[)）]/g, ' ').replace(/\s+/g, ' ').trim();
  if (base) list.push(base);
  const parenRegex = /[(（]([^()（）]+)[)）]/g;
  let match;
  while ((match = parenRegex.exec(title)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;
    list.push(inner);
    if (/[；;]/.test(inner)) {
      for (const part of inner.split(/[；;]/)) {
        const cleanPart = part.trim();
        if (cleanPart) list.push(cleanPart);
      }
    }
  }
  return dedupe(list);
}

function extractSingerChips(singer) {
  if (!singer) return [];
  const list = [singer];
  const base = singer.replace(/\s*[(（][^()（）]*[)）]/g, ' ').replace(/\s+/g, ' ').trim();
  if (base) list.push(base);
  const parenRegex = /[(（]([^()（）]+)[)）]/g;
  let match;
  while ((match = parenRegex.exec(singer)) !== null) {
    const inner = match[1].trim();
    if (inner) list.push(inner);
  }
  for (const part of singer.split(/\s*[/、&＆,，]\s*/)) {
    const cleanPart = part.trim();
    if (cleanPart) list.push(cleanPart);
  }
  return dedupe(list);
}

function parseSongShareText(raw) {
  const input = String(raw || '').trim();
  if (!input) {
    return {
      status: 'empty',
      title: '',
      singer: '',
      hint: '请先粘贴歌曲分享文案或链接',
      titleChips: [],
      singerChips: [],
      allChips: [],
      titleTooLong: false,
      singerTooLong: false
    };
  }

  const cleaned = cleanShareText(input);
  if (!cleaned) {
    return {
      status: 'url_only',
      title: '',
      singer: '',
      hint: '该平台分享只含纯链接，未附带歌名和歌手，请直接手动填写',
      titleChips: [],
      singerChips: [],
      allChips: [],
      titleTooLong: false,
      singerTooLong: false
    };
  }

  let status = 'unrecognized';
  let title = '';
  let singer = '';
  let hint = '';

  const neteaseOrKugou = cleaned.match(/^分享\s*(.+?)\s*的单曲\s*《(.+?)》/);
  if (neteaseOrKugou) {
    status = 'matched';
    singer = neteaseOrKugou[1].trim();
    title = neteaseOrKugou[2].trim();
  } else {
    const onlyBookTitle = cleaned.match(/^《(.+?)》/);
    if (onlyBookTitle) {
      status = 'missing_singer';
      title = onlyBookTitle[1].trim();
      hint = '这条分享未包含歌手信息，请顺手补充歌手或来源';
    } else {
      const qqStyle = cleaned.match(/^(.+?)\s*《(.+?)》/);
      if (qqStyle) {
        status = 'matched';
        singer = qqStyle[1].trim();
        title = qqStyle[2].trim();
      } else {
        const dashStyle = cleaned.match(/^(.+?)\s+[-—–]\s+(.+)$/);
        if (dashStyle) {
          status = 'guessed';
          title = dashStyle[1].trim();
          singer = dashStyle[2].trim();
          hint = '已按常见格式拆分，如歌名与歌手相反可点「互换」';
        } else {
          status = 'unrecognized';
          title = cleaned;
          singer = '';
          hint = '未能自动拆出歌名与歌手，可直接修改或点选词块';
        }
      }
    }
  }

  const titleChips = extractTitleChips(title);
  const singerChips = extractSingerChips(singer);
  const fallbackTokens = status === 'unrecognized'
    ? dedupe(cleaned.split(/[\s/、|·\-—–《》()（）]+/)).filter(Boolean)
    : [];
  const allChips = dedupe([...titleChips, ...singerChips, ...fallbackTokens]).slice(0, 16);

  const titleTooLong = title.length > 50;
  const singerTooLong = singer.length > 50;
  if (!hint && titleTooLong) {
    hint = '完整歌名超过 50 字上限，可点下方简洁词块替换或微调';
  } else if (!hint && singerTooLong) {
    hint = '歌手名称超过 50 字上限，可点下方单个歌手词块替换';
  }

  return {
    status,
    title,
    singer,
    hint,
    titleChips,
    singerChips,
    allChips,
    titleTooLong,
    singerTooLong
  };
}

module.exports = {
  cleanShareText,
  extractTitleChips,
  extractSingerChips,
  parseSongShareText
};
