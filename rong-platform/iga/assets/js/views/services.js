import { get } from '../api.js';
import { esc, num, emptyBox } from '../ui.js';

const FAQ = [
  {
    q: '闲置农房、养殖场房能不能改用途？',
    a: '需符合国土空间规划与村庄规划。用于民宿、餐饮、加工等经营性用途的，一般要办理规划许可、消防与环保等手续；平台在项目包装阶段即同步核查规划管控与审批状态，把“能不能改、怎么改”讲在前面，避免挂牌后无法落地。'
  },
  {
    q: '项目进场交易要不要审批？',
    a: '集体资产处置须履行民主决策程序，重大事项经成员大会或成员代表大会讨论决定，并按规定报街道和行业主管部门审核把关。农交所只做服务、不做替代，负责挂牌辅导、公告发布、组织竞价与出具鉴证。'
  },
  {
    q: '闲置资产盘活的补贴怎么领？',
    a: '省级支持政策拟对通过农村产权交易平台盘活的农村经营性闲置资产，给予承租人、投资人单宗不超过 5000 元的补贴。平台负责政策告知、材料辅导与申报跟踪，具体标准以正式发文为准。'
  },
  {
    q: '租金怎么定、怎么防止低价发包？',
    a: '出租、入股、转让原则上进场公开交易，通过公开竞价发现价格；涉及资产价值认定的先行评估。合同使用国家部委示范文本，逐项约定租金支付时间与方式、租金调整机制、逾期违约金与合同解除条件。'
  },
  {
    q: '交易服务费怎么收？',
    a: '农村土地经营权交易服务费按一年期租金作为计费基数，不再按合同总金额计收；集体作为转出方的项目免收交易服务费；标的额较小、程序简单的项目适用绿色通道，简化材料、压缩时限。'
  },
  {
    q: '承包地二轮到期后，原来的流转关系还有效吗？',
    a: '延包不改变已依法形成的流转关系。对原承租方履约良好的，可采取公开协商、同等条件下优先的方式续租，通过绿色通道完成备案和鉴证；不再续租的，提前组织重新挂牌，确保土地不撂荒、收益不中断。'
  },
  {
    q: '出现欠租怎么办？',
    a: '平台提供合同、交易档案与鉴证材料，配合街道、村集体协商处理或依法维权；对解除合同的地块优先通过平台重新挂牌，挂牌时把地上设施、在种作物一并纳入处置方案，减少集体损失；违约主体记入平台交易信用记录。'
  },
  {
    q: '集体建设用地一定要出让吗？',
    a: '不一定。具备入市条件的走集体经营性建设用地入市；暂不具备条件的，可走作价入股——集体以土地使用权入股取得股权、按约定分红，土地所有权不转移，股权可依法流转、探索退出。'
  }
];

export async function render(view) {
  view.innerHTML = `
    <div class="wrap">
      <div class="section-head" style="padding-top:20px">
        <div>
          <h2>办事指南</h2>
          <p>平台按评估、测绘、设计、法律、财税、运营等类别建立服务机构库，村集体有需要时由农交所从库中推荐，并全程做好挂牌辅导、公告发布、报名竞价、合同签订与交割结算等帮办服务。</p>
        </div>
        <a class="more" href="#/demands?post=1">提交办事需求 →</a>
      </div>

      <div class="filterbar">
        <div class="filter-line">
          <span class="filter-label">服务类别</span>
          <div class="chip-row" id="sCat"><button class="chip sm active" data-cat="">全部</button></div>
        </div>
      </div>

      <div id="sList" style="margin-top:16px"></div>

      <section class="section">
        <div class="section-head">
          <div><h2>办事流程</h2><p>从摸底建档到交割结算，村集体按清单准备材料，其余环节由平台跟办。</p></div>
        </div>
        <div class="panel">
          <div class="panel-body">
            <div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px" id="flowGrid">
              ${[
                ['摸底建档', '一宗一档，形成资源、问题、措施三张清单'],
                ['包装入库', '区位、配套、准入、成本、收益测算'],
                ['挂牌公告', '统一文本，公告发布与报名组织'],
                ['公开竞价', '全程留痕，结果公开'],
                ['合同签订', '示范文本，条款逐项明确'],
                ['交割与鉴证', '出具鉴证书，对接金融与档案服务']
              ]
                .map(
                  (s, i) => `<div style="background:#f6f9fd;border:1px solid #e3e9f2;border-radius:10px;padding:12px">
                    <div class="mono" style="color:#f29225;font-size:var(--fs-2xs)">STEP ${i + 1}</div>
                    <b style="display:block;font-size:var(--fs-sm);margin:4px 0 4px">${esc(s[0])}</b>
                    <span class="small muted" style="line-height:1.6">${esc(s[1])}</span>
                  </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </section>

      <section class="section" style="padding-bottom:30px">
        <div class="section-head">
          <div><h2>常见问题</h2><p>基层问得最多的问题整理为简明问答，减少重复咨询与往返办理。</p></div>
          <span class="hint">服务热线 028-64572723</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          ${FAQ.map(
            (f) => `<details class="panel" style="padding:0">
              <summary style="cursor:pointer;padding:14px 16px;font-size:var(--fs-md);font-weight:500;list-style:none;display:flex;justify-content:space-between;gap:10px">
                <span>${esc(f.q)}</span><span class="muted">＋</span>
              </summary>
              <div style="padding:0 16px 16px;font-size:var(--fs-sm);color:#465268;line-height:1.85">${esc(f.a)}</div>
            </details>`
          ).join('')}
        </div>
      </section>
    </div>
  `;

  const listEl = document.getElementById('sList');
  let all = [];
  const st = { cat: '' };

  const renderList = () => {
    const items = st.cat ? all.filter((s) => s.category === st.cat) : all;
    if (!items.length) {
      listEl.innerHTML = emptyBox('暂无机构', '');
      return;
    }
    listEl.innerHTML = `<div class="cards">
      ${items
        .map(
          (s) => `<article class="panel">
            <div class="panel-body">
              <div class="flex between center gap-8">
                <span class="badge badge-dealt">${esc(s.category)}</span>
              </div>
              <h3 style="font-size:var(--fs-lg);margin:10px 0 6px">${esc(s.name)}</h3>
              <p class="small" style="color:#465268;line-height:1.75">${esc(s.intro)}</p>
              <div class="ktags mt-12">${(s.strengths || []).map((x) => `<span class="ktag">${esc(x)}</span>`).join('')}</div>
              <div class="hr-dashed"></div>
              <div class="flex between center">
                <span class="small muted">${esc(s.org)}</span>
                <a class="btn btn-ghost btn-sm" href="tel:${esc(s.phone)}">对接咨询</a>
              </div>
            </div>
          </article>`
        )
        .join('')}
    </div>`;
  };

  try {
    const data = await get('/services');
    all = data.items;
    document.getElementById('sCat').innerHTML =
      `<button class="chip sm active" data-cat="">全部</button>` +
      data.categories.map((c) => `<button class="chip sm" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    document.getElementById('sCat').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      st.cat = b.dataset.cat;
      document.querySelectorAll('#sCat .chip').forEach((c) => c.classList.toggle('active', c === b));
      renderList();
    });
    renderList();
  } catch (e) {
    listEl.innerHTML = emptyBox('机构库加载失败', e.message);
  }
}
