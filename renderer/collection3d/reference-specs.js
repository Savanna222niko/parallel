/* Reference-driven packaging specs.
   Each release describes its own physical edition instead of forcing every
   album through one generic jewel case. Dimensions are in centimetres and
   carry an explicit provenance flag: `verified` (published/manufacturer spec
   or measured reference) or `estimated` (inferred from product photos, not a
   measurement). Anything we could not source is listed under `missing`
   rather than invented. */

const STANDARD_JEWEL = {
  value: { width: 12.5, height: 14.2, thickness: 1.04 },
  status: 'verified',
  note: '标准 CD jewel case：142 × 125 × 10.4 mm'
};

const STANDARD_DISC = {
  value: { diameter: 12.0, thickness: 0.12 },
  status: 'verified'
};

const STANDARD_BOOKLET = {
  value: { width: 12.0, height: 12.0 },
  status: 'estimated',
  note: '内页/歌词本与 120 mm 光盘同径；具体页数与展开尺寸未实测'
};

export const REFERENCE_SPECS = {
  '七里香': {
    id: 'jay-chou-qilixiang-tw-2004-cd-vcd',
    album: '七里香',
    artist: '周杰倫',
    edition: '台湾标准版 CD + VCD（纸质全包滑套 + 透明宝石盒）',
    release: {
      label: 'Alfa Music / Sony Music Taiwan',
      catalogue: 'AFD0429 / B101007',
      date: '2004-08-03',
      source: 'https://www.discogs.com/release/10601608'
    },
    packaging: 'slipcase-jewel',
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      slipcase: { value: { width: 12.9, height: 14.62, depth: 1.3 }, status: 'estimated', note: '全包纸质印刷滑套；根据实拍相对盒体比例估算，官方未公布' },
      disc: STANDARD_DISC,
      booklet: { value: { width: 12.0, height: 12.0 }, status: 'estimated', note: '由中心展开的折页歌词本；展开后尺寸未实测' }
    },
    materials: {
      slipcase: 'printed matte art paper',
      jewelCase: 'clear polystyrene lid, black tray',
      disc: 'white offset-printed face with spot holographic calligraphy',
      slipcaseSpine: { color: '#151413', ink: '#ece4d6', accent: '#8d7c63', archive: '#171513' }
    },
    components: [
      'paper slipcase (open on one side, fully printed front/back/spine)',
      'clear CD jewel case with black tray',
      '120 mm white-printed CD',
      'fold-out lyric / photo booklet',
      'VCD (second disc, not part of the standard CD tray)'
    ],
    assetOverrides: {
      front: 'refs/qilixiang-front.jpg',
      back: 'refs/qilixiang-back.jpg',
      medium: 'refs/qilixiang-disc.jpg'
    },
    discPrint: 'full',
    sources: [
      'https://www.discogs.com/release/10601608',
      'https://www.jaychou.wiki/composition/cd/04/public.html',
      'http://www.m58.net/product/102/4657.aspx'
    ],
    missing: [
      '滑套与歌词本的官方/实测尺寸',
      '歌词本展开页的无水印高清扫描',
      'VCD 实体件（当前仅建立 CD 主体）'
    ]
  },

  '叶惠美': {
    id: 'jay-chou-yehhuimei-tw-2003-cd-vcd',
    album: '叶惠美',
    artist: '周杰倫',
    edition: '台湾 CD+VCD 初版（纸质全包印刷滑套 + 透明宝石盒 + 黑色托盘 / 黑底歌词写真册）',
    release: {
      label: 'Alfa Music / Sony Music Taiwan',
      date: '2003-07-31',
      source: 'http://www.m58.net/product/102/2481.aspx'
    },
    packaging: 'slipcase-jewel',
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      slipcase: { value: { width: 12.88, height: 14.56, depth: 1.32 }, status: 'estimated', note: '纸质全包外纸套；依据台版 CD+VCD 实拍与盒体比例估算' },
      disc: STANDARD_DISC,
      booklet: { value: { width: 12.0, height: 12.0 }, status: 'estimated', note: '黑底歌词/写真册；页数未实测' }
    },
    materials: {
      slipcase: 'printed matte art paper',
      jewelCase: 'clear polystyrene lid, black tray',
      disc: 'white offset-printed face with metallic silver JAY foil, clear hub',
      slipcaseSpine: { color: '#12100f', ink: '#d8b25c', accent: '#8c2f24', archive: '#141211' }
    },
    components: [
      'paper slipcase (fully printed front/back/spine)',
      'clear CD jewel case with black tray',
      '120 mm white-printed CD with silver foil JAY lettering',
      'black lyric / photo booklet',
      'VCD (second disc, not part of the standard CD tray)'
    ],
    assetOverrides: {
      front: 'refs/yehuimei-front.jpg',
      back: 'refs/yehuimei-back.jpg',
      medium: 'refs/yehuimei-disc.jpg'
    },
    discPrint: 'full',
    sources: [
      'http://www.m58.net/product/102/2481.aspx',
      'https://www.ebay.ca/itm/354109838982',
      'https://m.ftxiacdn.com/item.htm?id=0bOP8bWIBgBrVG7niq',
      'https://biggo.com.tw/s/%E5%91%A8%E6%9D%B0%E5%80%AB+%E8%91%89%E6%83%A0%E7%BE%8E/?p=11'
    ],
    missing: [
      '滑套与歌词册官方/实测尺寸',
      '歌词本逐页无水印高清扫描',
      'VCD 第二碟与碟面'
    ]
  },

  '黑色柳丁': {
    id: 'david-tao-black-tangerine-tw-2002-cd',
    album: '黑色柳丁',
    artist: '陶喆',
    edition: '台湾版 CD（透明宝石盒 + 黑色托盘 + 黑色原装侧标；盘面据唱片实物）',
    release: {
      label: '俠客唱片 (Shock Records)',
      catalogue: 'SCD2005（所据盘面实物）',
      date: '2002-08-09',
      source: 'https://www.cdhkonline.com/product-page/%E9%99%B6%E5%96%86-%E9%BB%91%E8%89%B2%E6%9F%B3%E4%B8%81-%E8%A6%96%E8%81%BD%E5%85%B8%E8%97%8F%E7%89%88-cd-vcd'
    },
    packaging: 'obi-jewel',
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      disc: STANDARD_DISC,
      booklet: STANDARD_BOOKLET
    },
    materials: {
      jewelCase: 'clear polystyrene lid, black tray',
      obi: 'black uncoated paper band, warm cream and amber vertical print',
      disc: 'silver reflective disc with black iris print',
      obiStyle: {
        color: '#0e0d0c',
        edge: '#090909',
        ink: '#efe4cf',
        accent: '#d98a2b',
        artist: '陶喆',
        label: '黑色柳丁',
        year: '2002',
        vertical: '陶喆 黑色柳丁 2002',
        small: '12 TRACKS · SHOCK RECORDS',
        frontRatio: 0.3
      }
    },
    components: [
      'clear CD jewel case with black tray',
      '120 mm silver disc with black eye/iris print',
      'black wrap-around OBI strip (front strip, spine, back strip)',
      'lyric booklet'
    ],
    assetOverrides: {
      front: 'refs/heise-front.jpg',
      back: 'refs/heise-back.jpg',
      medium: 'refs/heise-disc.jpg'
    },
    discPrint: 'clear',
    sources: [
      'https://www.cdhkonline.com/product-page/%E9%99%B6%E5%96%86-%E9%BB%91%E8%89%B2%E6%9F%B3%E4%B8%81-%E8%A6%96%E8%81%BD%E5%85%B8%E8%97%8F%E7%89%88-cd-vcd',
      'https://mobile-phone.taobao.com/chanpin/db4437e7326281d5fcf8bd245e94368c.html',
      'https://biggo.com.tw/s/%E9%99%B6%E5%96%86%20%E9%BB%91%E8%89%B2%E6%9F%B3%E4%B8%81%20%E4%BF%A0%E5%AE%A2'
    ],
    missing: [
      '首版与视听典藏版封底/盘面差异实测',
      '歌词本逐页扫描',
      '长条纸盒 CD+VCD 视听典藏版外盒（当前为单碟标准盒）'
    ]
  },

  "I'm OK": {
    id: 'david-tao-im-ok-tw-1999-cd',
    album: "I'm OK",
    artist: '陶喆',
    edition: '台湾标准版（透明宝石盒 + 蓝色原装侧标；黄黑网点封面）',
    release: {
      label: '俠客唱片 (Shock Records)',
      date: '1999-12-10',
      source: 'http://blog.sina.com.cn/s/blog_929c6261010113lb.html'
    },
    packaging: 'obi-jewel',
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      disc: STANDARD_DISC,
      booklet: STANDARD_BOOKLET
    },
    materials: {
      jewelCase: 'clear polystyrene lid, black tray',
      obi: 'cobalt blue paper band with warm white vertical print',
      disc: 'silver reflective disc with small holographic I\'m ok wordmark',
      obiStyle: {
        color: '#1d4d8f',
        edge: '#163c71',
        ink: '#f4efe3',
        accent: '#efbf2c',
        artist: '陶喆',
        label: "I'm OK",
        year: '1999',
        vertical: "陶喆 I'm OK 1999",
        small: 'SHOCK RECORDS · 11 TRACKS',
        frontRatio: 0.3
      }
    },
    components: [
      'clear CD jewel case with black tray',
      '120 mm silver reflective CD',
      'cobalt blue wrap-around OBI strip',
      'lyric booklet',
      'yellow halftone front / yellow back insert'
    ],
    assetOverrides: {
      front: 'refs/imok-front.jpg',
      medium: 'refs/imok-disc.jpg'
    },
    discPrint: 'clear',
    sources: [
      'http://blog.sina.com.cn/s/blog_929c6261010113lb.html',
      'https://biggo.com.tw/s/%E9%99%B6%E5%96%86%20i\'m%20ok%20%E9%A6%96%E7%89%88',
      'https://www.cdhkonline.com/product-page/%E9%99%B6%E5%96%86-i-m-ok-1',
      'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?origin_type=old_h5&id=3795699531513987152'
    ],
    missing: [
      '封底无水印平扫',
      '歌词本逐页扫描',
      '绿色纸盒精装版（当前按黄封标准版建模）',
      '侧标完整小字未逐一复刻'
    ]
  },

  '太平盛世': {
    id: 'david-tao-great-leap-tw-2005-cd',
    album: '太平盛世',
    artist: '陶喆',
    edition: '台湾首版（透明宝石盒 + 橙黑原装侧标 + 黑底金条印刷盘）',
    release: {
      label: 'EMI 百代唱片',
      date: '2005-01-21',
      source: 'https://biggo.com.tw/s/%E9%99%B6%E5%96%86%20%E5%A4%AA%E5%B9%B3%E7%9B%9B%E4%B8%96%20%E5%B0%88%E8%BC%AF'
    },
    packaging: 'obi-jewel',
    clearTray: true,
    goldDataBack: true,
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      disc: STANDARD_DISC,
      booklet: STANDARD_BOOKLET
    },
    materials: {
      jewelCase: 'clear polystyrene jewel case with clear tray',
      obi: 'amber orange paper band with black edge and gold accent',
      disc: 'matte black offset-printed face with one diagonal champagne-gold holographic foil band; bare gold data side visible through clear tray',
      obiStyle: {
        color: '#d08b2a',
        edge: '#12100e',
        ink: '#19130f',
        accent: '#f0c66e',
        artist: '陶喆',
        label: '太平盛世',
        year: '2005',
        vertical: '陶喆 太平盛世 2005',
        small: 'DAVID TAO · THE GREAT LEAP · EMI',
        frontRatio: 0.3
      }
    },
    components: [
      'clear CD jewel case with clear tray',
      '120 mm matte black disc with diagonal champagne-gold foil band',
      'amber/black wrap-around OBI strip',
      'black lyric booklet'
    ],
    assetOverrides: {
      front: 'refs/taiping-front.jpg'
    },
    discPrint: 'full',
    sources: [
      'https://biggo.com.tw/s/%E9%99%B6%E5%96%86%20%E5%A4%AA%E5%B9%B3%E7%9B%9B%E4%B8%96%20%E5%B0%88%E8%BC%AF',
      'https://biggo.com.tw/s/%E5%A4%AA%E5%B9%B3%E7%9B%9B%E4%B8%96%20%E9%99%B6%E5%96%86%20%E9%BB%83%E9%87%91',
      'https://axiang.cc/archives/463',
      'https://www.bilibili.com/video/BV1NCpg6PEdR/',
      'http://m.8mob.com/item.htm?id=V2dgD2Mhkbkoby0dUg2'
    ],
    missing: [
      '封底无水印平扫（当前为透明托盘 + 金数据面还原）',
      '歌词本逐页平扫（当前使用真实实拍页参考）',
      '预购黄金鉴赏 AVCD 附件',
      '侧标完整小字未逐一复刻'
    ]
  },

  '11月的萧邦': {
    id: 'jay-chou-novembers-chopin-tw-2005-cd-vcd',
    album: '11月的萧邦',
    artist: '周杰倫',
    edition: '台湾阿尔发首版 CD+VCD（纸质外盒 + 内层透明宝石盒 + 底部深色大侧标）',
    release: {
      label: 'Alfa Music / Sony BMG Taiwan',
      date: '2005-11-01',
      source: 'https://www.ebay.ca/itm/386448424717'
    },
    packaging: 'slipcase-jewel',
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      slipcase: { value: { width: 12.98, height: 14.72, depth: 1.4 }, status: 'estimated', note: '阿尔发外纸盒 CD+VCD；按实拍与内盒比例估算' },
      disc: STANDARD_DISC,
      booklet: STANDARD_BOOKLET
    },
    materials: {
      slipcase: 'printed matte art paper outer box with dark bottom band',
      jewelCase: 'clear polystyrene lid, black tray',
      disc: 'CD + VCD (disc print not sourced)',
      slipcaseSpine: { color: '#d9d1c2', ink: '#2b241d', accent: '#702c25', archive: '#d9d1c2' },
      slipcaseBand: {
        heightRatio: 0.305,
        color: '#18151a',
        ink: '#f1ebdf',
        accent: '#b78b73',
        title: 'Jay Chou',
        subtitle: "November's Chopin · 11月的蕭邦",
        small: 'CD + VCD · 2005 ALFA MUSIC'
      }
    },
    components: [
      'printed paper outer box / slipcase with dark bottom band',
      'clear CD jewel case with black tray',
      'CD (Venice cover disc) + VCD (second disc)',
      'lyric booklet',
      'large dark OBI strip across the bottom'
    ],
    assetOverrides: {
      front: 'refs/chopin-front.jpg',
      back: 'refs/chopin-back.jpg'
    },
    discPrint: 'clear',
    sources: [
      'https://www.ebay.ca/itm/386448424717',
      'https://biggo.com.tw/s/%E5%91%A8%E6%9D%B0%E5%80%AB%2011%E6%9C%88%E7%9A%84%E8%95%AD%E9%82%A6%20%E7%B4%99%E7%9B%92',
      'https://biggo.com.tw/s/11%E6%9C%88%E7%9A%84%E8%95%AD%E9%82%A6%20%E5%91%A8%E6%9D%B0%E5%80%AB',
      'https://www.cdhkonline.com/product-page/%E5%91%A8%E6%9D%B0%E5%80%AB-11%E6%9C%88%E7%9A%84%E8%95%AD%E9%82%A6-cd-vcd-%E5%86%8D%E7%89%88'
    ],
    missing: [
      '外纸盒与侧标官方/实测尺寸',
      'CD/VCD 盘面无水印高清扫描（当前为通用盘面）',
      '歌词本逐页与 2006 年月历卡',
      'VCD 第二碟实体件'
    ]
  },

  '盖世英雄': {
    id: 'leehom-wang-heroes-of-earth-tw-2005-cd',
    album: '盖世英雄',
    artist: '王力宏',
    edition: '台湾首版 CD（透明宝石盒 + 金黑原装侧标 + 黑色印刷盘）',
    release: {
      label: 'Sony BMG Music Entertainment (Taiwan)',
      catalogue: '82876782272',
      date: '2005-12-30',
      source: 'https://www.cdhkonline.com/en/product-page/%E7%8E%8B%E5%8A%9B%E5%AE%8F-%E8%93%8B%E4%B8%96%E8%8B%B1%E9%9B%84-%E5%85%A8%E6%96%B0%E6%9C%AA%E9%96%8B%E5%B0%81'
    },
    packaging: 'obi-jewel',
    dimensions: {
      jewelCase: STANDARD_JEWEL,
      disc: STANDARD_DISC,
      booklet: STANDARD_BOOKLET
    },
    materials: {
      jewelCase: 'clear polystyrene lid, black tray',
      obi: 'muted gold paper band with black blocks and deep green accent',
      disc: 'matte black offset-printed face with gold Leehom / 盖世英雄 wordmark',
      obiStyle: {
        color: '#c8a55d',
        edge: '#15130f',
        ink: '#15120f',
        accent: '#2f5b4b',
        artist: '王力宏',
        label: '蓋世英雄',
        year: '2005',
        vertical: '王力宏 蓋世英雄 2005',
        small: 'HEROES OF EARTH · SONY BMG',
        frontRatio: 0.3
      }
    },
    components: [
      'clear CD jewel case with black tray',
      '120 mm matte black disc with gold wordmark',
      'gold/black/green wrap-around OBI strip',
      '24-page photo / lyric booklet (not fully sourced)'
    ],
    assetOverrides: {
      front: 'refs/heroes-front.jpg',
      back: 'refs/heroes-back.jpg',
      medium: 'refs/heroes-disc.jpg'
    },
    discPrint: 'full',
    sources: [
      'https://www.cdhkonline.com/en/product-page/%E7%8E%8B%E5%8A%9B%E5%AE%8F-%E8%93%8B%E4%B8%96%E8%8B%B1%E9%9B%84-%E5%85%A8%E6%96%B0%E6%9C%AA%E9%96%8B%E5%B0%81',
      'https://www.ebay.ph/itm/404729608240',
      'https://xz.997788.com/pr/detail_607_104137717.html',
      'https://m.ftxiacdn.com/item.htm?id=9J6B0JyI5dYZVm04CrZ'
    ],
    missing: [
      '24 页写真/歌词本逐页扫描',
      'DVD 附件与 CD+DVD 外纸盒版',
      '侧标完整小字未逐一复刻'
    ]
  }
};

const NORMALIZED_INDEX = new Map();
function normalizeName(name) {
  return String(name || '')
    .normalize('NFKC')
    .replace(/[\s'’`.\-·•()（）]/g, '')
    .toLowerCase()
    .replace(/蕭/g, '萧')
    .replace(/葉/g, '叶')
    .replace(/蓋/g, '盖');
}

for (const [key, spec] of Object.entries(REFERENCE_SPECS)) {
  NORMALIZED_INDEX.set(normalizeName(key), spec);
  if (spec.album) NORMALIZED_INDEX.set(normalizeName(spec.album), spec);
}

export function referenceSpecFor(album) {
  const name = `${album?.name || album?.album || ''}`.trim();
  if (!name) return null;
  return NORMALIZED_INDEX.get(normalizeName(name)) || null;
}