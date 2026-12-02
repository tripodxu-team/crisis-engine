import React from 'react';
import { useSimStore } from '../store/useSimStore.js';
import { formatPrice } from '../utils/format.js';

export const TickerTapeBar: React.FC = () => {
  const { pack, snapshot, setSelectedInstrument } = useSimStore();
  if (!pack || !snapshot) return null;

  const instruments = Object.values(snapshot.instruments);
  const maxLag = Math.max(...instruments.map((i) => i.tapeDelayMinutes), 0);

  return (
    <div className="ticker-strip">
      <div style={{ fontWeight: 800, letterSpacing: '0.08em', whiteSpace: 'nowrap' }}>
        {pack.manifest.eraTheme === 'ART_DECO_1929' ? 'NYSE TICKER TAPE' : 'LIVE MARKET WIRE'}
      </div>

      {maxLag > 0 && <span className="lag-pill">TAPE LAG +{maxLag} MIN</span>}

      {snapshot.hasDiverged && (
        <span className="badge badge-cf" style={{ whiteSpace: 'nowrap' }}>
          平行宇宙已分叉 ({snapshot.branchName})
        </span>
      )}

      <div className="ticker-scroll">
        {instruments.map((inst) => {
          const chg =
            inst.prevSimPrice > 0 ? ((inst.simPrice - inst.prevSimPrice) / inst.prevSimPrice) * 100 : 0;
          const displayPx = inst.tapeDelayMinutes > 0 ? inst.displayedTapePrice : inst.simPrice;
          return (
            <span
              key={inst.id}
              className="ticker-item"
              onClick={() => setSelectedInstrument(inst.id)}
              title={`${inst.symbol}: 仿真价 ${formatPrice(inst.simPrice)} | 历史基线 ${formatPrice(inst.histPrice)}`}
            >
              <strong>{inst.symbol}</strong>
              <span>{formatPrice(displayPx)}</span>
              <span className={chg >= 0 ? 'up' : 'down'}>
                {chg >= 0 ? '+' : ''}
                {chg.toFixed(2)}%
              </span>
              {inst.delisted && <span className="down">[DELIST]</span>}
              {inst.shortBanned && <span className="warn">[禁空]</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
};
