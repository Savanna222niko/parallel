'use strict';

const { normalizeText } = require('./util');

function textMatchScore(target, candidate, exactPoints, containsPoints) {
  const a = normalizeText(target);
  const b = normalizeText(candidate);
  if (!a || !b) return 0;
  if (a === b) return exactPoints;
  if (b.includes(a) || a.includes(b)) return containsPoints;
  return 0;
}

function scoreGroup(query, group) {
  const albumKey = normalizeText(query.album);
  const titleKey = normalizeText(group.title);
  const titleScore = !albumKey ? 0 : titleKey === albumKey ? 60 : (titleKey.includes(albumKey) || albumKey.includes(titleKey) ? 44 : 0);
  const artistScore = !query.artist ? 0 : textMatchScore(query.artist, group.artist, 30, 22);
  const yearScore = query.year && group.year === String(query.year) ? 10 : 0;
  const score = Math.min(100, titleScore + artistScore + yearScore);
  const evidence = [];
  if (titleScore >= 60) evidence.push('标题精确匹配');
  else if (titleScore > 0) evidence.push('标题包含匹配');
  if (artistScore >= 30) evidence.push('艺人精确匹配（含简繁归一）');
  else if (artistScore > 0) evidence.push('艺人为包含匹配');
  if (yearScore) evidence.push(`首发年份 ${query.year}`);
  return { score, evidence };
}

function rankGroups(query, groups) {
  return (groups || []).map(group => {
    const result = scoreGroup(query, group);
    return { ...group, matchScore: result.score, matchEvidence: result.evidence };
  }).sort((a, b) => b.matchScore - a.matchScore || b.score - a.score);
}

function releaseHints(profile, input = {}) {
  const hints = { ...(profile?.hints || {}), ...(input.hints || {}) };
  if (input.country) hints.country = input.country;
  if (input.catalogNumber) hints.catalogNumber = input.catalogNumber;
  if (input.barcode) hints.barcode = input.barcode;
  if (input.discCount) hints.discCount = Number(input.discCount);
  if (input.format) hints.format = input.format;
  return hints;
}

function scoreRelease(query, release, hints = {}) {
  let earned = 0;
  let max = 0;
  const evidence = [];

  // Title
  max += 22;
  const albumKey = normalizeText(query.album);
  const titleKey = normalizeText(release.title);
  if (albumKey && titleKey === albumKey) { earned += 22; evidence.push('发行标题精确匹配'); }
  else if (albumKey && (titleKey.startsWith(albumKey) || titleKey.includes(albumKey))) { earned += 19; evidence.push('发行标题包含专辑名'); }
  else if (albumKey && titleKey && albumKey.includes(titleKey)) { earned += 14; evidence.push('发行标题为专辑名子串'); }

  // Artist
  max += 15;
  const artistScore = textMatchScore(query.artist, release.artist, 15, 11);
  earned += artistScore;
  if (artistScore >= 15) evidence.push('艺人精确匹配（简繁归一）');
  else if (artistScore > 0) evidence.push('艺人包含匹配');

  // Year
  if (query.year) {
    max += 12;
    const year = String(release.year || String(release.date || '').slice(0, 4));
    if (year === String(query.year)) { earned += 12; evidence.push(`发行年份 ${year}`); }
    else if (year && Math.abs(Number(year) - Number(query.year)) <= 1) { earned += 5; evidence.push(`发行年份邻近 ${year}`); }
  }

  // Country / region preference
  const preferredCountry = hints.country;
  if (preferredCountry) {
    max += 10;
    if (String(release.country || '').toUpperCase() === String(preferredCountry).toUpperCase()) {
      earned += 10;
      evidence.push(`地区 ${release.country}`);
    } else if (['TW', 'HK', 'CN'].includes(String(release.country || '').toUpperCase())) {
      earned += 3;
    }
  }

  // Format
  max += 8;
  const formatText = `${release.format || ''} ${(release.media || []).map(item => item.format).join(' ')}`.toLowerCase();
  const desiredFormat = String(hints.format || 'CD').toLowerCase();
  if (formatText.includes(desiredFormat) && !/vinyl|lp\b/i.test(formatText)) {
    earned += 8;
    evidence.push(`载体 ${release.format || 'CD'}`);
  }

  // Official status
  max += 4;
  if (/^official/i.test(release.status || '')) { earned += 4; evidence.push('MusicBrainz 官方发行'); }
  else if (/pseudo/i.test(release.status || '')) { earned = Math.max(0, earned - 20); evidence.push('伪发行（非实体版本）扣分'); }

  // Catalogue number hint
  if (hints.catalogNumber) {
    max += 14;
    const expected = normalizeText(hints.catalogNumber);
    const actual = normalizeText(release.catalogNumber);
    if (expected && actual && (expected === actual || expected.includes(actual) || actual.includes(expected))) {
      earned += 14;
      evidence.push(`目录号匹配 ${release.catalogNumber}`);
    }
  }

  // Barcode hint
  if (hints.barcode) {
    max += 14;
    const expected = String(hints.barcode).replace(/\s/g, '');
    const actual = String(release.barcode || '').replace(/\s/g, '');
    if (expected && actual && expected === actual) {
      earned += 14;
      evidence.push(`条码匹配 ${release.barcode}`);
    }
  }

  // Disc count hint
  if (hints.discCount) {
    max += 3;
    if (Number(release.discCount) === Number(hints.discCount)) {
      earned += 3;
      evidence.push(`碟数 ${release.discCount}`);
    }
  }

  const score = max > 0 ? Math.round(Math.min(1, earned / max) * 100) : 0;
  const confidence = score >= 85 ? 'high' : score >= 65 ? 'medium' : 'low';
  return {
    score,
    confidence,
    evidence,
    earned,
    max,
    raw: { title: release.title, artist: release.artist, date: release.date, country: release.country, format: release.format, catalogNumber: release.catalogNumber, barcode: release.barcode, status: release.status, discCount: release.discCount }
  };
}

function rankReleases(query, releases, hints = {}) {
  return (releases || []).map(release => {
    const match = scoreRelease(query, release, hints);
    return { ...release, matchScore: match.score, matchConfidence: match.confidence, matchEvidence: match.evidence };
  }).sort((a, b) => b.matchScore - a.matchScore || String(a.date).localeCompare(String(b.date)));
}

module.exports = {
  scoreGroup,
  rankGroups,
  releaseHints,
  scoreRelease,
  rankReleases
};