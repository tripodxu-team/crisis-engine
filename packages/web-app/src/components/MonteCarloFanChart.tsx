import type { EngineCommand } from '@crisis/engine';
import { BarChart3, Play } from 'lucide-react';
import React, { useState } from 'react';
import { useSimStore } from '../store/useSimStore.js';
import { formatPrice } from '../utils/format.js';

type PresetId = 'NONE' | 'RESCUE_PACKAGE' | 'RATE_CUT_ONLY' | 'STRESS_SHOCK';

export const MonteCarloFanChart: React.FC = () => {
  const { pack, snapshot, monteCarloResult, monteCarloRunning, runMonteCarlo } = useSimStore();
  const [preset, setPreset] = useState<PresetId>('RESCUE_PACKAGE');
  const [numRuns, setNumRuns] = useState<number>(25);
  const [horizonDays, setHorizonDays] = useState<number>(60);

  if (!pack || !snapshot) return null;

  const centralBank = Object.values(snapshot.entities).find((e) => e.roleType === 'CENTRAL_BANK');
  const mostStressedBank = Object.values(snapshot.entities)
    .filter((e) => e.roleType === 'INVESTMENT_BANK' || e.roleType === 'COMMERCIAL_BANK')
    .sort((a, b) => a.lcr - b.lcr)[0];

  const handleRun = () => {
    const interventions: EngineCommand[] = [];
    const cbId = centralBank?.id ?? snapshot.playerEntityId;
    if (preset === 'RESCUE_PACKAGE') {
      interventions.push({ type: 'SET_POLICY_RATE', actorEntityId: cbId, newRatePct: 0.5 });
      interventions.push({ type: 'GUARANTEE_DEPOSITS', actorEntityId: cbId, insuredRatio: 1.0 });
      if (centralBank) {
        interventions.push({
          type: 'LAUNCH_LIQUIDITY_FACILITY',
          centralBankEntityId: centralBank.id,
          budget: 80_000_000_000,
          haircutReliefPct: 0.35,
        });
      }
      if (mostStressedBank) {
        interventions.push({
          type: 'INJECT_CAPITAL',
          sourceEntityId: cbId,
          targetEntityId: mostStressedBank.id,
          amount: 50_000_000_000,
        });
      }
    } else if (preset === 'RATE_CUT_ONLY') {
      interventions.push({ type: 'SET_POLICY_RATE', actorEntityId: cbId, newRatePct: 0.25 });
    } else if (preset === 'STRESS_SHOCK') {
      interventions.push({
        type: 'INJECT_PRICE_SHOCK',
        instrumentId: pack.manifest.benchmarkInstrumentId,
        pctChange: -0.15,
      });
      interventions.push({ type: 'INJECT_PANIC_SHOCK', deltaPanic: 0.35 });
    }

    void runMonteCarlo({ interventions, numRuns, horizonDays });
  };

  // Render SVG Fan Chart if result exists
  const renderSvg = () => {
    if (!monteCarloResult) return null;
    const { dates, historicalBaseline, p10, p25, p50, p75, p90 } = monteCarloResult;
    const n = dates.length;
    const all = [...historicalBaseline, ...p10, ...p90];
    const minV = Math.min(...all) * 0.96;
    const maxV = Math.max(...all) * 1.04;
    const width = 760;
    const height = 250;
    const padL = 56;
    const padR = 18;
    const padT = 16;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const toX = (i: number) => padL + (n <= 1 ? plotW : (i / (n - 1)) * plotW);
    const toY = (v: number) => padT + plotH - ((v - minV) / Math.max(maxV - minV, 1e-4)) * plotH;

    const polyArea = (upper: number[], lower: number[]) => {
      const top = upper.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');
      const bot = lower
        .slice()
        .reverse()
        .map((v, idx) => `${toX(n - 1 - idx).toFixed(1)},${toY(v).toFixed(1)}`)
        .join(' ');
      return `${top} ${bot}`;
    };

    const pathLine = (arr: number[]) =>
      arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');

    return (
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const val = minV + frac * (maxV - minV);
          const y = toY(val);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--border-subtle)" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
                {formatPrice(val)}
              </text>
            </g>
          );
        })}

        {/* P10 - P90 Outer Uncertainty Cone */}
        <polygon points={polyArea(p90, p10)} fill="rgba(56, 189, 248, 0.14)" />
        {/* P25 - P75 Inner Quartile Cone */}
        <polygon points={polyArea(p75, p25)} fill="rgba(56, 189, 248, 0.28)" />

        {/* Historical Real Baseline (dashed) */}
        <path d={pathLine(historicalBaseline)} fill="none" stroke="var(--text-secondary)" strokeWidth={1.8} strokeDasharray="5 4" />
        {/* Median P50 Counterfactual Trajectory */}
        <path d={pathLine(p50)} fill="none" stroke="var(--rescued)" strokeWidth={2.6} />

        <text x={padL} y={height - 6} fontSize="10" fill="var(--text-muted)" className="mono">
          {dates[0]}
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
          {dates[n - 1]}
        </text>
      </svg>
    );
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <span>
          <BarChart3 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          蒙特卡洛反事实批量压力测试（Web Worker 并行多随机种子扇形图）
        </span>
        <span className="mono muted">P10 / P25 / P50 / P75 / P90 + CVaR 95%</span>
      </div>

      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <select className="ctrl-select" value={preset} onChange={(e) => setPreset(e.target.value as PresetId)}>
            <option value="RESCUE_PACKAGE">干预包 A：联储降息 + 全额存款担保 + 紧急注资救助</option>
            <option value="RATE_CUT_ONLY">干预包 B：仅大幅降息至 0.25%</option>
            <option value="NONE">对照基准：零政策干预（纯随机波动分布）</option>
            <option value="STRESS_SHOCK">极端尾部冲击：基准瞬跌 -15% + +35% 恐慌冲击</option>
          </select>

          <select className="ctrl-select mono" value={numRuns} onChange={(e) => setNumRuns(Number(e.target.value))}>
            <option value={15}>15 次随机推演</option>
            <option value={25}>25 次随机推演</option>
            <option value={40}>40 次随机推演</option>
          </select>

          <select className="ctrl-select mono" value={horizonDays} onChange={(e) => setHorizonDays(Number(e.target.value))}>
            <option value={30}>前瞻 30 交易日</option>
            <option value={60}>前瞻 60 交易日</option>
            <option value={120}>前瞻 120 交易日</option>
          </select>

          <button className="btn btn-primary" disabled={monteCarloRunning || snapshot.finished} onClick={handleRun}>
            <Play size={13} /> {monteCarloRunning ? 'Worker 批量计算中...' : '运行蒙特卡洛扇形推演'}
          </button>
        </div>

        {monteCarloResult ? (
          <>
            <div className="kpi-strip">
              <div className="kpi-card">
                <div className="kpi-label">中位数终值 (P50) vs 史实</div>
                <div className="kpi-val rescued">{formatPrice(monteCarloResult.summary.medianFinalPrice)}</div>
                <div className={`mono ${monteCarloResult.summary.medianOutperformancePct >= 0 ? 'up' : 'down'}`} style={{ fontSize: 10 }}>
                  较史实 ({formatPrice(monteCarloResult.summary.historicalFinalPrice)}):{' '}
                  {monteCarloResult.summary.medianOutperformancePct >= 0 ? '+' : ''}
                  {monteCarloResult.summary.medianOutperformancePct.toFixed(2)}%
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">P10 – P90 置信区间</div>
                <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                  {formatPrice(monteCarloResult.summary.p10FinalPrice)} – {formatPrice(monteCarloResult.summary.p90FinalPrice)}
                </div>
                <div className="mono muted" style={{ fontSize: 10 }}>
                  {monteCarloResult.summary.numRuns} 条独立随机路径
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">系统性机构违约概率</div>
                <div className={`kpi-val ${monteCarloResult.summary.probAnyDefault > 50 ? 'down' : 'up'}`}>
                  {monteCarloResult.summary.probAnyDefault.toFixed(1)}%
                </div>
                <div className="mono muted" style={{ fontSize: 10 }}>
                  均违约 {monteCarloResult.summary.meanDefaultCount} 家 (基线 {monteCarloResult.summary.baselineDefaultCount})
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">极端尾部风险 (CVaR 95%)</div>
                <div className={`kpi-val ${monteCarloResult.summary.cvar95ReturnPct < -15 ? 'down' : 'warn'}`}>
                  {monteCarloResult.summary.cvar95ReturnPct >= 0 ? '+' : ''}
                  {monteCarloResult.summary.cvar95ReturnPct.toFixed(1)}%
                </div>
                <div className="mono muted" style={{ fontSize: 10 }}>
                  峰值恐慌中位数 {monteCarloResult.summary.medianPeakPanic}%
                </div>
              </div>
            </div>
            {renderSvg()}
          </>
        ) : (
          <div style={{ padding: 14, background: 'var(--bg-surface-2)', borderRadius: 6, fontSize: 12, color: 'var(--text-muted)' }}>
            从当前日期（<strong>{snapshot.date}</strong>）出发，在 Web Worker 中并行运行数十条不同随机种子的反事实演化路径，量化评估任意政策或市场干预的期望收益区间（P10–P90）与尾部系统违约概率。
          </div>
        )}
      </div>
    </div>
  );
};
