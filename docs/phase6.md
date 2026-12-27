# 自部署与多设备接续

适合一个人在手机和电脑上使用同一套笔记。只用一台电脑时，按[本机工作台](phase1.md)启动即可。以下步骤用于阶段 6 的候选部署，建议先用临时知识库验收。

## 已有服务器时怎么用

1. 在手机浏览器打开部署者提供的 HTTPS 网址，核对域名，填写能认出这台设备的名称和所有者密码。每台已登录设备都能查看和修改所有已授权内容。请勿与他人共用密码。
2. 从「用我的讲义开始」提交资料。看到任务已创建后可以关闭页面。只在输入框中的修改仍需保存。网络中断时先查看「进度与审阅」，避免重复提交。
3. 在电脑浏览器打开同一网址，或在桌面版「工作区 → 连接自部署服务器」输入这个网址。选择手机提交时的知识库，在顶部「进度与审阅」打开对应记录。列表展示本库最近 60 条写作、资料研究、单篇改稿和知识库管理记录。更早的记录到对应模块查找。
4. 从另一台设备继续前，先核对最新版本。两台设备同时操作同一份写作任务时，先提交的一次生效。看到版本已变化时，先保留未保存的文字，再点「重新读取」重新审阅。
5. 通过「设备」查看登录和到期时间，可退出当前设备或撤销其他设备。撤销后新请求将被拒绝。离线设备要等重新联网后才能发现撤销，已经下载或显示的内容无法远程收回。

桌面版用 Cmd/Ctrl + 1 回到本机，Cmd/Ctrl + 2 连接或切回服务器。换服务器前关闭原服务器窗口。连接失败时可以回到本机继续。服务器与本机各自保存知识库、写作偏好、连接配置和历史，切换不会搬运数据。桌面远端会话只保留在本次应用进程内。浏览器登录最长 30 天。

## 在本机试运行容器

使用带 BuildKit 的 Docker Compose v2。在仓库外准备一个密码文件，内容为随机生成的 16 至 256 个字符，UTF-8 单行，首尾不要有空白。把密码单独保管，文件应位于知识库和数据卷之外。下例使用 POSIX 终端，需保证容器内 node 用户（UID 1000）能读取该文件。不要为了启动服务把真实密码设为所有人可读。

```sh
export STUDY_OWNER_FILE="$HOME/.config/study-system/owner"
docker compose -f packaging/server/compose.yaml up -d --build
docker compose -f packaging/server/compose.yaml ps
```

服务健康后在这台机器打开 `http://127.0.0.1:4382`。如遇端口占用，在启动前设置 `STUDY_HOST_PORT`。宿主端口只映射到回环地址，手机不能用它访问电脑。

**让手机连接**需要先为服务器准备独立域名、受设备信任的 HTTPS 证书和同机反向代理。将整站代理到本机服务端口，保留原始 Host（包括非默认端口）和 Origin，转发 Cookie 和 Set-Cookie，关闭事件流缓冲，允许上传最大 14 MiB 的研究请求。示例域名需替换成自己的实际域名。

```sh
export STUDY_PUBLIC_ORIGIN=https://study.example.org
docker compose -f packaging/server/compose.yaml up -d
```

公开地址仅包含协议、主机名和可选端口，不含子路径、密码或参数。HTTP 仅用于回环试用。服务按配置的公开地址检查请求。设置后应从该地址进入。更换域名或轮换密码文件后，使用同一组配置执行 `up -d --force-recreate`，原设备需重新登录。若登录失败，先核对文件权限、域名与反代转发设置，频繁失败时稍后再试。

## 数据、外接目录和搜索

- 默认命名卷 `data` 在容器中挂到 `/data`，包含数据库、工作区、独立知识库、备份和历史。升级前停止服务并备份整个卷，外接目录应单独备份。沿用同一 Compose 项目名和卷。正常停止用 `docker compose -f packaging/server/compose.yaml down`，不要对正式数据使用删除卷选项。每份数据只启动一个服务实例。
- 首次连接已有目录时，用下列覆盖文件将一份**测试副本**挂到 `/notes`，再从「连接已有目录」选择它。默认只读。确需写入时设置 `STUDY_NOTES_READ_ONLY=false` 后使用相同的两个配置文件重建，再在应用内开启写权限。文件系统需允许读写与创建硬链接。
- 若挂载丢失，请先挂回原目录，核对读写权限，必要时按原配置重建服务，再刷新文件列表。目录身份变化时应用会停止访问。若确实换了目录，保留原有备份并核对待处理任务，确认后断开旧库、单独连接新库。断开会使旧任务和历史从工作台移除，请先处理需要保留的内容。

```sh
export STUDY_NOTES_DIR="$HOME/StudyNotesCopy"
docker compose -f packaging/server/compose.yaml -f packaging/server/compose.notes.yaml up -d
```

启用随容器运行的 SearXNG 时，增加下列环境变量和搜索配置。需要同时保留外接库时，命令中也要保留上面的第二个 `-f`。启动后从「资料研究」的连接设置测试 SearXNG。搜索词可能交给上游搜索引擎，请避免包含个人资料。

```sh
export STUDY_SEARXNG_URL=http://searxng:8080
docker compose -f packaging/server/compose.yaml --profile search up -d
```

搜索容器未发布宿主端口。启动期间，随服务部署的连接优先，原有自定义搜索设置保留。关闭时先带相同参数执行 `down`，再取消 `STUDY_SEARXNG_URL` 并按原配置启动。服务端的模型地址由服务器访问，容器内的回环地址指向容器自身。手填服务密钥只在服务器运行期间可用，重启后需重新填写。请先读取任务状态，再决定是否恢复可能计费的操作。

## 开发和验收

可按[本机工作台](phase1.md)安装和构建应用，设置绝对路径 `STUDY_OWNER_FILE` 及 `STUDY_PUBLIC_ORIGIN=http://127.0.0.1:4382` 后执行 `npm run app:server`。默认使用 `study-data/server` 和回环端口 4382。可设置 `STUDY_DATA_DIR`、`STUDY_PORT` 和外接目录 `STUDY_MOUNT`。开发时请与本机工作台使用不同的数据目录。

| 命令 | 覆盖范围 |
| --- | --- |
| `npm run app:build`、`npm run app:test` | 类型、构建、协议、会话、并发继续、过期批准、挂载故障与恢复 |
| `npm run app:e2e` | 既有五组浏览器流程和双会话移动端接续。使用模拟模型 |
| `npm run app:smoke` | 桌面地址输入、协议不兼容、登录与工作区隔离 |
| `npm run app:docker -- --check` | 离线核对 Docker 构建文件白名单 |
| `npm run app:docker` | 临时 Compose 项目验证只读挂载、容器重建、会话与任务恢复。仅清理测试项目 |
| `npm run app:docker -- --search` | 额外检查搜索容器和内置配置，不提交真实检索词 |

阶段 0 的试装容器保留在 `packaging/docker/`，与这里的服务和数据卷相互独立。
