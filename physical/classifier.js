'use strict';

const path = require('path');
const { SLOT_BY_ID } = require('./constants');

const CAA_TYPE_TO_SLOT = {
  front: 'front',
  back: 'back',
  booklet: 'booklet',
  medium: 'disc',
  disc: 'disc',
  tray: 'tray',
  spine: 'spine'
};

const FILE_RULES = [
  { slot: 'tray', confidence: 0.9, re: /(?:^|[^a-z])(tray|inlay|platens?)(?:[^a-z]|$)|托盘|盘扣/i },
  { slot: 'spine', confidence: 0.88, re: /(?:^|[^a-z])spine(?:[^a-z]|$)|侧脊|书脊/i },
  { slot: 'booklet', confidence: 0.88, re: /(?:^|[^a-z])(booklet|lyric|lyrics|inner|book)(?:[^a-z]|$)|歌词|内页|册子|写真册/i },
  { slot: 'disc', confidence: 0.88, re: /(?:^|[^a-z])(disc|discs|cd|medium|platter)(?:[^a-z]|$)|光盘|盘面|碟面|碟片/i },
  { slot: 'back', confidence: 0.86, re: /(?:^|[^a-z])(back|rear|reverse|tracklist)(?:[^a-z]|$)|封底|背面|曲目单|曲目页/i },
  { slot: 'front', confidence: 0.86, re: /(?:^|[^a-z])(front|cover|jacket)(?:[^a-z]|$)|封面|盒盖|外封/i },
  { slot: 'other', confidence: 0.72, re: /(?:^|[^a-z])(obi|sticker|insert|poster|flyer|card|sheet|extra|other)(?:[^a-z]|$)|侧标|贴纸|海报|回函|其他|印刷品/i }
];

function inferPageNumber(filename) {
  const base = path.basename(String(filename || ''));
  const match = base.match(/(?:page|pg|p|内页|页)[\s_-]*0?(\d{1,3})/i);
  return match ? Number(match[1]) : null;
}

function classifyFromText(text) {
  const value = String(text || '');
  if (!value) return null;
  for (const rule of FILE_RULES) {
    if (rule.re.test(value)) return { slot: rule.slot, confidence: rule.confidence, method: 'filename-heuristic' };
  }
  return null;
}

/**
 * Classify an incoming image into one of the physical component slots.
 * Explicit user choice always wins; provider assertions are next; filename
 * heuristics are kept explicit and flagged when they are only a guess.
 */
function classifyAsset({ explicitSlot, types = [], comment = '', filename = '', url = '', provider = '' } = {}) {
  if (explicitSlot && SLOT_BY_ID[explicitSlot]) {
    return {
      slot: explicitSlot,
      confidence: 1,
      method: 'explicit',
      needsReview: false,
      page: inferPageNumber(filename) || null
    };
  }

  const normalizedTypes = (types || []).map(type => String(type).toLowerCase());
  for (const type of normalizedTypes) {
    if (CAA_TYPE_TO_SLOT[type]) {
      return {
        slot: CAA_TYPE_TO_SLOT[type],
        confidence: 0.95,
        method: provider === 'cover-art-archive' ? 'caa-image-type' : 'provider-type',
        needsReview: false,
        page: inferPageNumber(filename) || null
      };
    }
  }

  const text = `${filename || ''} ${comment || ''} ${url ? path.basename(String(url).split('?')[0]) : ''}`;
  const heuristic = classifyFromText(text);
  if (heuristic) {
    return { ...heuristic, needsReview: false, page: inferPageNumber(filename) || null };
  }

  return {
    slot: 'other',
    confidence: 0.3,
    method: 'fallback-other',
    needsReview: true,
    page: inferPageNumber(filename) || null,
    note: '无法确定物理部位，先归入“其他印刷品”，等待人工复核/指定'
  };
}

function classifyFile(filePath, options = {}) {
  return classifyAsset({ ...options, filename: path.basename(String(filePath || '')) });
}

module.exports = {
  classifyAsset,
  classifyFile,
  classifyFromText,
  inferPageNumber
};