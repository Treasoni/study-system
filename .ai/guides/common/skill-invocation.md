# 技能调用指南

当用户请求涉及技能（skill）领域时，优先调用对应技能，而非自行实现。

## 日常入口

优先按 [固定入口](../workflow-routing.md) 匹配首字段。单篇整理和更新分别传 `reorganize`、`integrate`。文件夹去重合并转 legacy-note-importer 的 `consolidate`，按[文件夹整理](../consolidation.md#整理文件夹并减少笔记数量)处理。美化只处理格式。后续自然语言触发词只用于无固定入口的请求。审阅方式遵循 [阶段验收](../note-quality.md)。

## 核心原则

1. **技能优先**：用户请求匹配到已有技能时，优先通过宿主的技能机制调用；缺少该机制时读取 `.ai/skills/<name>/SKILL.md` 执行。外部技能须先确认当前可用
2. **精准匹配**：根据用户意图和触发词选择最合适的技能，避免误触发或漏触发
3. **不要猜测**：不确定是否有对应技能时，查阅下方技能列表再决定
4. **单一技能**：每次调用一个技能；如需多个技能协作，按顺序逐个调用

## Obsidian 说明

本项目不依赖全局 Obsidian plugin skills。Obsidian 相关能力由项目本地规则和 skills 承担：

- `note-beautifier`：处理 Obsidian Markdown、frontmatter、标签、Callout、双链和发布位置。
- `legacy-note-importer`：处理已有旧笔记的批量盘点、迁移计划和规范化入口。
- `batch-note-updater`：处理多篇旧笔记的批量更新计划、批次编排和逐篇 note-updater 调用。
- `moc-organizer`：生成或更新 MOC 目录笔记。
- `.ai/guides/obsidian/note-system.md`：Obsidian 输出规范。

写作角色（包括 `note-assembler`）见 [Agent 调用规范](agent-invocation.md)。可选外部工具由宿主提供，不列入本项目技能索引。

## 技能列表
<!-- skill-registry:managed ["batch-note-updater","digest","legacy-note-importer","moc-organizer","note-beautifier","note-updater","research-collector","research-planner","workflow-orchestrator"] -->

#### 资料研究

| 技能 | 触发场景 | 关键触发词 |
|------|----------|-----------|
| `research-collector` | Collect and curate technical research in two gated stages with compact source… | Collect and curate technical research in… |
| `research-planner` | 启动或恢复新主题学习笔记，澄清学习目标，调用 workflow-orchestrator 建立运行。 | 写笔记、开始写笔记、启动写笔记、创建学习笔记、想学、帮我整理、研究一下、了解一下、不知道从哪开始、research planning、explore topic |

#### 学习笔记工作流

| 技能 | 触发场景 | 关键触发词 |
|------|----------|-----------|
| `batch-note-updater` | 多篇既有学习笔记的批量更新编排。用于用户想一次更新一个目录、文件列表、Obsidian vault 子目录或多篇旧笔记 | 批量更新笔记、批量更新这些笔记、多篇笔记过时了、把一组笔记更新到新版本、refresh multiple notes |
| `legacy-note-importer` | 旧笔记批量导入、盘点、规范化和知识整合。整理文件夹去重、减少笔记数量时按阅读需求分组 | 导入笔记、整合笔记、迁移旧项目、旧版本项目迁移、迁移笔记库、批量规范化笔记、migrate notes、旧笔记导入、已有笔记、一堆笔记、批量整理、迁移到这个项目、按项目规范、import existing notes、normalize notes |
| `moc-organizer` | 为 Obsidian 生成或更新 MOC（Map of Content）目录笔记。 | 生成 MOC、整理目录、把新笔记加入目录、每次加入笔记自动更新索引 |
| `note-beautifier` | Obsidian 笔记智能美化与发布。用于将最终学习笔记处理成 Obsidian Markdown，补 frontmatter、标签、Callout、双链 | 美化笔记、美化、Obsidian、优化格式、笔记美化、发布到 vault、beautify |
| `note-updater` | 更新笔记时全面检查、局部更新，自然替换过时内容。整理笔记时按要求修改原文，整理文件夹需要去重合并时转跨篇整合。 | 整理笔记、更新笔记、更新这篇笔记、这篇笔记过时了、根据新资料刷新旧笔记、同步到 Obsidian 旧笔记 |
| `workflow-orchestrator` | 继续笔记时按主题或编号恢复未完成的运行。新任务使用工作流实例化器。由 planner 技能调用 | 继续笔记 |

#### 自我学习

| 技能 | 触发场景 | 关键触发词 |
|------|----------|-----------|
| `digest` | 回顾会话并记录学习和错误，压缩去重，审计复发问题，修复源头并验证后归档。 | 记录学习、复盘、写入 learnings、digest、learnings 太多、错误反复犯、清理经验库、维护自我学习、压缩错误日志、从错误中修技能 |

### 1. 分析意图

- 用户想做什么？（创建、读取、修改、删除、转换）
- 涉及什么文件类型？（.pdf、.docx、.xlsx、.md）
- 是否属于特定平台？（Obsidian、Excalidraw）

### 2. 匹配技能

- 优先匹配**最具体**的技能
- 自然语言按完整意图识别，排除引用和开发讨论
- 中英文触发词同等对待


### 错误处理

- 技能调用失败时，向用户说明原因并建议替代方案
- 不要静默失败，明确告知用户发生了什么
- 如果技能不支持某个操作，如实告知而非强行实现
