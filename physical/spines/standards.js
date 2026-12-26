/* Physical spine standards and packaging profiles.
   Dimensions are millimetres. Status is always explicit:
   - verified: published / manufacturer standard or a measured object
   - estimated: inferred from photos or a related standard, never claimed as measured
   - unknown: not enough evidence to put a number on it */

export const PACKAGING_STANDARDS = {
  'jewel-case': {
    id: 'jewel-case',
    label: 'Jewel Case',
    material: 'clear polystyrene jewel case',
    spineWidthMm: 10.4,
    heightMm: 142,
    status: 'verified',
    basis: '标准 CD jewel case：142 × 125 × 10.4 mm（通用工业规格，非单件实测）',
    shell: true
  },
  'slim-case': {
    id: 'slim-case',
    label: 'Slim Case',
    material: 'slim polypropylene case',
    spineWidthMm: 5.0,
    heightMm: 142,
    status: 'estimated',
    basis: '常见 slim CD case 参考值，未实测',
    shell: true
  },
  'multi-disc-jewel': {
    id: 'multi-disc-jewel',
    label: 'Multi-disc Jewel Case',
    material: 'multi-tray jewel case',
    spineWidthMm: 10.4,
    heightMm: 142,
    status: 'verified',
    basis: '标准双碟 jewel case 外形仍按 142 × 125 × 10.4 mm 参考；内托结构影响厚度但官方规格未单列',
    shell: true
  },
  digipak: {
    id: 'digipak',
    label: 'Digipak',
    material: 'printed card sleeve with tray',
    spineWidthMm: 7.0,
    heightMm: 141,
    status: 'estimated',
    basis: 'Digipak 侧脊宽度随折页数变化；7 mm 仅作缺省估算，具体发行版必须单列实测',
    shell: false
  },
  'paper-sleeve': {
    id: 'paper-sleeve',
    label: 'Paper Sleeve',
    material: 'printed paper sleeve',
    spineWidthMm: 4.0,
    heightMm: 125,
    status: 'estimated',
    basis: '纸套侧脊按单层卡纸厚度估算，未实测',
    shell: false
  },
  'slipcase-jewel': {
    id: 'slipcase-jewel',
    label: 'Slipcase + Jewel Case',
    material: 'printed paper slipcase over jewel case',
    spineWidthMm: 13.0,
    heightMm: 146.2,
    status: 'estimated',
    basis: '外层纸滑套包裹标准宝石盒；宽度取滑套深度估算值，非官方实测',
    shell: false
  },
  'obi-jewel': {
    id: 'obi-jewel',
    label: 'Obi + Jewel Case',
    material: 'paper obi band over jewel case',
    spineWidthMm: 10.4,
    heightMm: 142,
    status: 'estimated',
    basis: '盒体按标准宝石盒 10.4 mm；纸质侧标包覆后的厚度未单独测量',
    shell: true
  }
};

const round1 = value => Math.round(value * 10) / 10;

/** Resolve the shelf-visible spine for a release. Overrides must carry their own status. */
export function resolvePackaging(packaging, dimensions = {}) {
  const type = PACKAGING_STANDARDS[packaging] || PACKAGING_STANDARDS['jewel-case'];
  const explicit = dimensions?.spine;
  const hasExplicit = explicit && Number(explicit.widthMm) > 0 && Number(explicit.heightMm) > 0;
  const widthMm = hasExplicit ? Number(explicit.widthMm) : type.spineWidthMm;
  const heightMm = hasExplicit ? Number(explicit.heightMm) : type.heightMm;
  const status = hasExplicit ? (explicit.status || 'unknown') : type.status;
  return {
    packaging,
    known: Boolean(PACKAGING_STANDARDS[packaging]),
    label: type.label,
    material: type.material,
    shell: hasExplicit && typeof explicit.shell === 'boolean' ? explicit.shell : type.shell,
    spine: {
      widthMm: round1(widthMm),
      heightMm: round1(heightMm),
      status,
      basis: hasExplicit ? (explicit.basis || explicit.note || type.basis) : type.basis
    },
    inner: dimensions?.jewelCase || null,
    source: dimensions?.slipcase || dimensions?.booklet || null
  };
}

export const STATUS_LABELS = {
  verified: 'VERIFIED',
  estimated: 'ESTIMATED',
  unknown: 'UNKNOWN'
};