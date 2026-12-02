import { Download, GitBranch, Layers, Save, Trash2 } from 'lucide-react';
import React from 'react';
import { useSimStore } from '../store/useSimStore.js';
import { centsToNum, formatMoneyCompact, formatPct, formatPrice } from '../utils/format.js';

const BRANCH_COLORS = ['#f59e0b', '#22d3ee', '#10b981', '#fb7185', '#a78bfa', '#f97316'];

export const BranchCompareView: React.FC = () => {
  const {
    pack,
    snapshot,
    branches,
    savedSlots,
    switchBranch,
    forkTimeline,
    saveCurrentSlot,
    loadSavedSlot,
    deleteSavedSlot,
  } = useSimStore();
  if (!pack || !snapshot) return null;

  const branchList = Object.values(branches);
  const longestHist = branchList.reduce((acc, b) => (b.history.length > acc.length ? b.history : acc), snapshot.history);

  // Compute unified Y bounds across Historical Baseline + ALL branches
  const allPrices: number[] = [];
  for (const h of longestHist) allPrices.push(h.benchmarkHist);
  for (const b of branchList) {
    for (const h of b.history) allPrices.push(h.benchmarkSim);
  }
  const minV = allPrices.length ? Math.min(...allPrices) * 0.95 : 0;
  const maxV = allPrices.length ? Math.max(...allPrices) * 1.05 : 100;
  const maxLen = Math.max(longestHist.length, 2);

  const width = 920;
  const height = 310;
  const padL = 62;
  const padR = 24;
  const padT = 20;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (tick: number) => padL + (tick / Math.max(maxLen - 1, 1)) * plotW;
  const toY = (v: number) => padT + plotH - ((v - minV) / Math.max(maxV - minV, 1e-4)) * plotH;

  const histPath = longestHist
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.benchmarkHist).toFixed(1)}`)
    .join(' ');

  const exportBranchJson = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crisis-branch-${snapshot.scenarioId}-${snapshot.branchId}-${snapshot.date}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Multi-Branch Parallel Universe Overlay Chart */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <GitBranch size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            平行宇宙多分支演化对比 ({branchList.length} 条时间线)
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-primary"
              onClick={() => void forkTimeline(`对比分支 #${branchList.length + 1} @ ${snapshot.date}`, 'INTERVENTION')}
            >
              <GitBranch size={13} /> 从当前日期新建分叉
            </button>
            <button className="btn" onClick={exportBranchJson}>
              <Download size={13} /> 导出确定性复盘快照
            </button>
          </div>
        </div>

        <div style={{ padding: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 10, fontSize: 12 }}>
            <span className="muted">
              <span style={{ borderBottom: '2px dashed var(--text-secondary)', paddingRight: 16, marginRight: 6 }} />
              真实历史基线 ({pack.manifest.benchmarkInstrumentId})
            </span>
            {branchList.map((b, i) => (
              <span key={b.branchId} style={{ color: BRANCH_COLORS[i % BRANCH_COLORS.length], fontWeight: 700 }}>
                <span
                  style={{
                    borderBottom: `3px solid ${BRANCH_COLORS[i % BRANCH_COLORS.length]}`,
                    paddingRight: 16,
                    marginRight: 6,
                  }}
                />
                {b.branchName} ({b.date})
              </span>
            ))}
          </div>

          <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const v = minV + frac * (maxV - minV);
              const y = toY(v);
              return (
                <g key={frac}>
                  <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--border-subtle)" strokeDasharray="3 3" />
                  <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="mono">
                    {formatPrice(v)}
                  </text>
                </g>
              );
            })}

            {longestHist.length > 1 && (
              <path
                d={histPath}
                fill="none"
                stroke="var(--text-secondary)"
                strokeWidth={1.8}
                strokeDasharray="6 4"
                opacity={0.75}
              />
            )}

            {branchList.map((b, idx) => {
              const pathD = b.history
                .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.benchmarkSim).toFixed(1)}`)
                .join(' ');
              const col = BRANCH_COLORS[idx % BRANCH_COLORS.length]!;
              return (
                <path
                  key={b.branchId}
                  d={pathD}
                  fill="none"
                  stroke={col}
                  strokeWidth={b.branchId === snapshot.branchId ? 3 : 2}
                  opacity={b.branchId === snapshot.branchId ? 1 : 0.75}
                />
              );
            })}
          </svg>
        </div>
      </div>

      {/* Comparative Attribution Table */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <Layers size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            各时间线分支宏观代价与收益归因对照表
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table mono">
            <thead>
              <tr>
                <th>时间线分支</th>
                <th>模式 / α</th>
                <th>当前日期</th>
                <th>基准指数 (较史实偏离)</th>
                <th>玩家净资产 / 收益</th>
                <th>破产机构数</th>
                <th>峰值恐慌</th>
                <th>确定性哈希</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {branchList.map((b, idx) => {
                const bench = b.instruments[pack.manifest.benchmarkInstrumentId]!;
                const div = bench.histPrice > 0 ? (bench.simPrice - bench.histPrice) / bench.histPrice : 0;
                const pl = b.entities[b.playerEntityId]!;
                const eq = centsToNum(pl.equityCents);
                const initEq = centsToNum(pl.initialEquityCents);
                const ret = initEq > 0 ? (eq - initEq) / initEq : 0;
                const peakPanic = Math.max(...b.history.map((h) => h.panicIndex), 0);
                const isActive = b.branchId === snapshot.branchId;
                return (
                  <tr key={b.branchId} style={{ background: isActive ? 'var(--accent-glow)' : undefined }}>
                    <td>
                      <strong style={{ color: BRANCH_COLORS[idx % BRANCH_COLORS.length] }}>{b.branchName}</strong>
                      {isActive && <span className="badge badge-cf" style={{ marginLeft: 6 }}>ACTIVE</span>}
                    </td>
                    <td>
                      {b.mode} / {b.couplingAlpha.toFixed(2)}
                    </td>
                    <td>{b.date}</td>
                    <td>
                      {formatPrice(bench.simPrice)}{' '}
                      <span className={div >= 0 ? 'up' : 'down'}>({formatPct(div)})</span>
                    </td>
                    <td>
                      {formatMoneyCompact(eq)}{' '}
                      <span className={ret >= 0 ? 'up' : 'down'}>({formatPct(ret)})</span>
                    </td>
                    <td className={b.contagion.defaultedEntityIds.length > 0 ? 'down' : 'up'}>
                      {b.contagion.defaultedEntityIds.length}
                    </td>
                    <td>{(peakPanic * 100).toFixed(0)}%</td>
                    <td className="muted">{b.stateHash.slice(0, 10)}</td>
                    <td>
                      <button
                        className="btn"
                        disabled={isActive}
                        onClick={() => void switchBranch(b.branchId)}
                      >
                        {isActive ? '当前' : '切换至此分支'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Persistent Local Save/Load Timeline Slots */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <Save size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            本地持久化存档槽位 ({savedSlots.length})
          </span>
          <button className="btn btn-primary" onClick={() => saveCurrentSlot()}>
            <Save size={13} /> 保存当前进度到本地
          </button>
        </div>
        <div style={{ padding: 12 }}>
          {savedSlots.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>
              暂无本地存档。点击右上角「保存当前进度到本地」，随时断点续玩或留存经典反事实分叉实验。
            </div>
          ) : (
            <table className="data-table mono">
              <thead>
                <tr>
                  <th>场景</th>
                  <th>分支名称</th>
                  <th>日期 / 模式</th>
                  <th>保存时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {savedSlots.map((slot) => (
                  <tr key={slot.slotId}>
                    <td>{slot.scenarioName}</td>
                    <td><strong>{slot.branchName}</strong></td>
                    <td>{slot.date} ({slot.mode})</td>
                    <td className="muted">{slot.savedAt}</td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      <button className="btn" onClick={() => void loadSavedSlot(slot.slotId)}>
                        读档恢复
                      </button>
                      <button className="btn btn-down" onClick={() => deleteSavedSlot(slot.slotId)} title="删除存档">
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
