import type { EngineSnapshot } from '@crisis/engine';
import type { ScenarioPack } from '@crisis/scenario-sdk';
import React from 'react';

interface Props {
  pack: ScenarioPack;
  snapshot: EngineSnapshot;
}

/**
 * Adaptive quantitative strip rendering:
 *  1) Live Sovereign Yield Curve (3M -> 2Y -> 10Y -> 30Y) with automatic Inversion detector
 *  2) Structured Credit (ABX / CDO) Tranche Waterfall Loss Bars (if present in scenario)
 */
export const YieldCurveAndCdoPanel: React.FC<Props> = ({ pack, snapshot }) => {
  const tenors: Array<{ label: string; key: string }> = [
    { label: '3M', key: 'UST_3M' },
    { label: '2Y', key: 'UST_2Y' },
    { label: '10Y', key: 'UST_10Y' },
    { label: '30Y', key: 'UST_30Y' },
  ].filter((t) => snapshot.macroSim[t.key] !== undefined);

  const tranches = pack.instruments.filter((i) => i.archetype === 'STRUCTURED_TRANCHE');

  if (tenors.length < 2 && tranches.length === 0) return null;

  const curvePts = tenors.map((t) => ({ label: t.label, val: snapshot.macroSim[t.key]! }));
  const isInverted =
    curvePts.length >= 2 && curvePts[curvePts.length - 1]!.val < curvePts[0]!.val;

  const maxY = Math.max(6, ...curvePts.map((p) => p.val) , 1);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: tenors.length >= 2 && tranches.length > 0 ? '1fr 1fr' : '1fr', gap: 12 }}>
      {tenors.length >= 2 && (
        <div className="panel">
          <div className="panel-header">
            <span>国债收益率曲线 (Yield Curve)</span>
            {isInverted ? (
              <span className="badge badge-systemic">倒挂预警 (INVERTED)</span>
            ) : (
              <span className="badge badge-ok">正斜率 (NORMAL)</span>
            )}
          </div>
          <div style={{ padding: '10px 14px' }}>
            <svg viewBox="0 0 360 120" style={{ width: '100%', height: 'auto', display: 'block' }}>
              {[0, 0.5, 1].map((f) => {
                const v = f * maxY;
                const y = 96 - f * 78;
                return (
                  <g key={f}>
                    <line x1={34} y1={y} x2={340} y2={y} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                    <text x={28} y={y + 3} textAnchor="end" fontSize="9" fill="var(--text-muted)" className="mono">
                      {v.toFixed(1)}%
                    </text>
                  </g>
                );
              })}
              <path
                d={curvePts
                  .map((p, idx) => {
                    const x = 48 + (idx / Math.max(curvePts.length - 1, 1)) * 276;
                    const y = 96 - (Math.max(p.val, 0) / maxY) * 78;
                    return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
                fill="none"
                stroke={isInverted ? 'var(--down)' : 'var(--accent-secondary)'}
                strokeWidth={2.4}
              />
              {curvePts.map((p, idx) => {
                const x = 48 + (idx / Math.max(curvePts.length - 1, 1)) * 276;
                const y = 96 - (Math.max(p.val, 0) / maxY) * 78;
                return (
                  <g key={p.label}>
                    <circle cx={x} cy={y} r={4} fill={isInverted ? 'var(--down)' : 'var(--accent-secondary)'} />
                    <text x={x} y={y - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-primary)" className="mono">
                      {p.val.toFixed(2)}%
                    </text>
                    <text x={x} y={112} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)" className="mono">
                      {p.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      )}

      {tranches.length > 0 && (
        <div className="panel">
          <div className="panel-header">
            <span>结构化信贷瀑布与 Copula 击穿监控 (ABX / CDO)</span>
            <span className="mono muted">恐慌相关性 ρ 实时演化</span>
          </div>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {tranches.map((tr) => {
              const inst = snapshot.instruments[tr.id]!;
              const lossPct = inst.trancheExpectedLossPct ?? Math.max(0, 100 - inst.simPrice);
              const survivedPct = Math.max(0, 100 - lossPct);
              return (
                <div key={tr.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }} className="mono">
                    <span>
                      <strong>{tr.trancheName}</strong>{' '}
                      <span className="muted">
                        [{(tr.attachmentPoint * 100).toFixed(0)}%–{(tr.detachmentPoint * 100).toFixed(0)}%]
                      </span>
                    </span>
                    <span>
                      报价 <strong>{inst.simPrice.toFixed(1)}</strong> ·{' '}
                      <span className={lossPct > 25 ? 'down' : 'warn'}>预期损失 {lossPct.toFixed(1)}%</span>
                    </span>
                  </div>
                  <div style={{ height: 12, background: 'rgba(244,63,94,0.28)', borderRadius: 3, overflow: 'hidden', display: 'flex' }}>
                    <div
                      style={{
                        width: `${survivedPct}%`,
                        background: tr.rating === 'AAA' ? 'var(--rescued)' : 'var(--up)',
                        transition: 'width 220ms ease',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
