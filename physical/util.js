'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let convertToSimplified = value => String(value || '');
try {
  const OpenCC = require('opencc-js');
  const convert = OpenCC.Converter({ from: 't', to: 'cn' });
  convertToSimplified = value => convert(String(value || ''));
} catch (_) {
  /* opencc-js is optional; normalization still strips punctuation/latin case */
}

function normalizeText(value) {
  return convertToSimplified(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s'’`.,·•\-_/\\()（）\[\]【】《》〈〉:：;；!?！？&+]/g, '');
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function retry(fn, { attempts = 4, baseDelay = 1200, onRetry } = {}) {
  let lastError;
  for (let index = 0; index < attempts; index++) {
    try {
      return await fn(index);
    } catch (error) {
      lastError = error;
      if (index === attempts - 1) break;
      onRetry?.(error, index + 1);
      await wait(baseDelay * Math.pow(1.65, index));
    }
  }
  throw lastError;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha1(value) {
  return crypto.createHash('sha1').update(String(value || '')).digest('hex');
}

function safeName(value, fallback = 'album') {
  const cleaned = String(value || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function atomicWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function imageDimensions(buffer) {
  if (!buffer || buffer.length < 12) return { width: 0, height: 0, format: '' };

  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), format: 'png' };
  }

  if (buffer.slice(0, 3).toString('ascii') === 'GIF') {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8), format: 'gif' };
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue; }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = buffer.readUInt16BE(offset + 2);
      if (length < 2 || offset + 2 + length > buffer.length) break;
      const isSOF = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
        || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSOF) {
        return {
          width: buffer.readUInt16BE(offset + 7),
          height: buffer.readUInt16BE(offset + 5),
          format: 'jpeg'
        };
      }
      offset += 2 + length;
    }
  }

  if (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') {
    const chunk = buffer.slice(12, 16).toString('ascii');
    if (chunk === 'VP8X' && buffer.length >= 30) {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3),
        format: 'webp'
      };
    }
    if (chunk === 'VP8 ' && buffer.length >= 30) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
        format: 'webp'
      };
    }
  }

  return { width: 0, height: 0, format: '' };
}

function extForMime(mime) {
  const value = String(mime || '').toLowerCase();
  if (value.includes('png')) return '.png';
  if (value.includes('webp')) return '.webp';
  if (value.includes('gif')) return '.gif';
  return '.jpg';
}

function nowIso() {
  return new Date().toISOString();
}

module.exports = {
  normalizeText,
  wait,
  fetchWithTimeout,
  retry,
  sha256,
  sha1,
  safeName,
  ensureDir,
  atomicWriteJson,
  readJson,
  imageDimensions,
  extForMime,
  nowIso
};