/* Parallel Taste Engine · 纯算法核心（无 DOM / 无 IPC）
 * 负责：Music ID、Music DNA、行为加权 Taste Profile、基础内容推荐、推荐反馈回写。
 * 所有推荐只来自真实曲库；缺失特征明确记为 unknown，不猜测、不生成。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.TasteEngine = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;

  const DEFAULT_CONFIG = {
    version: 1,
    behavior: {
      play: 0.25, complete: 1.0, repeat: 0.9, search: 0.45,
      favorite: 1.6, unfavorite: -0.6, rating: 0.7,
      collectAlbum: 0.8, uncollectAlbum: -0.4,
      skip: -0.55, dismiss: -1.6
    },
    decay: { halfLifeDays: 45, legacySeedWeight: 0.35 },
    thresholds: { completeRatio: 0.8, skipRatio: 0.25, repeatWindowHours: 6 },
    recommender: {
      weights: { profile: 0.40, content: 0.25, artist: 0.15, freshness: 0.10, exploration: 0.10 },
      playlistSize: 16,
      explorationRatio: 0.25,
      maxPerArtist: 2,
      maxPerAlbum: 2,
      recencyCooldownDays: 14,
      cacheHours: 6,
      fallbackRecentDays: 30,
      onlineRatio: 0.75,
      online: {
        enabled: true,
        poolCacheHours: 12,
        queryCacheHours: 72,
        maxArtists: 5,
        maxGenres: 3,
        perQueryLimit: 50,
        requestGapMs: 320,
        retryCooldownMinutes: 10
      }
    }
  };

  function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function mergeDeep(base, override) {
    const out = Array.isArray(base) ? base.slice() : isPlainObject(base) ? { ...base } : {};
    if (!isPlainObject(override)) return out;
    for (const [k, v] of Object.entries(override)) {
      if (isPlainObject(v) && isPlainObject(out[k])) out[k] = mergeDeep(out[k], v);
      else if (v !== undefined) out[k] = v;
    }
    return out;
  }
  function resolveConfig(config) { return mergeDeep(DEFAULT_CONFIG, config || {}); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function round(v, n = 4) { const p = Math.pow(10, n); return Math.round((Number(v) || 0) * p) / p; }
  function uniq(arr) { return [...new Set(arr)]; }

  /* ---------------- 文本与身份归一 ---------------- */
  const TRAD_FALLBACK = {
    '樂': '乐', '國': '国', '語': '语', '華': '华', '靈': '灵', '韓': '韩', '說': '说', '愛': '爱',
    '專': '专', '輯': '辑', '聲': '声', '線': '线', '錄': '录', '風': '风', '雲': '云', '夢': '梦',
    '願': '愿', '這': '这', '個': '个', '們': '们', '為': '为', '與': '与', '來': '来', '時': '时',
    '間': '间', '開': '开', '關': '关', '門': '门', '讓': '让', '過': '过', '還': '还', '麼': '么',
    '樣': '样', '對': '对', '從': '从', '會': '会', '進': '进', '張': '张', '學': '学', '點': '点',
    '無': '无', '錯': '错', '覺': '觉', '聽': '听', '寫': '写', '詞': '词', '誰': '谁', '嗎': '吗',
    '裡': '里', '裏': '里', '後': '后', '髮': '发', '麵': '面', '臺': '台', '灣': '湾', '廣': '广',
    '東': '东', '車': '车', '書': '书', '畫': '画', '號': '号', '歲': '岁', '萬': '万',
    '舊': '旧', '親': '亲', '記': '记', '衛': '卫', '藍': '蓝', '綠': '绿', '紅': '红', '黃': '黄',
    '偉': '伟', '傑': '杰', '倫': '伦', '葉': '叶', '飛': '飞', '複': '复', '雜': '杂', '總': '总',
    '結': '结', '構': '构', '網': '网', '頁': '页', '轉': '转', '換': '换', '選': '选', '擇': '择',
    '該': '该', '遠': '远', '連': '连', '運': '运', '達': '达', '邊': '边', '遊': '游', '樹': '树',
    '橋': '桥', '馬': '马', '鳥': '鸟', '魚': '鱼', '龍': '龙', '鳳': '凤', '貓': '猫', '彈': '弹',
    '詩': '诗', '話': '话', '豐': '丰', '劉': '刘', '楊': '杨', '趙': '赵', '孫': '孙', '吳': '吴',
    '鄭': '郑', '謝': '谢', '許': '许', '鄧': '邓', '蘇': '苏', '盧': '卢', '蔣': '蒋', '賈': '贾',
    '鐘': '钟', '鍾': '钟', '嚴': '严', '龔': '龚', '龐': '庞', '歐': '欧', '陽': '阳', '陰': '阴',
    '顧': '顾', '錢': '钱', '湯': '汤', '馮': '冯', '範': '范', '樓': '楼', '驚': '惊', '嘆': '叹',
    '義': '义', '滿': '满', '漢': '汉', '讀': '读', '寶': '宝', '貴': '贵', '島': '岛', '嶺': '岭',
    '頭': '头', '雙': '双', '離': '离', '難': '难', '歸': '归', '戀': '恋', '淚': '泪', '傷': '伤',
    '懷': '怀', '憶': '忆', '紀': '纪', '響': '响', '戲': '戏', '劇': '剧', '團': '团', '簡': '简',
    '機': '机', '場': '场', '灘': '滩', '亂': '乱', '見': '见', '鋼': '钢', '溫': '温', '於': '于',
    '發': '发', '現': '现', '決': '决', '擁': '拥', '燈': '灯', '獨': '独', '殘': '残', '單': '单',
    '蘭': '兰', '靜': '静', '凱': '凯', '傳': '传', '給': '给', '妳': '你', '兒': '儿', '頂': '顶',
    '韋': '韦', '禮': '礼', '蕭': '萧', '騰': '腾', '羅': '罗', '費': '费', '強': '强', '軒': '轩',
    '瑋': '玮', '頤': '颐', '瑩': '莹', '堯': '尧', '樸': '朴', '劃': '划', '瀧': '泷', '鄰': '邻',
    '嘯': '啸', '塵': '尘', '隨': '随', '險': '险', '鄉': '乡', '營': '营', '謎': '谜', '謊': '谎',
    '牽': '牵', '掛': '挂', '終': '终', '億': '亿', '護': '护', '遺': '遗', '揮': '挥', '煙': '烟',
    '燒': '烧', '熱': '热', '煩': '烦', '燦': '灿', '爛': '烂', '緩': '缓', '緣': '缘', '練': '练',
    '織': '织', '續': '续', '纏': '缠', '罰': '罚', '職': '职', '腦': '脑', '臉': '脸', '臨': '临',
    '舉': '举', '艷': '艳', '蔥': '葱', '蓋': '盖', '藝': '艺', '處': '处',
    '紙': '纸', '執': '执', '週': '周', '內': '内', '顆': '颗', '滾': '滚', '兩': '两', '並': '并',
    '亞': '亚', '產': '产', '僅': '仅', '倉': '仓', '儀': '仪', '價': '价', '優': '优', '興': '兴',
    '養': '养', '獸': '兽', '冊': '册', '軍': '军', '農': '农', '況': '况', '凍': '冻', '淨': '净',
    '準': '准', '涼': '凉', '減': '减', '幾': '几', '憑': '凭', '擊': '击', '則': '则', '剛': '刚',
    '創': '创', '刪': '删', '別': '别', '動': '动', '務': '务', '勝': '胜', '勞': '劳', '勢': '势',
    '區': '区', '醫': '医', '協': '协', '歷': '历', '壓': '压', '參': '参', '變': '变', '疊': '叠',
    '啟': '启', '喬': '乔', '園': '园', '圍': '围', '圖': '图', '圓': '圆', '壞': '坏', '塊': '块',
    '堅': '坚', '夠': '够', '夾': '夹', '獎': '奖', '奧': '奥', '奪': '夺', '媽': '妈', '娛': '娱',
    '實': '实', '將': '将', '尋': '寻', '導': '导', '層': '层', '屬': '属', '帶': '带', '師': '师',
    '幫': '帮', '幹': '干', '莊': '庄', '慶': '庆', '應': '应', '廳': '厅', '徹': '彻', '徵': '征',
    '復': '复', '態': '态', '惡': '恶', '憂': '忧', '懸': '悬', '戰': '战', '拋': '抛', '據': '据',
    '擺': '摆', '搖': '摇', '鬥': '斗', '斷': '断', '朧': '胧', '極': '极', '橫': '横', '歡': '欢',
    '殺': '杀', '氣': '气', '溝': '沟', '滅': '灭', '環': '环', '電': '电', '當': '当', '盡': '尽',
    '監': '监', '盤': '盘', '眾': '众', '確': '确', '碼': '码', '種': '种', '穩': '稳', '窮': '穷',
    '競': '竞', '筆': '笔', '築': '筑', '簽': '签', '習': '习', '聞': '闻', '聯': '联', '腳': '脚',
    '節': '节', '虛': '虚', '蟲': '虫', '衝': '冲', '補': '补', '裝': '装', '規': '规', '視': '视',
    '觀': '观', '觸': '触', '計': '计', '訊': '讯', '討': '讨', '訓': '训', '訪': '访', '設': '设',
    '訴': '诉', '評': '评', '詠': '咏', '試': '试', '詳': '详', '認': '认', '誤': '误', '課': '课',
    '調': '调', '談': '谈', '請': '请', '論': '论', '諾': '诺', '謀': '谋', '講': '讲', '證': '证',
    '識': '识', '譜': '谱', '譯': '译', '議': '议', '讚': '赞', '貝': '贝', '負': '负', '財': '财',
    '責': '责', '貨': '货', '貧': '贫', '購': '购', '賞': '赏', '質': '质', '賀': '贺', '買': '买',
    '貼': '贴', '資': '资', '賓': '宾', '輕': '轻', '輪': '轮', '載': '载', '輛': '辆', '輩': '辈',
    '輸': '输', '陳': '陈', '鎮': '镇', '擱': '搁', '淺': '浅', '淵': '渊', '濱': '滨', '灣': '湾', '著': '着', '隻': '只', '約': '约', '楓': '枫', '蕭': '萧', '淒': '凄', '悽': '凄'
  };
  function foldText(s) {
    const raw = String(s == null ? '' : s);
    if (root && typeof root.faFoldTrad === 'function') {
      try {
        const folded = raw.replace(/[\u4e00-\u9fff]/g, ch => root.faFoldTrad(ch) || ch);
        return folded.replace(/[\u4e00-\u9fff]/g, ch => TRAD_FALLBACK[ch] || ch);
      } catch {}
    }
    return raw.replace(/[\u4e00-\u9fff]/g, ch => TRAD_FALLBACK[ch] || ch);
  }
  function normLoose(s) { return foldText(s).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function normKey(s) { return normLoose(s).replace(/[\s\p{P}\p{S}]+/gu, ''); }
  function normAlbumKey(s) { return normKey(String(s || '').replace(/[（(【\[][^)）】\]]*[)）】\]]/g, '')); }
  function foldBrackets(s) { return String(s || '').replace(/[（(【\[][^)）】\]]*[)）】\]]/g, ' '); }

  function detectVersion(title, album) {
    const s = foldText(`${title || ''} ${album || ''}`).toLowerCase();
    const tags = [];
    const has = (re) => re.test(s);
    if (has(/\blive\b|现场|現場|演唱会|演唱會/)) tags.push('live');
    if (has(/\bacoustic\b|不插电|不插電|\bunplugged\b/)) tags.push('acoustic');
    if (has(/\bremix\b|\bmix\b|\bdj\b|混音/)) tags.push('remix');
    if (has(/\bcover\b|翻唱/)) tags.push('cover');
    if (has(/\binstrumental\b|伴奏|\bkaraoke\b|纯音乐|純音樂|off vocal/)) tags.push('instrumental');
    if (has(/\bdemo\b/)) tags.push('demo');
    if (has(/\bedit\b|radio edit/)) tags.push('edit');
    return tags.length ? tags.join('+') : 'studio';
  }

  function baseTitle(title) {
    let s = foldBrackets(title || '');
    s = foldText(s).toLowerCase();
    s = s.replace(/\s*(?:feat\.?|ft\.?)\s+.+$/i, '');
    s = s.replace(/[\s\p{P}\p{S}]+/gu, '');
    return s || normKey(title || '');
  }

  function platformKeyOf(t) {
    if (!t) return '';
    if (t.source === 'local' || !t.source) return t.path || (t.id ? 'local:' + t.id : '');
    if (t.source === 'apple') return 'am:' + (t.amId || t.catalogId || t.title + t.artist);
    return (t.source || 'x') + ':' + (t.sourceId || t.id || '');
  }

  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  function makeMusicId(track) {
    const artist = normKey(track.artist || '');
    const title = baseTitle(track.title || '');
    const version = detectVersion(track.title || '', track.album || '');
    const dur = Number(track.duration);
    const bucket = Number.isFinite(dur) && dur > 0 ? Math.round(dur / 5) : 'na';
    const canonical = `${artist}|${title}|${version}|${bucket}`;
    return 'm_' + fnv1a(canonical) + fnv1a(canonical.split('').reverse().join(''))
  }

  /* ---------------- Music DNA ---------------- */
  const GENRE_MAP = {
    '国语流行': ['mandopop', '国语流行'],
    '国语流行乐': ['mandopop', '国语流行'],
    '华语流行乐': ['mandopop', '国语流行'],
    '华语流行': ['mandopop', '国语流行'],
    '台湾流行乐': ['mandopop', '国语流行'],
    '台湾流行': ['mandopop', '国语流行'],
    'mandopop': ['mandopop', '国语流行'],
    '流行乐': ['mandopop', '国语流行'],
    '国际流行': ['intl_pop', '国际流行'],
    '国际流行乐': ['intl_pop', '国际流行'],
    'pop': ['intl_pop', '国际流行'],
    'r&b/灵魂乐': ['rnb_soul', 'R&B / 灵魂乐'],
    'r&b/soul': ['rnb_soul', 'R&B / 灵魂乐'],
    'r&b': ['rnb_soul', 'R&B / 灵魂乐'],
    'soul': ['rnb_soul', 'R&B / 灵魂乐'],
    '灵魂乐': ['rnb_soul', 'R&B / 灵魂乐'],
    'k-pop': ['kpop', 'K-Pop'],
    'korean pop': ['kpop', 'K-Pop'],
    '韩国流行乐': ['kpop', 'K-Pop'],
    '摇滚': ['rock', '摇滚'],
    'rock': ['rock', '摇滚'],
    'chinese rock': ['rock', '摇滚'],
    '中国音乐': ['chinese', '中国音乐'],
    '原声音乐': ['soundtrack', '原声音乐'],
    '原声带': ['soundtrack', '原声音乐'],
    'soundtrack': ['soundtrack', '原声音乐'],
    '唱作歌手': ['singer_songwriter', '唱作歌手'],
    'singer/songwriter': ['singer_songwriter', '唱作歌手'],
    '中文嘻哈': ['hiphop', '中文嘻哈'],
    'blues': ['blues', 'Blues']
  };

  function feature(value, label, source, confidence) {
    if (value === null || value === undefined || value === '') return { value: null, label: '', source: 'unknown', confidence: 0 };
    return { value, label: label || String(value), source: source || 'derived', confidence: Number(confidence) || 0.5 };
  }
  function unknownFeature() { return { value: null, label: '', source: 'unknown', confidence: 0 }; }

  function canonicalGenre(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return unknownFeature();
    const k = foldText(text).toLowerCase().replace(/\s+/g, ' ').trim();
    const compact = k.replace(/\s+/g, '');
    const hit = GENRE_MAP[k] || GENRE_MAP[compact];
    if (hit) return feature(hit[0], hit[1], 'tag', 0.92);
    return feature('raw:' + normKey(text), text, 'tag', 0.6);
  }

  function decadeOf(year) {
    const y = Number(year);
    if (!Number.isFinite(y) || y < 1900 || y > 2099) return null;
    return `${Math.floor(y / 10) * 10}s`;
  }
  function durationBandOf(sec) {
    const d = Number(sec);
    if (!Number.isFinite(d) || d <= 0) return null;
    if (d < 180) return 'short';
    if (d <= 300) return 'standard';
    return 'long';
  }
  const DURATION_BAND_LABEL = { short: '短曲 (<3m)', standard: '标准 (3–5m)', long: '长曲 (>5m)' };

  function numberTag(track, keys, min, max) {
    for (const k of keys) {
      if (track[k] === null || track[k] === undefined || track[k] === '') continue;
      const v = Number(track[k]);
      if (Number.isFinite(v) && v >= min && v <= max) return v;
    }
    return null;
  }
  function stringTag(track, keys) {
    for (const k of keys) {
      const v = track[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (Array.isArray(v) && v.length) return v.join(' / ');
    }
    return null;
  }

  function buildDna(track, musicId) {
    const genre = canonicalGenre(track.genre || '');
    const year = Number.isFinite(Number(track.year)) && Number(track.year) > 1800 ? Number(track.year) : null;
    const era = decadeOf(year);
    const dur = Number.isFinite(Number(track.duration)) && Number(track.duration) > 0 ? Number(track.duration) : null;
    const band = durationBandOf(dur);
    const bpm = numberTag(track, ['bpm', 'BPM', 'tempo'], 20, 260);
    const energy = numberTag(track, ['energy', 'Energy'], 0, 1);
    const acousticness = numberTag(track, ['acousticness', 'acoustic', 'Acousticness'], 0, 1);
    const mood = stringTag(track, ['mood', 'Mood']);
    const instrumentation = stringTag(track, ['instrumentation', 'Instrumentation']);
    const vocalStyle = stringTag(track, ['vocalStyle', 'vocal_style', 'Vocal Style']);
    const productionStyle = stringTag(track, ['productionStyle', 'production_style', 'Production Style']);
    const features = {
      genre,
      subgenre: unknownFeature(),
      era: era ? feature(era, era, 'year tag', 0.85) : unknownFeature(),
      durationBand: band ? feature(band, DURATION_BAND_LABEL[band], 'duration', 0.95) : unknownFeature(),
      bpm: bpm !== null ? feature(bpm, `${Math.round(bpm)} BPM`, 'tag', 0.8) : unknownFeature(),
      energy: energy !== null ? feature(energy, energy.toFixed(2), 'tag', 0.8) : unknownFeature(),
      mood: mood ? feature(mood, mood, 'tag', 0.75) : unknownFeature(),
      acousticness: acousticness !== null ? feature(acousticness, acousticness.toFixed(2), 'tag', 0.8) : unknownFeature(),
      instrumentation: instrumentation ? feature(instrumentation, instrumentation, 'tag', 0.7) : unknownFeature(),
      vocalStyle: vocalStyle ? feature(vocalStyle, vocalStyle, 'tag', 0.7) : unknownFeature(),
      productionStyle: productionStyle ? feature(productionStyle, productionStyle, 'tag', 0.7) : unknownFeature()
    };
    const known = Object.keys(features).filter(k => features[k].value !== null && features[k].value !== undefined);
    const unknown = Object.keys(features).filter(k => !known.includes(k));
    return {
      musicId,
      title: track.title || '',
      artist: track.artist || '',
      album: track.album || '',
      cover: track.cover || track.artwork || '',
      year,
      durationSec: dur,
      genreRaw: String(track.genre || '').trim(),
      genreLabel: genre.value ? genre.label : '未知流派',
      features,
      coverage: { known, unknown, ratio: round(known.length / Object.keys(features).length, 3) }
    };
  }

  function dnaForGroup(primary, aliases) {
    const dna = buildDna(primary, primary._musicId);
    if (!dna.features.genre.value) {
      for (const t of aliases) {
        const f = canonicalGenre(t.genre || '');
        if (f.value) { dna.features.genre = f; dna.genreRaw = t.genre; dna.genreLabel = f.label; break; }
      }
    }
    if (!dna.year) {
      for (const t of aliases) {
        const y = Number(t.year);
        if (Number.isFinite(y) && y > 1800) {
          dna.year = y;
          dna.features.era = feature(decadeOf(y), decadeOf(y), 'year tag', 0.85);
          break;
        }
      }
    }
    if (!dna.cover) {
      for (const t of aliases) {
        const c = t.cover || t.artwork;
        if (c) { dna.cover = c; break; }
      }
    }
    // 重新计算 coverage 与 unknown（补全后的特征以主记录覆盖）
    const known = Object.keys(dna.features).filter(k => dna.features[k].value !== null && dna.features[k].value !== undefined);
    dna.unknown = Object.keys(dna.features).filter(k => !known.includes(k));
    dna.coverage = { known, unknown: dna.unknown, ratio: round(known.length / Object.keys(dna.features).length, 3) };
    return dna;
  }

  /* ---------------- 统一曲库与 Music ID 映射 ---------------- */
  function buildCatalog(library /*, options */) {
    const tracks = (Array.isArray(library) ? library : []).filter(t => t && t.title && t.source !== 'import');
    const groups = new Map();
    for (const t of tracks) {
      const rawId = makeMusicId(t);
      if (!groups.has(rawId)) groups.set(rawId, []);
      groups.get(rawId).push(t);
    }
    const items = [];
    const itemById = new Map();
    const byTrackKey = new Map();
    const byLocalId = new Map();
    const identityRecords = {};
    let duplicateTracks = 0;
    for (const [musicId, group] of groups) {
      duplicateTracks += Math.max(0, group.length - 1);
      const scored = group.map((t, idx) => ({
        t, idx,
        score: (t.cover || t.artwork ? 4 : 0) + (t.source === 'local' || !t.source ? 2 : 0) + (t.path ? 1 : 0) + (Number(t.rating) || 0) * 0.05
      })).sort((a, b) => b.score - a.score || a.idx - b.idx);
      const primary = { ...scored[0].t };
      primary._musicId = musicId;
      const aliases = group.slice();
      const dna = dnaForGroup(primary, aliases);
      const item = {
        musicId,
        trackKey: platformKeyOf(primary),
        primaryTrack: scored[0].t,
        tracks: group.map(s => s),
        platformKeys: group.map(platformKeyOf),
        dna,
        downloadedAt: Number(group.map(t => Number(t.downloadedAt) || 0).sort((a, b) => b - a)[0]) || 0,
        artistKey: normKey(primary.artist || ''),
        albumKey: normAlbumKey(primary.album || ''),
        version: detectVersion(primary.title || '', primary.album || '')
      };
      items.push(item);
      itemById.set(musicId, item);
      for (const t of group) {
        const pk = platformKeyOf(t);
        if (pk) byTrackKey.set(pk, musicId);
        if (t.id !== undefined && t.id !== null) byLocalId.set(String(t.id), musicId);
      }
      const localKeys = [];
      for (const t of group) {
        if ((t.source || 'local') === 'local') {
          localKeys.push(platformKeyOf(t) || String(t.id || ''));
        }
      }
      identityRecords[musicId] = {
        musicId,
        canonical: {
          title: primary.title || '',
          artist: primary.artist || '',
          album: primary.album || '',
          version: item.version,
          durationSec: Number(primary.duration) || null
        },
        platforms: { local: uniq(localKeys), apple: [], online: [] },
        aliases: uniq(group.map(platformKeyOf).filter(Boolean))
      };
    }
    items.sort((a, b) => (a.dna.title || '').localeCompare(b.dna.title || '', 'zh-Hans-CN'));
    const featureCoverage = {};
    for (const key of ['genre', 'era', 'durationBand', 'bpm', 'energy', 'mood', 'acousticness', 'instrumentation', 'vocalStyle', 'productionStyle']) {
      featureCoverage[key] = items.filter(i => i.dna.features[key] && i.dna.features[key].value !== null).length;
    }
    const now = Date.now();
    const catalog = {
      version: 1,
      generatedAt: now,
      items,
      itemById,
      byTrackKey,
      byLocalId,
      stats: {
        sourceTracks: tracks.length,
        uniqueRecordings: items.length,
        duplicateTracks,
        featureCoverage
      },
      identity: { version: 1, updatedAt: now, records: identityRecords }
    };
    return catalog;
  }

  /* 同一录音（跨下载/未下载）判定用：艺人 + 基础歌名 + 版本，不含时长桶 */
  function recordingKeyOfTrack(track) {
    if (!track) return '';
    const artist = track.artist || track.artistName || '';
    const title = track.title || track.trackName || '';
    const album = track.album || track.collectionName || '';
    return normKey(artist) + '|' + baseTitle(title) + '|' + detectVersion(title, album);
  }

  /* 未下载的在线曲目 → 与本地曲目同构的 item（只来自 Apple/iTunes 真实元数据） */
  function buildOnlineItem(track) {
    if (!track || !track.title || !track.artist) return null;
    const raw = { ...track };
    raw.title = foldText(raw.title || '').replace(/\s*[\(\[（【]\s*(?:bonus track|album version|single version|explicit|clean|deluxe(?: edition)?)\s*[\)\]）】]\s*$/i, '').trim() || raw.title;
    raw.artist = foldText(raw.artist || '').trim();
    raw.album = foldText(raw.album || '').trim();
    raw.genre = foldText(raw.genre || '').trim();
    raw.source = raw.source || 'apple';
    raw.catalogId = String(raw.catalogId || raw.amId || raw.trackId || '');
    raw.amId = String(raw.amId || raw.catalogId || '');
    if (!raw.catalogId || !raw.previewUrl) return null;
    const musicId = makeMusicId(raw);
    const dna = buildDna(raw, musicId);
    const trackKey = platformKeyOf(raw);
    const title = dna.title || raw.title;
    const artist = dna.artist || raw.artist;
    const album = dna.album || raw.album || '';
    const cover = dna.cover || raw.cover || raw.artwork || '';
    const primaryTrack = {
      source: 'apple',
      amId: raw.amId,
      catalogId: raw.catalogId,
      title, artist, album,
      duration: dna.durationSec || Number(raw.duration) || 0,
      year: dna.year || null,
      cover, artwork: cover,
      previewUrl: raw.previewUrl,
      storefront: raw.storefront || 'tw',
      url: raw.url || '',
      online: true,
      quietPreview: true
    };
    return {
      musicId,
      trackKey,
      primaryTrack,
      tracks: [],
      platformKeys: [trackKey],
      dna,
      downloadedAt: 0,
      artistKey: normKey(artist || ''),
      albumKey: normAlbumKey(album || ''),
      version: detectVersion(title, album),
      recordingKey: recordingKeyOfTrack({ artist, title, album }),
      online: true,
      catalogId: raw.catalogId,
      previewUrl: raw.previewUrl
    };
  }

  function catalogToDnaDoc(catalog) {
    return {
      version: 1,
      updatedAt: Date.now(),
      model: {
        features: ['genre', 'subgenre', 'era', 'durationBand', 'bpm', 'energy', 'mood', 'acousticness', 'instrumentation', 'vocalStyle', 'productionStyle'],
        note: '缺失特征统一为 unknown；不生成、不猜测。'
      },
      stats: catalog.stats,
      items: catalog.items.map(i => i.dna)
    };
  }
  function catalogToIdentityDoc(catalog, prev) {
    const records = { ...(prev && prev.records ? prev.records : {}), ...catalog.identity.records };
    return { version: 1, updatedAt: Date.now(), records };
  }

  /* ---------------- 旧统计一次性种子 ---------------- */
  function createLegacySeedEvents({ stats, favs, library, albumCollection }, catalog) {
    const cat = catalog || buildCatalog(library || []);
    const ts = (stats && stats.last && Number(stats.last.at)) || Date.now();
    const events = [];
    const add = (ev) => {
      if (ev && (ev.musicId || ev.type === 'collect_album' || ev.type === 'uncollect_album')) events.push({ ...ev, ts, seed: true });
    };
    const resolveTrack = (rec) => {
      if (!rec) return null;
      if (rec.id != null) {
        const byId = cat.byLocalId.get(String(rec.id));
        if (byId) return byId;
        const byKey = cat.byTrackKey.get(String(rec.id));
        if (byKey) return byKey;
      }
      if (rec.path) {
        const byKey = cat.byTrackKey.get(String(rec.path));
        if (byKey) return byKey;
      }
      if (rec.title && rec.artist) {
        const tKey = normKey(rec.artist), tiKey = normKey(rec.title);
        for (const item of cat.items) {
          if (normKey(item.dna.artist) === tKey && normKey(item.dna.title) === tiKey) return item.musicId;
        }
      }
      return null;
    };
    const trackRecs = (stats && stats.tracks && typeof stats.tracks === 'object') ? Object.values(stats.tracks) : [];
    for (const rec of trackRecs) {
      const musicId = resolveTrack(rec);
      if (!musicId) continue;
      const plays = Math.max(0, Number(rec.plays) || 0);
      const seconds = Math.max(0, Number(rec.seconds) || 0);
      if (plays <= 0 && seconds <= 0) continue;
      const item = cat.itemById.get(musicId);
      add({
        type: 'play', musicId,
        value: Math.max(1, plays),
        durationSec: item && item.dna.durationSec ? item.dna.durationSec : null,
        meta: { source: 'legacy_stats', seconds, plays }
      });
    }
    const favList = Array.isArray(favs) ? favs : [];
    for (const f of favList) {
      const key = typeof f === 'string' ? f : (f && (f.path || f.key || f.id));
      if (!key) continue;
      const musicId = resolveTrack({ id: key, path: key }) || resolveTrack(f);
      if (musicId) add({ type: 'favorite', musicId, value: 1, meta: { source: 'legacy_favs' } });
    }
    for (const t of (Array.isArray(library) ? library : [])) {
      const rating = Number(t.rating) || 0;
      if (rating <= 0) continue;
      const musicId = resolveTrack({ id: t.id, path: t.path, title: t.title, artist: t.artist });
      if (musicId) add({ type: 'rating', musicId, value: rating, meta: { source: 'legacy_rating' } });
    }
    const albums = new Map();
    for (const item of cat.items) {
      const k = item.albumKey;
      if (!k) continue;
      if (!albums.has(k)) albums.set(k, []);
      albums.get(k).push(item.musicId);
    }
    const collected = Array.isArray(albumCollection) ? albumCollection : [];
    for (const e of collected) {
      const key = typeof e === 'string' ? e : (e && (e.key || e.name));
      if (!key) continue;
      const ids = albums.get(normAlbumKey(key));
      if (!ids || !ids.length) continue;
      add({ type: 'collect_album', value: 1, meta: { source: 'legacy_collection', albumKey: key, musicIds: ids.slice(0, 12) } });
    }
    return events;
  }

  /* ---------------- Taste Profile：行为事件重放 ---------------- */
  function eventKind(type) {
    switch (type) {
      case 'play': case 'play_start': case 'rec_play': return 'play';
      case 'complete': case 'rec_complete': return 'complete';
      case 'repeat': return 'repeat';
      case 'search': return 'search';
      case 'favorite': case 'rec_fav': return 'favorite';
      case 'unfavorite': return 'unfavorite';
      case 'rating': return 'rating';
      case 'collect_album': return 'collectAlbum';
      case 'uncollect_album': return 'uncollectAlbum';
      case 'skip': case 'rec_skip': return 'skip';
      case 'dismiss': case 'rec_dismiss': return 'dismiss';
      default: return null;
    }
  }

  function searchMatches(query, catalog) {
    const raw = normLoose(query || '');
    if (!raw) return [];
    const tokens = raw.split(/\s+/).filter(Boolean);
    const scored = [];
    for (const item of catalog.items) {
      const d = item.dna;
      const hay = normLoose(`${d.title} ${d.artist} ${d.album} ${d.genreLabel}`);
      if (!tokens.every(tok => hay.includes(tok))) continue;
      const titleKey = normKey(d.title), artistKey = normKey(d.artist), qKey = normKey(raw);
      let s = 1;
      if (titleKey === qKey || artistKey === qKey) s += 3;
      else if (titleKey.includes(qKey) || artistKey.includes(qKey)) s += 1.5;
      scored.push({ item, s });
    }
    scored.sort((a, b) => b.s - a.s || a.item.musicId.localeCompare(b.item.musicId));
    const seen = new Set();
    const out = [];
    for (const row of scored) {
      const id = row.item.musicId;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(row.item);
      if (out.length >= 5) break;
    }
    return out;
  }

  function resolveAlbumTargets(ev, catalog) {
    const meta = ev.meta || {};
    const ids = [];
    if (Array.isArray(meta.musicIds)) {
      for (const id of meta.musicIds) if (catalog.itemById.has(id)) ids.push(id);
    }
    if (!ids.length && ev.musicId && catalog.itemById.has(ev.musicId)) ids.push(ev.musicId);
    if (!ids.length) {
      const key = meta.albumKey ? normAlbumKey(meta.albumKey) : '';
      const albumName = meta.album || ev.album || '';
      const target = key || normAlbumKey(albumName);
      if (target) {
        for (const item of catalog.items) {
          if (item.albumKey === target) ids.push(item.musicId);
        }
      }
    }
    return uniq(ids).slice(0, 30);
  }

  function replayProfile({ events, catalog, config, now, onlineItems }) {
    const cfg = resolveConfig(config);
    const at = Number(now) || Date.now();
    const bw = cfg.behavior;
    const extraById = new Map();
    const extraByTrackKey = new Map();
    for (const it of (Array.isArray(onlineItems) ? onlineItems : [])) {
      if (!it || !it.musicId || !it.online) continue;
      extraById.set(it.musicId, it);
      if (it.trackKey) extraByTrackKey.set(it.trackKey, it.musicId);
    }
    const lookupItem = (id) => (catalog.itemById.get(id) || extraById.get(id) || null);
    const lookupMusicIdByKey = (key) => {
      if (!key) return null;
      if (catalog.byTrackKey.has(key)) return catalog.byTrackKey.get(key);
      return extraByTrackKey.get(key) || null;
    };
    const acc = {
      featureWeights: { genre: {}, era: {}, durationBand: {}, artist: {} },
      artistNames: {},
      known: new Set(), favorites: new Set(), dismissed: new Set(), ratings: {},
      playCounts: {}, lastPlayedAt: {},
      counts: { events: 0, play: 0, complete: 0, repeat: 0, search: 0, favorite: 0, unfavorite: 0, rating: 0, skip: 0, dismiss: 0, collectAlbum: 0, uncollectAlbum: 0, seedEvents: 0 },
      searchQueries: [],
      legacySeeded: false
    };
    const list = (Array.isArray(events) ? events.slice() : []).sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
    const addFeature = (bucket, key, val) => { if (!key) return; acc.featureWeights[bucket][key] = (acc.featureWeights[bucket][key] || 0) + val; };

    for (const ev of list) {
      if (!ev || typeof ev !== 'object') continue;
      const kind = eventKind(ev.type);
      if (ev.seed) acc.legacySeeded = true;
      if (!kind) continue; // progress / impression 等不改变画像
      const quality = ev.seed ? cfg.decay.legacySeedWeight : Math.pow(0.5, Math.max(0, (at - (Number(ev.ts) || at)) / DAY_MS) / Math.max(1, cfg.decay.halfLifeDays));
      let targets = [];
      let query = '';
      if (kind === 'search') {
        query = String(ev.query || (ev.meta && ev.meta.query) || '').trim();
        targets = searchMatches(query, catalog);
        if (query) {
          acc.searchQueries = uniq([query, ...acc.searchQueries]).slice(0, 20);
        }
      } else if (kind === 'collectAlbum' || kind === 'uncollectAlbum') {
        targets = resolveAlbumTargets(ev, catalog).map(id => catalog.itemById.get(id)).filter(Boolean);
      } else if (ev.musicId && lookupItem(ev.musicId)) {
        targets = [lookupItem(ev.musicId)];
      } else if (ev.trackKey && lookupMusicIdByKey(ev.trackKey)) {
        const item = lookupItem(lookupMusicIdByKey(ev.trackKey));
        if (item) targets = [item];
      }
      if (!targets.length) {
        if (kind === 'search' && query) acc.counts.search += 1;
        continue;
      }
      let weight = 0;
      if (kind === 'play') {
        const plays = ev.seed ? Math.max(1, Number(ev.value) || 1) : 1;
        weight = bw.play * plays;
        if (ev.seed) {
          const item = targets[0];
          const secs = Number(ev.meta && ev.meta.seconds) || 0;
          const dur = Number(item && item.dna.durationSec) || Number(ev.durationSec) || 0;
          if (dur > 0 && secs > 0) {
            const avgRatio = clamp(secs / plays / dur, 0, 1);
            weight += bw.complete * plays * avgRatio;
          }
        }
      } else if (kind === 'complete') weight = bw.complete;
      else if (kind === 'repeat') weight = bw.repeat;
      else if (kind === 'search') weight = bw.search;
      else if (kind === 'favorite') weight = bw.favorite;
      else if (kind === 'unfavorite') weight = bw.unfavorite;
      else if (kind === 'rating') {
        const stars = Number(ev.value);
        const factor = Number.isFinite(stars) && stars > 0 ? clamp((stars - 3) / 2, -1, 1) : 0;
        weight = bw.rating * factor;
      } else if (kind === 'collectAlbum') weight = bw.collectAlbum;
      else if (kind === 'uncollectAlbum') weight = bw.uncollectAlbum;
      else if (kind === 'skip') weight = bw.skip;
      else if (kind === 'dismiss') weight = bw.dismiss;

      const share = (kind === 'search' || kind === 'collectAlbum' || kind === 'uncollectAlbum') ? weight / targets.length : weight;
      const signed = share * quality;
      acc.counts[kind] = (acc.counts[kind] || 0) + 1;
      acc.counts.events += 1;
      if (ev.seed) acc.counts.seedEvents += 1;

      for (const item of targets) {
        const id = item.musicId;
        if (kind === 'favorite') { acc.favorites.add(id); acc.dismissed.delete(id); }
        else if (kind === 'unfavorite') acc.favorites.delete(id);
        else if (kind === 'dismiss') acc.dismissed.add(id);
        else if (kind === 'rating') {
          const stars = Number(ev.value);
          if (Number.isFinite(stars) && stars > 0) acc.ratings[id] = stars;
          else delete acc.ratings[id];
        }
        if (['play', 'complete', 'repeat', 'favorite', 'unfavorite', 'rating', 'skip', 'dismiss'].includes(kind)) {
          acc.known.add(id);
        }
        if (kind === 'play') {
          const n = ev.seed ? Math.max(1, Number(ev.value) || 1) : 1;
          acc.playCounts[id] = (acc.playCounts[id] || 0) + n;
          acc.lastPlayedAt[id] = Math.max(acc.lastPlayedAt[id] || 0, Number(ev.ts) || 0);
        }
        const d = item.dna;
        const artistKey = normKey(d.artist || '');
        if (artistKey) {
          acc.artistNames[artistKey] = d.artist || acc.artistNames[artistKey] || '';
          addFeature('artist', artistKey, signed);
        }
        const f = d.features || {};
        if (f.genre && f.genre.value) addFeature('genre', f.genre.value, signed);
        if (f.era && f.era.value) addFeature('era', f.era.value, signed);
        if (f.durationBand && f.durationBand.value) addFeature('durationBand', f.durationBand.value, signed);
      }
    }

    const distribution = (bucket, labeler) => {
      const entries = Object.entries(acc.featureWeights[bucket])
        .map(([value, raw]) => ({ value, weight: Math.max(0, raw) }))
        .filter(e => e.weight > 1e-9)
        .sort((a, b) => b.weight - a.weight || a.value.localeCompare(b.value));
      const sum = entries.reduce((s, e) => s + e.weight, 0);
      const map = {};
      const list = entries.map(e => {
        const share = sum > 0 ? e.weight / sum : 0;
        map[e.value] = round(share, 4);
        return { value: e.value, label: labeler(e.value), weight: round(e.weight, 3), share: round(share, 4) };
      });
      return { list, map, sum };
    };
    const genres = distribution('genre', v => {
      for (const item of catalog.items) {
        const g = item.dna.features.genre;
        if (g && g.value === v) return g.label;
      }
      for (const item of extraById.values()) {
        const g = item.dna && item.dna.features && item.dna.features.genre;
        if (g && g.value === v) return g.label;
      }
      return String(v).replace(/^raw:/, '');
    });
    const eras = distribution('era', v => v);
    const bands = distribution('durationBand', v => DURATION_BAND_LABEL[v] || v);
    const artistDist = distribution('artist', v => acc.artistNames[v] || v);
    const maxArtistShare = artistDist.list.length ? artistDist.list[0].share : 0;
    const artistRank = {};
    artistDist.list.forEach((e, i) => { artistRank[e.value] = i; });
    const positiveWeight = Math.max(genres.sum, eras.sum, bands.sum, artistDist.sum);
    const profile = {
      version: 1,
      updatedAt: at,
      legacySeeded: acc.legacySeeded,
      coldStart: positiveWeight <= 1e-6 && acc.favorites.size === 0,
      totals: {
        ...acc.counts,
        knownTracks: acc.known.size,
        favorites: acc.favorites.size,
        positiveWeight: round(positiveWeight, 3)
      },
      known: [...acc.known],
      favorites: [...acc.favorites],
      dismissed: [...acc.dismissed],
      ratings: { ...acc.ratings },
      playCounts: { ...acc.playCounts },
      lastPlayedAt: { ...acc.lastPlayedAt },
      searchQueries: acc.searchQueries.slice(0, 12),
      preferences: {
        genre: genres.list,
        era: eras.list,
        durationBand: bands.list,
        artist: artistDist.list
      },
      dist: {
        genre: genres.map,
        era: eras.map,
        durationBand: bands.map,
        artist: artistDist.map
      },
      maxArtistShare: round(maxArtistShare, 4),
      artistRank,
      dominant: {
        genre: genres.list[0] || null,
        era: eras.list[0] || null,
        durationBand: bands.list[0] || null,
        artist: artistDist.list[0] || null
      }
    };
    return profile;
  }

  /* ---------------- 基础内容推荐 ---------------- */
  function dnaSimilarity(a, b) {
    let sum = 0, den = 0;
    const add = (x, y, w) => {
      if (!x || !y) return;
      den += w;
      if (x === y) sum += w;
    };
    const fa = a.features || {}, fb = b.features || {};
    add(fa.genre.value, fb.genre.value, 0.55);
    add(fa.era.value, fb.era.value, 0.20);
    add(fa.durationBand.value, fb.durationBand.value, 0.10);
    add(normKey(a.artist), normKey(b.artist), 0.15);
    return den > 0 ? sum / den : 0.3;
  }

  function topReferenceIds(profile, catalog) {
    const rows = [];
    for (const item of catalog.items) {
      const id = item.musicId;
      const plays = Number(profile.playCounts && profile.playCounts[id]) || 0;
      if (!plays && !(profile.favorites || []).includes(id)) continue;
      const fav = (profile.favorites || []).includes(id) ? 1 : 0;
      const rating = Number(profile.ratings && profile.ratings[id]) || 0;
      const score = Math.log1p(plays) * (profile.playCounts && profile.playCounts[id] ? 1 : 0) + fav * 1.2 + Math.max(0, rating - 3) * 0.5;
      rows.push({ id, score });
    }
    rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return rows.slice(0, 3).map(r => r.id).filter(id => catalog.itemById.has(id));
  }

  function contentScoreFor(item, refs) {
    if (!refs.length) return 0.35;
    const sims = refs.map(r => dnaSimilarity(item.dna, r.dna));
    return sims.reduce((a, b) => a + b, 0) / sims.length;
  }

  function recencyCooldownSet(recState, now, cooldownDays) {
    const set = new Set();
    const cutoff = now - Math.max(0, cooldownDays) * DAY_MS;
    const batches = [];
    if (recState && recState.latest) batches.push(recState.latest);
    if (recState && Array.isArray(recState.history)) for (const b of recState.history) batches.push(b);
    for (const b of batches) {
      if (!b || Number(b.generatedAt) < cutoff) continue;
      for (const it of (b.items || [])) if (it && it.musicId) set.add(it.musicId);
    }
    return set;
  }

  function buildReasons(c, profile, opts) {
    const parts = [];
    const d = c.item.dna;
    const topGenre = profile.dominant && profile.dominant.genre;
    const genreShare = d.features.genre && d.features.genre.value ? (profile.dist.genre[d.features.genre.value] || 0) : 0;
    if (c.isFallback) {
      parts.push('久未重听');
      if (c.artistAffinity > 0 && profile.artistRank[opts.artistKey] === 0) parts.push(`常听 ${d.artist}`);
      else if (topGenre && d.features.genre.value === topGenre.value) parts.push(`常听${topGenre.label}`);
    } else {
      if (c.isExploration) {
        if (c.artistAffinity <= 0 && d.artist) parts.push(`新艺人 ${d.artist}`);
        else if (d.features.genre.value && topGenre && d.features.genre.value !== topGenre.value) parts.push(`跨出常听风格 · ${d.genreLabel}`);
        else parts.push('探索未听');
      }
      if (!c.isExploration && d.features.genre.value && topGenre && d.features.genre.value === topGenre.value && genreShare >= 0.18) {
        parts.push(`常听${topGenre.label}`);
      } else if (!c.isExploration && d.features.genre.value && genreShare > 0.05 && parts.length < 2) {
        parts.push(`偏好的${d.genreLabel}`);
      }
      if (!c.isExploration && c.parts.artist >= 0.55 && opts.artistKey && parts.length < 2 && profile.artistRank[opts.artistKey] <= 1) {
        parts.push(`常听 ${d.artist}`);
      } else if (!c.isExploration && c.parts.artist >= 0.35 && opts.artistKey && parts.length < 2 && profile.artistRank[opts.artistKey] <= 2) {
        parts.push(`常听 ${d.artist}`);
      }
      if (!c.isExploration && c.parts.content >= 0.72 && parts.length < 2) parts.push('与常听歌曲相近');
      if (c.isNewDownload && !c.isOnline) parts.push('新入库');
      parts.push(c.isOnline ? 'Apple Music 试听' : '尚未播放');
    }
    return uniq(parts).slice(0, 4).join(' · ');
  }

  function generateRecommendations({ catalog, profile, config, recommendations, now, onlineItems, onlineMeta }) {
    const cfg = resolveConfig(config);
    const at = Number(now) || Date.now();
    const rc = cfg.recommender;
    const oc = rc.online || {};
    const onlineEnabled = oc.enabled !== false;
    const recState = normalizeRecommendations(recommendations);
    const size = Math.max(1, Math.min(60, Math.round(Number(rc.playlistSize) || 16)));
    const weights = rc.weights || {};
    const wProfile = Math.max(0, Number(weights.profile) || 0);
    const wContent = Math.max(0, Number(weights.content) || 0);
    const wArtist = Math.max(0, Number(weights.artist) || 0);
    const wFresh = Math.max(0, Number(weights.freshness) || 0);
    const wExplore = Math.max(0, Number(weights.exploration) || 0);
    const known = new Set(profile.known || []);
    const favorites = new Set(profile.favorites || []);
    const dismissed = new Set(profile.dismissed || []);
    const recentRec = recencyCooldownSet(recState, at, Number(rc.recencyCooldownDays) || 14);
    const refs = topReferenceIds(profile, catalog).map(id => catalog.itemById.get(id)).filter(Boolean);
    const isCold = !!profile.coldStart;
    const topGenre = !isCold && profile.dominant && profile.dominant.genre ? profile.dominant.genre.value : null;
    const topEra = !isCold && profile.dominant && profile.dominant.era ? profile.dominant.era.value : null;
    const maxArtistShare = Number(profile.maxArtistShare) || 0;
    const fallbackCutoff = at - Math.max(1, Number(rc.fallbackRecentDays) || 30) * DAY_MS;

    const scoreItem = (item, mode) => {
      const d = item.dna;
      const f = d.features || {};
      const artistKey = item.artistKey || normKey(d.artist || '');
      const genreVal = f.genre && f.genre.value ? f.genre.value : null;
      const eraVal = f.era && f.era.value ? f.era.value : null;
      const bandVal = f.durationBand && f.durationBand.value ? f.durationBand.value : null;

      let pSum = 0;
      if (!isCold) {
        if (genreVal) pSum += 0.55 * (profile.dist.genre[genreVal] || 0);
        if (eraVal) pSum += 0.25 * (profile.dist.era[eraVal] || 0);
        if (bandVal) pSum += 0.10 * (profile.dist.durationBand[bandVal] || 0);
      }
      // 固定分母：缺失流派/年代时不能靠仅剩的时长特征拿到高匹配分
      const profileScore = isCold ? 0.25 : clamp(pSum / 0.90, 0, 1);

      const content = clamp(contentScoreFor(item, refs), 0, 1);
      const artistShare = profile.dist.artist[artistKey] || 0;
      const artistAffinity = (!isCold && maxArtistShare > 0) ? clamp(artistShare / maxArtistShare, 0, 1) : 0;
      const artistScore = isCold ? 0 : artistAffinity;

      const dlAt = Number(item.downloadedAt) || 0;
      const dlAge = dlAt > 0 ? Math.max(0, (at - dlAt) / DAY_MS) : 60;
      const freshDownload = clamp(1 - dlAge / 180, 0, 1);
      const unplayed = !known.has(item.musicId) && !favorites.has(item.musicId);
      const freshness = mode === 'fallback'
        ? clamp(0.15 * freshDownload, 0, 1)
        : (unplayed ? 0.65 + 0.35 * freshDownload : 0.15 * freshDownload);

      let exploration;
      if (isCold) exploration = 0.5;
      else {
        const diffGenre = genreVal && topGenre && genreVal !== topGenre;
        const rareGenre = genreVal ? (profile.dist.genre[genreVal] || 0) < 0.15 : false;
        exploration = clamp((1 - profileScore) * 0.75 + (artistAffinity <= 0 ? 0.15 : 0) + (diffGenre && rareGenre ? 0.10 : 0), 0, 1);
      }
      const raw = wProfile * profileScore + wContent * content + wArtist * artistScore + wFresh * freshness + wExplore * exploration;
      const total = clamp(raw / Math.max(1e-9, wProfile + wContent + wArtist + wFresh + wExplore), 0, 1);

      const isExploration = !isCold && mode !== 'fallback' && !!topGenre && !!genreVal && genreVal !== topGenre && (profile.dist.genre[genreVal] || 0) < 0.15;
      const isNewDownload = dlAt > 0 && (at - dlAt) <= 30 * DAY_MS;
      return {
        item, musicId: item.musicId, artistKey,
        score: round(total, 4),
        parts: {
          profile: round(profileScore, 4),
          content: round(content, 4),
          artist: round(artistScore, 4),
          freshness: round(freshness, 4),
          exploration: round(exploration, 4)
        },
        profileScore, content, artistScore, artistAffinity, freshness, exploration,
        isExploration, isFallback: mode === 'fallback', isNewDownload,
        unseenArtist: artistAffinity <= 0
      };
    };

    const pool = catalog.items.filter(it => !dismissed.has(it.musicId));
    const unplayed = pool.filter(it => !known.has(it.musicId) && !favorites.has(it.musicId));
    const freshPool = unplayed.filter(it => !recentRec.has(it.musicId));
    const cooldownPool = unplayed.filter(it => recentRec.has(it.musicId));
    const fallbackPool = pool.filter(it => (known.has(it.musicId) || favorites.has(it.musicId)) && !recentRec.has(it.musicId) &&
      (!profile.lastPlayedAt || !profile.lastPlayedAt[it.musicId] || profile.lastPlayedAt[it.musicId] <= fallbackCutoff));

    // 未下载候选：只接受真实在线曲目，排除已下载录音（同一艺人+基础歌名+版本）、已听/已跳过/最近推荐过的项
    const localRecKeys = new Set();
    for (const it of catalog.items) {
      localRecKeys.add((it.artistKey || normKey(it.dna.artist || '')) + '|' + baseTitle(it.dna.title || '') + '|' + (it.version || 'studio'));
    }
    const onlinePool = [];
    const onlineRecKeys = new Set();
    for (const it of (Array.isArray(onlineItems) ? onlineItems : [])) {
      if (!it || !it.online || !it.musicId) continue;
      if ((it.version || 'studio') !== 'studio') continue;
      // 未下载候选必须有真实流派且与画像中的流派偏好相接（不拿无关/未知流派碰运气）
      const og = it.dna && it.dna.features && it.dna.features.genre ? it.dna.features.genre.value : null;
      if (!og || !(profile.dist && profile.dist.genre && (profile.dist.genre[og] || 0) >= 0.02)) continue;
      if (dismissed.has(it.musicId) || known.has(it.musicId) || favorites.has(it.musicId) || recentRec.has(it.musicId)) continue;
      const rk = it.recordingKey || recordingKeyOfTrack({ artist: it.dna && it.dna.artist, title: it.dna && it.dna.title, album: it.dna && it.dna.album });
      if (!rk || localRecKeys.has(rk) || onlineRecKeys.has(rk)) continue;
      onlineRecKeys.add(rk);
      onlinePool.push(it);
    }
    const onlineCandidates = onlineEnabled ? onlinePool.map(it => {
      const c = scoreItem(it, 'fresh');
      c.isOnline = true;
      return c;
    }) : [];

    let candidates = freshPool.map(it => scoreItem(it, 'fresh'));
    let usedFallback = false;
    // 新歌不足时，允许最近推荐过但仍未听的歌以轻微惩罚补位
    if (candidates.length < size) {
      const existing = new Set(candidates.map(c => c.musicId));
      for (const it of cooldownPool) {
        if (existing.has(it.musicId)) continue;
        const c = scoreItem(it, 'fresh');
        c.score = round(clamp(c.score - 0.25, 0, 1), 4);
        c.recentlyRecommended = true;
        candidates.push(c);
      }
    }
    // 仍不足（用户几乎听完整个曲库）时，才回落到“久未重听”
    if (candidates.length < size && fallbackPool.length) {
      const existing = new Set(candidates.map(c => c.musicId));
      const fb = fallbackPool.map(it => scoreItem(it, 'fallback')).filter(c => !existing.has(c.musicId));
      fb.sort((a, b) => {
        const la = Number(profile.lastPlayedAt && profile.lastPlayedAt[a.musicId]) || 0;
        const lb = Number(profile.lastPlayedAt && profile.lastPlayedAt[b.musicId]) || 0;
        return la - lb || b.score - a.score;
      });
      candidates = candidates.concat(fb.slice(0, Math.max(0, size - candidates.length)));
      usedFallback = fb.length > 0;
    }

    candidates.sort((a, b) => b.score - a.score || b.parts.freshness - a.parts.freshness || a.musicId.localeCompare(b.musicId));
    onlineCandidates.sort((a, b) => b.score - a.score || b.parts.freshness - a.parts.freshness || a.musicId.localeCompare(b.musicId));

    const maxPerArtist = Math.max(1, Number(rc.maxPerArtist) || 2);
    const maxPerAlbum = Math.max(1, Number(rc.maxPerAlbum) || 2);
    const picked = [];
    const pickedIds = new Set();
    const artistCount = new Map();
    const albumCount = new Map();
    const akOf = c => c.artistKey || c.item.artistKey || ('id:' + c.musicId);
    const alOf = c => c.item.albumKey || ('id:' + c.musicId);
    const canAdd = (c) => {
      if (pickedIds.has(c.musicId)) return false;
      if ((artistCount.get(akOf(c)) || 0) >= maxPerArtist) return false;
      if ((albumCount.get(alOf(c)) || 0) >= maxPerAlbum) return false;
      return true;
    };
    const add = (c) => {
      picked.push(c); pickedIds.add(c.musicId);
      artistCount.set(akOf(c), (artistCount.get(akOf(c)) || 0) + 1);
      albumCount.set(alOf(c), (albumCount.get(alOf(c)) || 0) + 1);
    };
    const remove = (c) => {
      const i = picked.indexOf(c);
      if (i >= 0) picked.splice(i, 1);
      pickedIds.delete(c.musicId);
      artistCount.set(akOf(c), Math.max(0, (artistCount.get(akOf(c)) || 1) - 1));
      albumCount.set(alOf(c), Math.max(0, (albumCount.get(alOf(c)) || 1) - 1));
    };
    const pickMore = (list, limit) => {
      let added = 0;
      for (const c of list) {
        if (added >= limit) break;
        if (!canAdd(c)) continue;
        add(c);
        added += 1;
      }
      return added;
    };

    // 未下载发现优先占配额，剩余位置由本地曲库拾遗补足；在线候选不足时本地自动多补
    // 艺人/专辑上限在两侧合并后的整张列表上统一生效
    const onlineRatio = Number.isFinite(Number(rc.onlineRatio)) ? clamp(Number(rc.onlineRatio), 0, 1) : 0.75;
    const onlineTarget = onlineEnabled ? Math.round(size * onlineRatio) : 0;
    pickMore(onlineCandidates, onlineTarget);
    pickMore(candidates, Math.max(0, size - picked.length));

    // 探索配额：避免推荐列表被单一常听流派完全占满（在线与本地候选共同参与）
    const ratio = clamp(Number(rc.explorationRatio) || 0, 0, 1);
    const exploreNeeded = isCold ? 0 : Math.min(picked.length, Math.ceil(size * ratio));
    let exploreCount = picked.filter(c => c.isExploration).length;
    if (exploreCount < exploreNeeded) {
      const swapExplore = (list, sameGroupOnly) => {
        for (const c of list) {
          if (exploreCount >= exploreNeeded) break;
          if (pickedIds.has(c.musicId)) continue;
          // 从列表中分数最低的非探索条目里腾位置；先在本组内替换，尽量保住未下载/本地配额
          let victim = null;
          for (let i = picked.length - 1; i >= 0; i--) {
            const p = picked[i];
            if (p.isExploration) continue;
            if (sameGroupOnly !== null && !!p.isOnline !== sameGroupOnly) continue;
            victim = p;
            break;
          }
          if (!victim) continue;
          remove(victim);
          if (canAdd(c)) { add(c); exploreCount += 1; }
          else { if (canAdd(victim)) add(victim); }
        }
      };
      const byScore = (a, b) => b.score - a.score || a.musicId.localeCompare(b.musicId);
      swapExplore(onlineCandidates.filter(c => c.isExploration).sort(byScore), true);
      swapExplore(candidates.filter(c => c.isExploration).sort(byScore), false);
      if (exploreCount < exploreNeeded) {
        swapExplore(onlineCandidates.concat(candidates).filter(c => c.isExploration).sort(byScore), null);
      }
    }

    picked.sort((a, b) => b.score - a.score || a.musicId.localeCompare(b.musicId));

    const batchId = 'rec_' + at.toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const items = picked.map((c, idx) => {
      const d = c.item.dna;
      return {
        recItemId: `${batchId}:${c.musicId}`,
        musicId: c.musicId,
        trackKey: c.item.trackKey,
        rank: idx + 1,
        title: d.title,
        artist: d.artist,
        album: d.album,
        cover: d.cover,
        duration: d.durationSec,
        year: d.year,
        genreLabel: d.genreLabel,
        version: c.item.version,
        score: c.score,
        parts: c.parts,
        reason: buildReasons(c, profile, { artistKey: c.artistKey }),
        isExploration: c.isExploration,
        isFallback: c.isFallback,
        recentlyRecommended: !!c.recentlyRecommended,
        online: !!c.isOnline,
        source: c.isOnline ? 'apple' : 'local',
        ...(c.isOnline ? {
          catalogId: String(c.item.catalogId || (c.item.primaryTrack && c.item.primaryTrack.catalogId) || ''),
          amId: String(c.item.catalogId || (c.item.primaryTrack && c.item.primaryTrack.amId) || ''),
          previewUrl: c.item.previewUrl || (c.item.primaryTrack && c.item.primaryTrack.previewUrl) || '',
          storefront: (c.item.primaryTrack && c.item.primaryTrack.storefront) || 'tw',
          appleUrl: (c.item.primaryTrack && c.item.primaryTrack.url) || '',
          recordingKey: c.item.recordingKey || ''
        } : {}),
        recommendedAt: at
      };
    });

    const onlineCount = items.filter(it => it.online).length;
    const batch = {
      id: batchId,
      generatedAt: at,
      kind: 'personal_discovery_mix',
      version: 2,
      profileSignature: buildProfileSignature(profile),
      catalogSignature: buildCatalogSignature(catalog),
      onlineEnabled,
      onlineRatio,
      onlineCount,
      onlineAttemptedAt: Number(onlineMeta && onlineMeta.attemptedAt) || 0,
      onlineError: (onlineMeta && onlineMeta.error) || null,
      items
    };

    // 把旧 latest 归档，保留每首推荐的理由与推荐时间
    if (recState.latest && recState.latest.items && recState.latest.items.length) {
      recState.history.unshift({
        id: recState.latest.id,
        generatedAt: recState.latest.generatedAt,
        catalogSignature: recState.latest.catalogSignature || '',
        items: recState.latest.items.map(it => ({
          musicId: it.musicId, recItemId: it.recItemId, reason: it.reason,
          recommendedAt: it.recommendedAt || recState.latest.generatedAt
        }))
      });
      recState.history = recState.history.slice(0, 30);
    }
    recState.latest = batch;
    recState.feedback = recState.feedback || {};
    for (const it of items) {
      recState.feedback[it.recItemId] = {
        musicId: it.musicId,
        recommendedAt: at,
        reason: it.reason,
        impressedAt: null,
        playedAt: null,
        listenedSec: 0,
        positionSec: null,
        durationSec: it.duration || null,
        completed: false,
        favorited: false,
        skippedAt: null,
        dismissedAt: null
      };
    }
    // 清理过旧且不再被引用的反馈明细（保留最近 20 批）
    const keep = new Set(items.map(it => it.recItemId));
    for (const b of recState.history.slice(0, 20)) for (const it of (b.items || [])) keep.add(it.recItemId);
    for (const id of Object.keys(recState.feedback)) {
      if (!keep.has(id) && Object.keys(recState.feedback).length > 400) delete recState.feedback[id];
    }
    recState.updatedAt = at;
    return { recommendations: recState, batch, usedFallback };
  }

  function buildProfileSignature(profile) {
    if (!profile) return '';
    const t = profile.totals || {};
    const top = profile.dominant || {};
    return [profile.updatedAt, t.events, t.play, t.complete, t.favorite, t.skip, t.dismiss, t.knownTracks,
      top.genre ? `${top.genre.value}:${top.genre.share}` : '', top.artist ? `${top.artist.value}:${top.artist.share}` : ''].join('|');
  }
  function buildCatalogSignature(catalog) {
    if (!catalog) return '';
    return (catalog.items || []).map(i => i.musicId).sort().join(',').slice(0, 4000) + '#' + (catalog.stats ? catalog.stats.uniqueRecordings : 0);
  }

  function normalizeRecommendations(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const latest = isPlainObject(r.latest) && Array.isArray(r.latest.items) ? r.latest : null;
    return {
      version: 1,
      updatedAt: Number(r.updatedAt) || 0,
      latest,
      history: Array.isArray(r.history) ? r.history.filter(isPlainObject) : [],
      feedback: isPlainObject(r.feedback) ? r.feedback : {}
    };
  }

  function markImpressions(recState, recItemIds, now) {
    const st = normalizeRecommendations(recState);
    const at = Number(now) || Date.now();
    let changed = false;
    for (const id of (recItemIds || [])) {
      const f = st.feedback[id];
      if (f && !f.impressedAt) { f.impressedAt = at; changed = true; }
    }
    if (changed) st.updatedAt = at;
    return { recommendations: st, changed };
  }

  function applyFeedbackFromEvents(recState, events) {
    const st = normalizeRecommendations(recState);
    let changed = false;
    for (const ev of (Array.isArray(events) ? events : [])) {
      if (!ev || !ev.recItemId) continue;
      const f = st.feedback[ev.recItemId];
      if (!f) continue;
      const kind = ev.type;
      const ts = Number(ev.ts) || Date.now();
      if (kind === 'play' || kind === 'play_start' || kind === 'rec_play') {
        if (!f.playedAt) { f.playedAt = ts; changed = true; }
      } else if (kind === 'progress' || kind === 'pause') {
        const listened = Number(ev.meta && ev.meta.listenedSec);
        if (Number.isFinite(listened) && listened > (Number(f.listenedSec) || 0)) { f.listenedSec = round(listened, 1); changed = true; }
        if (Number.isFinite(Number(ev.positionSec))) { f.positionSec = Math.max(Number(f.positionSec) || 0, Number(ev.positionSec)); changed = true; }
      } else if (kind === 'complete' || kind === 'rec_complete') {
        if (!f.completed) { f.completed = true; changed = true; }
        if (!f.playedAt) f.playedAt = ts;
        if (Number.isFinite(Number(ev.positionSec))) f.positionSec = Math.max(Number(f.positionSec) || 0, Number(ev.positionSec));
        const listened = Number(ev.meta && ev.meta.listenedSec);
        if (Number.isFinite(listened)) f.listenedSec = Math.max(Number(f.listenedSec) || 0, round(listened, 1));
      } else if (kind === 'favorite' || kind === 'rec_fav') {
        if (!f.favorited) { f.favorited = true; changed = true; }
      } else if (kind === 'unfavorite') {
        if (f.favorited) { f.favorited = false; changed = true; }
      } else if (kind === 'skip' || kind === 'rec_skip') {
        if (!f.skippedAt) { f.skippedAt = ts; changed = true; }
        if (Number.isFinite(Number(ev.positionSec))) f.positionSec = Number(ev.positionSec);
        const listened = Number(ev.meta && ev.meta.listenedSec);
        if (Number.isFinite(listened)) f.listenedSec = Math.max(Number(f.listenedSec) || 0, round(listened, 1));
      } else if (kind === 'dismiss' || kind === 'rec_dismiss') {
        if (!f.dismissedAt) { f.dismissedAt = ts; changed = true; }
      }
    }
    if (changed) st.updatedAt = Date.now();
    return { recommendations: st, changed };
  }

  function applyDismissToLatest(recState, recItemId, musicId, now) {
    const st = normalizeRecommendations(recState);
    const at = Number(now) || Date.now();
    if (!st.latest) return { recommendations: st, changed: false };
    const before = st.latest.items.length;
    st.latest.items = st.latest.items.filter(it => it.recItemId !== recItemId && it.musicId !== musicId);
    st.latest.items.forEach((it, i) => { it.rank = i + 1; });
    st.latest.onlineCount = st.latest.items.filter(it => it && it.online).length;
    st.latest.explorationCount = st.latest.items.filter(it => it && it.isExploration).length;
    if (!st.latest.items.length) st.latest.generatedAt = 0; // 清空后允许立即重算下一批
    const f = recItemId ? st.feedback[recItemId] : null;
    if (f) { f.dismissedAt = at; }
    const changed = st.latest.items.length !== before || !!f;
    if (changed) st.updatedAt = at;
    return { recommendations: st, changed };
  }

  function recommendationsFresh(recState, { profile, catalog, config, now }) {
    const st = normalizeRecommendations(recState);
    if (!st.latest || !Array.isArray(st.latest.items) || !st.latest.items.length) return false;
    if (Number(st.latest.version) < 2) return false;
    const cfg = resolveConfig(config);
    const at = Number(now) || Date.now();
    const ageHours = (at - (Number(st.latest.generatedAt) || 0)) / (60 * 60 * 1000);
    const cacheHours = Math.max(0, Number(cfg.recommender.cacheHours) || 6);
    if (ageHours > cacheHours) return false;
    if (st.latest.catalogSignature && st.latest.catalogSignature !== buildCatalogSignature(catalog)) return false;
    return true;
  }

  return {
    DEFAULT_CONFIG,
    DAY_MS,
    resolveConfig, mergeDeep, foldText, normKey, normLoose, normAlbumKey,
    detectVersion, makeMusicId, platformKeyOf,
    buildDna, buildCatalog, buildOnlineItem, recordingKeyOfTrack, catalogToDnaDoc, catalogToIdentityDoc,
    createLegacySeedEvents,
    replayProfile, searchMatches,
    dnaSimilarity, generateRecommendations, normalizeRecommendations,
    markImpressions, applyFeedbackFromEvents, applyDismissToLatest, recommendationsFresh,
    buildProfileSignature, buildCatalogSignature,
    DURATION_BAND_LABEL
  };
});