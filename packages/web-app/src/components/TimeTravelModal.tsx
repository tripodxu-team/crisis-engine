import type { SimulationMode } from '@crisis/engine';
import { Compass, Flame, Rocket, Sparkles, X } from 'lucide-react';
import React, { useState } from 'react';
import { TIME_TRAVEL_BOOKMARKS, type TimeTravelBookmark } from '../game/gameSystem.js';
import { useSimStore } from '../store/useSimStore.js';
import { formatMoneyCompact } from '../utils/format.js';

interface Props {
  open: boolean;
  onClose: () => void;
}

const CAPITAL_PRESETS = [
  { label: '$10,000 穿越草根', value: 10_000 },
  { label: '$100,000 华尔街游资', value: 100_000 },
  { label: '$500,000 精英投机客', value: 500_000 },
  { label: '$5,000,000 精品空头基金', value: 5_000_000 },
  { label: '$50,000,000 机构对冲大鳄', value: 50_000_000 },
];

const LEVERAGE_PRESETS = [
  { label: '1x 纯现货 (零爆仓)', lev: 1 },
  { label: '2x 稳健融资', lev: 2 },
  { label: '5x 激进对冲', lev: 5 },
  { label: '10x 1929 狂热杠杆', lev: 10 },
];

export const TimeTravelModal: React.FC<Props> = ({ open, onClose }) => {
  const { loadScenarioById, setActiveView } = useSimStore();
  const [selected, setSelected] = useState<TimeTravelBookmark>(TIME_TRAVEL_BOOKMARKS[2]!); // Default: 2008 Lehman 13-day countdown
  const [capital, setCapital] = useState<number>(selected.suggestedCapital);
  const [leverage, setLeverage] = useState<number>(selected.suggestedLeverage);
  const [mode, setMode] = useState<SimulationMode>(selected.suggestedMode);
  const [customStart, setCustomStart] = useState<string>(selected.startDate);

  if (!open) return null;

  const pickBookmark = (bm: TimeTravelBookmark) => {
    setSelected(bm);
    setCapital(bm.suggestedCapital);
    setLeverage(bm.suggestedLeverage);
    setMode(bm.suggestedMode);
    setCustomStart(bm.startDate);
  };

  const launchJump = async () => {
    const initialMarginRatioOverride = Number((1 / Math.max(leverage, 1)).toFixed(4));
    await loadScenarioById(selected.scenarioId, {
      mode,
      playerEntityId: selected.suggestedRoleId,
      startDate: customStart || selected.startDate,
      endDate: selected.endDate,
      initialCashOverride: capital,
      initialMarginRatioOverride,
    });
    setActiveView('TERMINAL');
    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 85,
        background: 'rgba(4, 6, 10, 0.82)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="panel"
        style={{
          width: 'min(980px, 96vw)',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          borderColor: 'var(--border-strong)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.65)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header" style={{ padding: '12px 16px' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--accent-primary)', fontSize: 13 }}>
            <Compass size={16} />
            时空穿越舱 — 任选历史危机暴风眼，携本金与杠杆直接入场买空买多！
          </span>
          <button className="btn" style={{ padding: '3px 7px' }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(320px, 1.15fr) minmax(300px, 1fr)',
            gap: 14,
            padding: 16,
            overflowY: 'auto',
          }}
        >
          {/* Left: Curated High-Drama Historical Drop-In Landmarks */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="kpi-label">1. 选择穿越的历史风暴坐标（8 个高能暴风眼）</div>
            <div className="scroll-box" style={{ maxHeight: 430, display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
              {TIME_TRAVEL_BOOKMARKS.map((bm) => {
                const active = bm.id === selected.id;
                return (
                  <div
                    key={bm.id}
                    onClick={() => pickBookmark(bm)}
                    style={{
                      padding: '10px 12px',
                      background: active ? 'var(--accent-glow)' : 'var(--bg-surface-2)',
                      border: `1px solid ${active ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                      borderRadius: 'var(--radius-card)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 13, color: active ? 'var(--accent-primary)' : 'var(--text-primary)' }}>
                        {bm.label}
                      </strong>
                      <span className="badge badge-warn">{bm.tag}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4, lineHeight: 1.5 }}>
                      {bm.briefing}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Configure Identity, Capital, Leverage, Date & Launch */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="broadsheet" style={{ padding: '12px 14px' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-primary)', marginBottom: 4 }}>
                <Sparkles size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                操盘简报与穿越攻略
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.55 }}>{selected.tip}</div>
              <div className="mono muted" style={{ fontSize: 11, marginTop: 6 }}>
                战役时间窗：{customStart} → {selected.endDate}
              </div>
            </div>

            <div>
              <div className="kpi-label">2. 自定义穿越落地日期（可精确微调）</div>
              <input
                type="date"
                className="ctrl-input mono"
                style={{ width: '100%' }}
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
              />
            </div>

            <div>
              <div className="kpi-label">3. 初始穿越本金（当前：{formatMoneyCompact(capital)}）</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {CAPITAL_PRESETS.map((cp) => (
                  <button
                    key={cp.value}
                    className={`btn ${capital === cp.value ? 'btn-primary' : ''}`}
                    style={{ fontSize: 11, padding: '5px 8px' }}
                    onClick={() => setCapital(cp.value)}
                  >
                    {cp.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="kpi-label">4. 最大可用杠杆倍数（保证金线 {(100 / leverage).toFixed(0)}%）</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {LEVERAGE_PRESETS.map((lp) => (
                  <button
                    key={lp.lev}
                    className={`btn ${leverage === lp.lev ? 'btn-primary' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => setLeverage(lp.lev)}
                  >
                    {lp.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="kpi-label">5. 世界演化模式</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button
                  className={`btn ${mode === 'TRADER' ? 'btn-primary' : ''}`}
                  style={{ fontSize: 11 }}
                  onClick={() => setMode('TRADER')}
                >
                  纯粹历史交易暴富（100% 原史实）
                </button>
                <button
                  className={`btn ${mode === 'INTERVENTION' ? 'btn-primary' : ''}`}
                  style={{ fontSize: 11 }}
                  onClick={() => setMode('INTERVENTION')}
                >
                  蝴蝶效应模式（交易与政策改写历史）
                </button>
              </div>
            </div>

            <button
              className="btn btn-primary"
              style={{ marginTop: 'auto', padding: '12px 16px', fontSize: 14, fontWeight: 800 }}
              onClick={() => void launchJump()}
            >
              <Rocket size={16} /> 立即穿越至 {customStart} · 开启交易！
            </button>
            <div className="muted" style={{ fontSize: 10, textAlign: 'center' }}>
              <Flame size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
              穿越后可一键满仓买多 / 买空 / 反手 / 平仓，重大史实暴跌节点将自动暂停提醒！
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
