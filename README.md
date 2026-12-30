# dsh-explorer-open-win10

[DeepSeek Harness](https://github.com/deepseek-ai)（DSH）的 Windows 资源管理器右键插件：在文件夹空白处、文件夹图标或文件上右键 **「通过 dsh 打开」**，打开对应工作区并续接最近的非空会话；没有可续接会话时再新建会话。

这是 [`@reed-io/dsh-explorer-open`](https://github.com/ame-code/dsh-explorer-open) **0.1.10 的 Windows 10 专用独立维护版**（MIT，保留上游署名与提交历史），针对 Windows 10 做了裁剪和修改：

- 只保留 Windows 10 的**经典右键菜单**（`HKCU\Software\Classes\...`）。
- **移除 Win11 专属部分**：不再安装 MSIX 原生菜单、不处理自签证书、不自动提权、不生成 `NEED-TRUST.txt`。启动时还会清理旧版留下的证书提醒文件。
- **内置「续接最近会话」**：打开工作区时优先打开最近一条非空会话，而不是每次多出一条空会话；没有可续接会话时沿用上游的新建/复用空白会话流程。
- 支持文件/文件夹作为草稿 `@引用`、多选、`@文件夹/` 引用，以及工作区不存在时自动创建。

> 本仓库是独立维护的 Win10 版本（GitHub 独立仓库，不是 Fork 关系）：<https://github.com/voidobserve/dsh-explorer-open-win10>。它不是上游官方发布，也不是 npm 包。上游的 Win11 原生菜单代码、发布工作流和历史交接笔记已移除（需要时可在 git 历史中查看）。

## 行为

| 在哪儿右键 | 打开的文件夹（工作区） | 打开的会话 |
| --- | --- | --- |
| 文件夹空白处 | 当前文件夹 | 最近一条非空会话；没有则新建/复用空白 |
| 文件夹图标上（只选一个） | 这个文件夹 | 同上 |
| 任意文件上（只选一个） | 文件所在文件夹 | 同上；草稿里追加 `@文件名` |
| 选中多个文件/文件夹 | 第一个选中项所在文件夹 | 同上；每个选中项各一条 `@引用` |

补充规则：

- 续接时排除已归档、空白、子代理（subagent）和 side 会话；按 `updatedAt` 取最新的一条。
- 续接已有会话时，引用按该会话的**当前工作目录**（DSH 的 workingDirectory 投影）计算，通过 `whenDraftExists: 'append'` **追加到草稿**，不会覆盖还没发出去的内容；若选中的文件都在工作区之外则不带引用。
- 新建会话分支同样使用 `append`，避免覆盖已有草稿。
- 文件夹引用写成 `@文件夹/`（结尾带 `/`），DSH 才会渲染成蓝色引用；含空格的路径使用 `@"..."`。
- 工作区按完整路径复用；已有同路径工作区时不会重复创建。dsh 没开时会先启动它，请求排队等待页面连上。
- 续接会等待会话的异步 `openState`：变为 `error` 时回退到新建会话；超过约 2 秒仍在加载时保留续接导航、跳过引用，避免重复建会话。`startSession` 的同步异常会回退到打开工作区，异步打开失败由 DSH 自身提示；日志带 `[dsh-explorer-open-win10]` 前缀。
- 插件停用/卸载时移除自己写的三个经典右键注册表键（`Directory\Background`、`Directory`、`*` 下的 `OpenWithDsh`），不会动其他软件的菜单项。

## 兼容性

- 目标平台：**Windows 10**（开发机：Education 22H2，build 19045）。不提供 Win11 新式简洁菜单。
- DSH：**0.4.0-rc.1**（`package.json` 的 `engines.dsh` 为 `>=0.4.0-rc.1 <0.5.0-0`）。沿用上游的 `__ModuleLoader__`、`workspaces.create`、`uiWorkspace.openSession` / `startSession`、`sessions.list` / `refresh`、`conversation.input.requestDraftInitialization`、`webServer.register` 接口。
- 打开工作区时续接最近一条非空会话；排除归档、空白、子代理和 side 会话。没有可续接会话时按上游规则交由 `startSession` 处理。
- 首次从上游切换过来或修改菜单命令后，Windows Explorer 可能缓存旧的右键命令（菜单文字相同但点击无效）；**重启一次资源管理器**即可刷新。OneCommander 也可能缓存旧命令，需要从托盘完全退出后重新打开。

### 验证记录（2026-12-29）

- 环境：Windows 10 Education 22H2（build 19045）+ DSH 0.4.0-rc.1。
- 安装：先移除上游 `@reed-io/dsh-explorer-open@0.1.10`，再将本目录作为本地 bundle 安装为 `dsh-explorer-open-win10@0.2.0`（`application: applied`）；`engines.dsh` 与 DSH 版本匹配。
- 真实界面（用户操作）：Windows Explorer 文件夹空白处右键「通过 dsh 打开」成功续接原有会话、响应快；单文件右键成功续接，草稿里出现该文件的 `@引用`；文件夹图标右键成功。均没有 PowerShell 窗口或 UAC 提示。对应 `launch.ps1` 记录与 `trace.log` 的 `ack stage=ok` 已核对（文件点击 10:45:20、文件夹图标 10:45:48）。
- OneCommander 3.108：用户确认右键「通过 Code 打开」和「通过 dsh 打开」均正常。此前 dsh 菜单失败来自旧实例/缓存（10:08 探针时启动器仍是 argc=0）；VS Code 菜单失效则是该实例继承了工具 shell 的 `ELECTRON_RUN_AS_NODE=1`，干净重启后恢复。对应 `trace.log` 在 11:40:48 有一条成功的文件夹请求（`poll served → ack stage=ok`）。
- 自动化：隔离环境 `npm test` 通过（87 项 PASS、0 FAIL），覆盖续接最近非空会话、跳过归档/空白/子代理/side、`sessions.refresh`、当前工作目录投影、草稿 `append`、异步 `openState=error` 回退、窗口聚焦即时轮询、跨实例菜单生命周期、原生启动器、`launch.ps1` 解析、Host 的 request/ack 路由、1.5 秒去重与清理。
- 响应速度：页面轮询 500ms、Host 扫描 200ms，并在窗口重新获得焦点/可见时立即轮询。真实点击后，从 PowerShell 执行 `launch.ps1` 到 `ack stage=ok` 约 0.8 秒（用户确认体感响应快）。DSH 页面在后台时 Chromium 会节流定时器；真实右键会把 DSH 窗口带到前台并触发即时轮询，而脚本直接启动器测试在页面失焦时可能出现几十秒延迟。
- 仍在真实界面覆盖之外：多选文件/文件夹（含混合选择）仅有自动化测试覆盖；其他第三方文件管理器未验证。

## 安装

本仓库根目录就是 DSH 插件包。用 DSH 的插件页添加本地目录，或让 Agent 用 `plugin_manager` 的 `install_bundle`（target 指向仓库绝对路径）安装。

1. 如果当前装的是上游 `@reed-io/dsh-explorer-open`，先**停用/卸载**它，避免两个插件同时维护同一组菜单、同一运行时目录和 `/api/plugins/dsh-explorer-open/*` 路由。
2. 安装本目录（`dsh-explorer-open-win10`）。
3. 若 DSH 提示需要重启，按提示重启；之后在资源管理器右键试一次。若菜单在但点击无反应，重启资源管理器或注销/重启 Windows 一次，清除旧命令缓存。

运行时文件仍在 `%USERPROFILE%\.dsh\dsh-explorer-open\`（和上游兼容，便于旧注册表命令/配置过渡）；HTTP 路由和请求头沿用 `dsh-explorer-open` 名称。区分本 fork 的是包名、插件实例 ID（`dsh-explorer-open-win10`）和浏览器控制台日志前缀。

## 工作原理

```
资源管理器经典右键（文件夹空白处 / 文件夹 / 文件）
  └─ dsh-launch.exe（GUI 子系统，无控制台窗口）
       └─ Windows PowerShell 5.1 -File launch.ps1 <选中项...>
            └─ ~/.dsh/dsh-explorer-open/pending.json { folder, files?, token, at }
                 └─ Host 插件每 200ms 扫描 → 内存请求队列
                      └─ 页面插件每 500ms 轮询，并在窗口重新聚焦/可见时立即轮询
                         GET /api/plugins/dsh-explorer-open/request
                           └─ workspaces.create({ path })
                                ├─ 有可续接会话 → uiWorkspace.openSession(id) → 等待 openState=open
                                │                   └─ 有引用时按当前工作目录追加到草稿
                                └─ 否则 → uiWorkspace.startSession(workspaceId, { prompt?, whenDraftExists: 'append' })
```

- 经典菜单命令在 `lib/registry.js` 中维护；`Directory` 与 `*` 写了 `MultiSelectModel=Player`，命令为 `"%1" %*`：`%1` 负责被点中的那一项（本机 Windows 10 上单文件选中时 `%*` 不会展开），`%*` 补齐多选；`lib/launch.ps1` 会对重复参数去重。`Directory\Background` 使用 `"%V\."`，末尾的 `\.` 避免盘符根目录的结尾反斜杠吞掉闭引号。`launcher/launcher.cpp` 会去掉这个 `\.` 后缀。
- 启动器 `native/dsh-launch.exe` 是预编译的 GUI 子系统程序，创建 PowerShell 时使用 `CREATE_NO_WINDOW`，不闪烁控制台；若修改了 `launcher/launcher.cpp`，需要 MinGW-w64 的 `g++.exe` 重新执行 `npm run build:launcher`（日常使用无需重编）。
- 页面回报处理进度会写进 `~/.dsh/dsh-explorer-open/trace.log`（`poll served=...`、`ack stage=start|ok|fail`）；请求接口要求 `x-dsh-explorer-open: 1` 请求头，防止其他网页领走请求。
- `dsh-launch.exe` 会先把 PowerShell 隐藏拉起，再写 `pending.json`；dsh 的可执行文件位置由 `config.json`（插件启用时写入）→ `DSH_EXPLORER_OPEN_EXE` → 常见安装路径依次查找。

## 开发与测试

没有运行时依赖，不需要 `npm install`。Node 18+ 可运行测试（本机使用 Node 18.18 通过）。

```powershell
$env:USERPROFILE = 'C:\Users\PC\AppData\Local\Temp\dsh-explorer-open-test-home'  # 空目录
$env:DSH_EXPLORER_OPEN_TEST_HOME = '1'                                              # 防误跑开关
$env:DSH_EXPLORER_OPEN_REG_BASE = 'HKCU\Software\Classes\__dsh_explorer_open_forktest'
npm test
# 测试完清理临时目录和测试注册表项：
reg delete 'HKCU\Software\Classes\__dsh_explorer_open_forktest' /f
```

- **必须使用隔离的 `USERPROFILE` 和测试注册表根**；`test/host-test.mjs` 会按真实值写注册表和 `~/.dsh` 文件，未隔离会破坏正在使用中的右键菜单和待办请求。
- 测试由 `test/menu-lifecycle-test.mjs`、`test/launcher-test.mjs`、`test/launch-resolve-test.mjs`、`test/client-test.mjs`、`test/host-test.mjs` 组成：
  - 菜单生命周期（安装/停用竞态、错误处理、跨实例 HMR/重载接管时旧实例不会误删新菜单）；
  - 原生启动器的 GUI 子系统、无控制台、参数完整性；
  - `launch.ps1` 的工作区/引用解析；
  - 客户端的新建、续接最近非空会话、跳过归档/空白/子代理/side、`sessions.refresh`、当前工作目录与草稿追加、同步/异步失败回退、窗口聚焦即时轮询、加载器队列/HMR 规则；
  - Host 的运行时复制、旧证书提醒清理、经典菜单注册表写入、待办扫描与去重、request/ack 路由、禁用清理；宿主测试还会拒绝不在临时目录的 `USERPROFILE` 或不在 `__dsh_explorer_open_*` 命名空间的测试注册表根。
- `npm run build:launcher` 仅在修改 `launcher/launcher.cpp` 后需要（MinGW-w64 `g++.exe`）。

## 排查

1. 点菜单没反应时，先看 `%USERPROFILE%\.dsh\dsh-explorer-open\trace.log`：
   - 有 `poll served` / `ack stage=ok`：请求到达页面并处理成功；若界面仍无变化，检查资源管理器是否多开了旧窗口，或重启一次 Explorer。
   - 只有 `poll served` 没有后续 `ack`：页面插件未执行或卡住，刷新/重启 DSH。
   - 连 `poll served` 都没有：请求没有到宿主。检查 `%USERPROFILE%\.dsh\dsh-explorer-open\pending.json` 是否出现过，以及 Windows PowerShell 日志里是否执行了 `launch.ps1`（事件 ID 400/403 的 HostApplication 会带路径与参数）。
   - 用脚本直接启动器测试时若 DSH 页面在后台，浏览器可能节流页面轮询（实测可延迟到分钟级）；真实右键会把窗口带到前台触发立即轮询。判断请求是否被调用，以 PowerShell 事件里 `launch.ps1` 的参数为准。
   - **升级/切换插件后菜单项文字没变但点击无反应**：Windows Explorer 进程会缓存旧右键命令；重启资源管理器（任务管理器 → Windows 资源管理器 → 重新启动）后生效。
2. 检查注册表三个键是否指向当前运行目录里的 `dsh-launch.exe`：
   `HKCU\Software\Classes\Directory\Background\shell\OpenWithDsh`、`Directory\shell\OpenWithDsh`、`*\shell\OpenWithDsh`。
3. OneCommander 等第三方文件管理器：修改经典菜单命令后要**完全退出并重新打开** OneCommander（托盘 Exit，不是最小化）；旧实例可能继续使用缓存中的旧命令。用户已确认 OneCommander 3.108 在重启后「通过 dsh 打开」和「通过 Code 打开」都正常。若某次仍失败，先完全重启 OneCommander，或尝试它的 Windows 原生右键菜单入口（Shift + 右键，或在设置中把 “Use Windows Shell Context Menu as primary context menu” 打开）；其他第三方文件管理器未验证。
4. **OneCommander 里所有外部菜单项（包括「通过 Code 打开」）同时失效**：先检查 OneCommander 是不是被其他程序（例如 Agent 的工具 shell）启动的。这类进程可能继承 `ELECTRON_RUN_AS_NODE=1`，使 OneCommander 启动的 VS Code、DSH 等 Electron 程序以 Node 模式运行而不开窗。请从托盘完全退出 OneCommander，再从开始菜单/任务栏手动重开；不要用带该环境变量的终端或 Agent 启动它。
5. 本 fork 不涉及证书/提权/MSIX；如果看到旧版留下的 `NEED-TRUST.txt` 或 `trust-cert.*`，可以忽略或删除，启动本插件时也会清理 `NEED-TRUST.txt` 和 `.trust-prompt`。

## 已知限制

- 仅 Windows 10 经典菜单；Windows 11 新式简洁菜单不支持。
- 以管理员身份运行的资源管理器不会显示用户级（HKCU）菜单项。
- `*` 键会让菜单项出现在所有文件类型上（包括没有关联程序的类型）。
- 从搜索结果等跨多个目录多选时，只有与第一个选中项同一父目录下的项会被引用，其余被忽略。
- 引用写入依赖页面里的 conversation 输入服务和会话 `openState=open`；若打开超过约 2 秒仍在加载，会保留续接导航但跳过引用；会话异步打开失败（`openState=error`）会回退到新建会话。
- 依赖 DSH 客户端内部服务（`sessions.list` 行字段、`workspaces.create`、`conversation.input` 等），DSH 升级后需要按 `AGENTS.md` 的核对清单回归。
- OneCommander 3.108 的「通过 dsh 打开」和「通过 Code 打开」已由用户确认可用；其他第三方文件管理器未验证。修改菜单命令后第三方文件管理器需完全重启。
- 如果此前在同一台机器上使用过上游的 Win11 原生菜单，切换本 fork 不会自动卸载已安装的 `DshOpenWith.Local` MSIX 或移除机器级受信任的自签证书；本机没有这类残留，但迁移自 Win11 环境时建议手动检查。

## 许可与上游

MIT，见 [LICENSE](LICENSE)。原版插件 [`ame-code/dsh-explorer-open`](https://github.com/ame-code/dsh-explorer-open) 及其贡献者的版权与许可一并保留；本 fork 的 Win10 适配、续接逻辑与文档修改同样按 MIT 发布。与上游无隶属关系。
