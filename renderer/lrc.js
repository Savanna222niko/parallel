/* LRC parser shared by mini player & floating lyrics */
function parseLrc(text) {
  const out = [];
  const numTime = (m) => (+m[1]) * 60 + (+m[2]) + (m[3] ? Number('0.' + m[3]) : 0);
  const enhancedWords = (body, lineT) => {
    const tags = [...String(body || '').matchAll(/<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g)];
    if (!tags.length) return null;
    const words = [];
    let cursor = 0;
    // 标签之前的纯文本归到整行起始时间；后续每个 <mm:ss.xx> 定义下一段词的起点
    if (body.slice(0, tags[0].index).trim()) {
      words.push({ t: lineT, text: body.slice(0, tags[0].index) });
    }
    tags.forEach((tag, i) => {
      cursor = tag.index + tag[0].length;
      const end = i + 1 < tags.length ? tags[i + 1].index : body.length;
      const piece = body.slice(cursor, end);
      if (piece) words.push({ t: numTime(tag), text: piece });
    });
    return words.length ? words : null;
  };
  for (const line of String(text || '').split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    const stripped = line.replace(/\[[^\]]*\]/g, '');
    const txt = stripped.replace(/<[^>]*>/g, '').trim();
    if (!stamps.length) { if (txt) out.push({ t: -1, text: txt }); continue; }
    for (const m of stamps) {
      const t = numTime(m);
      const words = enhancedWords(stripped, t);
      out.push({ t, text: txt, words });
    }
  }
  out.sort((a, b) => a.t - b.t);
  // drop credit lines ("作词：…" "作曲：…") and a leading "歌手 - 歌名" header, which
  // many community lyric sheets carry and which look wrong inside a player
  const CREDIT = /^(作词|作詞|作曲|编曲|編曲|制作人|製作人|制作|製作|出品|监制|監製|录音|錄音|混音|母带|母帶|吉他|贝斯|貝斯|鼓|键盘|鍵盤|和声|和聲|统筹|統籌|企划|企劃|发行|發行|原唱|演唱)[:：]/;
  const lines = out.filter(l => l.text && !CREDIT.test(l.text));
  if (lines.length && lines[0].t <= 1 && /\s[-–—]\s/.test(lines[0].text)) lines.shift();
  return lines;
}
/* Apple Music TTML 逐字/逐词歌词 → FFL 行结构（每行 words 带精确 begin/end）
   简体替换：Apple 对繁体原词常附带 zh-Hans replacement，同语言简繁转换时优先显示简体 */
function parseTtmlLyrics(ttml) {
  const out = [];
  const xml = String(ttml || '');
  if (!xml || typeof DOMParser === 'undefined') return out;
  let doc;
  try { doc = new DOMParser().parseFromString(xml, 'application/xml'); } catch (e) { return out; }
  if (!doc || !doc.documentElement || doc.getElementsByTagName('parsererror').length) return out;
  const TTML_META = 'http://www.w3.org/ns/ttml#metadata';
  const XML_NS = 'http://www.w3.org/XML/1998/namespace';
  const ITUNES_NS = 'http://music.apple.com/lyric-ttml-internal';
  const clock = (v) => {
    const s = String(v || '').trim();
    if (!s) return NaN;
    if (!s.includes(':')) {
      const m = /^([\d.]+)\s*(ms|s|m|h)?$/i.exec(s);
      if (!m) return NaN;
      const n = parseFloat(m[1]);
      if (!Number.isFinite(n)) return NaN;
      const u = (m[2] || 's').toLowerCase();
      return u === 'ms' ? n / 1000 : u === 'm' ? n * 60 : u === 'h' ? n * 3600 : n;
    }
    const parts = s.split(':').map(x => parseFloat(x));
    if (parts.some(x => !Number.isFinite(x))) return NaN;
    let sec = 0;
    for (let i = 0; i < parts.length; i++) sec = sec * 60 + parts[i];
    return sec;
  };
  const roleOf = (el) => el.getAttribute('ttm:role') || el.getAttributeNS(TTML_META, 'role') || '';
  const langOf = (el) => el.getAttribute('xml:lang') || el.getAttributeNS(XML_NS, 'lang') || '';
  const keyOf = (el) => el.getAttribute('itunes:key') || el.getAttributeNS(ITUNES_NS, 'key') || '';
  const readWords = (node) => {
    const words = [];
    const pushSpace = () => {
      if (!words.length) return;
      const last = words[words.length - 1];
      if (!/\s$/.test(last.text)) last.text += ' ';
    };
    const walk = (parent) => {
      for (const ch of Array.from(parent.childNodes || [])) {
        if (ch.nodeType === 3) {
          const raw = String(ch.nodeValue || '');
          if (!raw) continue;
          const txt = raw.replace(/\s+/g, ' ');
          if (!txt.trim()) { if (txt.includes(' ')) pushSpace(); continue; }
          if (words.length) words[words.length - 1].text += txt;
          else {
            const t = clock(parent.getAttribute('begin'));
            words.push({ t: Number.isFinite(t) ? t : 0, end: NaN, text: txt });
          }
          continue;
        }
        if (ch.nodeType !== 1) continue;
        const role = roleOf(ch);
        if (/x-bg|x-translation|x-roman|x-foreign/i.test(role)) continue;
        const txt = String(ch.textContent || '').replace(/\s+/g, ' ');
        if (!txt.trim()) { if (/\s/.test(txt)) pushSpace(); continue; }
        const b = clock(ch.getAttribute('begin'));
        const e = clock(ch.getAttribute('end'));
        words.push({ t: b, end: e, text: txt });
      }
    };
    walk(node);
    let prevEnd = clock(node.getAttribute('begin'));
    if (!Number.isFinite(prevEnd)) prevEnd = 0;
    for (const w of words) {
      if (!Number.isFinite(w.t)) w.t = prevEnd;
      if (!Number.isFinite(w.end) || w.end <= w.t) w.end = w.t + Math.max(0.08, Array.from(w.text).length * 0.2);
      w.text = w.text.replace(/\s+/g, ' ');
      prevEnd = w.end;
    }
    /* 去掉首尾空白（中间空格保留），并去掉纯空白词 */
    while (words.length) { words[0].text = words[0].text.replace(/^\s+/, ''); if (words[0].text) break; words.shift(); }
    while (words.length) { const l = words[words.length - 1]; l.text = l.text.replace(/\s+$/, ''); if (l.text) break; words.pop(); }
    return words.filter(w => w.text);
  };
  const root = doc.documentElement;
  /* 和声 / 背景人声（TTML 里的 ttm:role="x-bg"）：单独抽出来，主歌词与和声各自保留逐字时间 */
  const readBg = (node) => {
    const holders = [];
    const find = (parent) => {
      for (const ch of Array.from(parent.childNodes || [])) {
        if (ch.nodeType !== 1) continue;
        const role = roleOf(ch);
        if (/x-bg/i.test(role)) holders.push(ch);
        else if (!/x-translation|x-roman|x-foreign/i.test(role)) find(ch);
      }
    };
    find(node);
    if (!holders.length) return null;
    const words = [];
    for (const h of holders) {
      const ws = readWords(h);
      if (!ws.length) continue;
      if (words.length && !/\s$/.test(words[words.length - 1].text)) words[words.length - 1].text += ' ';
      words.push(...ws);
    }
    if (!words.length) return null;
    const text = words.map(w => w.text).join('').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const t = Math.min(...words.map(w => w.t));
    const end = Math.max(...words.map(w => Number.isFinite(w.end) ? w.end : w.t));
    return { t, end, text, words };
  };
  const rootLang = langOf(root);
  const simpReplace = new Map();
  if (/^zh[-_](hant|tw|hk|mo)/i.test(rootLang)) {
    const trans = Array.from(doc.getElementsByTagName('translation'));
    for (const tr of trans) {
      const type = tr.getAttribute('type') || '';
      const lang = langOf(tr);
      if (type && type !== 'replacement') continue;
      if (!/^zh[-_](hans|cn|sg)/i.test(lang)) continue;
      const texts = Array.from(tr.getElementsByTagName('text'));
      for (const tx of texts) {
        const k = tx.getAttribute('for') || keyOf(tx);
        if (!k) continue;
        const words = readWords(tx);
        if (words.length) simpReplace.set(k, { words, bg: readBg(tx) });
      }
    }
  }
  const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
  const ps = Array.from(body.getElementsByTagName('p'));
  for (const p of ps) {
    const role = roleOf(p);
    if (/x-bg|x-translation|x-roman/i.test(role)) continue;
    const key = keyOf(p);
    const rep = key && simpReplace.get(key);
    let words = rep ? rep.words.map(w => Object.assign({}, w)) : readWords(p);
    if (!words.length) continue;
    let bg = rep && rep.bg ? Object.assign({}, rep.bg, { words: rep.bg.words.map(w => Object.assign({}, w)) }) : readBg(p);
    const begin = clock(p.getAttribute('begin'));
    const end = clock(p.getAttribute('end'));
    const firstT = words[0].t;
    const lastEnd = Math.max(...words.map(w => Number.isFinite(w.end) ? w.end : w.t));
    const t = Number.isFinite(begin) ? Math.min(begin, firstT) : firstT;
    const lineEnd = Number.isFinite(end) && end > t + 0.04 ? end : lastEnd;
    const text = words.map(w => w.text).join('').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const line = { t, end: lineEnd, text, words, wordTimed: true };
    if (bg && bg.text) line.bg = bg;
    out.push(line);
  }
  out.sort((a, b) => a.t - b.t);
  const CREDIT = /^(作词|作詞|作曲|编曲|編曲|制作人|製作人|制作|製作|出品|监制|監製|录音|錄音|混音|母带|母帶|吉他|贝斯|貝斯|鼓|键盘|鍵盤|和声|和聲|统筹|統籌|企划|企劃|发行|發行|原唱|演唱)[:：]/;
  return out.filter(l => l.text && !CREDIT.test(l.text));
}
function lineAt(lines, t) {
  let i = -1;
  for (let k = 0; k < lines.length; k++) {
    if (lines[k].t >= 0 && lines[k].t <= t) i = k; else if (lines[k].t > t) break;
  }
  return i;
}
