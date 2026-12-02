# CRISIS ENGINE — 通用金融市场与危机仿真引擎

> **单核双轨、场景即数据、干预即动力学**：零场景硬编码的确定性金融仿真引擎（`@crisis/engine`）+ 可插拔声明式场景包 SDK（`@crisis/scenario-sdk`）+ Web Worker 多视图前端（`@crisis/web-app`）。

## 已内置五大真实历史危机场景包（32/32 史实锚点校验通过，零引擎改码）

1. **`2008-gfc`（2006.06 – 2009.06）**：30 标的（严格无幸存者偏差，含 `LEH`/`BSC`/`WM`/`MER`/`FNM`/`AIG`）、Markit `ABX.HE`、5Y CDS、SPX 期权、Reserve Primary 货币基金、Repo 与 FRED/H.15 真实收益率曲线与宏观序列。
2. **`1929-great-depression`（1928.01 – 1933.06）**：15 标的（DJIA、RCA、US Steel、GM、GE、AT&T、GSTC、Bank of United States 等）、10 倍杠杆 Call Money、150 分钟纸带滞后与 NBER/FRED 真实大萧条宏观数据。
3. **`1987-black-monday`（1987.07 – 1988.01）**：单日 `-22.61%` 黑色星期一闪崩、程序化组合保险（Portfolio Insurance）正反馈算法代理、做市商资本耗尽与格林斯潘流动性宣言分叉。
4. **`1997-asian-crisis`（1997.01 – 1998.06）**：FRED 真实泰铢/韩元/林吉特日线汇率、`PEGGED_FX` 固定汇率储备消耗机制、量子基金狙击 vs 泰国央行保卫战与韩国 IMF 救助分叉。
5. **`2023-svb-run`（2023.01 – 2023.05）**：HTM 长久期国债隐藏浮亏 + 92% 未保险科创存款极速挤兑 + BTFP 救助分叉。

## 核心能力

- **七大通用金融原语**：现货、债券、融资工具（Call Money / Repo / 存款）、BSM/CRR 期权、简约化 CDS、高斯连接函数 CDO 瀑布、指数/货币基金；CLOB / OTC RFQ / 盯住汇率三类交易场所；`BigInt` 定点复式对称资产负债表。
- **静态复现 + 动态干预蝴蝶效应 + 蒙特卡洛批量压力测试**：
  - 零干预严格校准（`< 0.01%` 还原史实）；
  - 玩家交易冲击、机构注资/抽贷、货币政策、存款担保、禁空令或汇率狙击通过 **Almgren-Chriss + Eisenberg-Noe + DebtRank + 宏观反馈 + 因果 DAG 分叉** 驱动真实平行宇宙；
  - 支持将历史耦合系数调至 `α = 0` 进入纯内生 ABM 沙盘，并可在 Web Worker 中一键运行 **蒙特卡洛多随机种子反事实扇形图（P10/P25/P50/P75/P90 + CVaR 95% + 系统违约概率）**。
- **五种热切换视图（快捷键 `1`–`5`）+ 本地存档 + 金融百科**：专业金融终端（双轨对比 / 个股 OHLC 蜡烛图与成交标注 / 日内布朗桥 / 国债收益率曲线倒挂预警 / CDO 瀑布击穿监控）、Eisenberg-Noe 传染拓扑网络、沉浸危机办公桌、平行宇宙多分支对比与本地存档槽位、仿真内核实验室（支持热加载自定义 `ScenarioPack` JSON）。

## 快速启动

```bash
pnpm install        # 安装依赖
pnpm dev            # 启动 Web 应用（http://localhost:5173）
pnpm test           # 运行全量单测、金融不变量属性测试与五大危机反事实基准测试
pnpm data:build     # 重新从 FRED/公开源构建全部 5 个历史场景包
pnpm data:validate  # 独立校验全部 32 项史实锚点与 OHLCV 连续性
pnpm build          # 全量 TypeScript 编译与生产打包
```

## 部署到 Cloudflare Workers（Static Assets）

本项目全部仿真引擎与 5 个历史场景包均在浏览器 + Web Worker 中纯静态运行，零后端运行时依赖，已针对 **Cloudflare Workers Static Assets**（Free 免费套餐即可全功能运行）完成配置：

- 配置文件：[wrangler.jsonc](./wrangler.jsonc)（指向 `./packages/web-app/dist`，启用 SPA 路由回退）
- 边缘缓存与安全头：[packages/web-app/public/_headers](./packages/web-app/public/_headers)（`/assets/*` 一年不可变缓存，`/scenarios/*` 边缘缓存 24h）
- Node 版本锁定：[`.node-version`](./.node-version)（`22`）与 `packageManager: pnpm@11.22.0`

### 方式一：本地 CLI 一键部署（推荐）

```bash
wrangler login      # 首次部署登录 Cloudflare 账号
pnpm cf:preview     # 本地模拟 Cloudflare Workers 边缘静态资源预览
pnpm cf:deploy      # 构建并直接发布到 Cloudflare Workers
```

### 方式二：连接 GitHub 仓库自动 CI/CD 部署

在 Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository** 选择本仓库，使用以下构建配置：

- **Build command**: `pnpm build`
- **Deploy command**: `npx wrangler deploy`
- **Root directory**: `/`（保持默认）
- **环境变量（可选，已通过 `.node-version` 声明）**: `NODE_VERSION = 22`
