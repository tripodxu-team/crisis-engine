import { FlaskConical, Shield, Sliders, Upload, Zap } from 'lucide-react';
import React, { useState } from 'react';
import { MonteCarloFanChart } from '../components/MonteCarloFanChart.js';
import { useSimStore } from '../store/useSimStore.js';

export const SimulationLabView: React.FC = () => {
  const { pack, snapshot, dispatchCommand, importCustomPack } = useSimStore();
  const [rateInput, setRateInput] = useState<string>('1.0');
  const [shockPct, setShockPct] = useState<string>('-12');
  const [shockInstId, setShockInstId] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);

  if (!pack || !snapshot) return null;

  const targetInst = shockInstId || pack.manifest.benchmarkInstrumentId;
  const centralBank = Object.values(snapshot.entities).find((e) => e.roleType === 'CENTRAL_BANK');
  const clobVenue = pack.venues.find((v) => v.venueType === 'CLOB');
  const peggedVenue = pack.venues.find((v) => v.venueType === 'PEGGED_FX');
  const latest = snapshot.history[snapshot.history.length - 1];

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await importCustomPack(parsed);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
    e.target.value = '';
  };

  // Build 4-residual decomposition SVG
  const width = 760;
  const height = 220;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const hist = snapshot.history;
  const allRes = hist.flatMap((h) => [h.residualImpact, h.residualContagion, h.residualMacro, h.residualRegime]);
  const maxAbs = Math.max(0.05, ...allRes.map((v) => Math.abs(v)));
  const toX = (i: number) => padL + (hist.length <= 1 ? plotW : (i / (hist.length - 1)) * plotW);
  const toY = (v: number) => padT + plotH / 2 - (v / maxAbs) * (plotH / 2);

  const lineFor = (getter: (h: (typeof hist)[number]) => number) =>
    hist.map((h, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(getter(h)).toFixed(1)}`).join(' ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <MonteCarloFanChart />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(440px, 1.25fr) minmax(360px, 1fr)', gap: 14, alignItems: 'start' }}>
      {/* Left: Live 4-Residual Dynamics Decomposition + Coupling Anchor */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="panel">
          <div className="panel-header">
            <span>
              <FlaskConical size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              反事实动力学四维残差分解 (Log-Price Residuals)
            </span>
            <span className="mono">
              α = {snapshot.couplingAlpha.toFixed(2)} ({snapshot.couplingAlpha === 0 ? '纯内生无锚' : '基线锚定混合'})
            </span>
          </div>
          <div style={{ padding: 14 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 11, marginBottom: 8 }} className="mono">
              <span style={{ color: '#f59e0b' }}>■ 订单流冲击 Δx_impact ({latest ? (latest.residualImpact * 100).toFixed(2) : '0.00'}%)</span>
              <span style={{ color: '#f43f5e' }}>■ 系统传染 Δx_contagion ({latest ? (latest.residualContagion * 100).toFixed(2) : '0.00'}%)</span>
              <span style={{ color: '#22d3ee' }}>■ 宏观反馈 Δx_macro ({latest ? (latest.residualMacro * 100).toFixed(2) : '0.00'}%)</span>
              <span style={{ color: '#10b981' }}>■ 制度/冲击 Δx_regime ({latest ? (latest.residualRegime * 100).toFixed(2) : '0.00'}%)</span>
            </div>

            <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
              <line x1={padL} y1={toY(0)} x2={width - padR} y2={toY(0)} stroke="var(--border-strong)" strokeDasharray="4 4" />
              <text x={padL - 8} y={padT + 8} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
                +{(maxAbs * 100).toFixed(1)}%
              </text>
              <text x={padL - 8} y={toY(0) + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
                0%
              </text>
              <text x={padL - 8} y={padT + plotH} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
                -{(maxAbs * 100).toFixed(1)}%
              </text>

              {hist.length > 1 && (
                <>
                  <path d={lineFor((h) => h.residualImpact)} fill="none" stroke="#f59e0b" strokeWidth={2} />
                  <path d={lineFor((h) => h.residualContagion)} fill="none" stroke="#f43f5e" strokeWidth={2} />
                  <path d={lineFor((h) => h.residualMacro)} fill="none" stroke="#22d3ee" strokeWidth={2} />
                  <path d={lineFor((h) => h.residualRegime)} fill="none" stroke="#10b981" strokeWidth={2} />
                </>
              )}
            </svg>

            {/* Real-time Coupling Alpha Slider */}
            <div style={{ marginTop: 12, padding: 12, background: 'var(--bg-surface-2)', borderRadius: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                <strong>历史基线锚定耦合系数 (Coupling α)</strong>
                <span className="mono" style={{ color: 'var(--accent-primary)' }}>
                  α = {snapshot.couplingAlpha.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={snapshot.couplingAlpha}
                style={{ width: '100%' }}
                onChange={(e) =>
                  void dispatchCommand(
                    { type: 'SET_COUPLING_ALPHA', couplingAlpha: Number(e.target.value) },
                    `历史耦合系数 α 已实时调整为 ${Number(e.target.value).toFixed(2)}`
                  )
                }
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-muted)' }}>
                <span>0.00 = 纯内生 ABM + 宏观涌现（完全脱离史实价格锚）</span>
                <span>1.00 = 强历史基线锚定</span>
              </div>
            </div>
          </div>
        </div>

        {/* Custom ScenarioPack Importer — Universal Engine Proof */}
        <div className="panel">
          <div className="panel-header">
            <span>
              <Upload size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              热加载自定义金融场景包 (ScenarioPack JSON)
            </span>
          </div>
          <div style={{ padding: 14, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            本引擎底层不包含任何年份或机构硬编码。你可以上传任意符合 <code>@crisis/scenario-sdk</code> 契约的自定义金融场景包 JSON（例如 1987 股灾、1997 亚洲金融风暴、或自定义加密货币/国债危机），引擎将立即完成 Zod 校验并热启动完整仿真。
            <div style={{ marginTop: 12 }}>
              <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
                <Upload size={14} /> 选择并热加载 ScenarioPack JSON
                <input
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleFileImport(e)}
                />
              </label>
            </div>
            {importError && (
              <div className="down" style={{ marginTop: 8 }}>
                {importError}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right: Central Bank Policy & God-Mode Shock Controls */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <Sliders size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            央行政策与沙盘实时干预控制台
          </span>
        </div>
        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Policy Rate Intervention */}
          <div style={{ padding: 12, background: 'var(--bg-surface-2)', borderRadius: 6 }}>
            <div className="kpi-label">1. 央行政策利率调控 ({pack.manifest.policyRateMacroKey})</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input
                type="number"
                step="0.25"
                className="ctrl-input mono"
                style={{ width: 95 }}
                value={rateInput}
                onChange={(e) => setRateInput(e.target.value)}
              />
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={snapshot.mode === 'OBSERVATORY'}
                onClick={() =>
                  void dispatchCommand(
                    {
                      type: 'SET_POLICY_RATE',
                      actorEntityId: centralBank?.id ?? snapshot.playerEntityId,
                      newRatePct: Number(rateInput),
                    },
                    `政策利率已调整为 ${Number(rateInput).toFixed(2)}%，宏观反馈与债券估值立即传导！`
                  )
                }
              >
                设定政策利率 (%)
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              {['0.25', '1.50', '4.00', '7.50'].map((r) => (
                <button key={r} className="btn mono" style={{ flex: 1, fontSize: 10, padding: '3px 4px' }} onClick={() => setRateInput(r)}>
                  {r}%
                </button>
              ))}
            </div>
          </div>

          {/* Systemic Liquidity & Deposit Insurance */}
          <div style={{ padding: 12, background: 'var(--bg-surface-2)', borderRadius: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="kpi-label">2. 系统性防火墙（流动性窗口 / 存款担保 / 规则）</div>
            <button
              className="btn btn-up"
              disabled={snapshot.mode === 'OBSERVATORY' || !centralBank}
              onClick={() =>
                centralBank &&
                void dispatchCommand(
                  {
                    type: 'LAUNCH_LIQUIDITY_FACILITY',
                    centralBankEntityId: centralBank.id,
                    budget: 100_000_000_000,
                    haircutReliefPct: 0.35,
                  },
                  '已启动紧急流动性贴现窗口（$100B + 折扣率缓释 35%）！'
                )
              }
            >
              <Shield size={14} /> 启动最后贷款人窗口 (降低 Repo/抵押折扣)
            </button>

            <button
              className="btn btn-up"
              disabled={snapshot.mode === 'OBSERVATORY'}
              onClick={() =>
                void dispatchCommand(
                  {
                    type: 'GUARANTEE_DEPOSITS',
                    actorEntityId: centralBank?.id ?? snapshot.playerEntityId,
                    insuredRatio: 1.0,
                  },
                  '已宣布 100% 全额银行存款政府担保，挤兑外逃因子大幅下降！'
                )
              }
            >
              宣布 100% 全额存款担保 (止住银行挤兑)
            </button>

            {clobVenue && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button
                  className="btn"
                  disabled={snapshot.mode === 'OBSERVATORY'}
                  onClick={() =>
                    void dispatchCommand(
                      {
                        type: 'TOGGLE_SHORT_BAN',
                        actorEntityId: centralBank?.id ?? snapshot.playerEntityId,
                        venueId: clobVenue.id,
                        sector: 'FINANCIALS',
                        enabled: !snapshot.venues[clobVenue.id]?.shortSaleBanSectors.includes('FINANCIALS'),
                      },
                      '已切换金融板块卖空禁令！'
                    )
                  }
                >
                  {snapshot.venues[clobVenue.id]?.shortSaleBanSectors.includes('FINANCIALS')
                    ? '解除金融股禁空令'
                    : '实施金融股禁空令'}
                </button>
                <button
                  className="btn"
                  disabled={snapshot.mode === 'OBSERVATORY'}
                  onClick={() =>
                    void dispatchCommand(
                      {
                        type: 'SET_MARGIN_POLICY',
                        actorEntityId: centralBank?.id ?? snapshot.playerEntityId,
                        initialMarginRatio: 0.5,
                        maintenanceMarginRatio: 0.3,
                      },
                      '已将全市场初始/维持保证金上调至 50% / 30%！'
                    )
                  }
                >
                  强制保证金提高至 50%
                </button>
              </div>
            )}

            {peggedVenue && (
              <button
                className="btn btn-down"
                disabled={snapshot.mode === 'OBSERVATORY' || snapshot.venues[peggedVenue.id]?.pegBroken}
                onClick={() =>
                  void dispatchCommand(
                    {
                      type: 'BREAK_FX_PEG',
                      actorEntityId: centralBank?.id ?? snapshot.playerEntityId,
                      venueId: peggedVenue.id,
                    },
                    `已主动退出 ${peggedVenue.name} 固定锚定制度！`
                  )
                }
              >
                {snapshot.venues[peggedVenue.id]?.pegBroken ? '固定汇率/金本位已退出' : `主动退出 ${peggedVenue.name}`}
              </button>
            )}
          </div>

          {/* Direct Exogenous Market / Panic Shock Injection */}
          <div style={{ padding: 12, background: 'var(--bg-surface-2)', borderRadius: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="kpi-label">3. 上帝视角外生冲击注入 (压力测试)</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <select
                className="ctrl-select"
                style={{ flex: 1 }}
                value={targetInst}
                onChange={(e) => setShockInstId(e.target.value)}
              >
                {pack.instruments.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.symbol} — {i.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                className="ctrl-input mono"
                style={{ width: 76 }}
                value={shockPct}
                onChange={(e) => setShockPct(e.target.value)}
              />
              <span className="mono muted" style={{ alignSelf: 'center', fontSize: 11 }}>
                %
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <button
                className="btn btn-down"
                disabled={snapshot.mode === 'OBSERVATORY'}
                onClick={() =>
                  void dispatchCommand(
                    {
                      type: 'INJECT_PRICE_SHOCK',
                      instrumentId: targetInst,
                      pctChange: Number(shockPct) / 100,
                    },
                    `已对 ${targetInst} 注入 ${shockPct}% 瞬时价格冲击！`
                  )
                }
              >
                <Zap size={13} /> 注入标的冲击
              </button>
              <button
                className="btn btn-down"
                disabled={snapshot.mode === 'OBSERVATORY'}
                onClick={() =>
                  void dispatchCommand(
                    { type: 'INJECT_PANIC_SHOCK', deltaPanic: 0.35 },
                    '已注入 +35% 系统性恐慌冲击波！'
                  )
                }
              >
                注入 +35% 恐慌冲击
              </button>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
