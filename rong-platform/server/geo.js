/**
 * 区域与业态基础口径（天府新区 9 个街道 / 交易品种 / 重点片区）
 * 说明：街道坐标为街道驻地近似点位，仅用于地图示意，非行政界线数据。
 */

export const STREETS = [
  {
    code: '510190001',
    name: '华阳街道',
    lng: 104.0625,
    lat: 30.5075,
    zone: '华阳城市社区片区',
    tags: ['安置房底商', '集体用房出租', '社区商业'],
    focus: '城市化程度高，以安置房底商、闲置集体用房出租进场交易为重点，把“应进必进”向存量资产延伸。',
    industries: ['commerce', 'labor'],
    intro: '天府新区城市核心区，人口密集、消费场景成熟，适合社区商业、生活服务业与集体经济物业运营。'
  },
  {
    code: '510190002',
    name: '万安街道',
    lng: 104.11,
    lat: 30.49,
    zone: '万安韩婆岭片区',
    tags: ['近郊乡村', '共享院子', '田园办公'],
    focus: '承接城市功能外溢，以闲置农房院落、集体经营性建设用地作价入股和底商出租为重点。',
    industries: ['homestay', 'commerce', 'facility_agri'],
    intro: '紧邻城市功能区，韩婆岭一带保留完整川西林盘形态，是“近处的远方”乡村新场景的集中承载地。'
  },
  {
    code: '510190003',
    name: '正兴街道',
    lng: 104.08,
    lat: 30.44,
    zone: '正兴天府官塘片区',
    tags: ['川西林盘', '非遗文创', '田园办公'],
    focus: '以林盘院落活化、文创与田园办公业态导入为重点，推动整村运营型项目招商。',
    industries: ['homestay', 'commerce'],
    intro: '官塘片区以川西林盘和非遗场景为特色，适合小院经济、文创旅游与总部型田园办公。'
  },
  {
    code: '510190004',
    name: '兴隆街道',
    lng: 104.112,
    lat: 30.41,
    zone: '兴隆农科片区',
    tags: ['农业科技', '智慧农业', '成果转化'],
    focus: '依托农科资源，以智慧农业、设施农业和农业科技成果转化项目为重点。',
    industries: ['facility_agri', 'cold_chain'],
    intro: '农科资源集聚，适合设施农业、育种育苗、智慧农业与农产品加工中试项目落地。'
  },
  {
    code: '510190005',
    name: '煎茶街道',
    lng: 104.152,
    lat: 30.365,
    zone: '煎茶天府老龙片区',
    tags: ['连片农地', '林盘院子', '农旅融合'],
    focus: '农业比重较大，以土地经营权集中连片流转、闲置资产盘活和林盘院落招商为重点。',
    industries: ['facility_agri', 'homestay', 'eco'],
    intro: '农地资源成片，老龙片区保留传统农业与林盘聚落，适合规模化种养与农旅融合项目。'
  },
  {
    code: '510190006',
    name: '新兴街道',
    lng: 104.168,
    lat: 30.465,
    zone: '新兴天府萌宠村片区',
    tags: ['萌宠经济', '自然教育', '亲子研学'],
    focus: '以萌宠经济、自然教育、亲子研学等新业态导入为重点，配套盘活闲置农房与集体建设用地。',
    industries: ['homestay', 'facility_agri'],
    intro: '天府萌宠村片区以宠物友好与自然教育为特色，是新区乡村新消费场景的创新试验田。'
  },
  {
    code: '510190007',
    name: '永兴街道',
    lng: 104.1427,
    lat: 30.3567,
    zone: '永兴南新村片区',
    tags: ['试点街道', '闲置养殖场房', '连片高标准农田'],
    focus: '方案试点街道。10 个村（涉农社区）逐宗建档，重点盘活闲置养殖场房、闲置校舍、安置房底商与连片土地经营权。',
    industries: ['facility_agri', 'cold_chain', 'commerce'],
    intro: '幅员面积 80.2 平方公里，辖 3 个社区、8 个村（含 2 个涉农社区），是“发展集体经济、推动活村兴村”的蹲点试点。'
  },
  {
    code: '510190008',
    name: '籍田街道',
    lng: 104.197,
    lat: 30.313,
    zone: '籍田柑橘公园片区 / 籍田七彩乡村画廊片区',
    tags: ['柑橘产业', '乡村画廊', '林权水域'],
    focus: '以柑橘等特色产业连片经营、集体林权与水域滩涂养殖权交易、乡村画廊整体运营为重点。',
    industries: ['facility_agri', 'eco', 'homestay'],
    intro: '柑橘产业基础好，七彩乡村画廊串联田园景观，适合特色种植、林下经济与乡村休闲项目。'
  },
  {
    code: '510190009',
    name: '太平街道',
    lng: 104.22,
    lat: 30.355,
    zone: '太平桃源归谷片区',
    tags: ['龙泉山', '桃源文旅', '林盘民宿'],
    focus: '依托龙泉山城市森林公园低山丘陵资源，以林地经营权、民宿文旅与片区整体招商为重点。',
    industries: ['homestay', 'eco', 'facility_agri'],
    intro: '地处龙泉山城市森林公园南段，桃产业与山地景观叠加，适合康养休闲、精品民宿与林权流转。'
  }
];

export const STREET_BY_CODE = new Map(STREETS.map((s) => [s.code, s]));
export const STREET_BY_NAME = new Map(STREETS.map((s) => [s.name.replace('街道', ''), s]));

/**
 * 坐标合法性范围（天府新区直管区外包框，略宽于 9 个街道驻地）
 * 用途：后台人工校准保存前的范围校验，避免把点位误标到区外。
 */
export const TFX_GEO_BOUNDS = { minLng: 103.95, maxLng: 104.35, minLat: 30.2, maxLat: 30.6 };

export const INDUSTRIES = [
  { key: 'facility_agri', name: '设施农业', color: '#2f8f5b', desc: '设施种养、规模化农用地经营、育种育苗、高标准农田' },
  { key: 'cold_chain', name: '冷链加工', color: '#2b6cb0', desc: '冷库冷链、初深加工、烘干分拣、仓储物流' },
  { key: 'homestay', name: '民宿文旅', color: '#c2762c', desc: '精品民宿、林盘院子、研学文创、康养休闲' },
  { key: 'commerce', name: '商贸服务', color: '#7b5ea7', desc: '底商商铺、商业综合体、市场门店、社区服务' },
  { key: 'labor', name: '劳务合作', color: '#b4412c', desc: '劳务用工、村级服务队、物业与环卫合作' },
  { key: 'eco', name: '水域林权', color: '#0f8b8d', desc: '水域滩涂养殖权、集体林权与林木所有权' }
];

export const INDUSTRY_BY_KEY = new Map(INDUSTRIES.map((i) => [i.key, i]));
export const INDUSTRY_BY_NAME = new Map(INDUSTRIES.map((i) => [i.name, i]));

export const ZCGLTYPE_NAME = {
  1: '农用地（土地经营权）',
  2: '水域滩涂（塘堰）',
  3: '闲置资产',
  4: '集体林权',
  9: '其他资源',
  20: '其他资源'
};

export const SCALE_BANDS = [
  { key: 's1', name: '5 万元以下', min: 0, max: 50_000 },
  { key: 's2', name: '5—20 万元', min: 50_000, max: 200_000 },
  { key: 's3', name: '20—50 万元', min: 200_000, max: 500_000 },
  { key: 's4', name: '50—200 万元', min: 500_000, max: 2_000_000 },
  { key: 's5', name: '200 万元以上', min: 2_000_000, max: Infinity }
];

export function scaleBand(amount) {
  if (!Number.isFinite(amount) || amount <= 0) return { key: 's0', name: '价格面议' };
  const b = SCALE_BANDS.find((x) => amount >= x.min && amount < x.max);
  return b ? { key: b.key, name: b.name } : { key: 's5', name: '200 万元以上' };
}
