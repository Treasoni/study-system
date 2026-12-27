# Study System 项目概览

## 用途

Study System 正在开发独立的图形应用。工作台支持本机知识库、Markdown 编辑、预览和版本历史。新增的[资料研究](../phase2.md)可从讲义和授权笔记中提取证据，按需接入搜索和模型。[智能写作与个人写法](../phase3.md)支持离线摘录、按来源逐章写作、恢复、自测和经本人确认的写作偏好。处理已有 Markdown 时，可在[单篇笔记工作台](../phase4.md)按选区或整篇整理、更新和美化，逐项核对改动后再决定写回、另存或下载。[知识库管理](../phase5.md)用于导入副本、批量更新、跨篇整合和维护目录页。减少篇数前可核对全库链接，执行后可以按批恢复。桌面首发目标是 Windows 和 macOS，现可通过[单用户自部署](../phase6.md)让手机和电脑访问同一服务器，也可以在桌面端切回独立的本机工作区。现有命令行和编程助手入口继续保留。

在 Codex 或 Claude Code 中生产、导入和更新 Markdown 学习笔记。交接时先读[当前进度](progress.md)和[任务表](tasks.md)，再检查 Git 分支与未提交改动。两端共享 Git 中的说明和资源。切换机器或分支前，需让接手方获得同一版本的文件。

## 使用入口

按[本机工作台说明](../phase1.md)安装独立依赖，通过 `npm run app:desktop` 启动窗口。原有 `npm run phase0` 继续提供[骑行练习](../phase0.md)，数据与阶段 1 分开。

在 Windows、macOS 或 Linux 上先执行 `npm run study:doctor`。个人安装运行 `npm run study:init`，开发副本运行 `npm run ai:setup`，然后在项目根打开客户端。可用[日常使用入口](../../README.md#日常使用入口)或自然语言描述目标。新主题、旧笔记导入、多篇笔记更新分别由[路由表](../../.ai/guides/workflow-routing.md)选择流程。单篇整理按要求整改并单独提醒过时内容，更新全面检查并在原处替换过时说法。原文件明确时经确认写回。需要减少篇数时，[文件夹整理](../../.ai/guides/consolidation.md#整理文件夹并减少笔记数量)按阅读需求合并，检查全库关联链接并在库外归档。默认自动完成工作区草稿，可选逐步确认。未指定 Obsidian 位置时，产物先留在工作区。

新版学习运行在确认学习目标后与写作前查重，在大纲或资料确认时展示样稿。P5 单独展示学习验收报告。旧笔记导入可选择规范化、[迁移旧库或旧项目](../../.ai/guides/migration.md)、按问题整合。发布前核对草稿检查和差异。项目提供九个技能。通过 `research-planner` 启动或恢复笔记，通过 `digest` 复盘或维护经验库。其他项目可以独立使用[安装模板](../../tools/agent-templates/README.md)。

个人安装可输入「检查更新」或执行 `npm run study:update`，预览后决定是否安装。三种安装方式和旧项目接入见[分发指南](../distribution.md)。

开发者可从[架构](architecture.md)了解目录边界，查阅[决策](decisions.md)、[问题](issues.md)和[变更](changelog.md)。安装条件与命令见[项目说明](../../README.md)。
