import { Award, Compass, RotateCcw, Trophy, X } from 'lucide-react';
import React from 'react';
import { computeSettlementReport, evaluateAchievements } from '../game/gameSystem.js';
import { useSimStore } from '../store/useSimStore.js';
import { formatMoneyCompact } from '../utils/format.js';

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenTimeTravel: () => void;
}

export const SettlementModal: React.FC<Props> = ({ open, onClose, onOpenTimeTravel }) => {
  const { pack, snapshot, restartScenario } = useSimStore();
  if (!open || !pack || !snapshot) return null;

  const report = computeSettlementReport(pack, snapshot);
  const achievements = evaluateAchievements(pack, snapshot);
  const unlocked = achievements.filter((a) => a.unlocked);

  const gradeColor =
    report.grade === 'SSS' || report.grade === 'S'
      ? 'var(--accent-primary)'
      : report.grade === 'A' || report.grade === 'B'
      ? 'var(--up)'
      : report.grade === 'BANKRUPT'
      ? 'var(--down)'
      : 'var(--warn)';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 92,
        background: 'rgba(4, 6, 10, 0.84)',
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
          width: 'min(740px, 95vw)',
          maxHeight: '90vh',
          overflowY: 'auto',
          borderColor: gradeColor,
          boxShadow: '0 24px 64px rgba(0,0,0,0.75)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: gradeColor }}>
            <Trophy size={15} />
            穿越周期战绩结算报告 · {pack.manifest.name}
          </span>
          <button className="btn" style={{ padding: '3px 7px' }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Hero Grade Banner */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 20, padding: 16, background: 'var(--bg-surface-2)', borderRadius: 6, border: `1px solid ${gradeColor}` }}>
            <div
              className="display-font"
              style={{
                minWidth: 96,
                height: 96,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 8,
                border: `2px solid ${gradeColor}`,
                fontSize: report.grade === 'BANKRUPT' ? 18 : 40,
                fontWeight: 900,
                color: gradeColor,
                background: 'var(--bg-canvas)',
              }}
            >
              {report.grade}
            </div>
            <div>
              <div className="editorial-font" style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                {report.title}
              </div>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {report.epitaph}
              </p>
              <div className="mono muted" style={{ fontSize: 11, marginTop: 6 }}>
                结算日期：{snapshot.date} · 分支：{snapshot.branchName} · 确定性哈希：{snapshot.stateHash.slice(0, 10)}
              </div>
            </div>
          </div>

          {/* Core Performance KPIs */}
          <div className="kpi-strip">
            <div className="kpi-card">
              <div className="kpi-label">最终净资产</div>
              <div className={`kpi-val ${report.roiPct >= 0 ? 'up' : 'down'}`}>
                {formatMoneyCompact(report.finalEquity)}
              </div>
              <div className="mono muted" style={{ fontSize: 10 }}>
                初始本金: {formatMoneyCompact(report.initialEquity)}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">总收益率 (ROI)</div>
              <div className={`kpi-val ${report.roiPct >= 0 ? 'up' : 'down'}`}>
                {report.roiPct >= 0 ? '+' : ''}
                {report.roiPct.toFixed(2)}%
              </div>
              <div className="mono muted" style={{ fontSize: 10 }}>
                同期大盘: {report.benchmarkPct >= 0 ? '+' : ''}
                {report.benchmarkPct.toFixed(2)}%
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">超额 Alpha (跑赢基准)</div>
              <div className={`kpi-val ${report.alphaPct >= 0 ? 'up' : 'down'}`}>
                {report.alphaPct >= 0 ? '+' : ''}
                {report.alphaPct.toFixed(2)}%
              </div>
              <div className="mono muted" style={{ fontSize: 10 }}>
                最大回撤: -{report.maxDrawdownPct.toFixed(1)}%
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">做空/CDS 累计盈利</div>
              <div className={`kpi-val ${report.shortProfit >= 0 ? 'up' : 'down'}`}>
                {formatMoneyCompact(report.shortProfit)}
              </div>
              <div className="mono muted" style={{ fontSize: 10 }}>
                总成交 {report.totalTrades} 笔 · 胜率 {report.winRatePct.toFixed(0)}%
              </div>
            </div>
          </div>

          {/* Unlocked Achievements */}
          <div>
            <div className="kpi-label" style={{ marginBottom: 8 }}>
              <Award size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              本局解锁成就 ({unlocked.length} / {achievements.length})
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8 }}>
              {achievements.map((a) => (
                <div
                  key={a.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 5,
                    background: a.unlocked ? 'var(--accent-glow)' : 'var(--bg-surface-2)',
                    border: `1px solid ${a.unlocked ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                    opacity: a.unlocked ? 1 : 0.42,
                    fontSize: 11,
                  }}
                >
                  <div style={{ fontWeight: 700 }}>
                    {a.icon} {a.title}
                  </div>
                  <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>
                    {a.desc}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button
              className="btn"
              onClick={() => {
                void restartScenario({ mode: snapshot.mode, playerEntityId: snapshot.playerEntityId });
                onClose();
              }}
            >
              <RotateCcw size={14} /> 再战本局
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                onClose();
                onOpenTimeTravel();
              }}
            >
              <Compass size={14} /> 穿越到下一场金融危机
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
