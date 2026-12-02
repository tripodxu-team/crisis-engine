import type { EngineSnapshot, SimulationMode } from '@crisis/engine';
import type { ScenarioPack } from '@crisis/scenario-sdk';
import { centsToNum } from '../utils/format.js';

export interface TimeTravelBookmark {
  id: string;
  scenarioId: string;
  label: string;
  tag: string;
  startDate: string;
  endDate: string;
  briefing: string;
  tip: string;
  suggestedCapital: number;
  suggestedLeverage: number;
  suggestedMode: SimulationMode;
  suggestedRoleId?: string;
}

export const TIME_TRAVEL_BOOKMARKS: TimeTravelBookmark[] = [
  {
    id: 'tt-1929-crash',
    scenarioId: '1929-great-depression',
    label: '1929.10.21 · 黑色星期二前夜',
    tag: '10x 高杠杆做空狂潮',
    startDate: '1929-10-21',
    endDate: '1929-12-31',
    briefing: '距黑色星期四仅剩 3 天！华尔街 10 倍 Call Money 杠杆摇摇欲坠，纸带行情即将滞后 150 分钟。',
    tip: '攻略提示：重仓做空 RCA / GSTC / DJIA 捕捉暴跌，同时盯紧 11 月 13 日底部及时平空反手做多！',
    suggestedCapital: 100_000,
    suggestedLeverage: 5,
    suggestedMode: 'TRADER',
    suggestedRoleId: 'PLAYER_TRADER_29',
  },
  {
    id: 'tt-1929-peak',
    scenarioId: '1929-great-depression',
    label: '1929.08.15 · 咆哮二十年代顶点',
    tag: '逃顶与世纪大做空',
    startDate: '1929-08-15',
    endDate: '1930-06-30',
    briefing: '道指正冲向 381.17 历史绝顶，但纽约联储已加息至 6%。泡沫最后半个月你是顺势做多，还是潜伏空单？',
    tip: '攻略提示：9 月 3 日见顶回落，11 月见底后 1930 年春季还有一波 +48% 的死猫反弹（多空双杀窗口）！',
    suggestedCapital: 250_000,
    suggestedLeverage: 5,
    suggestedMode: 'INTERVENTION',
    suggestedRoleId: 'PLAYER_TRADER_29',
  },
  {
    id: 'tt-2008-lehman',
    scenarioId: '2008-gfc',
    label: '2008.09.02 · 雷曼破产倒计时 13 天',
    tag: '巅峰大空头 / 逆天救市',
    startDate: '2008-09-02',
    endDate: '2008-11-28',
    briefing: '两房濒临接管、雷曼股价只剩 $16、AIG 陷入巨额 CDS 追保。13 天后全球金融体系即将冻结！',
    tip: '攻略提示：做空 LEH / AIG / WM（破产自动结清盈利！）或买入 LEH 5Y CDS；注意 9/19 SEC 金融股禁空令！',
    suggestedCapital: 500_000,
    suggestedLeverage: 5,
    suggestedMode: 'TRADER',
    suggestedRoleId: 'PLAYER_HEDGE_FUND_08',
  },
  {
    id: 'tt-2008-bigshort',
    scenarioId: '2008-gfc',
    label: '2007.07.02 · 《大空头》次贷引爆点',
    tag: 'ABX.HE / CDS 经典猎杀',
    startDate: '2007-07-02',
    endDate: '2008-10-31',
    briefing: '贝尔斯登次贷基金刚爆雷，但标普 500 仍在历史高位。你是时候建仓做空 ABX.HE 次贷指数与投行股了！',
    tip: '攻略提示：ABX-BBB- 将从 68 暴跌至 5；做多 WMT/国债 可对冲大盘剧烈反弹。',
    suggestedCapital: 1_000_000,
    suggestedLeverage: 4,
    suggestedMode: 'INTERVENTION',
    suggestedRoleId: 'PLAYER_HEDGE_FUND_08',
  },
  {
    id: 'tt-2009-bottom',
    scenarioId: '2008-gfc',
    label: '2009.02.17 · 666 点世纪大底抄底战',
    tag: '绝望中满仓买多翻倍',
    startDate: '2009-02-17',
    endDate: '2009-06-30',
    briefing: '市场极度恐慌，花旗跌破 $2，高盛、摩根大通与苹果被恐慌错杀，美联储 QE1 印钞机已全速运转！',
    tip: '攻略提示：3 月 6–9 日标普触及 666.79 恶魔大底，精准反手高杠杆买多 C / GS / AAPL / SPX 斩获暴利！',
    suggestedCapital: 100_000,
    suggestedLeverage: 5,
    suggestedMode: 'TRADER',
    suggestedRoleId: 'PLAYER_HEDGE_FUND_08',
  },
  {
    id: 'tt-1987-monday',
    scenarioId: '1987-black-monday',
    label: '1987.10.05 · 黑色星期一前两周',
    tag: '单日 -22.6% 闪电战',
    startDate: '1987-10-05',
    endDate: '1987-11-30',
    briefing: '美债收益率逼近 10%，价值 600 亿美元的“组合保险”算法随时准备砸穿纽交所。',
    tip: '攻略提示：在 10 月 19 日前买入 SPX Put 期权或做空股指，10 月 20 日格林斯潘放水后立刻反手抄底！',
    suggestedCapital: 250_000,
    suggestedLeverage: 5,
    suggestedMode: 'TRADER',
    suggestedRoleId: 'TUDOR_MACRO_87',
  },
  {
    id: 'tt-1997-soros',
    scenarioId: '1997-asian-crisis',
    label: '1997.05.01 · 索罗斯狙击泰铢前夜',
    tag: '做空联系汇率外汇决战',
    startDate: '1997-05-01',
    endDate: '1998-01-30',
    briefing: '泰铢死守 25.5 固定汇率，泰国央行暗中在远期市场耗尽净储备，7 月 2 日即将被迫脱钩暴跌！',
    tip: '攻略提示：做多 USDTHB / USDKRW（即做空泰铢/韩元）并做空 SET / KOSPI 股指，分享亚洲风暴红利！',
    suggestedCapital: 1_000_000,
    suggestedLeverage: 5,
    suggestedMode: 'INTERVENTION',
    suggestedRoleId: 'QUANTUM_MACRO_FUND',
  },
  {
    id: 'tt-2023-svb',
    scenarioId: '2023-svb-run',
    label: '2023.03.01 · 硅谷银行 48 小时倒计时',
    tag: '极速银行挤兑狙击',
    startDate: '2023-03-01',
    endDate: '2023-05-15',
    briefing: '硅谷银行账面隐藏百亿美元国债浮亏且 92% 存款未投保，7 天后社交媒体将引爆人类最快银行挤兑！',
    tip: '攻略提示：做空 SIVB 与第一共和银行 FRC，同时买入长久期国债 UST10-HTM 吃避险降息红利！',
    suggestedCapital: 100_000,
    suggestedLeverage: 4,
    suggestedMode: 'TRADER',
    suggestedRoleId: 'PLAYER_MACRO_23',
  },
];

export interface AchievementDef {
  id: string;
  icon: string;
  title: string;
  desc: string;
  unlocked: boolean;
}

export function evaluateAchievements(pack: ScenarioPack, snap: EngineSnapshot): AchievementDef[] {
  const player = snap.entities[snap.playerEntityId];
  if (!player) return [];

  const equity = centsToNum(player.equityCents);
  const initEq = Math.max(centsToNum(player.initialEquityCents), 1);
  const roi = (equity - initEq) / initEq;
  const shortPnl = centsToNum(player.shortRealizedPnlCents);
  const realizedPnl = centsToNum(player.cumulativeRealizedPnlCents);
  const benchStart = snap.history[0]?.benchmarkSim ?? 1;
  const benchNow = snap.instruments[pack.manifest.benchmarkInstrumentId]?.simPrice ?? benchStart;
  const benchDrop = benchStart > 0 ? (benchStart - benchNow) / benchStart : 0;

  const hasCounterfactualEvent = snap.firedEvents.some((e) => e.isCounterfactual);
  const playerPerformedRescue = snap.commandLog.some(
    (c) =>
      c.command.type === 'INJECT_CAPITAL' ||
      c.command.type === 'LAUNCH_LIQUIDITY_FACILITY' ||
      c.command.type === 'GUARANTEE_DEPOSITS'
  );

  return [
    {
      id: 'FIRST_BLOOD',
      icon: '💰',
      title: '第一桶金',
      desc: '完成首笔盈利平仓交易',
      unlocked: player.winningTrades >= 1 && realizedPnl > 0,
    },
    {
      id: 'BIG_SHORT',
      icon: '🐻',
      title: '华尔街大空头',
      desc: '通过做空或 CDS 累计实现盈利超本金 30%',
      unlocked: shortPnl >= initEq * 0.3,
    },
    {
      id: 'DOUBLE_UP',
      icon: '💎',
      title: '翻倍操盘手',
      desc: '账户净资产达到初始本金 2 倍 (+100%)',
      unlocked: roi >= 1.0,
    },
    {
      id: 'FIVE_BAGGER',
      icon: '🚀',
      title: '五倍危机猎手',
      desc: '账户净资产达到初始本金 5 倍 (+400%)',
      unlocked: roi >= 4.0,
    },
    {
      id: 'TEN_BAGGER',
      icon: '👑',
      title: '十倍华尔街传说',
      desc: '账户净资产突破初始本金 10 倍 (+900%)',
      unlocked: roi >= 9.0,
    },
    {
      id: 'CRASH_SURVIVOR',
      icon: '🛡️',
      title: '完美避险逃顶',
      desc: '在大盘跌幅超 20% 时仍保持正收益',
      unlocked: benchDrop >= 0.2 && roi > 0.02,
    },
    {
      id: 'LEVERAGE_MASTER',
      icon: '🔥',
      title: '刀尖起舞',
      desc: '运用 > 3x 杠杆操作且当前仍保持盈利',
      unlocked: player.leverage >= 3.0 && roi > 0.05,
    },
    {
      id: 'BUTTERFLY_EFFECT',
      icon: '🦋',
      title: '历史改写者',
      desc: '成功干预并触发平行宇宙因果分叉',
      unlocked: snap.hasDiverged && hasCounterfactualEvent,
    },
    {
      id: 'BANK_SAVIOR',
      icon: '🏦',
      title: '最后贷款人',
      desc: '主动注资救助濒危机构或启动流动性担保',
      unlocked: playerPerformedRescue,
    },
    {
      id: 'MARGIN_LESSON',
      icon: '💥',
      title: '保证金的代价',
      desc: '遭遇强制平仓或账户爆仓清算',
      unlocked: player.status === 'DEFAULTED' || snap.recentFills.some((f) => f.isForcedLiquidation),
    },
  ];
}

export interface SettlementReport {
  grade: 'SSS' | 'S' | 'A' | 'B' | 'C' | 'D' | 'BANKRUPT';
  title: string;
  epitaph: string;
  roiPct: number;
  benchmarkPct: number;
  alphaPct: number;
  finalEquity: number;
  initialEquity: number;
  maxDrawdownPct: number;
  totalTrades: number;
  winRatePct: number;
  shortProfit: number;
}

export function computeSettlementReport(pack: ScenarioPack, snap: EngineSnapshot): SettlementReport {
  const player = snap.entities[snap.playerEntityId]!;
  const initialEquity = Math.max(centsToNum(player.initialEquityCents), 1);
  const finalEquity = centsToNum(player.equityCents);
  const roiPct = ((finalEquity - initialEquity) / initialEquity) * 100;

  const benchStart = snap.history[0]?.benchmarkSim ?? 1;
  const benchEnd = snap.instruments[pack.manifest.benchmarkInstrumentId]?.simPrice ?? benchStart;
  const benchmarkPct = ((benchEnd - benchStart) / Math.max(benchStart, 1e-6)) * 100;
  const alphaPct = roiPct - benchmarkPct;
  const shortProfit = centsToNum(player.shortRealizedPnlCents);
  const winRatePct = player.totalTrades > 0 ? (player.winningTrades / player.totalTrades) * 100 : 0;

  let grade: SettlementReport['grade'] = 'C';
  let title = '危机幸存者';
  let epitaph = '你在风暴中保住了大部分本金，历史记住了你的克制。';

  if (player.status === 'DEFAULTED' || finalEquity <= 0) {
    grade = 'BANKRUPT';
    title = '爆仓清算 · 华尔街浮沉录';
    epitaph = '高杠杆在反抽中吞噬了你的保证金——永远敬畏流动性枯竭与追保瀑布。';
  } else if (roiPct >= 300) {
    grade = 'SSS';
    title = '传奇做空大师 · 穿越时空的华尔街之神';
    epitaph = '杰西·利弗莫尔与迈克尔·伯里都会为你的精准择时起立鼓掌！';
  } else if (roiPct >= 100) {
    grade = 'S';
    title = '金融巨鳄 · 危机翻倍猎手';
    epitaph = '别人恐惧时你果断做空或抄底，在史诗崩盘中实现财富阶层跃迁。';
  } else if (roiPct >= 30 || alphaPct >= 45) {
    grade = 'A';
    title = '敏锐的对冲精英';
    epitaph = '你大幅跑赢崩塌的基准市场，展现了顶级的风控与方向判断。';
  } else if (roiPct >= 0 || alphaPct >= 15) {
    grade = 'B';
    title = '稳健的危机守望者';
    epitaph = '在满目疮痍的熊市里全身而退本身就是巨大的胜利。';
  } else if (roiPct >= -35) {
    grade = 'C';
    title = '伤痕累累的亲历者';
    epitaph = '账户遭遇回撤，但你挺过了最黑暗的日子，留下了东山再起的火种。';
  } else {
    grade = 'D';
    title = '惨烈套牢的抄底者';
    epitaph = '接飞刀的代价极其惨重——切记顺势而为，不要和流动性周期作对。';
  }

  return {
    grade,
    title,
    epitaph,
    roiPct,
    benchmarkPct,
    alphaPct,
    finalEquity,
    initialEquity,
    maxDrawdownPct: player.maxDrawdownPct * 100,
    totalTrades: player.totalTrades,
    winRatePct,
    shortProfit,
  };
}
