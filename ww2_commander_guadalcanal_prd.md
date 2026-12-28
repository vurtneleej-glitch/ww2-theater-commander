# 《战区司令部》二战战略文字兵棋推演 — 标准化引擎与瓜岛 Demo 规格书（Antigravity 落地版）

## 1. 项目定位与架构原则

本项目是一款面向网页端的**二战战略层级纯文字兵棋推演游戏**，融合老款《三国志》的“据点连线 + 将领驱动 + 菜单指令”体验与复古二战战情室的电报终端美学。

- **引擎与剧本严格解耦（核心架构原则）**：底层引擎（`src/engine/`）**不包含任何特定战役的硬编码逻辑**。所有地形、气象、补给源、机场、舰种、将领、历史事件与胜负条件均由标准化的 `ScenarioConfig` 数据包驱动。
- **天然支持三类战役形态**：通过剧本配置中的 `enabledDomains` 字段，同一套引擎可直接运行**纯陆战**（如莫斯科、阿登）、**纯海战**（如中途岛、珊瑚海）以及**海陆联合作战**（如瓜岛、诺曼底）。
- **首个可玩 Demo**：以 **《1942 瓜达尔卡纳尔》** 作为一号标准剧本包挂载测试，支持**双阵营对称可玩**（盟军 / 日军）。
- **零美术资源依赖**：全界面采用复古战情终端纯文字排版（深军绿底 + 琥珀/雷达青等宽字体 + 极简 SVG 拓扑连线）。

## 2. 核心时间机制：可暂停半即时制与“零卡顿感”指令延迟

### 2.1 时钟流速与昼夜窗口

为保证玩家有充足时间阅读文字电报与舰船损管状态，同时保留“分秒必争”的压迫感，基础流速设定为舒适的阅读节奏：

- **时间步长**：引擎每 `1 Tick = 15 分钟`游戏时间。
- **五档调速**：
  - `PAUSED（空格键）`：完全暂停，允许从容研判并下达指令。
  - `0.5x`：每 `5.0 秒` 推进 1 Tick（`20 秒 = 1 游戏小时`，适合多线海战微操）。
  - `1x（默认）`：每 `2.5 秒` 推进 1 Tick（`10 秒 = 1 游戏小时`，`4 分钟 = 1 游戏天`）。
  - `2x`：每 `1.25 秒` 推进 1 Tick（`5 秒 = 1 游戏小时`）。
  - `4x`：每 `0.625 秒` 推进 1 Tick（`2.5 秒 = 1 游戏小时`，适合快速跳过平稳行军期）。
  - 可选开启**铁人指挥室模式**（禁用暂停，强制 `1x` 推进）。
- **昼夜双窗口（通用规则）**：
  - **昼间（06:00 – 18:00）**：航空基地与航母可正常执行侦察与空袭任务；水面舰艇在敌方航空打击半径内暴露风险大幅上升。
  - **夜间（18:00 – 06:00）**：常规航空作业停止；水面舰队进入炮雷夜战、沿岸炮击与夜间运输抢滩窗口。

### 2.2 指令传达延迟（如何避免“操作卡顿感”）

为了把“指令传达延迟”做成清晰的军事拟真机制而非“按钮没反应”，前端交互必须遵循 **0ms 即时反馈规范**：

1. **点击指令瞬间（0ms）**：
   - 地图上立即绘制一条**琥珀色虚线规划路径**（显示预定目标节点）。
   - 部队状态卡立刻亮起动态进度条：`[电台发报中 ████░░ 预计 16:00 生效]`，并附带 `[取消发报]` 按钮。
   - 右侧电报机立刻追加一条记录：`14:30 【司令部发报】已向 TF-16 发送加密电令：全速转向萨沃水道，预计 1.5 小时后展开执行。`
2. **延迟时长设计**：基础发报与部队展开延迟为 `1.0 – 2.0 游戏小时`（`1x` 速度下约 `10 – 20 秒`现实时间，受将领 `command` 统帅值与天气通信干扰修正）。若在暂停状态下下达指令，恢复走表后立即开始倒计时。
3. **改令代价**：指令生效前随时可覆盖或取消，但新指令需重新走完发报流程，倒逼指挥官提前预判。

### 2.3 通用半即时自动暂停规则（玩家可勾选）

| 触发条件（通用事件类型） | 默认开启 | 终端提示级别 |
| :--- | :--- | :--- |
| 己方部队与敌方主力发生首次接触（`FIRST_CONTACT`） | 是 | 特急红字告警 |
| 己方关键设施（港口/机场/滩头）遭受攻击（`KEY_NODE_UNDER_ATTACK`） | 是 | 特急红字告警 |
| 任意作战单位补给跌破 20%（`LOW_SUPPLY`） | 是 | 琥珀色警告 |
| 收到最高统帅部限时决策电报（`HQ_DIRECTIVE`） | 是 | 特急红字弹窗 |

## 3. 标准化底层引擎设计（通用二战战区模型）

以下所有模块位于 `src/engine/`，完全不依赖任何特定历史战役名称。

### 3.1 通用节点、地形与设施模型

战区地图由若干 `MapNode`（据点）与 `MapEdge`（交通线/航道）构成：

- **节点类型（`nodeType`）**：
  - `SEA`（普通海域）、`PORT`（海运港口/海军补给源）
  - `LAND`（普通陆地据点）、`LAND_BASE`（陆路后方补给源）
  - `BEACHHEAD`（两栖交界节点，同时连接海路与陆路）
- **通用地形修正表（`TerrainType`）**：引擎只按地形枚举读取标准数值，无需为单个战役写特例。

| 地形枚举 | 适用军种 | 移动速度倍率 | 防御加成 | 每 6 小时环境损耗（疲劳） | 典型应用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PLAIN` | 陆军 | `1.0` | `+0%` | `1` | 东线平原、诺曼底内陆 |
| `FOREST` | 陆军 | `0.75` | `+25%` | `2` | 阿登森林、西欧丘陵 |
| `URBAN` | 陆军 | `0.8` | `+45%` | `2` | 斯大林格勒、重要城市 |
| `MOUNTAIN` | 陆军 | `0.55` | `+50%` | `4` | 意大利山地、高地防线 |
| `JUNGLE` | 陆军 | `0.5` | `+35%` | `5` | 太平洋岛屿、东南亚丛林 |
| `SEA` | 海军 | `1.0` | `+0%` | `0` | 开阔大洋、外海机动区 |
| `STRAIT` | 海军 | `0.85` | `+0%` | `0` | 狭窄水道、易触发近距遭遇战 |

- **通用节点设施（`facilities` 可选挂载）**：
  - `airbase`（航空基地）：含 `integrity`（跑道完好度 0–100）、`fuel`（航油 0–100）、`airRange`（作战半径，单位：跳数）、`squadronPower`（驻场航空战力）。只要跑道 `>= 40%` 且有航油，昼间晴好天气下自动对半径内节点提供侦察视野与空袭能力。
  - `fortification`（永备工事）：提供额外防御等级（0–3）。
  - `portCapacity`（港口/滩头吞吐量）：决定每小时允许装卸的物资上限。

### 3.2 通用气象系统（`WeatherType`）

气象由剧本的季节概率表驱动，引擎统一套用修正系数：

| 气象枚举 | 航空出击倍率 | 陆军移动倍率 | 侦察清晰度修正 | 额外环境疲劳 |
| :--- | :--- | :--- | :--- | :--- |
| `CLEAR`（晴朗） | `1.0` | `1.0` | `+0` | `0` |
| `RAIN_MUD`（降雨/泥泞） | `0.4` | `0.65` | `-1` | `+2` |
| `STORM`（热带风暴/暴风雪） | `0.0`（全面停飞） | `0.5` | `-2` | `+4` |
| `FOG`（大雾） | `0.2` | `0.85` | `-2` | `0` |
| `FREEZE`（严寒） | `0.7` | `0.75` | `+0` | `+5` |

### 3.3 通用双轨后勤体系

- **陆路补给网（BFS 自动寻路）**：每 `6 游戏小时`，引擎从所有己方 `LAND_BASE` 与有物资存量的 `PORT/BEACHHEAD` 出发，沿己方控制的陆地边进行 BFS 广播补给。若陆军所在节点被切断连通性，则进入**断补状态**。
- **海运补给链（通用装卸指令）**：任何包含 `cargoCapacity > 0` 舰艇的海军编队，可在己方 `PORT` 执行 `LOAD`（装货），航行至己方 `PORT` 或 `BEACHHEAD` 后执行 `UNLOAD`（卸货，按港口/滩头吞吐量每小时将物资注入当地 `supplyPool`，期间防御力减半）。

### 3.4 部队颗粒度与通用将领系统

- **海军（特混编队 + 具名舰船）**：以 `NavalTaskForce` 为操作单位，内部挂载多艘具名 `ShipUnit`（`CV / BB / CA / DD / AP`）。单舰独立追踪 `hull`（舰体）、`fire`（起火）、`flooding`（进水）、`currentSpeed`（当前航速）、`ammo`（弹药）、`fuel`（燃油）。编队航速取队内最慢舰船，支持通用的**“分离重伤舰”**指令。
- **陆军（师/旅级数值单位）**：以 `LandUnit` 为操作单位，追踪 `manpower`（兵力）、`organization`（组织度 0–100）、`supply`（补给 0–100）、`entrenchment`（工事 0–3）、`fatigue`（疲劳 0–100）。
- **老三国志式通用将领**：每支部队配属 1 名 `General`，具备 `command`（统帅，降低发报延迟）、`aggression`（突击）、`defense`（防御/损管）、`discipline`（服从度）及 1 个标准性格特质（`NIGHT_FIGHTER`、`CARRIER_ACE`、`IRON_DEFENSE`、`CAUTIOUS`、`RECKLESS`）。低 `discipline` + `RECKLESS` 会在战局波动时触发通用抗命/请战事件。

### 3.5 通用战斗、损管与侦察公式

1. **战争迷雾（`intelLevel`: 0–3）**：
   - `0` = 未发现；`1` = 模糊接触（只显示数量区间，如 `疑似 3–6 艘含大型舰`）；`2` = 确认编成；`3` = 精确掌握。每 `6 小时` 自动衰减 1 级，由航空侦察或同节点接触刷新。
2. **海战结算（每 2 Tick / 30 分钟触发一次交火波次）**：
   - **昼间航空波次**（航母或 `airbase` 对半径内暴露目标发动）：
     `空袭命中值 = (起飞波次战力 × (1 + 将领突击/200) × 气象航空倍率) - 目标编队防空总值 × 0.6`
   - **水面炮雷战**（夜间或同节点遭遇）：
     `炮雷伤害 = 舰船火力 × (ammo > 0 ? 1 : 0.2) × 夜战/雷达特质修正 × (1 + 随机浮动[-0.15, +0.15])`
   - **沿海对陆炮击（`SHORE_BOMBARDMENT`）**：主力舰（`BB/CA`）在 `BEACHHEAD` 或沿海节点可对相邻陆地据点执行持续 2 小时的炮击，直接削减目标节点 `airbase.integrity` 与驻军 `organization`。
3. **舰船损管（每 Tick 自动结算）**：
   - 起火与进水伤害：`Δhull = -(fire * 0.04 + flooding * 0.06)`（因 1 Tick 改为 15 分钟，系数按原 30 分钟减半，曲线更平滑）。
   - 损管扑救：每 Tick 降低 `2 + 将领防御 * 0.04` 点火势/进水（脱离交战撤退时效率翻倍）。
4. **陆战结算（每 6 游戏小时结算一次阵地拉锯）**：
   - `有效陆战力 = (manpower / 1000) × (organization / 100) × 补给系数 × (1 - fatigue / 200) × (1 + 总工事等级 × 0.25) × (1 + 地形防御加成) × (1 + 将领修正)`
   - `补给系数`：补给 >= 50 为 `1.0`；20–49 为 `0.65`；< 20 为 `0.3`。当 `organization < 15` 时触发防线崩溃并撤向相邻己方据点。
5. **大本营威望（Command Authority，0–100）**：
   - 通用政治生命值，初始 `60`。威望归零触发 `AUTHORITY_ZERO` 立即解职判负；具体加减分项由各剧本的 `scoringRules` 与 `events` 定义。

## 4. 纯文字复古战情终端 UI 规范

### 4.1 配色与字体系统（Tailwind Tokens）

| 语义用途 | Hex 色值 | 说明 |
| :--- | :--- | :--- |
| 全局背景 | `#0B120E` | 深军绿黑，长时间阅读不刺眼 |
| 面板背景 | `#111C16` | 卡片与边框容器底色 |
| 细线边框 | `#243B2E` | 1px 实线/虚线框，塑造终端质感 |
| 主文字 | `#D8E6DC` | 低饱和浅灰绿，保证高对比度 |
| 次要文字 | `#7C9686` | 辅助标签与历史时间戳 |
| 海军/海域高亮 | `#4DD0E1` | 雷达青，标识海域节点与舰队 |
| 陆军/琥珀高亮 | `#E5A93C` | 战情琥珀，标识陆地据点、发报进度与选中态 |
| 特急/损管告警 | `#EF5350` | 告警红，标识起火、进水、断补与特急电报 |

- **字体栈**：`'JetBrains Mono', 'Fira Code', 'Noto Sans Mono CJK SC', 'Consolas', monospace`。

### 4.2 三栏式通用布局（适配桌面端 1280px+）

- **顶部军用状态栏（固定 48px）**：剧本名称、阵营徽标、军用时钟（`YYYY-MM-DD HH:mm`）、昼夜与气象标识、五档调速按钮（`Space` 暂停 / `0.5x` / `1x` / `2x` / `4x`）、大本营威望条、自动暂停设置与存取档入口。
- **左栏（战区拓扑图，42%）**：纯 SVG 连线 + HTML 绝对定位纯文字节点框。海域节点用青框虚线连接，陆地节点用绿/琥珀框实线连接；已下达但处于“发报中”的指令立即渲染为**琥珀色虚线箭头**。
- **中栏（司令部桌面与指令菜单，32%）**：上半区展示选中节点/部队的详细数据（舰队列出每艘具名舰的耐久/火势/进水/航速条；陆军列出兵力/组织度/补给/疲劳及将领四维）；下半区为老三国志式编号指令菜单（键盘 `1–6` 直选）与底部实时发报进度条。
- **右栏（军用电报机日志流，26%）**：按 `[全部]` `[特急]` `[海情]` `[陆情]` `[后勤]` 筛选，最新电报置顶并带时间戳。

## 5. 给反重力（Antigravity）的技术栈与标准化数据结构

### 5.1 技术栈与目录结构

- **技术栈**：`Vite + React 18 + TypeScript + Tailwind CSS + Zustand`（`persist` 中间件做 `localStorage` 本地存档，零后端）。

```text
src/
├── types/
│   └── engine.ts              # 完全通用的引擎类型（零战役硬编码）
├── data/
│   ├── terrainTable.ts        # 通用地形与气象修正表
│   └── scenarios/
│       ├── index.ts           # 剧本注册表（未来新增剧本只需在此注册）
│       └── guadalcanal.ts     # Demo 一号剧本包：1942 瓜达尔卡纳尔
├── engine/
│   ├── clock.ts               # 15分钟步长心跳、五档调速、昼夜与气象轮转
│   ├── orderQueue.ts          # 0ms 响应发报队列与延迟执行分发
│   ├── supplyNet.ts           # 通用陆路 BFS 补给网 + 海运装卸计算
│   ├── navalSim.ts            # 通用海战、空袭、沿岸炮击与单舰损管
│   ├── landSim.ts             # 通用陆战阵地消耗、士气崩溃与设施抢修
│   ├── aiDirector.ts          # 通用目标评分型敌军司令部 AI
│   └── scenarioRunner.ts      # 通用胜负规则校验与剧本事件触发器
├── store/
│   └── useGameStore.ts        # Zustand 全局状态（支持切换剧本与双阵营）
├── components/
│   ├── ScenarioSelector.tsx   # 开局剧本与阵营选择终端
│   ├── TopCommandBar.tsx      # 顶部时钟、气象、五档调速与威望栏
│   ├── TheaterMap.tsx         # 通用拓扑图渲染器（含虚线规划路径）
│   ├── CommandDesk.tsx        # 部队/设施详情 + 编号指令菜单 + 发报进度条
│   ├── TelegraphFeed.tsx      # 分级军用电报机
│   ├── EventModal.tsx         # 统帅部抉择弹窗
│   └── AfterActionModal.tsx   # 通用战后评价报告（AAR）
└── App.tsx
```

### 5.2 标准化 TypeScript 接口（`src/types/engine.ts`）

```typescript
export type Faction = 'ALLIES' | 'AXIS';
export type Domain = 'LAND' | 'NAVAL' | 'AIR';
export type NodeType = 'SEA' | 'PORT' | 'BEACHHEAD' | 'LAND' | 'LAND_BASE';
export type TerrainType = 'PLAIN' | 'FOREST' | 'URBAN' | 'MOUNTAIN' | 'JUNGLE' | 'SEA' | 'STRAIT';
export type WeatherType = 'CLEAR' | 'RAIN_MUD' | 'STORM' | 'FOG' | 'FREEZE';
export type GameSpeed = 0 | 0.5 | 1 | 2 | 4;

export interface NodeFacilities {
  airbase?: {
    name: string;
    integrity: number;     // 0-100，>=40 可起降
    aviationFuel: number;  // 0-100
    airRange: number;      // 打击与侦察半径（跳数）
    squadronPower: number; // 基础航空战力
  };
  fortificationLevel?: number; // 0-3
  portCapacity?: number;       // 每小时最大装卸补给量
}

export interface MapNode {
  id: string;
  name: string;
  type: NodeType;
  terrain: TerrainType;
  x: number; // 0-100 相对坐标
  y: number;
  neighbors: string[];
  controller: Faction | 'CONTESTED';
  supplyPool: number;
  isVictoryPoint?: boolean;
  facilities?: NodeFacilities;
}

export interface General {
  id: string;
  name: string;
  faction: Faction;
  branch: 'NAVY' | 'ARMY';
  command: number;
  aggression: number;
  defense: number;
  discipline: number;
  trait: 'NIGHT_FIGHTER' | 'CARRIER_ACE' | 'IRON_DEFENSE' | 'CAUTIOUS' | 'RECKLESS';
}

export interface ShipUnit {
  id: string;
  name: string;
  shipClass: 'CV' | 'BB' | 'CA' | 'DD' | 'AP';
  hull: number;
  fire: number;
  flooding: number;
  maxSpeed: number;
  currentSpeed: number;
  firepower: number;
  aaRating: number;
  airPower?: number;
  cargoCapacity?: number;
  ammo: number;
  fuel: number;
  sunk: boolean;
}

export interface NavalTaskForce {
  id: string;
  name: string;
  faction: Faction;
  nodeId: string;
  targetNodeId?: string;
  travelProgress: number;
  mission: 'IDLE' | 'MOVE' | 'PATROL' | 'BOMBARD' | 'LOAD' | 'UNLOAD' | 'AIR_STRIKE' | 'RETREAT';
  generalId: string;
  ships: ShipUnit[];
  intelLevel: 0 | 1 | 2 | 3;
}

export interface LandUnit {
  id: string;
  name: string;
  faction: Faction;
  nodeId: string;
  targetNodeId?: string;
  travelProgress: number;
  posture: 'DEFEND' | 'ATTACK' | 'PROBE' | 'REST' | 'RETREAT';
  manpower: number;
  maxManpower: number;
  organization: number;
  supply: number;
  entrenchment: number;
  fatigue: number;
  generalId: string;
  intelLevel: 0 | 1 | 2 | 3;
}

export interface PendingOrder {
  id: string;
  unitId: string;
  unitType: 'NAVY' | 'ARMY';
  orderType: string;
  targetNodeId?: string;
  issuedAtTick: number;
  executeAtTick: number;
  summaryText: string; // 用于 UI 立即展示“发报中”内容
}

export interface VictoryRule {
  faction: Faction;
  type: 'HOLD_NODES' | 'SURVIVE_DAYS' | 'DESTROY_SHIPS';
  targetNodeIds?: string[];
  requiredDays?: number;
  description: string;
}

export interface ScenarioEvent {
  id: string;
  triggerTick?: number;
  condition?: 'NODE_LOST' | 'SHIP_SUNK' | 'LOW_SUPPLY';
  targetId?: string;
  faction: Faction;
  title: string;
  telegraphText: string;
  choices: {
    label: string;
    authorityDelta: number;
    supplyDelta?: number;
    effectNote: string;
  }[];
}

export interface ScenarioConfig {
  id: string;
  title: string;
  subtitle: string;
  startDateISO: string;
  durationDays: number;
  enabledDomains: Domain[]; // 例如 ['LAND', 'NAVAL', 'AIR'] 或纯陆战 ['LAND', 'AIR']
  weatherWeights: Record<WeatherType, number>;
  nodes: MapNode[];
  generals: General[];
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];
  victoryRules: VictoryRule[];
  events: ScenarioEvent[];
}
```

## 6. 一号 Demo 剧本包配置：《1942 瓜达尔卡纳尔》（`scenarios/guadalcanal.ts`）

以下内容完全作为纯数据注入上述标准化引擎，用于验证海陆空全模块联动。

- **剧本元信息**：`startDateISO: "1942-08-08T06:00:00Z"`，`durationDays: 14`（1344 Ticks），`enabledDomains: ['LAND', 'NAVAL', 'AIR']`，气象权重偏重 `CLEAR(0.55)`、`RAIN_MUD(0.30)`、`STORM(0.15)`。
- **双阵营初始编制**：
  - **盟军**：海军挂载 `企业号(CV-6)`、`萨拉托加号(CV-3)`、`北卡罗来纳号(BB-55)`、`阿斯托里亚号(CA-34)`、`昆西号(CA-39)`、`第12驱逐舰中队(DD)`、`特混运输船队(AP)`；陆军挂载 `海军陆战第1师`、`陆战第5团`、`工兵地勤旅`；将领含哈尔西、弗莱彻、范德格里夫特。
  - **日军**：海军挂载 `翔鹤号(CV)`、`瑞鹤号(CV)`、`金刚号(BB)`、`榛名号(BB)`、`鸟海号(CA)`、`青叶号(CA)`、`水雷战队(DD)`、`高速运输船队(AP)`；陆军挂载 `一木支队`、`川口支队`、`陆军第2师团`；将领含山本五十六、三川军一、百武晴吉。
- **15 节点剧本拓扑表**：

| 节点 ID | 名称 | 标准类型 | 地形 | 初始归属 | 挂载设施 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `coral_sea` | 珊瑚海基地 | `PORT` | `SEA` | 盟军 | `portCapacity: 80` |
| `santa_cruz` | 圣克鲁斯外海 | `SEA` | `SEA` | 中立 | 无 |
| `rabaul_approach` | 拉包尔航道 | `PORT` | `SEA` | 日军 | `portCapacity: 80` |
| `slot_west` | 槽海西段 | `SEA` | `STRAIT` | 中立 | 无 |
| `slot_east` | 槽海东段 | `SEA` | `SEA` | 中立 | 无 |
| `savo_strait` | 萨沃岛水道 | `SEA` | `STRAIT` | 中立 | 无 |
| `ironbottom_south` | 伦加外海 | `SEA` | `SEA` | 盟军 | 无 |
| `lunga_anchorage` | 伦加锚地 | `BEACHHEAD` | `SEA` | 盟军 | `portCapacity: 25` |
| `tassafaronga_sea` | 塔萨法隆加近海 | `BEACHHEAD` | `SEA` | 日军 | `portCapacity: 20` |
| `lunga_perimeter` | 伦加防线 | `LAND` | `PLAIN` | 盟军 | `fortificationLevel: 1` |
| `henderson_field` | 亨德森机场 | `LAND` | `PLAIN` | 盟军 | `airbase(range:2, power:70)`, `isVictoryPoint: true` |
| `bloody_ridge` | 血岭高地 | `LAND` | `MOUNTAIN` | 盟军 | `fortificationLevel: 2` |
| `matanikau_river` | 马坦尼考河 | `LAND` | `JUNGLE` | 争夺中 | 无 |
| `tassafaronga_camp` | 塔萨法隆加营地 | `LAND` | `JUNGLE` | 日军 | `fortificationLevel: 1` |
| `jungle_south` | 南部丛林小道 | `LAND` | `JUNGLE` | 日军 | 无 |

- **未来扩展示例（无需修改任何引擎代码）**：
  - 新增**纯陆战剧本（如 1944 阿登反击战）**：只需新建 `scenarios/ardennes.ts`，设 `enabledDomains: ['LAND', 'AIR']`，节点全用 `LAND` / `LAND_BASE`，地形用 `FOREST` / `URBAN`，气象设为 `FOG` / `FREEZE` 即可直接运行。
  - 新增**纯海战剧本（如 1942 中途岛海战）**：只需新建 `scenarios/midway.ts`，设 `enabledDomains: ['NAVAL', 'AIR']`，节点全用 `SEA` / `PORT` 并在中途岛节点挂载 `airbase` 即可直接运行。

## 7. 分三期交给反重力（Antigravity）的落地路线

将本文件放入反重力工作区后，建议严格按以下三个阶段推进，每阶段确认验收后再进入下一阶段：

### Phase 1：标准化引擎骨架、0ms 发报交互与瓜岛地图加载

- **目标**：搭建 Vite + React + TS + Tailwind + Zustand 工程；按 `src/types/engine.ts` 定义通用接口并建立 `terrainTable.ts`；实现剧本与阵营选择页；实现深军绿复古战情终端三栏布局与通用 SVG 拓扑图；实现 `1 Tick = 15 分钟`、`1x = 10 秒/游戏小时` 的五档时钟与昼夜/气象轮转；实现 **0ms 即时虚线路径 + 发报中进度条 + 电报回执**的 `orderQueue.ts`。
- **验收标准**：玩家可任选盟军或日军进入瓜岛剧本，下达指令时 0ms 弹出虚线规划线和发报进度条（无卡顿错觉），10–20 秒后部队平滑沿连线移动。

### Phase 2：通用双轨战斗、损管、航空基地与补给网闭环

- **目标**：实现 `supplyNet.ts`（陆路 BFS + 海运 `LOAD/UNLOAD`）、`navalSim.ts`（昼间空袭、夜间炮雷战、沿岸炮击、单舰起火/进水/掉速损管与分离重伤舰）和 `landSim.ts`（地形与补给修正、组织度崩溃、跑道抢修）；接入战争迷雾分级显示与自动暂停触发器。
- **验收标准**：完整跑通“海运抢滩补给 → 水道夜战遭遇与单舰损管 → 战列舰炮击机场跑道 → 白天航空基地侦察与反击”全流程，且引擎代码中无任何 `henderson`、`guadalcanal` 等硬编码字符串。

### Phase 3：通用司令部 AI、将领性格、历史事件与战后报告

- **目标**：实现通用 `aiDirector.ts`（根据 `isVictoryPoint`、节点 `airbase` 半径、昼夜窗口和补给状态自动调度海陆军）；接入将领四维加成与低服从度抗命事件；在 `guadalcanal.ts` 中填充 6–8 条双阵营历史电报抉择；接入 `localStorage` 存取档与通用战后评价报告（AAR）。
- **验收标准**：双阵营均可完整打通 14 天战役并生成 AAR 评价，且在 `scenarios/index.ts` 中新增一个 3 节点的测试纯陆战剧本即可零改动运行。