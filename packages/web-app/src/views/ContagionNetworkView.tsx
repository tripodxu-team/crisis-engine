import { ArrowRight, Building2, HeartHandshake, Network, Zap } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useSimStore } from '../store/useSimStore.js';
import { centsToNum, formatMoneyCompact } from '../utils/format.js';

export const ContagionNetworkView: React.FC = () => {
  const { snapshot, selectedEntityId, setSelectedEntity, dispatchCommand } = useSimStore();
  const [injectAmountM, setInjectAmountM] = useState<string>('35000');

  const layout = useMemo(() => {
    if (!snapshot) return { nodes: [], edges: [] };
    const entities = Object.values(snapshot.entities);
    const cx = 410;
    const cy = 260;
    const radiusX = 295;
    const radiusY = 188;

    const centralBanks = entities.filter((e) => e.roleType === 'CENTRAL_BANK' || e.roleType === 'TREASURY');
    const others = entities.filter((e) => e.roleType !== 'CENTRAL_BANK' && e.roleType !== 'TREASURY');

    const posMap = new Map<string, { x: number; y: number }>();
    centralBanks.forEach((cb, i) => {
      posMap.set(cb.id, { x: cx + i * 70, y: cy });
    });
    others.forEach((ent, idx) => {
      const angle = (idx / Math.max(others.length, 1)) * Math.PI * 2 - Math.PI / 2;
      posMap.set(ent.id, {
        x: cx + Math.cos(angle) * radiusX,
        y: cy + Math.sin(angle) * radiusY,
      });
    });

    const nodes = entities.map((ent) => {
      const p = posMap.get(ent.id) ?? { x: cx, y: cy };
      const assets = Math.max(centsToNum(ent.totalAssetsCents), 1_000_000);
      const r = Math.min(30, Math.max(15, Math.log10(assets) * 2.2));
      const debtRank = snapshot.contagion.debtRankByEntity[ent.id] ?? 0;
      const payRatio = snapshot.contagion.clearingPaymentRatioByEntity[ent.id] ?? 1;
      return { ent, x: p.x, y: p.y, r, debtRank, payRatio };
    });

    const edges: Array<{
      id: string;
      fromId: string;
      toId: string;
      pathD: string;
      labelX: number;
      labelY: number;
      amount: number;
      fundingType: string;
      stressed: boolean;
    }> = [];

    let edgeIdx = 0;
    for (const ent of entities) {
      const p1 = posMap.get(ent.id);
      if (!p1) continue;
      for (const ob of ent.obligations) {
        const p2 = posMap.get(ob.creditorEntityId);
        if (!p2 || ob.amount <= 0) continue;
        // Curved quadratic arc offset perpendicular to chord so parallel edges never collide
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.max(Math.hypot(dx, dy), 1);
        const curveSign = edgeIdx % 2 === 0 ? 1 : -1;
        const bend = 26 * curveSign;
        const qx = mx - (dy / len) * bend;
        const qy = my + (dx / len) * bend;
        // Place label at t=0.42 along curve with clear pill backing
        const t = 0.42;
        const lx = (1 - t) * (1 - t) * p1.x + 2 * (1 - t) * t * qx + t * t * p2.x;
        const ly = (1 - t) * (1 - t) * p1.y + 2 * (1 - t) * t * qy + t * t * p2.y;
        edgeIdx += 1;

        edges.push({
          id: `${ent.id}->${ob.creditorEntityId}-${ob.fundingType}-${edgeIdx}`,
          fromId: ent.id,
          toId: ob.creditorEntityId,
          pathD: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
          labelX: lx,
          labelY: ly,
          amount: ob.amount,
          fundingType: ob.fundingType,
          stressed: ent.status === 'STRESSED' || ent.status === 'DEFAULTED',
        });
      }
    }

    return { nodes, edges };
  }, [snapshot]);

  if (!snapshot) return null;

  const focused = snapshot.entities[selectedEntityId] ?? Object.values(snapshot.entities)[0]!;
  const centralBank = Object.values(snapshot.entities).find((e) => e.roleType === 'CENTRAL_BANK');

  const statusColor = (status: string) => {
    if (status === 'DEFAULTED') return 'var(--down)';
    if (status === 'STRESSED' || status === 'MARGIN_CALL') return 'var(--warn)';
    if (status === 'RESCUED') return 'var(--rescued)';
    return 'var(--up)';
  };

  const handleInject = () => {
    const amt = Number(injectAmountM) * 1_000_000;
    if (!Number.isFinite(amt) || amt <= 0) return;
    const sourceId = centralBank?.id ?? snapshot.playerEntityId;
    void dispatchCommand(
      {
        type: 'INJECT_CAPITAL',
        sourceEntityId: sourceId,
        targetEntityId: focused.id,
        amount: amt,
      },
      `已向 ${focused.name} 注入 ${formatMoneyCompact(amt)} 紧急资本/流动性！`
    );
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(520px, 1fr) 370px', gap: 12, alignItems: 'start' }}>
      {/* Interactive Contagion Topology Canvas */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <Network size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            银行间清算与系统性传染拓扑图 (Eisenberg-Noe & DebtRank)
          </span>
          <div className="mono" style={{ display: 'flex', gap: 12 }}>
            <span>系统压力: {(snapshot.contagion.systemicStress * 100).toFixed(1)}%</span>
            <span className={snapshot.contagion.stressDelta > 0 ? 'down' : 'up'}>
              较史实基线: {snapshot.contagion.stressDelta >= 0 ? '+' : ''}
              {(snapshot.contagion.stressDelta * 100).toFixed(1)}%
            </span>
          </div>
        </div>

        <div style={{ padding: 10 }}>
          <svg viewBox="0 0 820 520" style={{ width: '100%', height: 'auto', display: 'block' }}>
            <defs>
              <marker id="arrow-ok" markerWidth="8" markerHeight="8" refX="18" refY="3" orient="auto">
                <path d="M0,0 L0,6 L7,3 z" fill="rgba(148,163,184,0.65)" />
              </marker>
              <marker id="arrow-stress" markerWidth="8" markerHeight="8" refX="18" refY="3" orient="auto">
                <path d="M0,0 L0,6 L7,3 z" fill="#f43f5e" />
              </marker>
            </defs>

            {/* Curved Interbank / Repo Obligation Edges (labels shown cleanly for focused or stressed links) */}
            {layout.edges.map((e) => {
              const isRelated = e.fromId === focused.id || e.toId === focused.id;
              return (
                <g key={e.id} opacity={isRelated || e.stressed ? 1 : 0.42}>
                  <path
                    d={e.pathD}
                    fill="none"
                    stroke={e.stressed ? 'var(--down)' : isRelated ? 'var(--accent-primary)' : 'rgba(148,163,184,0.45)'}
                    strokeWidth={e.stressed || isRelated ? 2.4 : 1.4}
                    strokeDasharray={e.fundingType === 'REPO' || e.fundingType === 'CALL_MONEY' ? '6 4' : undefined}
                    markerEnd={e.stressed ? 'url(#arrow-stress)' : 'url(#arrow-ok)'}
                  />
                  {(isRelated || e.stressed) && (
                    <g transform={`translate(${e.labelX.toFixed(1)}, ${e.labelY.toFixed(1)})`}>
                      <rect
                        x={-48}
                        y={-9}
                        width={96}
                        height={16}
                        rx={3}
                        fill="var(--bg-canvas)"
                        stroke={e.stressed ? 'var(--down)' : 'var(--border-strong)'}
                        strokeWidth={0.8}
                      />
                      <text
                        x={0}
                        y={2}
                        textAnchor="middle"
                        fontSize="8.5"
                        fill={e.stressed ? 'var(--down)' : 'var(--accent-primary)'}
                        className="mono"
                      >
                        {e.fundingType.slice(0, 4)} {formatMoneyCompact(e.amount)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Institution Nodes */}
            {layout.nodes.map(({ ent, x, y, r, debtRank }) => {
              const isSel = ent.id === focused.id;
              const col = statusColor(ent.status);
              return (
                <g
                  key={ent.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setSelectedEntity(ent.id)}
                >
                  {/* DebtRank Stress Halo */}
                  {debtRank > 0.15 && (
                    <circle
                      cx={x}
                      cy={y}
                      r={r + 8 + debtRank * 10}
                      fill="none"
                      stroke={col}
                      strokeWidth={1.5}
                      opacity={0.45}
                      strokeDasharray="3 3"
                    />
                  )}
                  <circle
                    cx={x}
                    cy={y}
                    r={r}
                    fill="var(--bg-surface-2)"
                    stroke={isSel ? 'var(--accent-primary)' : col}
                    strokeWidth={isSel ? 3.5 : 2.2}
                  />
                  <text
                    x={x}
                    y={y + 3}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill={col}
                    className="mono"
                  >
                    {ent.status === 'DEFAULTED' ? 'DEAD' : `${(ent.lcr * 100).toFixed(0)}%`}
                  </text>
                  <text
                    x={x}
                    y={y + r + 14}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="600"
                    fill="var(--text-primary)"
                  >
                    {ent.name.length > 22 ? ent.name.slice(0, 22) + '…' : ent.name}
                  </text>
                  <text
                    x={x}
                    y={y + r + 26}
                    textAnchor="middle"
                    fontSize="9"
                    fill="var(--text-muted)"
                    className="mono"
                  >
                    DR {(debtRank * 100).toFixed(0)}% · EQ {formatMoneyCompact(centsToNum(ent.equityCents))}
                  </text>
                </g>
              );
            })}
          </svg>

          <div style={{ display: 'flex', gap: 16, fontSize: 11, color: 'var(--text-muted)', padding: '4px 8px' }}>
            <span>节点内数字 = 流动性覆盖率 (LCR)</span>
            <span className="up">● 健康</span>
            <span className="warn">● 流动性承压</span>
            <span className="down">● 违约破产</span>
            <span className="rescued">● 获救助重组</span>
            <span>虚线 = 隔夜 Repo / Call Money</span>
          </div>
        </div>
      </div>

      {/* Right Inspector & Direct Institutional Intervention Panel */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <Building2 size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            机构穿透与直接干预
          </span>
          <span
            className={`badge ${
              focused.status === 'DEFAULTED'
                ? 'badge-systemic'
                : focused.status === 'RESCUED'
                ? 'badge-cf'
                : focused.status === 'STRESSED'
                ? 'badge-warn'
                : 'badge-ok'
            }`}
          >
            {focused.status}
          </span>
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{focused.name}</div>
            <div className="mono muted" style={{ fontSize: 11 }}>
              {focused.roleType} · 系统权重 {(focused.systemicWeight * 100).toFixed(0)}%
            </div>
          </div>

          <div className="kpi-strip" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="kpi-card">
              <div className="kpi-label">可用现金</div>
              <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                {formatMoneyCompact(centsToNum(focused.cashCents))}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">净资本 (Equity)</div>
              <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                {formatMoneyCompact(centsToNum(focused.equityCents))}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">流动性覆盖 (LCR)</div>
              <div className={`mono ${focused.lcr < 0.25 ? 'down' : 'up'}`} style={{ fontSize: 14, fontWeight: 700 }}>
                {(focused.lcr * 100).toFixed(1)}%
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">清算偿付率 (p*/p̄)</div>
              <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                {((snapshot.contagion.clearingPaymentRatioByEntity[focused.id] ?? 1) * 100).toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Direct Capital / Liquidity Rescue Action */}
          <div style={{ padding: 12, background: 'var(--bg-surface-2)', borderRadius: 6, border: '1px solid var(--border-subtle)' }}>
            <div className="kpi-label" style={{ marginBottom: 6 }}>
              <HeartHandshake size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              定向注资 / 紧急救助 ({centralBank ? `来源: ${centralBank.name.slice(0, 18)}…` : '当前角色'})
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <input
                type="number"
                className="ctrl-input mono"
                style={{ flex: 1 }}
                value={injectAmountM}
                onChange={(e) => setInjectAmountM(e.target.value)}
              />
              <span className="mono muted" style={{ alignSelf: 'center', fontSize: 11 }}>
                $M
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              {['50', '500', '10000', '50000'].map((m) => (
                <button key={m} className="btn mono" style={{ flex: 1, fontSize: 10, padding: '3px 4px' }} onClick={() => setInjectAmountM(m)}>
                  ${Number(m) >= 1000 ? `${Number(m) / 1000}B` : `${m}M`}
                </button>
              ))}
            </div>
            <button
              className="btn btn-primary"
              style={{ width: '100%' }}
              disabled={snapshot.mode === 'OBSERVATORY' || focused.status === 'DEFAULTED'}
              onClick={handleInject}
            >
              <Zap size={14} /> 立即注入流动性并重构信心
            </button>
          </div>

          {/* Outgoing Interbank / Repo Obligations (can trigger Repo Recall!) */}
          <div>
            <div className="kpi-label" style={{ marginBottom: 6 }}>
              对外同业/回购负债 ({focused.obligations.length})
            </div>
            {focused.obligations.length === 0 ? (
              <div className="muted" style={{ fontSize: 11 }}>
                无对外同业拆借或隔夜回购敞口。
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {focused.obligations.map((ob, idx) => (
                  <div
                    key={`${ob.creditorEntityId}-${idx}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 8px',
                      background: 'var(--bg-surface-2)',
                      borderRadius: 4,
                      fontSize: 11,
                    }}
                  >
                    <div className="mono">
                      <ArrowRight size={11} style={{ verticalAlign: 'middle' }} />{' '}
                      <strong>{snapshot.entities[ob.creditorEntityId]?.name.slice(0, 16) ?? ob.creditorEntityId}</strong>
                      <div className="muted">
                        {ob.fundingType} · {formatMoneyCompact(ob.amount)}
                      </div>
                    </div>
                    <button
                      className="btn btn-down"
                      style={{ fontSize: 10, padding: '3px 7px' }}
                      disabled={snapshot.mode === 'OBSERVATORY' || ob.amount <= 0}
                      onClick={() =>
                        void dispatchCommand(
                          {
                            type: 'RECALL_OBLIGATION',
                            creditorEntityId: ob.creditorEntityId,
                            debtorEntityId: focused.id,
                            fraction: 0.5,
                          },
                          `已抽回 ${focused.name} 50% 的 ${ob.fundingType} 融资！`
                        )
                      }
                    >
                      抽贷 50%
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
