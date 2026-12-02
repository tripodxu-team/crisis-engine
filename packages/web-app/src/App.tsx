import { Activity, FlaskConical, GitBranch, Network, Newspaper } from 'lucide-react';
import React, { useEffect } from 'react';
import { BreakingEventModal } from './components/BreakingEventModal.js';
import { GlossaryModal } from './components/GlossaryModal.js';
import { SettlementModal } from './components/SettlementModal.js';
import { TickerTapeBar } from './components/TickerTapeBar.js';
import { TimeTravelModal } from './components/TimeTravelModal.js';
import { TopControlBar } from './components/TopControlBar.js';
import { type ActiveViewTab, useSimStore } from './store/useSimStore.js';
import { BranchCompareView } from './views/BranchCompareView.js';
import { ContagionNetworkView } from './views/ContagionNetworkView.js';
import { NarrativeDeskView } from './views/NarrativeDeskView.js';
import { SimulationLabView } from './views/SimulationLabView.js';
import { TerminalView } from './views/TerminalView.js';

const VIEW_TABS: Array<{ id: ActiveViewTab; label: string; icon: React.ReactNode }> = [
  { id: 'TERMINAL', label: '1. 专业金融终端', icon: <Activity size={14} /> },
  { id: 'NETWORK', label: '2. 传染拓扑网络', icon: <Network size={14} /> },
  { id: 'DESK', label: '3. 沉浸危机办公桌', icon: <Newspaper size={14} /> },
  { id: 'BRANCHES', label: '4. 平行宇宙对比', icon: <GitBranch size={14} /> },
  { id: 'LAB', label: '5. 仿真内核实验室', icon: <FlaskConical size={14} /> },
];

export const App: React.FC = () => {
  const {
    pack,
    snapshot,
    activeView,
    setActiveView,
    loading,
    error,
    toast,
    clearToast,
    loadCatalogAndDefault,
    branches,
    glossaryOpen,
    setGlossaryOpen,
    timeTravelOpen,
    setTimeTravelOpen,
    settlementOpen,
    setSettlementOpen,
    breakingEvent,
    dismissBreakingEvent,
  } = useSimStore();

  useEffect(() => {
    void loadCatalogAndDefault();
  }, [loadCatalogAndDefault]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => clearToast(), 4200);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  // Keyboard shortcuts 1..5 to hot-switch presentation views instantly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < VIEW_TABS.length) {
        setActiveView(VIEW_TABS[idx]!.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setActiveView]);

  const eraTheme = pack?.manifest.eraTheme ?? 'BLOOMBERG_DARK_2008';

  return (
    <div className="app-shell" data-era={eraTheme}>
      <TopControlBar />
      <TickerTapeBar />

      {/* 5-View Hot-Switch Navigation Bar */}
      <nav className="view-nav">
        <div className="tab-list">
          {VIEW_TABS.map((t) => (
            <button
              key={t.id}
              className={`tab-btn ${activeView === t.id ? 'active' : ''}`}
              onClick={() => setActiveView(t.id)}
            >
              {t.icon}
              {t.label}
              {t.id === 'BRANCHES' && Object.keys(branches).length > 1 && (
                <span className="badge badge-cf">{Object.keys(branches).length}</span>
              )}
              {t.id === 'DESK' &&
                snapshot &&
                snapshot.firedEvents.some((e) => e.choices.length > 0 && !e.resolvedChoiceId) && (
                  <span className="badge badge-systemic">!</span>
                )}
            </button>
          ))}
        </div>

        {pack && snapshot && (
          <div className="mono muted" style={{ fontSize: 11, display: 'flex', gap: 14 }}>
            <span>分支: <strong style={{ color: 'var(--text-primary)' }}>{snapshot.branchName}</strong></span>
            <span>场景: {pack.manifest.id}</span>
            <span>Hash: {snapshot.stateHash.slice(0, 8)}</span>
          </div>
        )}
      </nav>

      {/* Main Content Area */}
      <main className="workspace-main">
        {loading && (
          <div className="panel" style={{ padding: 36, textAlign: 'center' }}>
            <div className="display-font" style={{ fontSize: 18, marginBottom: 8 }}>
              正在加载真实历史场景分片并初始化确定性仿真内核...
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              Web Worker + Zod 校验 + Eisenberg-Noe 金融网络装配中
            </div>
          </div>
        )}

        {error && (
          <div className="panel" style={{ padding: 20, borderColor: 'var(--down)' }}>
            <strong className="down">加载失败：</strong> {error}
          </div>
        )}

        {!loading && !error && snapshot && (
          <>
            {activeView === 'TERMINAL' && <TerminalView />}
            {activeView === 'NETWORK' && <ContagionNetworkView />}
            {activeView === 'DESK' && <NarrativeDeskView />}
            {activeView === 'BRANCHES' && <BranchCompareView />}
            {activeView === 'LAB' && <SimulationLabView />}
          </>
        )}
      </main>

      {toast && (
        <div className="toast-banner" onClick={clearToast} style={{ cursor: 'pointer' }}>
          {toast}
        </div>
      )}

      <GlossaryModal open={glossaryOpen} onClose={() => setGlossaryOpen(false)} />
      <TimeTravelModal open={timeTravelOpen} onClose={() => setTimeTravelOpen(false)} />
      <BreakingEventModal event={breakingEvent} onDismiss={dismissBreakingEvent} />
      <SettlementModal
        open={settlementOpen}
        onClose={() => setSettlementOpen(false)}
        onOpenTimeTravel={() => setTimeTravelOpen(true)}
      />
    </div>
  );
};
