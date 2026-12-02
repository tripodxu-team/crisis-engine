import { BookOpen, X } from 'lucide-react';
import React, { useState } from 'react';

interface GlossaryTerm {
  term: string;
  era: string;
  formula?: string;
  summary: string;
}

const TERMS: GlossaryTerm[] = [
  {
    term: '基线锚定残差定价模型 (Baseline-Anchored Perturbation)',
    era: '引擎核心',
    formula: 'P_sim(t) = P_hist(t) · exp(Δx_impact + Δx_contagion + Δx_macro + Δx_regime)',
    summary:
      '零干预时残差严格为 0，100% 忠于真实史实；玩家一旦执行大额订单、机构救助或货币政策调控，四类内生残差实时演化，驱动可解释的平行宇宙分叉；将耦合系数 α 调至 0 即切换为完全脱离历史价格锚的纯内生 ABM 沙盘。',
  },
  {
    term: 'Eisenberg-Noe 银行间清算与 DebtRank',
    era: '传染核心',
    formula: 'p* = min(p̄, max(0, e + Πᵀ p*))',
    summary:
      '给定全市场同业拆借与 Repo 负债矩阵 L_ij 和外部现金流 e_i，通过 Tarski 不动点迭代精确求解唯一清算支付向量 p*，并叠加共同持仓折价抛售（Fire-Sale）与 DebtRank 压力溢出。',
  },
  {
    term: 'Almgren-Chriss 平方根市场冲击',
    era: '微观结构',
    formula: 'ΔP/P = η·σ·√(Q/V) + γ·(Q/ADV)',
    summary:
      '大额成交不仅产生随时间衰减的临时流动性滑点，还会留下改变后续均衡价格的永久信息冲击，危机期流动性枯竭会成倍放大砸盘踩踏。',
  },
  {
    term: 'Call Money 与 150 分钟纸带滞后 (1929)',
    era: '1929 大萧条',
    summary:
      '1929 年纽交所允许最低 10% 保证金（10 倍杠杆），资金来自按日浮动的隔夜经纪商拆借（Call Money，利率一度飙升至 20%）。10 月 29 日黑色星期二成交 1641 万股，纸带行情延迟逾 2.5 小时，投资人看到的价格已是数小时前。',
  },
  {
    term: 'ABX.HE、CDO 瀑布与高斯连接函数相关性崩塌 (2008)',
    era: '2008 次贷',
    summary:
      'CDO 将次级房贷打包分层，损失自下而上按 Attachment/Detachment 吸收。当全美房价同步下跌导致默认相关性 ρ 骤升，单因子高斯连接函数（Vasicek Copula）显示原本 AAA 级优先层也会瞬间击穿。',
  },
  {
    term: 'Repo Haircut 螺旋与主经纪商资产冻结 (2008)',
    era: '2008 次贷',
    summary:
      '投行高度依赖隔夜三方回购（Repo）滚续资金。恐慌期抵押品折扣率（Haircut）飙升等同于银行挤兑；雷曼破产时，对冲基金存放在主经纪商的再抵押（Rehypothecated）现金与抵押品被长期冻结。',
  },
  {
    term: '组合保险正反馈螺旋 (Portfolio Insurance, 1987)',
    era: '1987 股灾',
    summary:
      '1987 年机构大规模采用动态 Delta 对冲策略复制看跌期权：市场越跌，程序化算法自动卖出越多股指期货，在无熔断机制下形成自我强化的单日 -22.61% 闪崩。',
  },
  {
    term: '固定汇率锚消耗与外币债务错配 (1997)',
    era: '1997 亚洲风暴',
    summary:
      '当本币高估且存在巨额短债外币借贷，投机基金通过做空远期本币消耗央行净外汇储备。一旦储备跌破防线被迫脱钩贬值，本土企业美元债务瞬间翻倍并引发跨国传染。',
  },
  {
    term: 'HTM 持有至到期久期错配与数字挤兑 (2023 SVB)',
    era: '2023 SVB',
    summary:
      '银行将大量短期未保险活期存款配置于长期低息国债/MBS 并计入 HTM 掩盖账面浮亏。加息导致债券市价深跌，社交媒体加速 92% 未保险储户在 48 小时内提空银行。',
  },
];

export const GlossaryModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [query, setQuery] = useState('');
  if (!open) return null;

  const filtered = TERMS.filter(
    (t) =>
      !query.trim() ||
      t.term.toLowerCase().includes(query.toLowerCase()) ||
      t.summary.toLowerCase().includes(query.toLowerCase()) ||
      t.era.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(0,0,0,0.72)',
        display: 'grid',
        placeItems: 'center',
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        className="panel"
        style={{ width: 'min(820px, 95vw)', maxHeight: '84vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <span>
            <BookOpen size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            CRISIS ENGINE 金融模型与历史危机机制百科
          </span>
          <button className="btn" style={{ padding: '3px 7px' }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border-subtle)' }}>
          <input
            type="text"
            className="ctrl-input"
            style={{ width: '100%' }}
            placeholder="搜索金融术语、危机机制或定量算法（如 Eisenberg / Copula / Call Money / Repo / 1987）..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="scroll-box" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtered.map((item) => (
            <div
              key={item.term}
              style={{
                padding: '12px 14px',
                background: 'var(--bg-surface-2)',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <strong style={{ fontSize: 13 }}>{item.term}</strong>
                <span className="badge badge-cf">{item.era}</span>
              </div>
              {item.formula && (
                <div
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--accent-primary)',
                    background: 'var(--bg-canvas)',
                    padding: '4px 8px',
                    borderRadius: 4,
                    marginBottom: 6,
                  }}
                >
                  {item.formula}
                </div>
              )}
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {item.summary}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
