# Better View

[English](README.md) | 简体中文

Google Antigravity 侧边栏插件：一眼看清 Agent 在做什么、进度到哪、是否卡住，同屏总览 Teamwork 团队、剩余额度和上下文。

> 非官方插件，与 Google 无关。

<img src="assets/screenshot-zh.png" width="380" alt="侧边面板中的 Better View：额度圆环、上下文条、告警卡片、任务清单和 Teamwork 团队图">

## 功能

- **瞬时冷启动与事件驱动休眠**：Lazy-First 按需加载 + `open` 首帧预水合，160+ 历史会话下首帧仅 ~30ms；纯 MCP 异步长轮询（`waitMs`，保持 `default-src 'none'` 零网络沙箱）配合工作集优先 `fs.watch` 与 macOS 递归 FSEvents，主会话与子 Agent 步骤更新延迟低至 ~1–2ms；无面板且无活跃回合时自动休眠周期定时器（空闲 0 RPC / 0 轮询）；前端键控原位 DOM Patch，平滑更新不闪烁且不打断文字选中。
- **极光微光玻璃 UI 与状态门控 Gemini 星空氛围**：采用 `light-dark()` 柔和玻璃卡片层级取代生硬分割线，顶部采用纯 CSS Gemini 星云与单份矢量微星场——仅在进入运行/思考或任务完成跃迁时优雅浮现，空闲、告警、切后台及 `prefers-reduced-motion` 下严格归零（0 动画、0 `rAF`）。
- **双同心圆环额度（外圈周 / 内圈 5h）**：清晰展示 **Gemini** 与 **Claude** 两大额度池的周额度（外圈）与 5 小时额度（内圈），常驻双行百分比，悬停查看精确重置倒计时（自动归并 Orchestrator 别名，不再误显示“共享额度”）。
- **项目 + 会话名展示 & 跨会话异常直达**：自动拼接 `project / 会话名` 区分不同项目的同名会话，支持点击标题栏 `▾` 手动切换近期会话；当其他会话出现异常或等待决策时，点击顶部横幅可直接跳转或展开列表选择，点 **↩ 返回当前会话** 或按 `Esc` 立即返回（`Esc` 也可退出子 Agent 详情页）。
- **上下文健康度 & 缓存命中率**：从本地 SQLite 只读读取真实自动压缩上限（如 `512k`/`256k`，而非标称 `1M`），分段展示系统提示、工具与对话占比、已压缩次数和缓存命中率。
- **零噪音确定性告警**：彻底摒弃猜测型“疑似卡住 / 循环暴走”误报，只对宿主事实确认的可行动状态发出提醒：

  | 状态 | 触发条件 |
  |---|---|
  | 需要决策 | Agent 提出问题（`ask_question`，立即提示） |
  | 额度已耗尽 | 任一模型额度池降到 0%，或因额度耗尽导致报错中断 |
  | 任务异常中断 | Antigravity 意外因真实报错或服务重启停止了当前未完成轮次（经因果追平与 5 秒持续确认） |
  | 服务已退出 | Agent 工作时后台服务已断开 |

  正常运行中、手动停止、`/compact`、`swarm_wait` 挂起、`TERMINAL_CUSTOM_HOOK`、过期重启提示、已终止子会话及历史离线会话均严格 0 误报。
- **通用多代理拓扑、归档与渐进折叠**：基于 Antigravity 宿主统一元数据（Hub `trajectoryMetadata`、`.system_generated/subagents/*.json` 与 `conversation_summaries.db`），天然适配 Teamwork、Swarm、`invoke_subagent`、Browser、Workflow 及任意未来插件，统一沿用现有流程图设计；同类型已完成普通子代理 ≥3 个时自动折叠为单行汇总胶囊，已终止（`KILLED`）子会话折入底部「已归档」抽屉，点击均可展开查看详情（按 `Esc` 返回）。
- **macOS 原生图标通知与权限自检**：通过独立签名的轻量 `BetterViewNotify.app`（`UNUserNotificationCenter`，不再使用脚本编辑器）发出带 Better View 专属图标与系统提示音的精简通知，启动时自动只读探测通知权限（未授权时在侧栏顶部提示），点击通知直接切回 Antigravity；当 Antigravity 在前台聚焦当前会话时自动免打扰，键鼠空闲超过 60 秒（离席/锁屏）自动豁免以免漏提醒。
- **干净的活动记录**：倒序展示步骤；连续读文件折叠为一行，自动过滤 `update_focus`/`update_steps` 等元工具噪音，点击文件步骤可直接在侧栏打开对应文件。
- **中英双语**：跟随 Antigravity 语言，右上角 **中/EN** 可手动切换（按住 Option 点击恢复自动跟随）。

> 空闲期零轮询、原位 DOM 更新且选中文字时自动暂缓刷新，方便直接复制命令和报错。

## 环境要求

- macOS（原生通知经 `BetterViewNotify.app` / `UNUserNotificationCenter` 投递）
- Antigravity 2.35+（实测 2.37.0）
- Node.js 22+（自动查找 `PATH`、Homebrew、Volta、nvm；找不到时设 `BETTER_VIEW_NODE`）

## 安装

```bash
git clone https://github.com/ytsu-ki/better-view.git
cd better-view && sh scripts/install-plugin.sh
```

脚本会用 `agy plugin validate --strict` 校验（若存在 `agy`）并复制到 `~/.gemini/config/plugins/better-view`。安装或更新后重启 Antigravity（或刷新 `better-view_view` MCP 服务）。

- **打开**：在右侧辅助面板点 **Plugins → Better View** 并排打开（或直接对助手说「打开 Better View」）。
- **卸载**：删除 `~/.gemini/config/plugins/better-view` 并重启 Antigravity。

## 设置

通过环境变量配置（插件模式写在 `mcp.json` / `mcp_config.json` 的 `env` 中）：

| 变量 | 说明 |
|---|---|
| `BETTER_VIEW_NOTIFY` | 设为 `0` 关闭通知 |
| `BETTER_VIEW_NOTIFY_FOREGROUND` | 设为 `1` 时即使 Antigravity 在前台聚焦当前会话也发送通知 |
| `BETTER_VIEW_LANG` | `zh` 或 `en`（优先级高于 **中/EN** 按钮） |
| `BETTER_VIEW_NODE` | 指定 `node` 路径 |
| `BETTER_VIEW_AG_DIR` | Antigravity 数据目录（默认 `~/.gemini/antigravity`） |

## 读取与隐私

对 Antigravity 只读，数据不离开本机。

- **读取**：`~/.gemini/antigravity/brain/`（会话记录与 `task.md`）、`annotations/`（标题）、`conversation_summaries.db` 与 `conversations/<id>.db`（项目与上下文构成，只读打开），以及 `127.0.0.1` 上的 Antigravity 本地语言服务（状态、额度）。
- **写入**：`~/.cache/better-view/`（语言偏好、通知进程租约、历史阈值校准缓存）和 `~/Library/Logs/better-view/mcp.log`（仅记启停与方法名，不记内容）。

作为纯只读 MCP App 运行在 Antigravity 侧边面板中。

## 开发

```bash
npm test
```

使用本机历史 transcript 回放卡死检测：

```bash
node scripts/replay_stalls.mjs
```

中文设计文档见 [DESIGN.md](DESIGN.md)。

## 许可证

[MIT](LICENSE)
