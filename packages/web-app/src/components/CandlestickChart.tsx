import type { InstrumentCandleBar, TradeFill } from '@crisis/engine';
import React, { useMemo, useState } from 'react';
import { formatPrice } from '../utils/format.js';

interface CandlestickChartProps {
  symbol: string;
  name: string;
  candles: InstrumentCandleBar[];
  fills: TradeFill[];
  height?: number;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  symbol,
  name,
  candles,
  fills,
  height = 290,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Display latest up to 90 trading sessions for sharp readable candlestick bodies
  const visible = useMemo(() => {
    const maxBars = 90;
    return candles.length > maxBars ? candles.slice(candles.length - maxBars) : candles;
  }, [candles]);

  const width = 760;
  const padL = 58;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const priceH = plotH * 0.78;
  const volTop = padT + priceH + 8;
  const volH = plotH * 0.18;

  const bounds = useMemo(() => {
    if (visible.length === 0) return { minP: 0, maxP: 100, maxV: 1 };
    let minP = Infinity;
    let maxP = -Infinity;
    let maxV = 1;
    for (const c of visible) {
      minP = Math.min(minP, c.low, c.histClose);
      maxP = Math.max(maxP, c.high, c.histClose);
      maxV = Math.max(maxV, c.volume);
    }
    const pad = Math.max((maxP - minP) * 0.06, maxP * 0.01, 1e-4);
    return { minP: Math.max(0, minP - pad), maxP: maxP + pad, maxV };
  }, [visible]);

  const n = visible.length;
  const slotW = n > 0 ? plotW / Math.max(n, 1) : plotW;
  const bodyW = Math.max(2, Math.min(10, slotW * 0.66));

  const toX = (i: number) => padL + (i + 0.5) * slotW;
  const toY = (p: number) => padT + priceH - ((p - bounds.minP) / Math.max(bounds.maxP - bounds.minP, 1e-6)) * priceH;

  // 10-day moving average
  const maPath = useMemo(() => {
    if (n < 3) return '';
    return visible
      .map((_, i) => {
        const start = Math.max(0, i - 9);
        let sum = 0;
        for (let k = start; k <= i; k++) sum += visible[k]!.close;
        const avg = sum / (i - start + 1);
        return `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(avg).toFixed(1)}`;
      })
      .join(' ');
  }, [visible, bounds]);

  const histPath = useMemo(() => {
    if (n < 2) return '';
    return visible
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(c.histClose).toFixed(1)}`)
      .join(' ');
  }, [visible, bounds]);

  const tickToVisibleIdx = useMemo(() => {
    const m = new Map<number, number>();
    visible.forEach((c, i) => m.set(c.tick, i));
    return m;
  }, [visible]);

  const activeBar = hoverIdx !== null && visible[hoverIdx] ? visible[hoverIdx]! : visible[n - 1];

  return (
    <div style={{ padding: '8px 12px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong className="display-font">
            {symbol} K 线蜡烛图 ({name})
          </strong>
          <span style={{ fontSize: 10, color: 'var(--accent-secondary)' }}>— MA10</span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>--- 史实收盘</span>
        </div>
        {activeBar && (
          <div className="mono" style={{ fontSize: 11, display: 'flex', gap: 10 }}>
            <span className="muted">{activeBar.date}</span>
            <span>O:{formatPrice(activeBar.open)}</span>
            <span className="up">H:{formatPrice(activeBar.high)}</span>
            <span className="down">L:{formatPrice(activeBar.low)}</span>
            <strong>C:{formatPrice(activeBar.close)}</strong>
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', cursor: 'crosshair' }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          if (n === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const idx = Math.floor((relX - padL) / slotW);
          setHoverIdx(Math.min(Math.max(idx, 0), n - 1));
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const val = bounds.minP + frac * (bounds.maxP - bounds.minP);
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

        {/* Historical dashed reference */}
        {histPath && (
          <path d={histPath} fill="none" stroke="var(--text-secondary)" strokeWidth={1.1} strokeDasharray="4 3" opacity={0.65} />
        )}

        {/* Candles + Volume bars */}
        {visible.map((c, i) => {
          const x = toX(i);
          const isUp = c.close >= c.open;
          const col = isUp ? 'var(--up)' : 'var(--down)';
          const yTop = toY(Math.max(c.open, c.close));
          const yBot = toY(Math.min(c.open, c.close));
          const bH = Math.max(1.5, yBot - yTop);
          const vh = (c.volume / bounds.maxV) * volH;
          return (
            <g key={c.tick}>
              <line x1={x} y1={toY(c.high)} x2={x} y2={toY(c.low)} stroke={col} strokeWidth={1.1} />
              <rect x={x - bodyW / 2} y={yTop} width={bodyW} height={bH} fill={col} opacity={0.92} />
              <rect
                x={x - bodyW / 2}
                y={volTop + volH - vh}
                width={bodyW}
                height={vh}
                fill={col}
                opacity={0.28}
              />
            </g>
          );
        })}

        {/* MA10 line */}
        {maPath && <path d={maPath} fill="none" stroke="var(--accent-secondary)" strokeWidth={1.3} opacity={0.85} />}

        {/* Executed Trade Markers (BUY triangles below low, SELL triangles above high) */}
        {fills.map((f) => {
          const idx = tickToVisibleIdx.get(f.tick);
          if (idx === undefined) return null;
          const c = visible[idx]!;
          const x = toX(idx);
          const y = f.side === 'BUY' ? Math.min(padT + priceH - 2, toY(c.low) + 10) : Math.max(padT + 8, toY(c.high) - 10);
          return (
            <text
              key={f.fillId}
              x={x}
              y={y}
              textAnchor="middle"
              fontSize="11"
              fontWeight="800"
              fill={f.side === 'BUY' ? 'var(--up)' : 'var(--down)'}
            >
              {f.side === 'BUY' ? '▲' : '▼'}
            </text>
          );
        })}

        {hoverIdx !== null && visible[hoverIdx] && (
          <line
            x1={toX(hoverIdx)}
            y1={padT}
            x2={toX(hoverIdx)}
            y2={padT + plotH}
            stroke="var(--border-strong)"
            strokeDasharray="2 2"
          />
        )}

        {n > 0 && (
          <>
            <text x={padL} y={height - 6} fontSize="10" fill="var(--text-muted)" className="mono">
              {visible[0]!.date}
            </text>
            <text x={width - padR} y={height - 6} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
              {visible[n - 1]!.date}
            </text>
          </>
        )}
      </svg>
    </div>
  );
};
