<!--
维护规则：
- 本文件是本 fork 的 CHANGELOG，遵循 Keep a Changelog 1.1.0 与 Semantic Versioning 2.0.0。
- [未发布] 在最上面；已发布版本按新到旧排列，必须带日期（YYYY-MM-DD）。
- 只记录本 fork 相对基线的用户可见改动，分组为 Added / Changed / Deprecated / Removed / Fixed / Security，只显示非空分组。
- 发布时：把 [未发布] 改为“[X.Y.Z] - 日期”，再在最上面新建空的 [未发布]，并补版本对比链接。
- 因严重 bug 撤下的版本标 [YANKED]，不要删掉条目。
- 版本号不带 v，git tag 带 v；compare 链接里的版本号与实际 tag 名逐字一致。
- 本 fork 采用 A.B.C+upstream.<基线哈希>（上游无 git tag）；换基线时同步更新 docs/FORK_README.md。
- 改动被上游收录后，原条目加删除线并注明收录版本、日期、PR 号；可加「上游收录情况」小节汇总。
-->

# Changelog

All notable changes to this fork will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/lang/zh-CN/).

本文件记录相对上游基线 `a41c11b` 的改动；上游自身历史见原 `CHANGELOG.md`（保持上游内容不变）。

## [未发布]

## [0.1.3+upstream.a41c11b] - 2026-12-13

### Fixed

- 客户端插件补上 `uiSession.sessionStatus` 服务注入：DSH 自 0.2.2-rc.2 起把它拆成独立注入服务，未声明时读取会抛 `cannot get property "uiSession.sessionStatus" without inject`，使会话列表回调整轮跳过、完成与待交互通知全部失效，设置页与调试钩子也无法注册。

## [0.1.2+upstream.a41c11b] - 2026-12-10

### Changed

- `docs/FORK.md` 更名为 `docs/FORK_README.md`，fork 整体介绍与添加功能按 `AGENTS.md` 约定归入该文件名；`README.md` 的 fork 导航与本文维护说明同步改为指向新文件名。
- 包版本与浏览器端 `BUNDLE_VERSION` 统一为 `0.1.2+upstream.a41c11b`（设置页显示，用于确认刷新后加载的是新逻辑）。

### Fixed

- 连接超时等异常停止不再误报为「任务完成」：完成检测仍以会话 `running` 从 true 变 false 为准，但通知标题改读客户端事件窗口里最新的 `turn/end.reason.kind`——`error` 显示「任务异常结束」，`TIMEOUT` / `TRANSPORT` / `STREAM_CLOSED`（或错误文本含超时字样）分别细化为「连接超时」/「连接中断」，并在详情里附带失败原因；`aborted` / `interrupted` / `max-tokens` 分别显示「任务已停止」/「任务被中断」/「输出已达上限」。只有 `completed` 以及读不到 reason 的旧版本仍显示「任务完成」。左侧任务栏的绿点只表示本轮停止、不区分成功与失败，不能作为文案依据。
- 「任务完成」通知的消息详情不再显示上一轮回答：客户端会把最后一条 `assistant/message` 暂存到 assistant 流结束帧才写入事件窗口，而 `running` 在另一个通道提前翻转，原实现此时读取事件窗口会拿到倒数第二条消息。现在优先读取 `turnOutline` 投影在 `turn/end` 提交的当轮 `response`；若事件窗口仍有未结算的 `assistant/live-chunk` 瞬态行，则等待结算落地后再组织通知，避免跨通道时序差取到旧回答。该投影不存在时仍回退到事件窗口扫描。

## [0.1.1+upstream.a41c11b] - 2026-12-08

### Fixed

- 窗口打开但未处于前台（失焦，例如切到其他软件）时，当前会话完成也照常发送「任务完成」通知；此前仅用 `document.hidden` 判断，失焦但页面仍可见时会误吞通知。
- 页面可见且窗口拥有焦点、完成的是当前主视图会话时，不再发送「任务完成」系统通知；其他会话完成照常通知。
- 页面可见且窗口拥有焦点、待交互正好发生在当前主视图会话时，不再发送「需要回答 / 批准 / 审阅计划」系统通知；此前这类通知无条件发送，右下角的系统气泡会盖住确认卡片底部的按钮。窗口失焦、页面隐藏，或待交互属于其他会话时仍照常通知。

## [0.1.0+upstream.a41c11b] - 2026-11-27

### Added

- fork 仓库结构与远程配置：`origin` 指向 fork，`upstream` 指向原仓库且 push 设为 `DISABLED`，保留 `upstream-main` 基线分支。
- `docs/FORK.md`（fork 定位、基线、维护规范）与 `README.md` 的一行 fork 导航。
- 推送 `v*` tag 时自动生成 GitHub Release 的工作流。

### Changed

- 编号方案从上游 `1.0.0`（npm 已发布，但仓库无 git tag）切换到独立演进版本 `0.1.0+upstream.a41c11b`；基线标识为上游 commit `a41c11b`，迁移说明见 `docs/FORK_README.md`。
- 适配 DSH 0.2.x（在 `0.2.2-rc.5` 上核对 API）：客户端注入改为 `dsh-api-session-controller`、`dsh-client-ui-session`、`dsh-client-ui-settings`、`dsh-client-ui-workspace`；待处理交互改读 `ctx.uiSession.sessionStatus` 的 `.pendingInteraction.kind` 并订阅其变化；通知点击改用 `ctx.uiWorkspace.openSession`；最后一条 assistant 回复摘要改从 `binding.eventSource` 的 `assistant/message` 事件读取；设置页注册包进 `ctx.slots.inject('settings.section', ...)`。
- 包版本与浏览器端 `BUNDLE_VERSION` 统一为 `0.1.0+upstream.a41c11b`，便于按 fork 版本诊断浏览器缓存。

### Fixed

- 修正重连后首个快照可能误报「任务完成」的竞态：完成检测继续以会话列表的 `running` 为准，统一状态快照只用于读取待处理交互。

[未发布]: <https://github.com/llql1211/DSH-Notify/compare/v0.1.3+upstream.a41c11b...HEAD>
[0.1.3+upstream.a41c11b]: <https://github.com/llql1211/DSH-Notify/compare/v0.1.2+upstream.a41c11b...v0.1.3+upstream.a41c11b>
[0.1.2+upstream.a41c11b]: <https://github.com/llql1211/DSH-Notify/compare/v0.1.1+upstream.a41c11b...v0.1.2+upstream.a41c11b>
[0.1.1+upstream.a41c11b]: <https://github.com/llql1211/DSH-Notify/compare/v0.1.0+upstream.a41c11b...v0.1.1+upstream.a41c11b>
[0.1.0+upstream.a41c11b]: <https://github.com/llql1211/DSH-Notify/compare/a41c11b...v0.1.0+upstream.a41c11b>
