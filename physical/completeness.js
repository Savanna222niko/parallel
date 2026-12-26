'use strict';

const { ASSET_SLOTS, SLOT_BY_ID, DIMENSION_STATUS, EVIDENCE_TIER } = require('./constants');

const SLOT_STATUS = {
  covered: '已覆盖（可信社区/用户扫描或实拍）',
  partial: '部分（公共实拍/辅助图，待复核或非平扫）',
  weak: '弱（仅封面设计等非实体扫描）',
  missing: '缺失'
};

function qualityForTrust(trust) {
  if (trust >= 0.8) return 'covered';
  if (trust >= 0.45) return 'partial';
  if (trust > 0) return 'weak';
  return 'missing';
}

function trustMultiplier(status) {
  if (status === 'covered') return 1;
  if (status === 'partial') return 0.5;
  if (status === 'weak') return 0.25;
  return 0;
}

function evaluateCompleteness(bundle) {
  const assets = Array.isArray(bundle.assets) ? bundle.assets : [];
  const components = Array.isArray(bundle.components) ? bundle.components : [];
  const slots = {};
  const gaps = [];

  const bySlot = {};
  for (const asset of assets) {
    const slot = SLOT_BY_ID[asset.slot] ? asset.slot : 'other';
    if (!bySlot[slot]) bySlot[slot] = [];
    bySlot[slot].push(asset);
  }

  let weightedScore = 0;
  let totalWeight = 0;
  let coveredSlots = 0;
  let presentSlots = 0;

  for (const slot of ASSET_SLOTS) {
    const list = bySlot[slot.id] || [];
    const bestTrust = list.reduce((max, asset) => Math.max(max, Number(asset.trust) || 0), 0);
    const status = qualityForTrust(bestTrust);
    const sorted = [...list].sort((a, b) => (Number(b.trust) || 0) - (Number(a.trust) || 0));
    slots[slot.id] = {
      id: slot.id,
      label: slot.label,
      component: slot.component,
      required: slot.required,
      weight: slot.weight,
      status,
      statusLabel: SLOT_STATUS[status],
      bestTrust,
      count: list.length,
      assetIds: sorted.map(asset => asset.id),
      bestAssetId: sorted[0]?.id || null
    };
    totalWeight += slot.weight;
    weightedScore += slot.weight * trustMultiplier(status);
    if (status === 'covered') coveredSlots += 1;
    if (status !== 'missing') presentSlots += 1;
    if (status !== 'covered') {
      const reason = status === 'missing'
        ? '尚未获取该部位的图片/扫描'
        : status === 'partial'
          ? '已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准'
          : '仅存在曲库封面等弱证据，不能代表该部位实体';
      gaps.push({
        slot: slot.id,
        label: slot.label,
        status,
        required: Boolean(slot.required),
        weight: slot.weight,
        assetIds: sorted.map(asset => asset.id),
        reason,
        recommendation: status === 'missing'
          ? (slot.id === 'booklet'
            ? '优先上传歌词本逐页/展开平扫，或提供内页目录；单张内页也可先补'
            : slot.id === 'tray'
              ? '上传打开盒盖后的托盘/盘扣平拍（需能看到托盘结构）'
              : slot.id === 'spine'
                ? '上传盒体侧脊平扫/平拍，保持文字水平或垂直正向'
                : slot.id === 'other'
                  ? '上传侧标、OBI、贴纸、回函、海报等印刷品的平扫/平拍'
                  : '上传该部位的平扫或实拍，并关联到当前 Release')
          : '补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类'
      });
    }
  }

  const verifiedScans = [];
  const communityScans = [];
  const auxiliaryPhotos = [];
  const coverOnly = [];
  const needsReview = [];
  for (const slot of ASSET_SLOTS) {
    const info = slots[slot.id];
    const list = (bySlot[slot.id] || []).slice().sort((a, b) => (Number(b.trust) || 0) - (Number(a.trust) || 0));
    const best = list[0];
    if (!best) continue;
    if (info.status === 'covered') {
      if (best.kind === 'user-upload' || best.kind === 'user-scan') verifiedScans.push(slot.id);
      else communityScans.push(slot.id);
    } else if (info.status === 'partial') auxiliaryPhotos.push(slot.id);
    else if (info.status === 'weak') coverOnly.push(slot.id);
  }
  for (const asset of assets) {
    if (asset.needsReview || asset.match?.status === 'unverified' || asset.match?.status === 'needs-review') {
      needsReview.push(asset.id);
    }
  }

  const reliableDimensions = [];
  const estimatedDimensions = [];
  const unknownDimensions = [];
  const knownParts = [];
  const estimatedParts = [];
  const unknownParts = [];
  for (const component of components) {
    const dimStatus = component.dimensions?.status || 'unknown';
    if (dimStatus === 'verified') reliableDimensions.push(component.id);
    else if (dimStatus === 'estimated') estimatedDimensions.push(component.id);
    else unknownDimensions.push(component.id);

    const evidence = component.evidence || '';
    if (evidence === 'metadata-only' || (!evidence && dimStatus === 'unknown' && !component.dimensions?.value)) {
      unknownParts.push(component.id);
    } else if (evidence.includes('estimate') || dimStatus === 'estimated') {
      estimatedParts.push(component.id);
    } else {
      knownParts.push(component.id);
    }
  }

  const requiredSlots = ASSET_SLOTS.filter(slot => slot.required);
  const requiredCovered = requiredSlots.filter(slot => slots[slot.id].status === 'covered').length;
  const requiredUsable = requiredSlots.filter(slot => ['covered', 'partial'].includes(slots[slot.id].status)).length;
  const allCovered = ASSET_SLOTS.every(slot => slots[slot.id].status === 'covered');

  let tierKey = 'metadata-only';
  if (allCovered) tierKey = 'scan-complete';
  else if (requiredCovered >= 1 && requiredUsable >= 3 && reliableDimensions.length > 0) tierKey = 'partial-real-evidence';
  else if (assets.length > 0 || components.length > 0) tierKey = 'estimated-structure';

  const percent = totalWeight ? Math.round((weightedScore / totalWeight) * 100) : 0;

  return {
    evaluatedAt: new Date().toISOString(),
    coverage: {
      percent,
      presentSlots,
      coveredSlots,
      totalSlots: ASSET_SLOTS.length,
      requiredUsable,
      requiredTotal: requiredSlots.length,
      slots
    },
    evidence: {
      verifiedScans,
      communityScans,
      auxiliaryPhotos,
      coverOnly,
      missingSlots: ASSET_SLOTS.filter(slot => slots[slot.id].status === 'missing').map(slot => slot.id),
      reliableDimensions,
      estimatedDimensions,
      unknownDimensions,
      knownParts,
      estimatedParts,
      unknownParts,
      dimensionsLegend: DIMENSION_STATUS
    },
    tier: {
      key: tierKey,
      label: EVIDENCE_TIER[tierKey]
    },
    gaps,
    needsReview
  };
}

module.exports = {
  evaluateCompleteness,
  SLOT_STATUS
};