# Study System

第一次用桌面或网页工作台，请先读 **[工作台新手指南](docs/phase7.md)**。跟着「夜景摄影示例库」保存第一篇笔记，无需密钥或个人资料。已有笔记想改，可以直接从[笔记工作台的整理练习](docs/phase7.md#08-用笔记工作台调整顺序)开始。当前为候选版，请用笔记副本试用。

[查看图文 PDF（19 页）](https://github.com/Treasoni/study-system/blob/release/v0.1.0/docs/guides/workbench-0.1.0.pdf) · [下载离线网页版](https://github.com/Treasoni/study-system/raw/refs/heads/release/v0.1.0/docs/guides/workbench-0.1.0.html)。下载 HTML 文件后用浏览器打开，点击截图可放大。

Study System 面向学习笔记生产。你可以在 Codex 中收集资料，在 Claude Code 中继续写作，再将确认过的内容发布到 Obsidian。两个客户端读取同一套规则、工作流和项目记忆。

从源码试用图形界面，请按[本机工作台](docs/phase1.md)启动。可以直接用自己的讲义做第一篇[学习笔记](docs/phase3.md)，无需密钥。还可以从[资料研究](docs/phase2.md)选取原文，按自己的写法生成大纲、样稿、章节和自测。联网和模型调用分别授权。处理已有笔记时，打开[单篇笔记工作台](docs/phase4.md)整理、更新或美化，逐项预览后再决定是否写回。多篇操作集中在[知识库管理](docs/phase5.md)，支持导入副本、批量更新、分组整合和整理目录。同一个人在多台设备间接续任务时，可按[自部署与多设备](docs/phase6.md)启动服务器，用手机浏览器审阅，或从桌面「工作区」菜单连接。[阶段 0 试装](docs/phase0.md)保留独立的骑行改稿练习。

## 日常使用入口

在 Codex 或 Claude Code 的对话框里选一行发送。用 `｜` 分隔入口、主题或路径、要求和可选模式。路径请换成自己的，也可以继续用自然语言。

| 固定入口 | 怎么用 | 对应技能 |
| --- | --- | --- |
| `写笔记` | 从一个新主题开始学习 | `research-planner` |
| `整理笔记` | 按要求修改原笔记，文件夹去重时按阅读需求合并 | `note-updater` |
| `更新笔记` | 全面核查时效，局部替换过时内容并衔接上下文 | `note-updater` |
| `批量更新笔记` | 按同一目标更新多篇笔记或一个目录 | `batch-note-updater` |
| `整合笔记` | 按问题合并多篇笔记，保留原件 | `legacy-note-importer` |
| `导入笔记` | 接入和规范化旧笔记 | `legacy-note-importer` |
| `美化笔记` | 改善排版和 Obsidian 阅读体验 | `note-beautifier` |
| `整理目录` | 创建或更新 MOC 目录笔记 | `moc-organizer` |
| `继续笔记` | 按主题或运行编号恢复未完成的任务 | `workflow-orchestrator` |

```text
写笔记｜MQTT 协议｜有一定基础｜重点学习断线重连｜自动模式
整理笔记｜网络协议/MQTT.md｜按照更适合学习和复习的方式重新组织
整理笔记｜Docker/｜合并重合或适合一起读的内容，保留独立排查笔记
更新笔记｜网络协议/MQTT.md
批量更新笔记｜网络协议/｜为每篇补充一个排查案例
整合笔记｜心跳.md、保活.md｜围绕如何判断断线来组织
导入笔记｜旧笔记/｜规范化成独立副本
美化笔记｜网络协议/MQTT.md｜统一标题和代码块
整理目录｜网络协议/｜更新网络协议/目录.md
继续笔记｜mqtt
```

**更新笔记**默认通读全篇，对照最新权威资料和适用版本，在原位置替换已核实的过时内容。同步调整相关示例和小结，保留仍然有效的结构、个人心得和推导。指定范围时只改指定内容。仍可明确要求[补充案例和纠错](examples/learning/editing/update_report.md)。

**整理单篇**只按你的要求修改原笔记。发现过时内容会另外提醒。两种操作都先检查草稿，原文件明确时展示差异，确认后写回原路径。新旧对照和备份留在工作区。参看[同一条旧命令的两种处理](examples/learning/editing/refresh.md)。

**整理文件夹**时可以直接说明希望合并去重、减少篇数。比如把安装补记和验证步骤融入安装笔记，保留经常单独查找的故障排查笔记。系统先展示分组和独有信息的去向，再检查整个库中的相关链接。确认后写回主笔记，其他目录只修复受影响的链接。被合并的原件在库外归档，可以恢复。详见[操作与恢复](.ai/guides/consolidation.md#整理文件夹并减少笔记数量)。单独使用“整合笔记”默认保留原件。

**自动模式**默认从目标澄清一直做到工作区成稿。开头集中确定基础、重点、范围、篇幅、写法和交付位置，普通细节由助手判断。只在关键信息缺失、核心结论冲突、需要扩大授权、无法修复检查错误或正式写入前暂停。没有明确原文件或其他发布位置时只交付工作区文件。写回时集中展示各项目标、差异、附件和覆盖清单，一次明确授权所列操作。变化项需重新审阅。

**逐步模式**在消息末尾加 `｜逐步模式`，每阶段和每章等你确认，覆盖另行授权。可在[个人偏好](docs/distribution.md)设置默认模式。旧运行沿用原流程，实际迁移保留专门的计划确认。

## 适合做什么

- 从零研究一个主题，并产出完整学习笔记。
- 把已有 Markdown 或 Obsidian 笔记批量接入统一规范。
- 批量更新多篇过时笔记，并保留逐篇更新报告。
- 把最终笔记美化成 Obsidian 友好的 Markdown。
- 为 Obsidian vault 维护 MOC（Map of Content）目录笔记。
- 给其他项目复用 prompt cache 优化模板。

## 快速开始

### 1. 安装项目配置

Windows PowerShell、macOS 和 Linux 终端使用相同的命令。安装 Git、带 npm 的 Node.js 和含 SQLite FTS5 的 Python 3.9+。推荐 Node.js 24.15+（24.x）和 Python 3.12。也支持 Node.js 22.22.2+（22.x）或 26+。日常使用无需 WSL、Bash、Perl 或 ripgrep。若 PowerShell 限制执行 npm.ps1，可将 `npm` 换成 `npm.cmd`。

先将下方仓库地址替换为可信发布仓库的实际地址。

```bash
git clone <your-repo-url> study-system
cd study-system
npm run study:doctor
npm run study:init
```

运行 `npm run --silent study:doctor -- --json` 可查看各项检查。首次安装前缺少 Rulesync 由初始化补齐。Obsidian、Crawl4AI 和增强采集用的 OpenSSL 可选。多套 Python 并存时优先探测 3.12，也可用 `STUDY_PYTHON` 指定可执行文件路径。请为工作区、迁移和发布选择支持文件锁和硬链接的可写本地磁盘。

`study:init` 检查运行环境和 SQLite FTS5，调用 `ai:setup` 安装锁定依赖并生成、校验客户端资源，数据默认放在仓库同级的 `study-data/`。另选目录可用 `npm run study:init -- --data-dir "../my-data"`。同一台机器的不同使用者应选择各自的目录。可重复运行。首次初始化发现已有运行或绑定绝对路径的交付计划时，保留原工作区位置。源、目标工作区均有内容时停止，请另选空的数据目录。

```text
Learning/
├── study-system/       # 工具，含被 Git 忽略的 study.local.json
├── study-data/         # workspace、learnings、preferences、migrations、backups、cache
└── ObsidianVault/      # 正式笔记，按需指定
```

`npm run --silent study:paths` 显示实际路径与偏好。个人配置和例子见[安装与升级](docs/distribution.md)。

### 更新项目模板

在 Codex 或 Claude Code 中说「检查更新」，或运行 `npm run study:update`。先预览稳定版差异，处理冲突后确认安装，回车默认取消。成功后重新加载客户端。日常写笔记不会自动检查更新。

Git 克隆、正式版 ZIP 和 GitHub 模板仓库共用此入口。旧版提示“清单包含非模板路径”时，先核对来源，再从独立的新版目录[接入旧安装](docs/distribution.md#旧安装一次性接入)，预览差异后确认。维护者须先配置正式发布仓库并发布附件。详见[接入、脚本确认与恢复](docs/distribution.md#接收更新)和[发布清单](docs/distribution.md#维护者发布清单)。

开发与 CI 可只运行 `npm run ai:setup`。未初始化个人配置时默认工作区是 `./workspace`。本文中的 `workspace/` 指实际工作区。需要更改时，在启动客户端前设置 WORKSPACE_PATH。可将 `.env.example` 复制为 `.env` 保存本地设置，按需参考 `.env.optional.example`。这些文件不会自动加载，请通过实际启动环境传入变量。不要提交 .env。

### 2. 使用 Codex 或 Claude Code

从仓库根目录打开客户端。Codex 读取 AGENTS.md，Claude Code 读取 CLAUDE.md。已打开的会话可能需要重启才能发现新增技能。只在你信任的项目中启用 Hook。

常用说法示例：

```text
我想学 React Server Components，帮我整理成 Obsidian 笔记
```

```text
把 notes/old 里的旧笔记导入这个项目，并按 Obsidian 规范整理
```

```text
批量更新 vault/AI 目录下关于 OpenAI API 的旧笔记
```

客户端会先判断是否命中强制工作流。命中后会创建或恢复 `workspace/workflow-runs/*.workflow.md` 状态文件，按本次审阅模式推进。一个项目目录只对应一个运行。交接时沿用原状态，独立修订需另取项目和运行编号。

## 如何让笔记符合本次需求

可以直接给出问题、已有基础和不想重复的内容。例如“我已经会 MQTT 发布订阅。重点写心跳与断线重连，省略环境安装，给一个排查案例，约 2000 字。查重范围仅限我指定的网络笔记目录。”

1. 在 P0 核对核心问题、基础、重点深度、排除项、篇幅与验收要求。系统检索已有成稿并展示相关段落。按目标确定新建、引用、补旧文或合并，超出原范围时征询你。
2. 确认研究方向和资料后，写作前再次查重。大纲模式在 P3 同时展示大纲和 300–500 字样稿。随性模式在 P2 同时确认资料和样稿。可以直接提出“这段讲得太快，请补一个推导”并核对修订稿。
3. 逐章审阅后组装。发布前先检查工作区草稿，写回需要明确授权。详见[阶段产物与验收](.ai/guides/note-quality.md)和[发布规范](.ai/guides/obsidian/note-system.md)。

P5 验收报告与正文分离。新运行对照问题、样稿和篇幅，记录未覆盖的知识。按需附上自测、可运行的实验或知识关联。试读[概念笔记](examples/learning/concept/final_note.md)、[实战笔记](examples/learning/practice/final_note.md)和[简明笔记](examples/learning/brief/final_note.md)，各目录下都有独立的 learning_review.md。

## 三条核心工作流

### 新主题学习笔记

可以说“开始写笔记”“想学”“研究一下”或“帮我整理某个主题”。未给主题时先询问，已有同主题运行时从当前阶段恢复。

```text
research-planner
-> workflow-orchestrator
-> research-collector
-> outline-generator
-> chapter-writer
-> note-assembler
-> note-beautifier
-> moc-organizer
```

主要产物通常位于：

```text
workspace/<project-slug>/
├── 00_intent.md
├── 01_explore_result.md
├── 02_deep_research.md
├── 03_outline.md
├── overlap_intent.md
├── overlap_outline.md
├── writing_sample.md
├── chapters/
└── output/final_note.md
```

如果要发布到 Obsidian，请告诉当前 Agent vault 路径、目标目录和可选 MOC 路径。未指定时，最终笔记只会写入项目 `output/`。

### 旧笔记导入

适合“已有一堆笔记”“迁移到这个项目”“按项目规范整理”。

```text
legacy-note-importer
-> note-beautifier
-> note-updater（可选）
-> moc-organizer
```

流程会先盘点旧笔记，生成迁移计划，按审阅模式检查计划后分批规范化。默认不会覆盖原始文件，除非你明确要求原地 patch。

#### 带附件的批量规范化和旧项目迁移

可以说“帮我迁移旧版 Study System，先列成稿、工作区、附件和风险，等我确认后每批处理 5 个文件，保留原件”。仍使用 `legacy-note-importer`，选择 `migrate` 模式。

```bash
npm run study:migrate -- scan --source "../旧笔记"
npm run study:migrate -- plan --source "../旧笔记"
npm run study:migrate -- apply --run "编号" --confirm "计划审阅码" --batch-size 5
npm run study:migrate -- resume --run "编号"
npm run study:migrate -- verify --run "编号"
```

迁移旧版本时用 `--source "../旧项目" --type legacy-project` 生成计划。默认只规范化标准成稿和笔记目录，并带上实际引用的附件。额外成稿在 scan 和 plan 中用 `--include-note "workspace/项目/output/专题.md"` 指定。打开返回的计划文件，核对逐文件去向和排除项后，再使用对应的编号和审阅码。生成的副本与原件隔离。`status` 查看进度，`rollback --run "编号"` 先预览回滚范围。详见[迁移、目录映射和回滚](.ai/guides/migration.md)。

#### 用同一条导入流程整合已有笔记

需要聚合知识时可以说“整合 Notes/Network 中的 MQTT 笔记。按问题列出分组、重合段落和冲突，我确认后再逐组写主笔记，实践案例用双链关联，原文保留”。

- 2–5 篇可点名文件。几十篇先提案，较大目录按范围分批复用索引。`consolidate` 模式记录每组的来源映射、原文指纹、差异和审阅方式及结果。`normalize` 模式保留旧的规范化流程。
- 程序提供候选和结构校验。Agent 需回读原文，解决重复和版本分歧。主笔记按问题组织，原文移动、归档和覆盖分别确认。
- 命令例子见[分组、调整与断点恢复](.ai/guides/consolidation.md)。单独运行分组命令只生成提案，不会自动写入原笔记或替用户批准。

### 多篇旧笔记批量更新

适合“多篇笔记过时了”“更新一个目录的笔记”“refresh multiple notes”。

```text
batch-note-updater
-> note-updater
-> moc-organizer（可选）
```

流程会先生成更新清单和批量计划，再逐篇融合新内容，复核上下文、总结和案例。

## 跨 Agent 开发

新任务先查看[当前进度](docs/ai/progress.md)、[任务表](docs/ai/tasks.md)及 Git 状态。接手时确认修改范围和最近验证结果。结束或暂停时更新自己的任务行，写明改动、测试、阻塞和下一步。跨机器协作需要共享相同版本的 Git 文件。项目文档不包含其他客户端的对话历史。

| 位置 | 用途 |
| --- | --- |
| `.ai/rules/`、`.ai/guides/` | 启动入口和按需读取的规范 |
| `.ai/skills/`、`.ai/subagents/` | 共享技能、角色正文及客户端专用参数 |
| `.ai/workflows/`、`.ai/scripts/` | 三条业务工作流和状态管理 |
| `.ai/hooks.jsonc`、`.ai/hooks/`、`.ai/mcp.jsonc` | Hook 注册、实现和 MCP 服务清单 |
| `.ai/platform/` | Manifest 注册策略和校验器 |
| [tools/agent-templates](tools/agent-templates/README.md) | 可导出的工作流、提示缓存、Manifest 与技能索引模板及共享 profiles |
| [docs/ai](docs/ai/overview.md) | 项目记忆、决策、已知问题和变更 |
| `.learnings/` | 公共经验模板。个人安装后复盘与 Hook 读取 study-data/learnings |
| `workspace/` | 笔记产物和每次运行的状态 |

### 九个项目技能

| 场景 | 入口 |
| --- | --- |
| 启动新笔记、恢复已有任务、收集资料 | `research-planner`、`workflow-orchestrator`、`research-collector` |
| 导入旧笔记、批量或单篇更新 | `legacy-note-importer`、`batch-note-updater`、`note-updater` |
| 美化发布、维护目录、经验复盘及修复 | `note-beautifier`、`moc-organizer`、`digest` |

首次从 17 个技能的版本升级时，旧的 `note-starter` 和 `maintain-learnings` 分别改用 `research-planner` 和 `digest`。工具盘点按[研究工具指南](.ai/guides/research-tools.md)执行。复盘时可运行 `node src/cli.mjs python .ai/skills/digest/scripts/audit_learnings.py --json` 查看问题聚类。

技能索引由 `ai:sync` 更新。提交前检查见[审计说明](.ai/guides/common/pre-commit.md)。其余可分发工具见[模板目录](tools/agent-templates/README.md)。

### 日常命令

| 命令 | 用途 |
| --- | --- |
| `npm run ai:preview` | 只读预览技能索引和客户端差异 |
| `npm run ai:sync` | 更新技能索引、工作流路由及 Rulesync 生成物 |
| `npm run ai:check` | 验证生成物、索引、工作流、Manifest 和共享记忆 |
| `npm test` | 平台回归。Unix 额外运行维护者检查 |

遵循[同步规范](.ai/guides/common/sync-workflow.md)。两个入口由 `.ai/rules/00-project.md` 生成并提交。技能副本、原生角色、客户端设置、Hook 锁和 MCP 输出在每个工作副本生成。空 MCP 清单可能不会创建 Codex 的 config.toml。生成目录内的修改可能被覆盖。卸载或重命名资源时，先确认旧副本归属再清理。详见[架构与扩展方式](docs/ai/architecture.md)。

### 笔记工具

在根目录使用下列命令。把示例中的文件名和目录替换成实际路径。需要机器可读输出时使用 `npm run --silent`。

| 命令示例 | 用途 |
| --- | --- |
| `npm run workflow:check -- workspace/workflow-runs/demo.workflow.md P3` | 只读复查阶段与前置产物，省略阶段时检查当前阶段 |
| `npm run note:check -- draft.md --report quality_report.md` | 静态检查并写报告。错误阻止发布，警告留给用户判断。可用 `--json` |
| `npm run note:publish -- draft.md --to Notes/demo.md` | 预览正文差异和附件去向。用 `--source-root`、`--vault` 指定来源和目标根目录。原地更新带 `--baseline original.md` 核对编辑前副本。确认后使用审阅码，覆盖需要额外的原文码。新版学习 P6、P7 与批量 P5 外发均带 `--state`，学习 P7 另加 `--moc`，见[交付与回执](.ai/guides/obsidian/note-system.md) |
| `npm run knowledge:index -- --vault Notes/Network` | 增量更新指定目录和项目成稿的本地索引 |
| `npm run knowledge:search -- "MQTT 心跳 重连" --vault Notes/Network` | 显示匹配词、章节、行号和段落。包括正文为空的标题和小节。追加 `--include-code` 可检索围栏代码中的英文标识符。每次查询按本次授权范围刷新 |
| `npm run knowledge:group -- --vault Notes/Network --topic MQTT` | 生成候选分组和段落证据，项目默认为 mqtt，可显式传 --project |
| `npm run knowledge:organize -- preview --state "<状态文件>" --vault "<库根>" --scope "<整理目录>"` | [文件夹整理](.ai/guides/consolidation.md#整理文件夹并减少笔记数量)完成工作区审阅后预览，支持确认写回、核验与恢复 |
| `npm run knowledge:check -- --project mqtt` | 查看下一组、来源变化、冲突记录及链接风险。自动整合追加 `--state <状态文件>`，用 `--final` 检查全组审阅 |
| `npm run knowledge:merge -- --project demo a.md b.md` | 将原文集中到独立草稿，并生成逐篇差异。编辑去重后加 `--draft 修订稿.md` 重新比较 |
| `npm run research:setup` | 在项目虚拟环境安装 Trafilatura。需 Python venv、pip 和网络 |
| `npm run research:fetch -- --url https://github.com/dyoshikawa/rulesync --focus skills` | 采集公开资料并输出 JSON。URL 与关键词可重复指定 |
| `npm run research:test` | 在本地回环地址实测静态网页、代码和表格及动态加载，需两个采集环境 |

**使用条件**

- 新版状态文件在 review、confirm 和 complete 时自动运行产物检查。确认后内容改变需要重新审阅。旧运行保持原版本。程序不判定用户是否真的同意。
- Obsidian 真实预览需已注册的独立测试库和可用的 Obsidian CLI。为 `note:check` 追加 `--preview-vault 测试库路径 --screenshot 预览.png`。命令打开临时文件并截图，结束时清理未被编辑的临时文件。请人工核对截图，静态检查不涵盖所有插件、公式语义和主题差异。
- 索引需 Python 的 SQLite FTS5，默认搜 `workspace/*/output/final_note.md`。外部目录需每次显式指定。个人安装后索引和采集缓存位于外部数据目录的 cache 下，开发模式沿用被 Git 忽略的 `.cache/`。默认工作区同样不进 Git，使用自定义目录时请自行排除私人内容。
- 增强采集优先用 Python 3.12 和 OpenSSL 1.1.1+。`npm run research:setup` 安装到 `.venv-research-openssl`，旧环境保留。动态网页先运行 `npm run research:setup -- --dynamic`，可通过 `STUDY_CRAWL_PYTHON` 指定解释器。命令会复用现有 Crawl4AI 环境（含 Conda），找不到时在 `.venv-crawl` 安装并下载 Chromium。用 `npm run research:crawl -- --url "https://example.com"` 调用。指定 `--output-dir` 时分开保存同站页面，重复采集保留原有文件。正文延迟出现时给抓取命令追加 `--wait-for "article"`。缓存、版本、证据核验及失败处理见[采集指南](.ai/guides/research-tools.md)。

### 从旧版升级

从旧分支切换前确认已有改动都已保存，尤其是客户端目录中未跟踪的自定义文件。新版本不再维护项目级 CodeBuddy 配置。首次切换运行 `npm run ai:setup`，保留旧的工作区与命名运行文件。新入口按 workflow_id 定位当前工作流定义。历史记录里的 created_from 可保留旧值。

Rulesync 保留个人安装的技能。若曾生成 17 个技能，请核对 `.agents/skills/` 和 `.claude/skills/` 下的旧副本，把确认属于旧项目的下列目录移到技能目录外备份，再重新加载客户端。保留个人文件和链接。

```text
note-starter            maintain-learnings     tool-discovery       security-secret-audit
sync-skill-registry     workflow-todo-state    manifest-platform    prompt-cache-optimizer
```

## Agent Platform manifest

Workflow、Skill、Subagent 和 Hook 都使用相邻的 `manifest.yaml` 声明统一的名称、SemVer 版本、入口、能力、依赖和请求权限。`.ai/platform/` 会按约定目录自动发现这些工件，而不是维护一份手写清单：

```bash
node src/cli.mjs python .ai/platform/manifest-registry.py --root . validate
node src/cli.mjs python .ai/platform/manifest-registry.py --root . list
```

权限声明由客户端的用户授权、工具策略和宿主环境执行。用 `manifest-registry.py init` 为新工件生成最小 Manifest，再按真实能力收紧权限。参见[注册表说明](.ai/platform/README.md)和[对外安装示例](tools/agent-templates/README.md)。

## 在独立 Obsidian 测试库验收

先执行 `npm run obsidian:setup-test`，将打印的 `test-vault` 目录作为独立库在 Obsidian 中打开一次。保持安全模式和客户端运行，按照 [Obsidian CLI 文档](https://help.obsidian.md/cli)启用命令行，重新打开终端，执行 `npm run obsidian:test`。需要另选位置时，两条命令都追加 `-- --data-dir "../scratch-data"`。只用空目录或本工具创建且内容未改的合成测试库。

命令先做静态检查，核对注册的库及实际路径后才打开六份样本，检查阅读视图中的表格、Callout、Mermaid、公式、双链、脚注和跨目录图片。每次报告保存到数据目录的 `render-reports/run-*/report.json`，成功截图和报告在同一目录。退出码 0 表示自动检查通过，仍需人工看图和点击链接。1 表示 DOM 检查失败，2 表示未完成实测。模拟 CLI 测试和静态结果不能代替客户端验收。

## 状态文件怎么用

每个强制工作流都有一个命名状态文件，例如：

```text
workspace/workflow-runs/react-server-components.workflow.md
workspace/workflow-runs/import-old-notes.workflow.md
workspace/workflow-runs/update-ai-notes.workflow.md
```

主 Agent 通过状态脚本推进阶段。以已创建的示例文件为例，第一步只启动 P0。以下展示逐步模式，后两步在用户实际确认意图后执行。自动模式将 confirm 那行换成 `npm run workflow:state -- workspace/workflow-runs/demo.workflow.md review P0 "已核对学习目标与查重结果"`。

```bash
npm run workflow:state -- workspace/workflow-runs/demo.workflow.md start P0
npm run workflow:state -- workspace/workflow-runs/demo.workflow.md confirm P0 "用户确认研究方向"
npm run workflow:state -- workspace/workflow-runs/demo.workflow.md complete P0
```

带 `review_contract: 1` 的新运行会核对章节内容、批次覆盖和实际交付。章节变更需逐章重新核对，批量任务在 P2 给出 `batch_plan.json`。P6 选择外部发布或明确保留工作区成稿。

含 `delivery_contract: 1` 的新运行会固定学习大纲，阻塞时可先逐章复核再恢复。整合时逐项核对分组或排除原因。规范化、整合和批量更新在 P2 一起确认 `delivery_plan.json`，P5 外发在授权后逐篇校验回执。学习 P7 同步目录另有独立回执。详见[验收约定](.ai/guides/note-quality.md)。

客户端会按工作流规则调用这些命令。自动模式将中间检查留在工作区，逐步模式逐项展示。

## 使用 prompt cache 模板（维护者，Bash）

使用提示缓存模板可将规则安装到 Codex、Claude Code 或其他受支持的 agent 项目。

先只检查，不写入文件：

```bash
bash tools/agent-templates/prompt-cache/scripts/prompt-cache-bootstrap.sh \
  --check --platform both --target /path/to/project
```

确认后安装：

```bash
bash tools/agent-templates/prompt-cache/scripts/prompt-cache-bootstrap.sh \
  --apply --platform both --with-skill --target /path/to/project
```

只配置一个平台时，把 `both` 换成 `codex` 或 `claude`。

## 检查项目健康

工作流、agent 或 skill 变更后，先运行工作流健康检查，确认没有旧 `todo.md` 状态文件引用、手写阶段 `sed`或陈旧路由表。完整的 Manifest 和双端检查另用 `npm run ai:check`：

```bash
npm run workflow:routing -- --check --health
```

看到下面这行就表示检查通过：

```text
Workflow health check passed.
```

## 运行完整校验

提交前可运行：

```bash
npm test
npm run study:release
npm run test:distribution
```

`npm test` 覆盖工作流、双端生成、知识检索、迁移、发布与升级。Unix 上还会运行对外模板和 Shell 检查，需 Bash、Perl、ripgrep。`test:distribution` 以已提交的 HEAD 导出到隔离目录，模拟安装和稳定版升级。CI 在 Windows、macOS、Linux 上执行，Linux 另测历史分发脚本。安装与升级需要能访问 npm 或有完整缓存。维护者请阅读[分发和 Rulesync 升级指南](docs/distribution.md)。

## 检查环境变量模板（维护者，Bash）

更新代码、脚本或工作流后，用环境变量模板检查脚本确认 `.env.example` 是否覆盖了项目真实引用的变量，并检查模板里有没有误放真实密钥。

最常用的命令：

```bash
.ai/scripts/check-env-template.sh
```

看到下面这行就表示基础检查通过：

```text
Env template check passed.
```

默认模式会做三件事：

- 发现代码、脚本、hooks、workflow 中引用了变量，但 `.env.example` 没写时，检查失败。
- 发现 `.env.example` 里的敏感变量疑似填了真实值时，检查失败。
- 发现 `.env.example` 里有暂时未被扫描文件引用的变量时，只提示，不失败。

如果你希望“未被引用的模板变量”也导致失败，使用严格模式：

```bash
.ai/scripts/check-env-template.sh --strict
```

如果要检查另一个模板文件，使用：

```bash
.ai/scripts/check-env-template.sh --env-file .env.production.example
```

常见输出和处理方式：

| 输出 | 含义 | 处理方式 |
| --- | --- | --- |
| `Missing from .env.example` | 项目里用到了变量，但模板没记录 | 把变量补进 `.env.example`，敏感值留空 |
| `Sensitive-looking variables have non-placeholder values` | 模板里疑似出现真实 key/token/password | 立刻删掉真实值，改成空值或不可用占位符 |
| `Template variables not referenced by scanned files` | 模板里有预留变量，但当前扫描没发现引用 | 默认可保留；发布通用模板前可用 `--strict` 清理 |

推荐在这些时候运行：

1. 新增或修改代码中的环境变量读取后。
2. 更新 `.env.example` 后。
3. 修改 `.ai/scripts`、hooks 或 workflow 后。
4. 提交前做一次安全检查。

## 协作和安全约定

- 提交前先查看 `git status --short`，不要覆盖他人的未提交改动。
- 不提交 `.env`、API key、token、私钥或本地个人配置。
- 不把用户机器上的绝对路径硬编码进项目产物。
- 运行时配置修改 `.ai/` 公共源，对外模板修改 `tools/agent-templates/`。Codex Stop Hook 仅报告改动。独立提交前检查可运行 `.ai/scripts/audit-secrets.sh --staged --project --strict`。
- 新增、修改、重命名或删除工作流后，需要运行 `npm run workflow:routing`，并确保 `--check` 通过。
- Obsidian 发布前先确认目标 vault、目录和同名文件处理策略。

## 给使用者的推荐流程

1. 在[日常使用入口](#日常使用入口)复制一行，或用自然语言说明任务。
2. 开头给出目标、范围和执行模式，缺失的关键条件一次补齐。
3. 自动模式直接阅读成稿，逐步模式可在每个检查点提出调整。
4. 未指定位置时保留工作区稿，外发前审阅目标和差异。
5. 需要同步索引时，开头就给出 MOC 路径，便于集中审阅。

## 排错

| 问题 | 处理方式 |
| --- | --- |
| 不确定该走哪个流程 | 直接描述目标，客户端会按 `.ai/guides/workflow-routing.md` 判断；无法判断时会询问你 |
| 工作流中断 | 让当前 Agent 读取 `workspace/workflow-runs/*.workflow.md` 并从当前阶段恢复。新版 blocked 解除后由主 Agent 执行 `npm run workflow:state -- "<状态文件>" resume P2 "恢复依据"`，阶段号须匹配 |
| 没有指定 Obsidian 路径 | 先输出到项目 `workspace/<project-slug>/output/` |
| 旧笔记怕被覆盖 | 选择复制到 `normalized/` 或 `updates/`，不要选择原地 patch |
| 资料需要联网 | 明确告诉当前 Agent 需要收集最新资料，并确认可用来源范围 |

## 许可证

本项目采用 [MIT 许可证](LICENSE)，版权归 2026 Study System Contributors。保留版权和许可声明。另见[第三方软件与资料](THIRD_PARTY.md)和[版本记录](CHANGELOG.md)。模板更新以公开仓库正式发布的稳定版本及附件为准。
