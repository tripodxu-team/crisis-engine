import type { HistoryPoint, IntradayBar } from '@crisis/engine';
import React, { useMemo, useState } from 'react';
import { formatPrice } from '../utils/format.js';

interface DualTimelineChartProps {
  title: string;
  history: HistoryPoint[];
  intradayBars?: IntradayBar[] | null;
  onCloseIntraday?: () => void;
  height?: number;
}

export const DualTimelineChart: React.FC<DualTimelineChartProps> = ({
  title,
  history,
  intradayBars,
  onCloseIntraday,
  height = 290,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 760;
  const padL = 58;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const seriesData = useMemo(() => {
    if (intradayBars && intradayBars.length > 1) {
      const prices = intradayBars.map((b) => b.price);
      const minV = Math.min(...prices) * 0.996;
      const maxV = Math.max(...prices) * 1.004;
      return { isIntraday: true, minV, maxV: Math.max(maxV, minV + 1e-4) };
    }
    const allVals: number[] = [];
    for (const p of history) {
      allVals.push(p.benchmarkHist, p.benchmarkSim);
    }
    const minV = allVals.length ? Math.min(...allVals) * 0.96 : 0;
    const maxV = allVals.length ? Math.max(...allVals) * 1.04 : 100;
    return { isIntraday: false, minV, maxV: Math.max(maxV, minV + 1e-4) };
  }, [history, intradayBars]);

  const toX = (i: number, len: number) => padL + (len <= 1 ? plotW : (i / (len - 1)) * plotW);
  const toY = (v: number) =>
    padT + plotH - ((v - seriesData.minV) / (seriesData.maxV - seriesData.minV)) * plotH;

  if (seriesData.isIntraday && intradayBars) {
    const n = intradayBars.length;
    const pathD = intradayBars
      .map((b, i) => `${i === 0 ? 'M' : 'L'}${toX(i, n).toFixed(1)},${toY(b.price).toFixed(1)}`)
      .join(' ');
    const maxVol = Math.max(...intradayBars.map((b) => b.volume), 1);

    return (
      <div style={{ padding: '8px 12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>
            日内约束布朗桥 + Hawkes 跳跃微观路径 — {title}
          </div>
          {onCloseIntraday && (
            <button className="btn" onClick={onCloseIntraday}>
              返回多日双轨对比
            </button>
          )}
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const val = seriesData.minV + frac * (seriesData.maxV - seriesData.minV);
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
          {intradayBars.map((b, i) => {
            const bh = (b.volume / maxVol) * (plotH * 0.24);
            return (
              <rect
                key={b.sliceIndex}
                x={toX(i, n) - 4}
                y={padT + plotH - bh}
                width={8}
                height={bh}
                fill={b.isJump ? 'rgba(244,63,94,0.38)' : 'rgba(148,163,184,0.2)'}
              />
            );
          })}
          <path d={pathD} fill="none" stroke="var(--accent-primary)" strokeWidth={2.2} />
          {intradayBars.map(
            (b, i) =>
              b.isJump && (
                <circle
                  key={`j-${b.sliceIndex}`}
                  cx={toX(i, n)}
                  cy={toY(b.price)}
                  r={3.5}
                  fill="var(--down)"
                />
              )
          )}
          <text x={padL} y={height - 8} fontSize="10" fill="var(--text-muted)" className="mono">
            09:30 Open ({formatPrice(intradayBars[0]!.price)})
          </text>
          <text x={width - padR} y={height - 8} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
            16:00 Close ({formatPrice(intradayBars[n - 1]!.price)})
          </text>
        </svg>
      </div>
    );
  }

  const n = history.length;
  const histPath = history
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i, n).toFixed(1)},${toY(p.benchmarkHist).toFixed(1)}`)
    .join(' ');
  const simPath = history
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i, n).toFixed(1)},${toY(p.benchmarkSim).toFixed(1)}`)
    .join(' ');

  const activePoint = hoverIdx !== null && history[hoverIdx] ? history[hoverIdx]! : history[n - 1];
  const divPct =
    activePoint && activePoint.benchmarkHist > 0
      ? ((activePoint.benchmarkSim - activePoint.benchmarkHist) / activePoint.benchmarkHist) * 100
      : 0;

  return (
    <div style={{ padding: '8px 12px' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          marginBottom: 6,
          fontSize: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <strong className="display-font">{title}</strong>
          <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
            <span style={{ borderBottom: '2px dashed var(--text-secondary)', paddingRight: 14, marginRight: 5 }} />
            真实历史基线
          </span>
          <span style={{ color: 'var(--accent-primary)', fontSize: 11 }}>
            <span style={{ borderBottom: '2px solid var(--accent-primary)', paddingRight: 14, marginRight: 5 }} />
            当前仿真轨迹
          </span>
        </div>
        {activePoint && (
          <div className="mono" style={{ fontSize: 11, display: 'flex', gap: 12 }}>
            <span className="muted">{activePoint.date}</span>
            <span>
              历史: <strong>{formatPrice(activePoint.benchmarkHist)}</strong>
            </span>
            <span style={{ color: 'var(--accent-primary)' }}>
              仿真: <strong>{formatPrice(activePoint.benchmarkSim)}</strong>
            </span>
            <span className={divPct >= 0 ? 'up' : 'down'}>
              偏离: {divPct >= 0 ? '+' : ''}
              {divPct.toFixed(2)}%
            </span>
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', cursor: 'crosshair' }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          if (n <= 1) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const idx = Math.round(((relX - padL) / plotW) * (n - 1));
          setHoverIdx(Math.min(Math.max(idx, 0), n - 1));
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const val = seriesData.minV + frac * (seriesData.maxV - seriesData.minV);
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

        {/* Historical baseline (dashed) */}
        {n > 1 && (
          <path
            d={histPath}
            fill="none"
            stroke="var(--text-secondary)"
            strokeWidth={1.6}
            strokeDasharray="5 4"
            opacity={0.75}
          />
        )}

        {/* Simulated live trajectory (solid) */}
        {n > 1 && <path d={simPath} fill="none" stroke="var(--accent-primary)" strokeWidth={2.4} />}

        {/* Hover crosshair */}
        {hoverIdx !== null && history[hoverIdx] && (
          <g>
            <line
              x1={toX(hoverIdx, n)}
              y1={padT}
              x2={toX(hoverIdx, n)}
              y2={padT + plotH}
              stroke="var(--border-strong)"
              strokeDasharray="2 2"
            />
            <circle
              cx={toX(hoverIdx, n)}
              cy={toY(history[hoverIdx]!.benchmarkHist)}
              r={3.5}
              fill="var(--text-secondary)"
            />
            <circle
              cx={toX(hoverIdx, n)}
              cy={toY(history[hoverIdx]!.benchmarkSim)}
              r={4.5}
              fill="var(--accent-primary)"
            />
          </g>
        )}

        {/* X axis start/end date labels */}
        {n > 0 && (
          <>
            <text x={padL} y={height - 8} fontSize="10" fill="var(--text-muted)" className="mono">
              {history[0]!.date}
            </text>
            <text x={width - padR} y={height - 8} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
              {history[n - 1]!.date}
            </text>
          </>
        )}
      </svg>
    </div>
  );
};
