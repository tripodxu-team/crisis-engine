import type { FiredEventRecord } from '@crisis/engine';
import { AlertOctagon, ArrowRight, TrendingDown } from 'lucide-react';
import React from 'react';
import { useSimStore } from '../store/useSimStore.js';

interface Props {
  event: FiredEventRecord | null;
  onDismiss: () => void;
}

export const BreakingEventModal: React.FC<Props> = ({ event, onDismiss }) => {
  const { snapshot, dispatchCommand, setActiveView } = useSimStore();
  if (!event || !snapshot) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(6, 8, 12, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onDismiss}
    >
      <div
        className="panel"
        style={{
          width: 'min(640px, 95vw)',
          borderColor: event.severity === 'SYSTEMIC' ? 'var(--down)' : 'var(--accent-primary)',
          boxShadow: '0 20px 60px rgba(0,0,0,0.7)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="panel-header"
          style={{
            background: event.severity === 'SYSTEMIC' ? 'rgba(244,63,94,0.16)' : 'var(--accent-glow)',
            color: event.severity === 'SYSTEMIC' ? 'var(--down)' : 'var(--accent-primary)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <AlertOctagon size={15} />
            BREAKING CRISIS ALERT · 时间线已自动暂停
          </span>
          <span className="mono">{event.date}</span>
        </div>

        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {event.isCounterfactual ? (
              <span className="badge badge-cf">平行宇宙分叉事件</span>
            ) : (
              <span className="badge badge-systemic">重大史实转折点</span>
            )}
            <span className="badge badge-warn">{event.severity}</span>
          </div>

          <h2 className="editorial-font" style={{ margin: 0, fontSize: 21, lineHeight: 1.3 }}>
            {event.title}
          </h2>
          <div className="mono" style={{ fontSize: 12, color: 'var(--accent-secondary)' }}>
            {event.headline}
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
            {event.summary}
          </p>

          {event.choices.length > 0 && !event.resolvedChoiceId && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--warn)' }}>
                你可以立刻拍板影响历史走向：
              </div>
              {event.choices.map((ch) => (
                <button
                  key={ch.id}
                  className="btn"
                  style={{ flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', padding: '10px 12px' }}
                  disabled={snapshot.mode === 'OBSERVATORY'}
                  onClick={async () => {
                    await dispatchCommand(
                      {
                        type: 'CHOOSE_NARRATIVE_OPTION',
                        entityId: snapshot.playerEntityId,
                        ruleId: event.ruleId,
                        choiceId: ch.id,
                      },
                      `已执行历史决策：${ch.label}`
                    );
                    onDismiss();
                  }}
                >
                  <strong>{ch.label}</strong>
                  <span style={{ fontSize: 11, opacity: 0.78, fontWeight: 400 }}>{ch.description}</span>
                </button>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button
              className="btn btn-primary"
              style={{ flex: 1, padding: '10px 12px' }}
              onClick={() => {
                setActiveView('TERMINAL');
                onDismiss();
              }}
            >
              <TrendingDown size={15} /> 留在终端立刻交易（买多 / 买空 / 平仓）
            </button>
            <button className="btn" style={{ padding: '10px 14px' }} onClick={onDismiss}>
              知晓并关闭 <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
