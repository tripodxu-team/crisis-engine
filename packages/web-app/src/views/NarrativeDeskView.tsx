import { AlertOctagon, Flame, Newspaper, ShieldCheck } from 'lucide-react';
import React from 'react';
import { useSimStore } from '../store/useSimStore.js';

export const NarrativeDeskView: React.FC = () => {
  const { pack, snapshot, dispatchCommand } = useSimStore();
  if (!pack || !snapshot) return null;

  const eventsNewestFirst = [...snapshot.firedEvents].reverse();
  const pendingDecisions = eventsNewestFirst.filter((e) => e.choices.length > 0 && !e.resolvedChoiceId);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(440px, 1.4fr) minmax(320px, 0.9fr)', gap: 14, alignItems: 'start' }}>
      {/* Left: Broadsheet Newspaper / Breaking News Wire */}
      <div className="panel">
        <div className="panel-header">
          <span>
            <Newspaper size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {pack.manifest.eraTheme === 'ART_DECO_1929'
              ? 'WALL STREET CHRONICLE — 时代号外与危机电讯'
              : 'INSTITUTIONAL CRISIS WIRE — 实时因果事件流'}
          </span>
          <span className="mono">已触发事件: {snapshot.firedEvents.length}</span>
        </div>

        <div className="scroll-box" style={{ padding: 14, maxHeight: 680, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {eventsNewestFirst.length === 0 ? (
            <div className="broadsheet">
              <div className="editorial-font" style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>
                {pack.manifest.name}
              </div>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {pack.manifest.description}
              </p>
              <div style={{ marginTop: 10, fontSize: 12, color: 'var(--accent-primary)' }}>
                点击顶部「运行」或「+5D / +20D」推进时间线，实时追踪史实因果链与你干预后的平行宇宙分叉！
              </div>
            </div>
          ) : (
            eventsNewestFirst.map((ev) => (
              <article key={`${ev.ruleId}-${ev.tick}`} className="broadsheet">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-primary)' }}>
                      {ev.date}
                    </span>
                    {ev.isCounterfactual ? (
                      <span className="badge badge-cf">平行宇宙分叉 / 内生触发</span>
                    ) : (
                      <span className="badge badge-hist">真实史实节点</span>
                    )}
                    <span
                      className={`badge ${
                        ev.severity === 'SYSTEMIC'
                          ? 'badge-systemic'
                          : ev.severity === 'CRITICAL' || ev.severity === 'WARNING'
                          ? 'badge-warn'
                          : 'badge-ok'
                      }`}
                    >
                      {ev.severity}
                    </span>
                  </div>
                  <span className="mono muted" style={{ fontSize: 10 }}>
                    {ev.ruleId}
                  </span>
                </div>

                <h3 className="editorial-font" style={{ margin: '0 0 6px', fontSize: 17, lineHeight: 1.35 }}>
                  {ev.title}
                </h3>
                <div className="mono" style={{ fontSize: 11, color: 'var(--accent-secondary)', marginBottom: 6 }}>
                  {ev.headline}
                </div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  {ev.summary}
                </p>

                {ev.choices.length > 0 && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--warn)' }}>
                      紧急危机决策卡 {ev.resolvedChoiceId ? '（已执行）' : '（等待拍板）'}
                    </div>
                    {ev.choices.map((ch) => {
                      const chosen = ev.resolvedChoiceId === ch.id;
                      return (
                        <button
                          key={ch.id}
                          className={`btn ${chosen ? 'btn-primary' : ''}`}
                          style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start' }}
                          disabled={Boolean(ev.resolvedChoiceId) || snapshot.mode === 'OBSERVATORY'}
                          onClick={() =>
                            void dispatchCommand(
                              {
                                type: 'CHOOSE_NARRATIVE_OPTION',
                                entityId: snapshot.playerEntityId,
                                ruleId: ev.ruleId,
                                choiceId: ch.id,
                              },
                              `已拍板执行决策：${ch.label}`
                            )
                          }
                        >
                          <div style={{ fontWeight: 700, fontSize: 12 }}>{ch.label}</div>
                          <div style={{ fontSize: 11, opacity: 0.8, fontWeight: 400 }}>{ch.description}</div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      </div>

      {/* Right: Desk Telemetry & Upcoming Causal Milestones */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="panel">
          <div className="panel-header">
            <span>
              <Flame size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              危机压力与政策公信力仪表
            </span>
          </div>
          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <MeterBar label="全市场恐慌指数 (Hawkes Panic ψ)" value={snapshot.panicIndex} color="var(--down)" />
            <MeterBar label="系统性传染风险 (DebtRank)" value={snapshot.contagion.systemicStress} color="var(--warn)" />
            <MeterBar label="央行与监管公信力 (Credibility)" value={snapshot.policyCredibility} color="var(--rescued)" />

            <div style={{ padding: 10, background: 'var(--bg-surface-2)', borderRadius: 4, fontSize: 12 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>
                {pendingDecisions.length > 0 ? (
                  <span className="warn">
                    <AlertOctagon size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    当前有 {pendingDecisions.length} 项待决危机议案！
                  </span>
                ) : (
                  <span className="up">
                    <ShieldCheck size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    所有已触发紧急议案均已处理
                  </span>
                )}
              </div>
              <div className="muted" style={{ fontSize: 11 }}>
                累计玩家主动干预次数：<strong className="mono">{snapshot.interventionCount}</strong> · 当前时间线状态：
                <strong>{snapshot.hasDiverged ? '已分叉（平行宇宙）' : '锚定真实历史'}</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Upcoming Historical Causal Radar */}
        <div className="panel">
          <div className="panel-header">
            <span>因果事件图谱雷达 (DAG)</span>
            <span className="muted">条件触发</span>
          </div>
          <div className="scroll-box" style={{ padding: 12, maxHeight: 360, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {pack.rules.map((r) => {
              const fired = snapshot.firedRuleIds.includes(r.id);
              return (
                <div
                  key={r.id}
                  style={{
                    padding: '8px 10px',
                    background: 'var(--bg-surface-2)',
                    borderRadius: 4,
                    borderLeft: `3px solid ${fired ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                    opacity: fired ? 1 : 0.72,
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                    <strong>{r.title}</strong>
                    <span className="mono muted">{r.triggerDate ?? '内生条件'}</span>
                  </div>
                  <div className="muted">
                    {r.ruleKind === 'ENDOGENOUS_TRIGGER'
                      ? '⚡ 任意时刻满足系统状态阈值即自动触发'
                      : r.counterfactualFallbackRuleId
                      ? '🔀 支持历史分叉：干预改变前置状态将转向平行分支'
                      : '📅 史实催化节点'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

const MeterBar: React.FC<{ label: string; value: number; color: string }> = ({ label, value, color }) => {
  const pct = Math.min(100, Math.max(0, value * 100));
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
        <span className="muted">{label}</span>
        <strong className="mono">{pct.toFixed(1)}%</strong>
      </div>
      <div style={{ height: 8, background: 'var(--bg-surface-2)', borderRadius: 4, overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width 200ms ease' }} />
      </div>
    </div>
  );
};
