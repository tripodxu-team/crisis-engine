import type { SimulationMode } from '@crisis/engine';
import {
  Bell,
  BellOff,
  BookOpen,
  Compass,
  FastForward,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  Save,
  StepForward,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React from 'react';
import { useSimStore } from '../store/useSimStore.js';

const MODES: Array<{ id: SimulationMode; label: string }> = [
  { id: 'OBSERVATORY', label: '纯历史沙盘观演' },
  { id: 'TRADER', label: '历史交易员 (价格接受)' },
  { id: 'INTERVENTION', label: '历史干预与蝴蝶效应' },
  { id: 'SANDBOX', label: '纯内生无锚沙盘 (α=0)' },
];

export const TopControlBar: React.FC = () => {
  const {
    catalog,
    pack,
    snapshot,
    isPlaying,
    speedDaysPerTick,
    loadScenarioById,
    restartScenario,
    stepDays,
    setPlaying,
    setSpeed,
    forkTimeline,
    saveCurrentSlot,
    setGlossaryOpen,
    setTimeTravelOpen,
    setSettlementOpen,
    autoPauseOnBreaking,
    setAutoPauseOnBreaking,
    soundMuted,
    toggleSoundMuted,
  } = useSimStore();

  const playableEntities = pack?.entities.filter((e) => e.playable) ?? [];

  const handleFork = () => {
    if (!snapshot) return;
    const label = window.prompt(
      '为新的平行宇宙分支命名（将从当前日期精确分叉状态）：',
      `干预分支 @ ${snapshot.date}`
    );
    if (label && label.trim()) {
      void forkTimeline(label.trim(), 'INTERVENTION');
    }
  };

  return (
    <header className="topbar">
      <div className="brand-mark">
        <div className="brand-badge">CE</div>
        <div>
          <div className="brand-title">CRISIS ENGINE</div>
          <div className="brand-sub">Universal Financial Dynamics & Counterfactual Simulator</div>
        </div>
      </div>

      {/* Scenario + Role + Mode Selectors */}
      <div className="control-group">
        <button
          className="btn btn-primary"
          style={{ fontWeight: 800 }}
          onClick={() => setTimeTravelOpen(true)}
          title="任选历史暴风眼日期、自定义本金与杠杆立即穿越开盘"
        >
          <Compass size={14} /> 时空穿越
        </button>

        <select
          className="ctrl-select"
          title="切换声明式金融危机场景包"
          value={pack?.manifest.id ?? ''}
          onChange={(e) => void loadScenarioById(e.target.value, { mode: snapshot?.mode ?? 'INTERVENTION' })}
        >
          {catalog.map((c) => (
            <option key={c.id} value={c.id}>
              {c.shortLabel} ({c.period})
            </option>
          ))}
        </select>

        {pack && pack.manifest.subScenarios.length > 0 && (
          <select
            className="ctrl-select"
            title="快速跳转精选战役时间窗"
            defaultValue=""
            onChange={(e) => {
              const sub = pack.manifest.subScenarios.find((s) => s.id === e.target.value);
              if (!sub) return;
              void restartScenario({
                mode: sub.recommendedMode,
                playerEntityId: sub.recommendedRoleId,
                startDate: sub.startDate,
                endDate: sub.endDate,
              });
              e.target.value = '';
            }}
          >
            <option value="">快速战役剧本...</option>
            {pack.manifest.subScenarios.map((sub) => (
              <option key={sub.id} value={sub.id}>
                ⚡ {sub.name}
              </option>
            ))}
          </select>
        )}

        <select
          className="ctrl-select"
          title="切换模拟模式"
          value={snapshot?.mode ?? 'INTERVENTION'}
          onChange={(e) =>
            void restartScenario({
              mode: e.target.value as SimulationMode,
              couplingAlpha: e.target.value === 'SANDBOX' ? 0 : undefined,
            })
          }
        >
          {MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>

        {playableEntities.length > 0 && snapshot && (
          <select
            className="ctrl-select"
            title="扮演的金融机构或交易角色"
            value={snapshot.playerEntityId}
            onChange={(e) =>
              void restartScenario({
                mode: snapshot.mode,
                playerEntityId: e.target.value,
              })
            }
          >
            {playableEntities.map((ent) => (
              <option key={ent.id} value={ent.id}>
                角色: {ent.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Simulation Clock Transport + Timeline Branching */}
      {snapshot && (
        <div className="control-group">
          <div
            className="mono"
            style={{
              padding: '5px 10px',
              background: 'var(--bg-surface-2)',
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-card)',
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--accent-primary)',
            }}
          >
            {snapshot.date}{' '}
            <span className="muted" style={{ fontWeight: 400 }}>
              ({snapshot.tick}/{snapshot.totalTicks})
            </span>
          </div>

          <button
            className={`btn ${isPlaying ? 'btn-down' : 'btn-primary'}`}
            onClick={() => setPlaying(!isPlaying)}
            disabled={snapshot.finished}
          >
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
            {isPlaying ? '暂停' : '运行'}
          </button>

          <button className="btn" onClick={() => void stepDays(1)} disabled={snapshot.finished} title="推进 1 个交易日">
            <StepForward size={14} /> +1D
          </button>

          <button className="btn" onClick={() => void stepDays(5)} disabled={snapshot.finished} title="推进 1 周">
            <FastForward size={14} /> +5D
          </button>

          <button className="btn" onClick={() => void stepDays(20)} disabled={snapshot.finished} title="推进 1 月">
            +20D
          </button>

          <select
            className="ctrl-select mono"
            title="自动播放速度"
            value={speedDaysPerTick}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            <option value={1}>1x</option>
            <option value={3}>3x</option>
            <option value={10}>10x</option>
            <option value={25}>25x</option>
          </select>

          <button className="btn" onClick={handleFork} title="从当前时刻分叉创建一条新的平行宇宙时间线">
            <GitBranch size={14} /> 分叉时间线
          </button>

          <button className="btn" onClick={() => saveCurrentSlot()} title="将当前进度保存到本地存档">
            <Save size={14} />
          </button>

          <button
            className="btn"
            onClick={() => setAutoPauseOnBreaking(!autoPauseOnBreaking)}
            title={autoPauseOnBreaking ? '已开启：重大史实暴跌/危机自动暂停弹窗' : '已关闭：重大事件不中断自动播放'}
          >
            {autoPauseOnBreaking ? <Bell size={14} /> : <BellOff size={14} />}
          </button>

          <button className="btn" onClick={toggleSoundMuted} title={soundMuted ? '开启交易音效' : '静音'}>
            {soundMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>

          <button className="btn" onClick={() => setSettlementOpen(true)} title="查看成就与当前战绩结算评级">
            <Trophy size={14} /> 战绩
          </button>

          <button className="btn" onClick={() => setGlossaryOpen(true)} title="打开金融模型与危机机制百科">
            <BookOpen size={14} /> 百科
          </button>

          <button
            className="btn"
            onClick={() => void restartScenario({ mode: snapshot.mode, playerEntityId: snapshot.playerEntityId })}
            title="重置当前场景"
          >
            <RotateCcw size={14} />
          </button>
        </div>
      )}
    </header>
  );
};
