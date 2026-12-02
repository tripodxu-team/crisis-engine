import type { OrderType } from '@crisis/engine';
import {
  Activity,
  AlertTriangle,
  Award,
  Compass,
  Layers,
  Repeat,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import React, { useState } from 'react';
import { CandlestickChart } from '../components/CandlestickChart.js';
import { DualTimelineChart } from '../components/DualTimelineChart.js';
import { YieldCurveAndCdoPanel } from '../components/YieldCurveAndCdoPanel.js';
import { evaluateAchievements } from '../game/gameSystem.js';
import { useSimStore } from '../store/useSimStore.js';
import { centsToNum, formatMoneyCompact, formatPct, formatPrice } from '../utils/format.js';

export const TerminalView: React.FC = () => {
  const {
    pack,
    snapshot,
    selectedInstrumentId,
    selectedCandles,
    setSelectedInstrument,
    intradayBars,
    fetchIntraday,
    clearIntraday,
    dispatchCommand,
    setTimeTravelOpen,
    setSettlementOpen,
  } = useSimStore();

  const [chartMode, setChartMode] = useState<'DUAL_BENCH' | 'CANDLES'>('CANDLES');
  const [tradeSide, setTradeSide] = useState<'BUY' | 'SELL'>('SELL'); // Default ready to short in a financial crisis!
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [quantity, setQuantity] = useState<string>('1000');
  const [limitPrice, setLimitPrice] = useState<string>('');

  if (!pack || !snapshot) return null;

  const selSpec = pack.instruments.find((i) => i.id === selectedInstrumentId) ?? pack.instruments[0]!;
  const selInst = snapshot.instruments[selSpec.id]!;
  const selVenue = pack.venues.find((v) => v.id === selSpec.venueId);
  const player = snapshot.entities[snapshot.playerEntityId]!;

  const playerEquity = centsToNum(player.equityCents);
  const initialEquity = Math.max(centsToNum(player.initialEquityCents), 1);
  const playerReturn = (playerEquity - initialEquity) / initialEquity;
  const playerCash = centsToNum(player.cashCents);
  const frozenCash = centsToNum(player.frozenCashCents);
  const marginLoan = centsToNum(player.marginLoanCents);
  const freeMargin = centsToNum(player.freeMarginCents);
  const shortPnl = centsToNum(player.shortRealizedPnlCents);

  // Compute exact max affordable quantity & buying power for selected instrument!
  const unitMarginCost =
    selSpec.archetype === 'CREDIT_DERIVATIVE'
      ? selSpec.notionalUnit * 0.12
      : selSpec.archetype === 'OPTION'
      ? selInst.simPrice * selSpec.contractMultiplier * Math.max(player.marginPolicy.initialMarginRatio, selInst.effectiveHaircut)
      : selInst.simPrice * Math.max(player.marginPolicy.initialMarginRatio, selInst.effectiveHaircut);

  const effectiveLeverage =
    unitMarginCost > 0 && selSpec.archetype !== 'CREDIT_DERIVATIVE'
      ? (selInst.simPrice * (selSpec.archetype === 'OPTION' ? selSpec.contractMultiplier : 1)) / unitMarginCost
      : 1 / Math.max(player.marginPolicy.initialMarginRatio, 0.05);

  const maxAffordableQty = unitMarginCost > 0 ? Math.max(0, Math.floor((freeMargin * 0.96) / unitMarginCost)) : 0;
  const qtyNum = Math.max(0, Number(quantity) || 0);
  const mult = selSpec.archetype === 'OPTION' ? selSpec.contractMultiplier : 1;
  const estNotional =
    selSpec.archetype === 'CREDIT_DERIVATIVE'
      ? qtyNum * selSpec.notionalUnit
      : qtyNum * selInst.simPrice * mult;
  const estReqMargin = qtyNum * unitMarginCost;

  // Approximate liquidation move for this position alone
  const maintRatio = player.marginPolicy.maintenanceMarginRatio;
  const liqBuffer = Math.max(0.02, 1 / Math.max(effectiveLeverage, 1) - maintRatio);
  const estLiqPrice =
    selSpec.archetype !== 'CREDIT_DERIVATIVE' && effectiveLeverage > 1.05
      ? tradeSide === 'BUY'
        ? Math.max(0, selInst.simPrice * (1 - liqBuffer))
        : selInst.simPrice * (1 + liqBuffer)
      : null;

  const setPercentSize = (pct: number) => {
    const q = Math.max(1, Math.floor(maxAffordableQty * pct));
    setQuantity(String(q));
  };

  const policyRate = snapshot.macroSim[pack.manifest.policyRateMacroKey] ?? 0;
  const stressSpread = pack.manifest.stressSpreadMacroKey
    ? snapshot.macroSim[pack.manifest.stressSpreadMacroKey]
    : undefined;
  const volMetric = pack.manifest.volatilityMacroKey
    ? snapshot.macroSim[pack.manifest.volatilityMacroKey]
    : undefined;

  const achievements = evaluateAchievements(pack, snapshot);
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  const submitTrade = async (side: 'BUY' | 'SELL') => {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) return;
    if (selVenue?.venueType === 'OTC_RFQ') {
      await dispatchCommand({
        type: 'REQUEST_RFQ',
        entityId: player.id,
        instrumentId: selSpec.id,
        side,
        quantity: qty,
      });
    } else {
      await dispatchCommand({
        type: 'PLACE_ORDER',
        entityId: player.id,
        instrumentId: selSpec.id,
        side,
        orderType,
        quantity: qty,
        limitPrice: orderType === 'LIMIT' && limitPrice ? Number(limitPrice) : undefined,
        stopPrice: orderType === 'STOP' && limitPrice ? Number(limitPrice) : undefined,
      });
    }
  };

  const holdingsList = Object.values(player.holdings);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Interactive Time-Travel & Achievement Game Banner */}
      <div
        className="panel"
        style={{
          padding: '8px 14px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          background: 'linear-gradient(90deg, var(--accent-glow) 0%, var(--bg-surface) 55%)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>
          <button
            className="btn btn-primary"
            style={{ padding: '5px 10px', fontSize: 12 }}
            onClick={() => setTimeTravelOpen(true)}
          >
            <Compass size={14} /> 时空穿越任意危机节点
          </button>
          <span className="mono">
            做空/CDS 累计盈利：
            <strong className={shortPnl >= 0 ? 'up' : 'down'}>
              {shortPnl >= 0 ? '+' : ''}
              {formatMoneyCompact(shortPnl)}
            </strong>
          </span>
          <span className="mono">
            最大回撤：<strong className="down">-{(player.maxDrawdownPct * 100).toFixed(1)}%</strong>
          </span>
          <span className="mono">
            成交：{player.totalTrades} 笔 · 胜率：
            {player.totalTrades > 0 ? ((player.winningTrades / player.totalTrades) * 100).toFixed(0) : 0}%
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} title="点击查看全部成就与战绩评级">
            {achievements
              .filter((a) => a.unlocked)
              .slice(0, 5)
              .map((a) => (
                <span key={a.id} className="badge badge-cf" title={`${a.title}: ${a.desc}`}>
                  {a.icon} {a.title}
                </span>
              ))}
          </div>
          <button className="btn" style={{ padding: '4px 9px', fontSize: 11 }} onClick={() => setSettlementOpen(true)}>
            <Award size={13} /> 成就 {unlockedCount}/{achievements.length} · 战绩评级
          </button>
        </div>
      </div>

      {/* Macro & Systemic Telemetry Strip */}
      <div className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">基准指数 ({pack.manifest.benchmarkInstrumentId})</div>
          <div className="kpi-val">
            {formatPrice(snapshot.instruments[pack.manifest.benchmarkInstrumentId]!.simPrice)}
          </div>
          <div className="mono muted" style={{ fontSize: 10 }}>
            史实: {formatPrice(snapshot.instruments[pack.manifest.benchmarkInstrumentId]!.histPrice)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">央行政策利率</div>
          <div className="kpi-val">{policyRate.toFixed(2)}%</div>
          <div className="mono muted" style={{ fontSize: 10 }}>
            史实: {(snapshot.macroHist[pack.manifest.policyRateMacroKey] ?? 0).toFixed(2)}%
          </div>
        </div>

        {stressSpread !== undefined && (
          <div className="kpi-card">
            <div className="kpi-label">信用/流动性利差 ({pack.manifest.stressSpreadMacroKey})</div>
            <div className={`kpi-val ${stressSpread > 2 ? 'down' : 'warn'}`}>{stressSpread.toFixed(2)}%</div>
            <div className="mono muted" style={{ fontSize: 10 }}>
              耦合系数 α = {snapshot.couplingAlpha.toFixed(2)}
            </div>
          </div>
        )}

        {volMetric !== undefined && (
          <div className="kpi-card">
            <div className="kpi-label">市场波动率 ({pack.manifest.volatilityMacroKey})</div>
            <div className={`kpi-val ${volMetric > 35 ? 'down' : ''}`}>{volMetric.toFixed(1)}</div>
            <div className="mono muted" style={{ fontSize: 10 }}>
              恐慌指数 ψ = {(snapshot.panicIndex * 100).toFixed(0)}%
            </div>
          </div>
        )}

        <div className="kpi-card">
          <div className="kpi-label">系统性传染压力 (DebtRank)</div>
          <div className={`kpi-val ${snapshot.contagion.systemicStress > 0.4 ? 'down' : 'up'}`}>
            {(snapshot.contagion.systemicStress * 100).toFixed(1)}%
          </div>
          <div className="mono muted" style={{ fontSize: 10 }}>
            破产机构: {snapshot.contagion.defaultedEntityIds.length} 家
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">当前角色净资产 (NAV)</div>
          <div className={`kpi-val ${playerReturn >= 0 ? 'up' : 'down'}`}>{formatMoneyCompact(playerEquity)}</div>
          <div className={`mono ${playerReturn >= 0 ? 'up' : 'down'}`} style={{ fontSize: 10 }}>
            收益率 {formatPct(playerReturn)} · 杠杆 {player.leverage.toFixed(2)}x
          </div>
        </div>
      </div>

      {/* Main 3-Column Terminal Workspace */}
      <div className="terminal-grid">
        {/* LEFT: Multi-Asset Watchlist */}
        <div className="panel">
          <div className="panel-header">
            <span>全市场可交易标的 ({pack.instruments.length})</span>
            <span className="muted">SIM / 持仓</span>
          </div>
          <div className="scroll-box" style={{ maxHeight: 680 }}>
            {pack.instruments.map((spec) => {
              const inst = snapshot.instruments[spec.id]!;
              const div = inst.histPrice > 0 ? (inst.simPrice - inst.histPrice) / inst.histPrice : 0;
              const selected = spec.id === selSpec.id;
              const lot = player.holdings[spec.id];
              return (
                <div
                  key={spec.id}
                  className={`watchlist-row ${selected ? 'selected' : ''}`}
                  onClick={() => setSelectedInstrument(spec.id)}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                      <strong className="mono" style={{ fontSize: 12 }}>
                        {spec.symbol}
                      </strong>
                      <span className="badge badge-hist" style={{ fontSize: 9 }}>
                        {spec.archetype === 'CREDIT_DERIVATIVE'
                          ? 'CDS'
                          : spec.archetype === 'STRUCTURED_TRANCHE'
                          ? 'ABX/CDO'
                          : spec.archetype === 'OPTION'
                          ? 'OPT'
                          : spec.sector.slice(0, 6)}
                      </span>
                      {lot && (
                        <span className={`badge ${lot.quantity > 0 ? 'badge-ok' : 'badge-systemic'}`} style={{ fontSize: 9 }}>
                          {lot.quantity > 0 ? '多' : '空'}
                        </span>
                      )}
                      {inst.shortBanned && <span className="badge badge-warn">禁空</span>}
                      {inst.delisted && <span className="badge badge-systemic">退市</span>}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{spec.name}</div>
                  </div>
                  <div style={{ textAlign: 'right' }} className="mono">
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{formatPrice(inst.simPrice)}</div>
                    <div style={{ fontSize: 10 }} className={Math.abs(div) < 0.001 ? 'muted' : div > 0 ? 'up' : 'down'}>
                      {Math.abs(div) < 0.001 ? `H:${formatPrice(inst.histPrice)}` : formatPct(div)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* CENTER: Candlestick / Dual-Timeline Chart + Yield Curve/CDO + Live Positions with 1-Click Close/Reverse */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="panel">
            <div className="panel-header">
              <span>
                <Activity size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                {chartMode === 'CANDLES' ? `${selSpec.symbol} K线蜡烛图与成交标注` : '历史基线 vs. 平行宇宙实时走势'}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className={`btn ${chartMode === 'CANDLES' && !intradayBars ? 'btn-primary' : ''}`}
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => {
                    clearIntraday();
                    setChartMode('CANDLES');
                  }}
                >
                  个股 K 线 ({selSpec.symbol})
                </button>
                <button
                  className={`btn ${chartMode === 'DUAL_BENCH' && !intradayBars ? 'btn-primary' : ''}`}
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => {
                    clearIntraday();
                    setChartMode('DUAL_BENCH');
                  }}
                >
                  大盘双轨对比
                </button>
                <button
                  className={`btn ${intradayBars ? 'btn-primary' : ''}`}
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => void fetchIntraday(selSpec.id)}
                >
                  日内微观桥接
                </button>
              </div>
            </div>
            {chartMode === 'CANDLES' && !intradayBars ? (
              <CandlestickChart
                symbol={selSpec.symbol}
                name={selSpec.name}
                candles={selectedCandles}
                fills={snapshot.recentFills.filter((f) => f.instrumentId === selSpec.id)}
              />
            ) : (
              <DualTimelineChart
                title={`${pack.manifest.benchmarkInstrumentId} — ${pack.manifest.name}`}
                history={snapshot.history}
                intradayBars={intradayBars}
                onCloseIntraday={clearIntraday}
              />
            )}
          </div>

          <YieldCurveAndCdoPanel pack={pack} snapshot={snapshot} />

          {/* Open Positions with Live Per-Position Unrealized PnL, 1-Click Close & Reverse! */}
          <div className="panel">
            <div className="panel-header">
              <span>
                <Layers size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                当前活跃多空持仓 ({holdingsList.length})
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono">
                  浮盈：
                  <strong className={centsToNum(player.unrealizedPnlCents) >= 0 ? 'up' : 'down'}>
                    {centsToNum(player.unrealizedPnlCents) >= 0 ? '+' : ''}
                    {formatMoneyCompact(centsToNum(player.unrealizedPnlCents))}
                  </strong>
                </span>
                {holdingsList.length > 0 && snapshot.mode !== 'OBSERVATORY' && (
                  <button
                    className="btn btn-down"
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => void dispatchCommand({ type: 'FLATTEN_ALL', entityId: player.id })}
                  >
                    <XCircle size={12} /> 全部一键清仓
                  </button>
                )}
              </div>
            </div>
            <div className="scroll-box" style={{ maxHeight: 260 }}>
              {holdingsList.length === 0 ? (
                <div style={{ padding: 16, fontSize: 12, color: 'var(--text-muted)' }}>
                  暂无多空持仓。在右侧选择<strong>「做多买涨」</strong>或<strong>「做空买跌」</strong>，点击 <strong>25% / 50% / 满仓</strong> 即可一键入场！
                </div>
              ) : (
                <table className="data-table mono">
                  <thead>
                    <tr>
                      <th>标的</th>
                      <th>方向/数量</th>
                      <th>开仓均价</th>
                      <th>最新价</th>
                      <th>浮动盈亏</th>
                      <th>快捷平仓 / 反手</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holdingsList.map((lot) => {
                      const inst = snapshot.instruments[lot.instrumentId];
                      const sp = pack.instruments.find((i) => i.id === lot.instrumentId);
                      const curPx = inst?.simPrice ?? lot.avgEntryPrice;
                      let pnlVal = 0;
                      let pnlPct = 0;
                      if (sp?.archetype === 'CREDIT_DERIVATIVE') {
                        const pv01 = Math.min(sp.tenorYears * 0.84, 4.5);
                        pnlVal = lot.quantity * ((curPx - lot.avgEntryPrice) / 10_000) * pv01 * sp.notionalUnit;
                        pnlPct = lot.avgEntryPrice > 0 ? (curPx - lot.avgEntryPrice) / lot.avgEntryPrice : 0;
                      } else {
                        const m = sp?.archetype === 'OPTION' ? sp.contractMultiplier : 1;
                        pnlVal = lot.quantity * (curPx - lot.avgEntryPrice) * m;
                        pnlPct =
                          lot.avgEntryPrice > 0
                            ? (Math.sign(lot.quantity) * (curPx - lot.avgEntryPrice)) / lot.avgEntryPrice
                            : 0;
                      }
                      return (
                        <tr key={lot.instrumentId} onClick={() => setSelectedInstrument(lot.instrumentId)} style={{ cursor: 'pointer' }}>
                          <td><strong>{inst?.symbol ?? lot.instrumentId}</strong></td>
                          <td className={lot.quantity >= 0 ? 'up' : 'down'}>
                            {lot.quantity >= 0 ? '多 LONG ' : '空 SHORT '}
                            {Math.abs(lot.quantity).toLocaleString()}
                          </td>
                          <td>{formatPrice(lot.avgEntryPrice)}</td>
                          <td>{formatPrice(curPx)}</td>
                          <td className={pnlVal >= 0 ? 'up' : 'down'}>
                            <strong>
                              {pnlVal >= 0 ? '+' : ''}
                              {formatMoneyCompact(pnlVal)}
                            </strong>{' '}
                            <span style={{ fontSize: 10 }}>({formatPct(pnlPct)})</span>
                          </td>
                          <td onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 4 }}>
                            <button
                              className="btn"
                              style={{ padding: '2px 7px', fontSize: 10 }}
                              disabled={snapshot.mode === 'OBSERVATORY'}
                              onClick={() =>
                                void dispatchCommand({
                                  type: 'CLOSE_POSITION',
                                  entityId: player.id,
                                  instrumentId: lot.instrumentId,
                                })
                              }
                            >
                              平仓
                            </button>
                            <button
                              className="btn btn-warn"
                              style={{ padding: '2px 7px', fontSize: 10 }}
                              disabled={snapshot.mode === 'OBSERVATORY' || inst?.delisted || inst?.shortBanned}
                              title="一键平掉当前仓位并等量反手开仓（多转空 / 空转多）"
                              onClick={() =>
                                void dispatchCommand({
                                  type: 'REVERSE_POSITION',
                                  entityId: player.id,
                                  instrumentId: lot.instrumentId,
                                })
                              }
                            >
                              <Repeat size={10} /> 反手
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Selected Instrument Microstructure & Derivatives Telemetry */}
          <div className="panel">
            <div className="panel-header">
              <span>
                {selSpec.symbol} · {selSpec.name} ({selSpec.archetype})
              </span>
              <span className="mono">场所: {selVenue?.name}</span>
            </div>
            <div style={{ padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
              <div className="kpi-card">
                <div className="kpi-label">买价 / 卖价 (BID / ASK)</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  <span className="up">{formatPrice(selInst.bid)}</span> /{' '}
                  <span className="down">{formatPrice(selInst.ask)}</span>
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">动态抵押折扣 (Haircut)</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  {(selInst.effectiveHaircut * 100).toFixed(1)}%
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">当日成交量</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  {(selInst.volume / 1e6).toFixed(2)}M
                </div>
              </div>
              {selInst.tapeDelayMinutes > 0 && (
                <div className="kpi-card">
                  <div className="kpi-label">纸带行情延迟</div>
                  <div className="mono down" style={{ fontSize: 13, fontWeight: 700 }}>
                    +{selInst.tapeDelayMinutes}m ({formatPrice(selInst.displayedTapePrice)})
                  </div>
                </div>
              )}
              {selInst.greeks && (
                <div className="kpi-card">
                  <div className="kpi-label">BSM Greeks (Δ / IV)</div>
                  <div className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                    {selInst.greeks.delta.toFixed(2)} / {(selInst.greeks.impliedVol * 100).toFixed(0)}%
                  </div>
                </div>
              )}
              {selInst.cdsHazardRate !== undefined && (
                <div className="kpi-card">
                  <div className="kpi-label">CDS 年化违约强度 λ</div>
                  <div className="mono down" style={{ fontSize: 13, fontWeight: 700 }}>
                    {(selInst.cdsHazardRate * 100).toFixed(2)}% / yr
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Gamified Long/Short Trading Cockpit + Double-Entry Risk Monitor */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="panel" style={{ borderColor: tradeSide === 'BUY' ? 'rgba(16,185,129,0.45)' : 'rgba(244,63,94,0.45)' }}>
            <div className="panel-header">
              <span>极速多空交易台 ({selVenue?.venueType === 'OTC_RFQ' ? 'OTC 询价' : 'CLOB'})</span>
              <span className="mono" style={{ color: 'var(--accent-primary)' }}>
                最大 {effectiveLeverage.toFixed(1)}x 杠杆
              </span>
            </div>
            <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Dedicated LONG vs SHORT Mode Switcher */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button
                  className={`btn ${tradeSide === 'BUY' ? 'btn-up' : ''}`}
                  style={{ padding: '9px 6px', fontWeight: 800, borderWidth: tradeSide === 'BUY' ? 2 : 1 }}
                  onClick={() => setTradeSide('BUY')}
                >
                  <TrendingUp size={15} />
                  {selSpec.archetype === 'CREDIT_DERIVATIVE' ? '买多保护 (做空实体)' : '做多买涨 (LONG)'}
                </button>
                <button
                  className={`btn ${tradeSide === 'SELL' ? 'btn-down' : ''}`}
                  style={{ padding: '9px 6px', fontWeight: 800, borderWidth: tradeSide === 'SELL' ? 2 : 1 }}
                  onClick={() => setTradeSide('SELL')}
                >
                  <TrendingDown size={15} />
                  {selSpec.archetype === 'CREDIT_DERIVATIVE' ? '卖出保护' : '做空买跌 (SHORT)'}
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <div>
                  <div className="mono" style={{ fontSize: 16, fontWeight: 800 }}>
                    {selSpec.symbol}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{selSpec.name}</div>
                </div>
                <div className="mono" style={{ fontSize: 19, fontWeight: 800, color: 'var(--accent-primary)' }}>
                  {formatPrice(selInst.simPrice)}
                </div>
              </div>

              {selVenue?.venueType !== 'OTC_RFQ' && (
                <div>
                  <div className="kpi-label">委托类型</div>
                  <select
                    className="ctrl-select"
                    style={{ width: '100%' }}
                    value={orderType}
                    onChange={(e) => setOrderType(e.target.value as OrderType)}
                  >
                    <option value="MARKET">市价极速成交 (MARKET)</option>
                    <option value="LIMIT">限价挂单 (LIMIT)</option>
                    <option value="STOP">触发止损/追突破单 (STOP)</option>
                  </select>
                </div>
              )}

              {orderType !== 'MARKET' && selVenue?.venueType !== 'OTC_RFQ' && (
                <div>
                  <div className="kpi-label">{orderType === 'LIMIT' ? '限价价格' : '触发价格'}</div>
                  <input
                    type="number"
                    step="0.01"
                    className="ctrl-input mono"
                    style={{ width: '100%' }}
                    placeholder={formatPrice(selInst.simPrice)}
                    value={limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                  />
                </div>
              )}

              {/* Quantity + One-Click Buying Power % Pills */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span className="kpi-label" style={{ margin: 0 }}>
                    下单数量 (最多可开 {maxAffordableQty.toLocaleString()})
                  </span>
                  <span className="mono muted" style={{ fontSize: 10 }}>
                    可用保证金 {formatMoneyCompact(freeMargin)}
                  </span>
                </div>
                <input
                  type="number"
                  className="ctrl-input mono"
                  style={{ width: '100%', fontSize: 14, fontWeight: 700 }}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 6 }}>
                  {[
                    { label: '10%', pct: 0.1 },
                    { label: '25%', pct: 0.25 },
                    { label: '50%', pct: 0.5 },
                    { label: 'MAX 满仓', pct: 0.98 },
                  ].map((b) => (
                    <button
                      key={b.label}
                      className="btn mono"
                      style={{ padding: '5px 4px', fontSize: 11 }}
                      onClick={() => setPercentSize(b.pct)}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Pre-Trade Risk & Liquidation Price Preview */}
              <div
                className="mono"
                style={{
                  padding: '8px 10px',
                  background: 'var(--bg-surface-2)',
                  borderRadius: 4,
                  fontSize: 11,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="muted">合约名义价值</span>
                  <strong>{formatMoneyCompact(estNotional)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="muted">预计占用保证金</span>
                  <strong className={estReqMargin > freeMargin ? 'down' : ''}>{formatMoneyCompact(estReqMargin)}</strong>
                </div>
                {estLiqPrice !== null && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="muted">杠杆预警强平参考价</span>
                    <strong className="warn">{formatPrice(estLiqPrice)}</strong>
                  </div>
                )}
              </div>

              {snapshot.mode === 'OBSERVATORY' ? (
                <div style={{ padding: 10, background: 'var(--bg-surface-2)', borderRadius: 4, fontSize: 11, color: 'var(--warn)' }}>
                  <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  当前处于只读观演模式，点击左上角<strong>「⚡ 时空穿越」</strong>或切换至 <strong>TRADER / INTERVENTION</strong> 即可买多买空！
                </div>
              ) : (
                <button
                  className={`btn ${tradeSide === 'BUY' ? 'btn-up' : 'btn-down'}`}
                  style={{ padding: '12px 10px', fontSize: 14, fontWeight: 800 }}
                  disabled={selInst.delisted || (tradeSide === 'SELL' && selInst.shortBanned)}
                  onClick={() => void submitTrade(tradeSide)}
                >
                  {tradeSide === 'BUY' ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                  {tradeSide === 'SELL' && selInst.shortBanned
                    ? '当前受 SEC 禁空令限制，无法新建空单'
                    : tradeSide === 'BUY'
                    ? `立即买多 ${qtyNum.toLocaleString()} 份 ${selSpec.symbol}`
                    : `立即买空 ${qtyNum.toLocaleString()} 份 ${selSpec.symbol}`}
                </button>
              )}
            </div>
          </div>

          {/* Double-Entry Balance Sheet & Margin Health Bar */}
          <div className="panel">
            <div className="panel-header">
              <span>复式资产负债表与爆仓预警</span>
              <span
                className={`badge ${
                  player.status === 'ACTIVE' || player.status === 'RESCUED'
                    ? 'badge-ok'
                    : player.status === 'DEFAULTED'
                    ? 'badge-systemic'
                    : 'badge-warn'
                }`}
              >
                {player.status}
              </span>
            </div>
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }} className="mono">
              <Row label="可用现金 (Cash)" val={formatMoneyCompact(playerCash)} />
              <Row label="可用自由保证金" val={formatMoneyCompact(freeMargin)} cls={freeMargin < initialEquity * 0.1 ? 'warn' : 'up'} />
              {frozenCash > 0 && <Row label="主经纪商违约冻结现金" val={formatMoneyCompact(frozenCash)} cls="down" />}
              <Row label="融资负债 (Margin Loan)" val={formatMoneyCompact(marginLoan)} cls={marginLoan > 0 ? 'warn' : ''} />
              <Row label="累计已实现盈亏" val={formatMoneyCompact(centsToNum(player.cumulativeRealizedPnlCents))} cls={centsToNum(player.cumulativeRealizedPnlCents) >= 0 ? 'up' : 'down'} />
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 6, marginTop: 2 }}>
                <Row label="净权益 (Net Equity)" val={formatMoneyCompact(playerEquity)} cls={playerReturn >= 0 ? 'up' : 'down'} bold />
              </div>
              <Row
                label="初始 / 维持保证金线"
                val={`${(player.marginPolicy.initialMarginRatio * 100).toFixed(0)}% / ${(player.marginPolicy.maintenanceMarginRatio * 100).toFixed(0)}%`}
              />
              <Row label="流动性覆盖率 (LCR)" val={`${(player.lcr * 100).toFixed(1)}%`} cls={player.lcr < 0.25 ? 'down' : 'up'} />
              {player.custodyEntityId && (
                <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-muted)' }}>
                  <ShieldAlert size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  托管银行/主经纪商: <strong>{snapshot.entities[player.custodyEntityId]?.name ?? player.custodyEntityId}</strong>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const Row: React.FC<{ label: string; val: string; cls?: string; bold?: boolean }> = ({
  label,
  val,
  cls = '',
  bold,
}) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: bold ? 700 : 400 }}>
    <span className="muted" style={{ fontFamily: 'IBM Plex Sans, sans-serif' }}>
      {label}
    </span>
    <span className={cls}>{val}</span>
  </div>
);
