import { STREET_BY_CODE, STREET_BY_NAME, STREETS, scaleBand } from './geo.js';

const MU_TO_SQM = 666.6667;

const RULES = [
  { key: 'labor', re: /劳务|用工|服务队|保洁|环卫|物业合作/ },
  { key: 'cold_chain', re: /冷链|冷库|冻库|气调|加工|烘干|分拣|仓储|物流|厂房|车间|分拣中心/ },
  { key: 'homestay', re: /民宿|文旅|旅游|景区|酒店|客栈|露营|研学|文创|康养|院子|农家乐|观光|田园|书院|非遗|艺术|度假|营地/ },
  { key: 'commerce', re: /商铺|商业|综合体|市场|门面|店面|超市|餐饮|办公|底商|卖场|农贸|配套用房|物管用房|驿站|铺面|商住/ },
  { key: 'facility_agri', re: /大棚|温室|设施|育苗|智慧农业|种植|养殖|果园|蔬菜|花卉|苗圃|草莓|葡萄|柑橘|猕猴桃|水稻|粮油|农场|农业|耕地|园地|农用地|土地经营权|高标准农田|养殖场|鱼塘|塘堰/ }
];

const TYPE_FALLBACK = { 1: 'facility_agri', 2: 'eco', 3: 'commerce', 4: 'eco', 9: 'facility_agri', 20: 'commerce' };

export function classifyIndustry(row) {
  const name = row.xmname || '';
  for (const r of RULES) if (r.re.test(name)) return r.key;
  const t = String(row.zcgltype || '');
  return TYPE_FALLBACK[t] || 'commerce';
}

/** 从行政区划代码 / 名称 / 地址中识别街道 */
export function detectStreet(row) {
  const parts = String(row.xzqh || '').split(',');
  const code = parts[3];
  if (code && STREET_BY_CODE.has(code)) {
    return STREET_BY_CODE.get(code);
  }
  const text = `${row.xmname || ''}${row.zladdress || ''}${row.name || ''}`;
  for (const s of STREETS) {
    if (text.includes(s.name)) return s;
  }
  return { code: 'unknown', name: '未归属街道', lng: null, lat: null, zone: '', industries: [] };
}

/** 识别村（社区）：优先取“街道”之后的地名 */
export function detectVillage(row) {
  const text = `${row.zladdress || ''}${row.xmname || ''}`;
  let m = text.match(/街道\s*([\u4e00-\u9fa5]{1,8}?(?:村|社区))/);
  if (m) return m[1];
  m = text.match(/([\u4e00-\u9fa5]{2,8}?(?:村|社区))/);
  if (m) return m[1];
  return '';
}

/** 面积：区分亩 / 平方米，并统一换算亩当量（含源站明显异常值剔除） */
const MAX_REASONABLE_MU = 100000; // 单宗超过 10 万亩视为源站录入异常，不参与汇总

function areaOf(name = '', zcgltype = '', rawValue = 0) {
  const raw = Number(rawValue || 0) || 0;
  const looksSqm = /㎡|平米|平方米/.test(name) || (String(zcgltype) === '3' && !/亩/.test(name));
  if (!raw) return { area: 0, areaUnit: looksSqm ? '㎡' : '亩', areaMu: 0 };
  if (looksSqm) return { area: raw, areaUnit: '㎡', areaMu: +(raw / MU_TO_SQM).toFixed(2) };
  if (raw > MAX_REASONABLE_MU) return { area: raw, areaUnit: '亩', areaMu: 0, invalid: true };
  return { area: raw, areaUnit: '亩', areaMu: raw };
}

export function normalizeArea(row) {
  return areaOf(row.xmname, row.zcgltype, row.mj || row.mjByMu);
}

const EQUITY_RE = /作价入股|入股/;
const LAND_TYPES = new Set(['1', '2', '4']);

/**
 * 挂牌价格口径归一：源站 gpjgdw 编码与文本单位并不一致（文本恒为“元/亩/年”），
 * 这里按编码 + 品种语义推断口径，并给出可汇总的“年化金额”。
 * 农用地/水域/林权若出现“元/年”且折算每亩不足 100 元，判定为“元/亩/年”录入。
 */
export function normalizePrice(row, areaMu) {
  const price = Number(row.gpjg || 0) || 0;
  const dw = String(row.gpjgdw || '');
  const name = row.xmname || '';
  const zcgltype = String(row.zcgltype || '');
  if (!price) return { price: null, priceUnit: '价格面议', annual: null, amount: null };

  if (EQUITY_RE.test(name)) {
    return { price, priceUnit: '元（作价入股总额）', annual: null, amount: price };
  }
  switch (dw) {
    case '3':
    case '4': {
      const annual = +(price * areaMu).toFixed(2);
      return { price, priceUnit: '元/亩/年', annual, amount: annual };
    }
    case '2':
    case '8': {
      if (dw === '2' && LAND_TYPES.has(zcgltype) && areaMu >= 10 && price / areaMu < 100) {
        const annual = +(price * areaMu).toFixed(2);
        return { price, priceUnit: '元/亩/年（原表计为元/年，按每亩折算）', annual, amount: annual };
      }
      return { price, priceUnit: '元/年', annual: price, amount: price };
    }
    case '1':
      return { price, priceUnit: '元（一次性）', annual: null, amount: price };
    default:
      return { price, priceUnit: '按源站口径', annual: null, amount: price };
  }
}

export function ownerTypeOf(name = '') {
  if (/股份经济合作|经济合作社|集体经济组织/.test(name)) return '集体经济组织';
  if (/村民委员会|居民委员会|村委会|居委会/.test(name)) return '村（社区）';
  if (/公司|集团|企业|合作社|农场/.test(name)) return '经营主体';
  return '其他';
}

export function statusOf(row, hasDeal, now = Date.now()) {
  const t = (s) => (s ? Date.parse(s) : NaN);
  const bidStart = t(row.bidStartTime);
  const bidEnd = t(row.bidEndTime);
  const applyEnd = t(row.applyEndTime);
  if (hasDeal) return '已成交';
  if (Number.isFinite(bidEnd) && now > bidEnd) return '已结束';
  if (Number.isFinite(bidStart) && Number.isFinite(bidEnd) && now >= bidStart && now <= bidEnd) return '竞价中';
  if (Number.isFinite(applyEnd) && now <= applyEnd) return '报名中';
  return '挂牌中';
}

const stripHtml = (s = '') =>
  String(s)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

export function summaryFromNotice(html) {
  const text = stripHtml(html);
  if (!text) return '';
  const cut = text.slice(0, 320);
  return cut.length < text.length ? `${cut}…` : cut;
}

/** 源站图片路径 → 可访问绝对地址 */
export function imageUrl(src, base) {
  if (!src) return null;
  if (/^https?:\/\//i.test(src)) return src;
  return `${base}${src.startsWith('/') ? '' : '/'}${src}`;
}

/** 列表项 → 入库行 */
export function normalizeProject(raw, cfg) {
  const street = detectStreet(raw);
  const { area, areaUnit, areaMu } = normalizeArea(raw);
  const price = normalizePrice(raw, areaMu);
  const industry = classifyIndustry(raw);
  const band = scaleBand(price.amount);
  const images = (raw.cqjyXmtpList || [])
    .map((p) => imageUrl(p.url || p.tp, cfg.source.imageBase))
    .filter(Boolean)
    .slice(0, 6);

  return {
    zcfxxid: String(raw.zcfxxid),
    xmbh: raw.xmbh || '',
    xmname: raw.xmname || '',
    street_code: street.code,
    street: street.name,
    zone: street.zone || '',
    village: detectVillage(raw, street.name),
    zcgltype: String(raw.zcgltype || ''),
    zctype: String(raw.zctype || ''),
    industry,
    scale_band: band.key,
    area,
    area_unit: areaUnit,
    area_mu: areaMu,
    term_years: Number(raw.zcqx) || null,
    price: price.price,
    price_unit: price.priceUnit,
    annual_amount: price.annual,
    amount: price.amount,
    owner_name: raw.name || '',
    owner_type: ownerTypeOf(raw.name || ''),
    address: raw.zladdress || '',
    publish_at: raw.fbsj || raw.creatdate || null,
    apply_start: raw.applyStartTime || null,
    apply_end: raw.applyEndTime || null,
    bid_start: raw.bidStartTime || null,
    bid_end: raw.bidEndTime || null,
    images: JSON.stringify(images),
    image_count: images.length,
    is_key: raw.sfzd === 1 || raw.sftj === 1 ? 1 : 0,
    updated_at: new Date().toISOString()
  };
}

/** 成交公示 → 入库行 */
export function normalizeDeal(raw) {
  const street = detectStreet(raw);
  const name = raw.xmname || '';
  const zcgltype = String(raw.zcgltype || '');
  const { areaMu } = areaOf(name, zcgltype, raw.countmj);
  const dw = String(raw.gpjgdw || '');
  const listPrice = Number(raw.gpjg || 0) || 0;
  const dealPrice = Number(raw.transactionValue || 0) || 0;

  let priceUnit;
  if (EQUITY_RE.test(name)) priceUnit = '元（作价入股总额）';
  else if (dw === '3' || dw === '4') priceUnit = '元/亩/年';
  else if (dw === '1') priceUnit = '元（一次性）';
  else if (LAND_TYPES.has(zcgltype) && areaMu >= 10 && dealPrice > 0 && dealPrice / areaMu < 100) priceUnit = '元/亩/年';
  else priceUnit = '元/年';

  const scale = priceUnit === '元/亩/年' ? areaMu : 1;
  // 溢价率只对租金类口径计算（元/亩/年、元/年）；作价入股与一次性转让不构成“溢价”
  const premiumEligible = priceUnit === '元/亩/年' || priceUnit === '元/年';
  const premium = premiumEligible && listPrice > 0 && dealPrice > 0
    ? +(((dealPrice - listPrice) / listPrice) * 100).toFixed(2)
    : null;

  return {
    id: `${raw.cqjyZcfxxId || raw.xmbh}_${raw.xmbh || ''}`,
    project_id: raw.cqjyZcfxxId ? String(raw.cqjyZcfxxId) : null,
    xmbh: raw.xmbh || '',
    xmname: name,
    street_code: street.code,
    street: street.name,
    zcgltype,
    industry: classifyIndustry({ xmname: name, zcgltype }),
    area_mu: areaMu,
    price_unit: priceUnit,
    list_price: listPrice || null,
    deal_price: dealPrice || null,
    deal_amount: dealPrice ? +(dealPrice * scale).toFixed(2) : null,
    list_amount: listPrice ? +(listPrice * scale).toFixed(2) : null,
    premium,
    winner: raw.jjrxm || '',
    owner_name: raw.name || '',
    deal_at: raw.cjsj || null,
    updated_at: new Date().toISOString()
  };
}

export { stripHtml };
