'use strict';

const { ASSET_SLOTS, DIMENSION_STATUS } = require('./constants');

function esc(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function bytesText(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

function dimsText(dimensions) {
  if (!dimensions) return '未知';
  if (dimensions.value === null || dimensions.status === 'unknown') return `未知（${DIMENSION_STATUS.unknown?.label || '未知结构'}）`;
  if (dimensions.diameterCm) {
    return `Ø ${dimensions.diameterCm} cm × 厚 ${dimensions.thicknessCm ?? '?'} cm（孔 Ø ${dimensions.holeDiameterCm ?? '?'} cm）【${DIMENSION_STATUS[dimensions.status]?.label || dimensions.status}】`;
  }
  if (dimensions.widthCm || dimensions.heightCm || dimensions.depthCm) {
    return `${dimensions.widthCm ?? '?'} × ${dimensions.heightCm ?? '?'} × ${dimensions.depthCm ?? '?'} cm（宽×高×深）【${DIMENSION_STATUS[dimensions.status]?.label || dimensions.status}】`;
  }
  return `${dimensions.status || 'unknown'}${dimensions.note ? ` · ${dimensions.note}` : ''}`;
}

function assetLine(asset) {
  const src = asset.source || {};
  const where = src.sourcePage || src.sourceUrl || src.originalPath || '';
  const imageUrl = src.url && src.url !== where ? ` · 图片 ${src.url}` : '';
  const platform = src.platform ? `(${src.platform})` : '';
  return `${asset.slot}/${asset.id} · ${asset.kind} · trust ${asset.trust} · ${asset.file.width}×${asset.file.height} · ${bytesText(asset.file.bytes)} · ${src.provider}${platform}${src.downloadedVia ? `(${src.downloadedVia})` : ''} · match=${asset.match?.status || 'unknown'}${where ? ` · 来源页 ${where}` : ''}${imageUrl}`;
}

function sourceCell(asset) {
  const src = asset.source || {};
  const page = src.sourcePage || src.sourceUrl || src.originalPath || '';
  const platform = src.platform || src.provider || '';
  const image = src.url && src.url !== page ? `<br>${src.url}` : '';
  return `${platform}${page ? `：${page}` : ''}${image}`;
}

function buildMarkdownReport(bundle) {
  const lines = [];
  const release = bundle.release || {};
  const completeness = bundle.completeness || {};
  const coverage = completeness.coverage || {};
  const evidence = completeness.evidence || {};
  const tier = completeness.tier || {};
  const assetsBySlot = {};
  for (const asset of bundle.assets || []) {
    if (!assetsBySlot[asset.slot]) assetsBySlot[asset.slot] = [];
    assetsBySlot[asset.slot].push(asset);
  }

  lines.push(`# 《${bundle.albumKey.album}》实体唱片素材与完整度报告（Phase 1）`);
  lines.push('');
  lines.push(`- 艺人：${bundle.albumKey.artist}`);
  lines.push(`- 生成时间：${bundle.updatedAt || bundle.createdAt}`);
  lines.push(`- 数据目录：\`physical-media/albums/${bundle.albumKey.album}-<hash>/bundle.json\``);
  lines.push(`- 完整度：**${coverage.percent}%**，等级 **${tier.label || tier.key}**（\`${tier.key}\`）`);
  lines.push(`- 素材证据：真实用户扫描/实拍 ${evidence.verifiedScans?.length || 0} 个槽位，社区扫描（CAA） ${evidence.communityScans?.length || 0} 个，辅助照片 ${evidence.auxiliaryPhotos?.length || 0} 个，仅弱封面 ${evidence.coverOnly?.length || 0} 个，缺失 ${evidence.missingSlots?.length || 0} 个`);
  lines.push('');

  lines.push('## 1. 已绑定的具体发行版本');
  lines.push('');
  lines.push('| 字段 | 值 |');
  lines.push('| --- | --- |');
  lines.push(`| MusicBrainz Release | \`${release.mbid}\`（${release.title}） |`);
  lines.push(`| 艺人 | ${esc(release.artist)} |`);
  lines.push(`| 发行日期 | ${esc(release.date)} |`);
  lines.push(`| 地区 | ${esc(release.country) || '未知'} |`);
  lines.push(`| 状态 | ${esc(release.status) || '未知'} |`);
  lines.push(`| 条码 | ${esc(release.barcode) || '无'} |`);
  lines.push(`| 目录号 | ${esc(release.catalogNumber) || '无'} |`);
  lines.push(`| 厂牌 | ${esc((release.labels || []).map(item => `${item.name}${item.catalogNumber ? ` / ${item.catalogNumber}` : ''}`).join('；')) || '未知'} |`);
  lines.push(`| 载体 / 碟数 / 曲目 | ${esc(release.format) || '未知'} / ${release.discCount ?? '?'} / ${release.trackCount ?? '?'} |`);
  lines.push(`| 匹配状态 | **${esc(bundle.match?.status)}**（confidence=${esc(bundle.match?.confidence)}，score=${esc(bundle.match?.score)}） |`);
  lines.push(`| 匹配证据 | ${esc((bundle.match?.evidence || []).join('；'))} |`);
  lines.push(`| Release Group | \`${bundle.releaseGroup?.id}\`（${bundle.releaseGroup?.title}，首发 ${bundle.releaseGroup?.firstReleaseDate || '?'}，group 匹配分 ${bundle.releaseGroup?.matchScore}） |`);
  lines.push('');
  lines.push('### 候选发行版本（按匹配分排序，前 8）');
  lines.push('');
  lines.push('| 分数 | 日期 | 地区 | 载体 | 条码 | 目录号 | MB Release |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const alt of bundle.match?.alternatives || []) {
    lines.push(`| ${alt.score} | ${esc(alt.date)} | ${esc(alt.country)} | ${esc(alt.format)} | ${esc(alt.barcode)} | ${esc(alt.catalogNumber)} | \`${alt.mbid}\` |`);
  }
  lines.push('');

  lines.push('## 2. 多来源获取结果');
  lines.push('');
  const caa = bundle.providerLog?.['cover-art-archive'];
  if (caa) {
    lines.push(`- **Cover Art Archive（主源）**：状态 \`${caa.status}\`，方式 \`${caa.via}\`，发现 ${caa.imagesFound?.length || 0} 个可用部位（${(caa.imagesFound || []).map(item => item.slot).join('、') || '无'}），下载成功 ${caa.downloaded?.length || 0}，失败 ${caa.failed?.length || 0}${caa.note ? `。${caa.note}` : ''}`);
  }
  const discogs = bundle.providerLog?.discogs;
  if (discogs) {
    lines.push(`- **Discogs（可选补充源）**：状态 \`${discogs.status}\`${discogs.reason ? `，${discogs.reason}` : ''}${discogs.release ? `，匹配 ${discogs.release.title}（${discogs.release.date}，${discogs.release.country}，${discogs.release.uri}，matchedBy=${discogs.matchedBy}）` : ''}`);
  }
  const publicWeb = bundle.providerLog?.['public-web'];
  if (publicWeb) {
    lines.push(`- **公共销售 / 拍卖 / 收藏实拍（补充源）**：状态 \`${publicWeb.status}\`，下载成功 ${publicWeb.downloaded?.length || 0}，重复跳过 ${publicWeb.duplicates?.length || 0}，失败 ${publicWeb.failed?.length || 0}${publicWeb.note ? `。${publicWeb.note}` : ''}`);
    for (const item of publicWeb.downloaded || []) {
      lines.push(`  - ${item.title || item.id}：${item.slot}${item.page ? ` p.${item.page}` : ''}，${item.width}×${item.height}，${item.via === 'direct' ? '直连' : item.via} — ${item.sourcePage || ''}（asset \`${item.assetId}\`）`);
    }
    for (const item of publicWeb.failed || []) {
      lines.push(`  - 下载失败：${item.id || item.slot} — ${item.error}`);
    }
    for (const ex of publicWeb.excluded || []) {
      lines.push(`  - **排除（不同版本/不适用，不进入当前 Release）**：${ex.title} — ${ex.reason}（${ex.url}）`);
    }
  }
  const existing = bundle.providerLog?.['existing-local-ref'];
  if (existing) {
    for (const item of existing.items || []) {
      lines.push(`- **现有本地素材审计**：${item.exists ? '已纳入但标记为 `web-reference / match=unverified`' : '文件不存在'} — \`${item.path}\`（${item.label}）`);
    }
  }
  const libraryCover = bundle.providerLog?.['library-cover'];
  if (libraryCover) {
    lines.push(libraryCover.duplicate
      ? `- **曲库封面**：与已纳入的本地素材 sha256 相同（\`${libraryCover.assetId}\`），未重复入库；当前按 \`${libraryCover.existingKind} / trust ${libraryCover.existingTrust}\` 记录 — \`${libraryCover.path}\``
      : `- **曲库封面**：已纳入但标记为 \`library-cover / trust 0.25\`（弱证据，不代表实体扫描） — \`${libraryCover.path}\``);
  }
  lines.push('');

  lines.push('## 3. 七个实体部位检查');
  lines.push('');
  lines.push('> 状态阈值：covered（可信扫描/实拍，trust ≥ 0.80，如用户扫描或 CAA 社区图像）、partial（公共销售/拍卖实拍或辅助图，待复核或非平扫，trust ≥ 0.45）、weak（仅弱封面，trust > 0）、missing。公共实拍最高 trust 0.75，因此不能把任一槽位直接算作 covered。');
  lines.push('');
  lines.push('| 槽位 | 对应组件 | 权重 | 状态 | 最佳可信度 | 素材明细 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const slot of ASSET_SLOTS) {
    const info = coverage.slots?.[slot.id] || { status: 'missing', statusLabel: '缺失', bestTrust: 0 };
    const list = (assetsBySlot[slot.id] || []).slice().sort((a, b) => b.trust - a.trust);
    const detail = list.length ? list.map(assetLine).join('<br>') : '—';
    lines.push(`| ${slot.label}（\`${slot.id}\`） | ${slot.component} | ${slot.weight} | **${info.statusLabel || info.status}** | ${Number(info.bestTrust || 0).toFixed(2)} | ${esc(detail)} |`);
  }
  lines.push('');
  lines.push(`**已入库唯一素材文件数**：${bundle.assets?.length || 0}（按 sha256 去重，位于该专辑 bundle 目录下的 \`assets/\`；重复内容不会重复入库或计数）`);
  lines.push('');
  if (bundle.assets?.length) {
    lines.push(`| 素材 ID | 槽位 | 文件 | 尺寸 | 字节 | sha256 前 12 位 | 来源页 / 图片 | 下载方式 | 匹配 | needsReview |`);
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const asset of bundle.assets) {
        lines.push(`| \`${asset.id}\` | ${asset.slot}${asset.page ? ` p.${asset.page}` : ''} | \`${asset.file.relativePath}\` | ${asset.file.width}×${asset.file.height} | ${asset.file.bytes} | \`${asset.file.sha256.slice(0, 12)}\` | ${esc(sourceCell(asset))} | ${esc(asset.source?.downloadedVia || '—')} | ${esc(asset.match?.status)} | ${asset.needsReview ? '是' : '否'} |`);
      }
    lines.push('');
  }

  lines.push('## 4. 独立实体组件结构（不套用统一包装模型）');
  lines.push('');
  if (bundle.packaging) {
    lines.push(`- 包装类型：**${bundle.packaging.label || bundle.packaging.type}**（\`${bundle.packaging.type}\`，evidence=\`${bundle.packaging.evidence}\`）`);
    lines.push(`- 说明：${bundle.packaging.note || '—'}`);
    lines.push('');
  }
  lines.push('| 组件 | 类型 | 尺寸（状态） | 证据等级 | 置信度 | 说明 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const component of bundle.components || []) {
    lines.push(`| ${esc(component.name)}（\`${component.id}\`） | ${esc(component.kind)} | ${esc(dimsText(component.dimensions))}${component.dimensions?.note ? `<br>${esc(component.dimensions.note)}` : ''} | \`${esc(component.evidence)}\` | ${component.confidence ?? '—'} | ${esc(component.notes || '')} |`);
  }
  lines.push('');
  const evidenceSummary = `- 可靠尺寸（verified）：${(evidence.reliableDimensions || []).join('、') || '无'}\n- 估算尺寸（estimated，禁止当作实测）：${(evidence.estimatedDimensions || []).join('、') || '无'}\n- 未知尺寸（unknown）：${(evidence.unknownDimensions || []).join('、') || '无'}\n- 已知部分组件：${(evidence.knownParts || []).join('、') || '无'}\n- 估算结构组件：${(evidence.estimatedParts || []).join('、') || '无'}\n- 未知结构组件：${(evidence.unknownParts || []).join('、') || '无'}`;
  lines.push(evidenceSummary);
  lines.push('');
  lines.push('> 说明：标准宝石盒（142×125×10.4mm）与 120mm CD 属 CD 通用工业规格，只算“可靠尺寸参考”，不是对这张台版实物的逐件实测；滑套 12.9×14.62×1.3cm 与歌词本 12×12cm 均为估算。');
  lines.push('');

  lines.push('## 5. 缺失项与完整度');
  lines.push('');
  lines.push(`完整度评分：**${coverage.percent}%**（${coverage.coveredSlots}/${coverage.totalSlots} 槽位 covered，${coverage.presentSlots}/${coverage.totalSlots} 槽位有任意素材），等级 **${tier.label}**（\`${tier.key}\`）。`);
  lines.push('');
  lines.push('| 槽位 | 状态 | 必需 | 原因 | 建议补充方式 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const gap of completeness.gaps || []) {
    lines.push(`| ${gap.label}（\`${gap.slot}\`） | ${gap.status} | ${gap.required ? '是' : '否'} | ${esc(gap.reason)} | ${esc(gap.recommendation)} |`);
  }
  lines.push('');
  if ((completeness.needsReview || []).length) {
    lines.push(`待人工复核素材：${completeness.needsReview.map(id => `\`${id}\``).join('、')}（公共销售/拍卖实拍、历史参考图或曲库封面；均非官方/用户平扫）。`);
    lines.push('');
  }

  lines.push('## 6. 下一步方案');
  lines.push('');
  lines.push('### 6.1 手动上传补充队列');
  lines.push('');
  if (bundle.nextPlan?.manualUploadQueue?.length) {
    lines.push('| 优先级 | 槽位 | 当前状态 | 动作 | 原因 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const item of bundle.nextPlan.manualUploadQueue) {
      lines.push(`| ${item.priority} | ${item.label}（\`${item.slot}\`） | ${item.status} | ${esc(item.action)} | ${esc(item.reason)} |`);
    }
  } else {
    lines.push('所有槽位均已覆盖，可进入下一阶段。');
  }
  lines.push('');
  lines.push('手动上传用法：用户上传文件后调用 `store.importManualUpload({ albumKey, releaseMbId, filePath, slot, page, note })`，文件会被复制到 `physical-media/albums/<album>/assets/<slot>/`，自动记录 sha256、宽高、来源、`match=confirmed-by-user`、trust（明确槽位 0.95 / 自动推断 0.75），并重新计算完整度。');
  lines.push('');
  lines.push('### 6.2 Phase 2 计划');
  lines.push('');
  for (const phase of bundle.nextPlan?.phase2Plan || []) {
    lines.push(`**${phase.id} · ${phase.title}**`);
    lines.push('');
    lines.push(`- 前置条件：${(phase.prerequisites || []).join('；')}`);
    for (const work of phase.work || []) lines.push(`- ${work}`);
    lines.push('');
  }

  lines.push('## 7. 限制与注意');
  lines.push('');
  lines.push('1. 第一阶段没有制作或修改任何最终 3D 展示界面，也没有把估算尺寸写进模型当作实测。');
  lines.push('2. CAA 在本网络环境下索引接口（307 → archive.org）不可直连，实际通过 CAA 图片类型端点探测并用 wsrv 图片代理下载；七里香台版 CAA 当前只有 `front`。back/booklet/disc/tray/other 的补充来自公开销售、拍卖与收藏实拍，它们不是官方平扫、也不是用户原始扫描，trust 最高 0.75，所以只计 `partial`，并全部标记 `needsReview`。');
  lines.push('3. 现有公共照片存在局限：Thryft 为白底商品处理图；BigGo/Yahoo 与 7788 多为多件拼图、带水印或带签名/宣传品，不能直接当单件贴图；侧脊仍无正拍，歌词本只有局部页面，第二碟 VCD 未单独平扫。');
  lines.push('4. 已主动排除不同发行版素材（淘宝 JVR/Sony CD+DVD、haohuo 环球 CD+DVD、知音人 JVR 抓轨帖、m58 多版本水印图），不把它们混入当前 Alfa Music 2004 CD+VCD Release。');
  lines.push('5. Discogs 未配置 token 时记录为 skipped；后续如提供 `DISCOGS_TOKEN` 可重新运行补充搜索，但 Discogs 图片仍只按低可信补充素材处理，除非人工确认为同一版本实拍。');
  lines.push('6. 发行版本匹配由 MusicBrainz 候选打分得出；用户可以指定其他 release mbid 重新绑定；公共实拍的逐张归属也可人工复核或替换为用户自扫。');
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  buildMarkdownReport
};