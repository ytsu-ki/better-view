# Better View

[English](README.md) | 简体中文

Google Antigravity 侧边栏插件：一眼看清 Agent 在做什么、进度到哪、是否卡住，同屏总览 Teamwork 团队、剩余额度和上下文。

> 非官方插件，与 Google 无关。

<img src="assets/screenshot-zh.png" width="380" alt="侧边面板中的 Better View：额度圆环、上下文条、告警卡片、任务清单和 Teamwork 团队图">

## 功能

- **极光微光玻璃 UI 与状态门控 Gemini 星空氛围**：柔和玻璃卡片层级取代生硬分割线，顶部采用纯 CSS Gemini 星云与单份矢量微星场——仅在进入运行/思考或任务完成跃迁时优雅浮现，空闲、告警、切后台及 `prefers-reduced-motion` 下严格归零（0 动画、0 `rAF`）；双环与上下文条采用就地 DOM 增量更新，轮询过渡丝滑不闪烁。
- **双同心圆环额度（外圈周 / 内圈 5h）**：清晰展示 **Gemini** 与 **Claude** 两大额度池的周额度（外圈）与 5 小时额度（内圈），常驻双行百分比，悬停查看精确重置倒计时（自动归并 Orchestrator 别名，不再误显示“共享额度”）。
- **上下文健康度与左下角快速压缩**：按真实自动压缩上限（如 `512k`/`256k`，而非标称 `1M`）展示系统、工具、对话分段占比、已压缩次数与缓存命中率；左下角常驻**快速压缩 `/compact`** 按钮（二次轻确认防误触、执行中自动禁用，侧栏内直发、独立视图自动复制）。
- **新旧会话单次自动展开 & 焦点精准跟随**：通过 `PreInvocation` 单次守卫 Hook + `open` 工具 Eager 预注册覆盖新建与已有会话（每会话仅触发一次，关闭不重弹；设 `BETTER_VIEW_AUTO_OPEN=0` 可关）；修复 Antigravity 2.35 同毫秒视图时间戳平局导致的切换会话不跟随问题，配合侧栏标签右键 **Pin Tab** 可跨会话常驻自动同步。
- **思考深度防误烧提醒**：醒目标注当前模型与思考深度（如 `⚡ Neon (xhigh)`），检测到重启或切项目后升档时自动标红提示。
- **卡死与循环暴走检测**：每 2 秒检查所有会话，附带历史 P99 自校准阈值与证据链：

  | 状态 | 触发条件 |
  |---|---|
  | 等你操作 | Agent 提问，或 Antigravity 等待批准 |
  | 比平时慢 | 命令或模型调用明显慢于平时 |
  | 疑似卡住 | 耗时远超平时，或报错后 1 分钟无进展 |
  | 循环暴走 | 单轮连续高频重复同一工具，或单轮异常暴耗 2.5M+ tokens |
  | 已停止 · 未完成 | Antigravity 已空闲，但当前轮次未结束 |
  | 服务已退出 | Agent 工作时后台服务已断开 |

  手动停止和 `/compact` 不触发告警。多条告警自动折叠为紧凑栈（仅展开最严重 1 条），避免把团队图挤出首屏。
- **轻量 MCP App 操作闭环**：在 Antigravity 侧栏中，告警卡片支持一键**发送“继续”**、**附带诊断上下文**，上下文高压时支持二次确认**新建交接会话**，点击活动记录里的文件可直接**在侧栏打开对应文件**。
- **Teamwork 团队图与总进度**：顶部紧凑总进度条（点击可展开阶段项）+ 一屏拓扑图；已完成的分组自动折叠；点击节点查看详情。
- **macOS 原生图标通知**：安装脚本自动构建轻量 `BetterViewNotify.app`（`UNUserNotificationCenter`，带 Better View 专属图标且点击通知可直达 Antigravity，缺失时平滑降级 `osascript`）；触发「等你操作」「疑似卡住」「循环暴走」「已停止 · 未完成」及 ≥3 分钟长任务完成时提醒。
- **干净的活动记录**：倒序展示步骤；连续读文件折叠为一行，自动过滤 `update_focus`/`update_steps` 等元工具噪音。
- **中英双语**：跟随 Antigravity 语言，右上角 **中/EN** 可手动切换。

> 无变化时不重绘，选中文字时暂停刷新，方便直接复制命令和报错。

## 环境要求

- macOS（通知依赖 `osascript`）
- Antigravity 2.35+（实测 2.35.2）
- Node.js 22+（自动查找 `PATH`、Homebrew、Volta、nvm；找不到时设 `BETTER_VIEW_NODE`）

## 安装

```bash
git clone https://github.com/ytsu-ki/better-view.git
cd better-view && sh scripts/install-plugin.sh
```

脚本会用 `agy plugin validate --strict` 校验（若存在 `agy`）并复制到 `~/.gemini/config/plugins/better-view`。安装或更新后重启 Antigravity（或刷新 `better-view_view` MCP 服务）。

- **打开**：多步/需调工具的新会话首轮自动在侧栏展开；也可随时从侧边栏 **+** 菜单（或 **Overview ▸ Extensions**）→ **Better View** 手动打开。
- **卸载**：删除 `~/.gemini/config/plugins/better-view` 并重启 Antigravity。
- **浏览器模式**：运行 `npm start`，访问 http://127.0.0.1:47321/。

## 设置

通过环境变量配置（插件模式写在 `mcp.json` / `mcp_config.json` 的 `env` 中）：

| 变量 | 说明 |
|---|---|
| `BETTER_VIEW_AUTO_OPEN` | 设为 `0` 关闭新会话自动展开（Hook 环境变量） |
| `BETTER_VIEW_NOTIFY` | 设为 `0` 关闭通知 |
| `BETTER_VIEW_LANG` | `zh` 或 `en`（优先级高于 **中/EN** 按钮） |
| `BETTER_VIEW_NODE` | 指定 `node` 路径 |
| `BETTER_VIEW_PORT` | `npm start` 端口（默认 `47321`） |
| `BETTER_VIEW_AG_DIR` | Antigravity 数据目录（默认 `~/.gemini/antigravity`） |

## 读取与隐私

对 Antigravity 只读，数据不离开本机。

- **读取**：`~/.gemini/antigravity/brain/`（会话记录与 `task.md`）、`annotations/`（标题）、`conversations/<id>.db`（上下文构成，只读打开），以及 `127.0.0.1` 上的 Antigravity 本地语言服务（状态、额度、实时上下文）。
- **写入**：`~/.cache/better-view/`（语言偏好、校准阈值、通知进程标识）和 `~/Library/Logs/better-view/mcp.log`（仅记启停与方法名，不记内容）。
- **监听**：仅限 `127.0.0.1`。

以纯 MCP App 接入侧边面板（并可通过 `npm start` 运行独立浏览器视图）。

## 开发

```bash
npm test
```

在 http://127.0.0.1:47403/ 模拟一次 Teamwork 运行（一个 worker 报错卡住，一个偏慢）：

```bash
node test/sim-team.mjs /tmp/bv-team-sim
```

> 会删除并重建目标目录，请传入临时路径。中文设计文档见 [DESIGN.md](DESIGN.md)。

## 许可证

[MIT](LICENSE)
