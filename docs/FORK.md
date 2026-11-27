# Fork: dsh-agent-notify

## 定位

本仓库是 [chidaic/dsh-agent-notify](https://github.com/chidaic/dsh-agent-notify) 的 fork，目标是让「任务完成系统通知」插件在 **DSH 0.2.x**（当前验证版本 `0.2.2-rc.5`）上继续可用。

上游最后一个提交为 2026-08-22 的 `a41c11b`，其浏览器端依赖的 DSH 客户端 API 已发生不兼容变更（runtime 包移除、pending 交互与打开会话接口迁移、settings slot 注册契约收紧）。因此本 fork 属于**独立演进**，不是纯部署/配置或跟随上游的小补丁。

## 基线与远程

- 上游仓库：`git@github.com:chidaic/dsh-agent-notify.git`（远程名 `upstream`，**push 地址已设为 `DISABLED`**）
- 上游基线：commit `a41c11bda2e13cd094d4db856b93d7a2569c7747`（2026-08-22）；本地分支 `upstream-main` 跟踪 `upstream/main`
- fork 仓库：`https://github.com/llql1211/DSH-Notify`（远程名 `origin`，fetch 用该 HTTPS 地址，push 用对应 SSH 地址）
- 本地 `main` 跟踪 `origin/main`；日常改动在 `main` 上进行，`upstream-main` 只作基线留存

上游**没有 git tag / release**，但 npm 上发布过 `1.0.0`（dist-tag `latest`），且上游 `package.json` / `CHANGELOG.md` 写的是 `1.0.0`。由于没有可引用的 git 版本号，基线标识采用 commit 短哈希 `a41c11b`。

## 版本号方案

采用 `AGENTS.md` 中的「独立演进」档：`A.B.C+upstream.<基线标识>`。

- 当前版本：`0.1.0+upstream.a41c11b`
- `<基线标识>` 这里用上游 commit 哈希代替规则字面上的 `X.Y.Z`，原因是上游没有 git tag；这是本 fork 对规则的明确偏离，换上游基线时一并更新此处与本文的基线说明。
- **迁移说明**：上游版本号为 `1.0.0`（npm），本 fork 从 `0.1.0` 起独立编号，属于编号方案切换；已在 `docs/FORK_CHANGELOG.md` 记录，不改写上游已发布的版本号与 changelog。
- git tag 用 `v` 前缀：`v0.1.0+upstream.a41c11b`。

## 维护规范

- `README.md` 除开头一行 fork 导航外保持上游内容；**不改写**上游 `CHANGELOG.md`、`CONTRIBUTING.md` 和发布资产。
- 每次用户可见改动先在 `docs/FORK_CHANGELOG.md` 的「未发布」节记草稿，发布前整理成版本节。
- 上游改动被本 fork 收录后，给原条目加删除线并注明收录版本、日期、PR 号；必要时增加「上游收录情况」小节。
- 本文档仅在上游基线切换、fork 定位或整体差异变化时修订，不写逐条流水账或提交哈希（基线标识除外）。
- 提交与发布遵循工作区 `~/.dsh/AGENTS.md`：不自动提交；原子提交；Conventional Commits（标题中文、type/scope 英文）；提交前跑测试/语法检查。发布顺序为**先提交 changelog，再打 tag，再推送 origin**。

## 本地部署

插件源码位于 `D:\Coding\Program\DSH-Notify`，通过 `plugin_manager install_bundle` 以目录链接方式装入 `desktop` profile；浏览器端变更需刷新 Web 页面后生效。
