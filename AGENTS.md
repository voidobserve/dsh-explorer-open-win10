# AGENTS.md — dsh-explorer-open-win10

给在这个仓库里工作的 AI 代理和未来维护者的说明。更新于 2026-12-29。

## 这是什么

`@reed-io/dsh-explorer-open@0.1.10` 的 **Windows 10 专用 fork**（MIT，保留上游署名）。本仓库就是 DSH 插件包：编辑器打开后执行 `plugin_manager` 的 `install_bundle`（target = 本目录绝对路径）即可安装为本地 bundle。

GitHub 独立公开仓库：<https://github.com/voidobserve/dsh-explorer-open-win10>（`origin`，非 GitHub Fork 关系；上游 `ame-code/dsh-explorer-open` 作为 `upstream` 保留）。

- 包名 / 插件实例 ID：`dsh-explorer-open-win10`
- 当前版本：`0.2.0`
- 分支：`win10`（上游基线 `eacda99`，即 0.1.10）
- 当前状态：已完成去 Win11 化与续接逻辑，隔离测试通过；安装到本机 DSH 与真实右键回归的记录见下文「当前状态」小节（由维护者随实际进度更新）。

目标行为：资源管理器经典右键「通过 dsh 打开」→ 打开对应工作区；工作区里已有可续接的非空会话时续接最近一条（排除归档、空白、subagent、side 会话）；否则新建/复用空白会话。文件/文件夹作为草稿 `@引用` 追加，不覆盖已有草稿。

## 与上游的差异

- **移除 Win11 专属部分**：不再安装 MSIX、不处理证书和自动提权；`win11/`、`lib/win11.js`、`native/DshOpenWith.msix`、`native/dsh-open-with.cer`、`trust-cert.*`、`native/version.txt` 和发布工作流已删除。Host 启动时还会清理运行时目录里遗留的 `NEED-TRUST.txt`、`.trust-prompt`。
- **只保留经典菜单**：`lib/menus.js` 简化为经典菜单的生命周期协调（`createMenuLifecycle`）：模块级共享队列串行化安装/停用，当前所有者（owner）防止 HMR/重载时旧实例误删新实例的菜单。
- **内置续接最近会话**：`client.js` 在打开工作区后先调用 `sessions.list` 找最近的非空、未归档、非 subagent、非 side 会话；按 `updatedAt` 选择。引用基准使用 DSH 的当前工作目录（`row.projectionValues.workingDirectory`、打开后 `binding.session.workingDirectory()`），不再用原始 `cwd`。`uiWorkspace.openSession(id)` 返回 void，必须等 `binding.session.getSnapshot().openState`：变为 `open` 才写草稿；`error` 回退 `startSession`；超过 2 秒仍在加载则保留导航并跳过引用（不重复建会话）。找不到/同步抛错也回退 `startSession`。有引用时通过 `ctx.get('conversation').input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' })` 追加草稿（最多重试 20×100ms）；新会话分支的引用基准取 DSH 的 Workspace 主目录（`workspaces.environments` 首个目录，回退 `workspace.path`）。`startSession` 的异步失败由 DSH 自身处理，本插件只在同步抛错时回退 `openWorkspace`。
- **测试**：新增续接（含 side、投影工作目录、异步 openState=error）/草稿/同步与异步回退/跨实例菜单生命周期测试，更新 host-test 的证书残留清理、request/ack 双路由与 1.5 秒去重断言，加严隔离门禁，并覆盖 `%1` 与 `%*` 重复参数去重。当前 87 项 PASS。
- 运行时目录 `%USERPROFILE%\.dsh\dsh-explorer-open`、HTTP 路由 `/api/plugins/dsh-explorer-open/{request,ack}`、请求头 `x-dsh-explorer-open`、环境变量 `DSH_EXPLORER_OPEN_*` 沿用上游名字（便于兼容和迁移）；**不要**把包名改成这些名字，也不要反过来把 `client.js` 的加载器 ID 改错。

## 文件

| 文件 | 职责 |
| --- | --- |
| `index.js` | 导出 Host `apply` 与 `inject` |
| `lib/index.js` | Host：运行时复制与清理、经典菜单启动/停用、待办扫描、`/request` `/ack` 路由、`trace.log` |
| `lib/menus.js` | 经典菜单生命周期（共享队列串行安装/停用、owner 防误删、竞态保护） |
| `lib/registry.js` | 读/写 `HKCU\Software\Classes\{Directory\Background,Directory,*}\shell\OpenWithDsh`，`MultiSelectModel=Player`，`refreshExplorer()` |
| `lib/launch.ps1` | PowerShell 5.1 启动脚本：解析目标 → 写 `pending.json` → 启动 dsh；保持纯 ASCII |
| `client.js` | 页面侧插件：轮询、续接/新建、@引用、草稿追加 |
| `launcher/launcher.cpp` | 经典菜单 GUI 启动器源码（`native/dsh-launch.exe` 的源） |
| `native/dsh-launch.exe` | 预编译启动器，GUI 子系统 + `CREATE_NO_WINDOW` 隐藏 PowerShell |
| `assets/dsh.ico` | 菜单图标 |
| `locale/*.json` | 插件显示名/描述 |
| `cordis.patch.yml` | bundle 插入行：id/name 均为 `dsh-explorer-open-win10` |
| `scripts/` | `build-launcher.ps1`（MinGW 可选重建）、`diagnose-windows.ps1`（只读诊断） |
| `test/` | 纯 Node 测试，见下 |

## 关键约束

- **加载器 ID**：`client.js` 顶部的 `var ID` 必须与 `package.json` 的 `name`、`cordis.patch.yml` 的 `name` 完全一致（`dsh-explorer-open-win10`）；否则 client-modules 报 `loaded without registering`。改包名时同时检查 `package.json`、`cordis.patch.yml`、`client.js`、测试、README。
- **HMR/重复注入**：`client.js` 不要加页面级注册标记。按 `window.__ModuleLoader__.mode` 分支：`queue` 模式按 id 去重入队；`live` 模式重新注册并只吞掉 `duplicate factory registration` 一种错误。相关测试在 `test/client-test.mjs` 末尾。
- **依赖注入**：运行时服务注入以 `client.js` 的 `inject` 数组为准（当前 `['uiWorkspace','sessions','workspaces']`）；`conversation` 通过 `ctx.get('conversation')` 可选读取（缺失时只跳过引用，不影响续接/新建）。`package.json` 的 `dsh.client.inject` 是**包级加载顺序依赖**，不是 Cordis Service 注入列表；新增必需服务时改客户端 `inject` 并重新验证。
- **不要重新引入 Win11/MSIX/证书/自动提权/UAC 流程**。如果有 Win11 需求，应另起分支或在上游处理。
- **运行时命名**：路由、请求头、环境变量、运行时目录不要改；它们不是用户可见的产品名。
- **`lib/launch.ps1` 保持纯 ASCII**：Windows PowerShell 5.1 会把无 BOM 的 `.ps1` 按系统 ANSI 解码；JSON 用显式 UTF-8 无 BOM；写 JSON 先写临时文件再改名。注释用中文，但不要在这一份脚本里写非 ASCII 字符。
- **原生启动器**：改动 `launcher/launcher.cpp` 后需要 MinGW-w64 的 `g++.exe` 运行 `npm run build:launcher`，确认 `native/dsh-launch.exe` 仍是 GUI 子系统（`test/launcher-test.mjs` 会检查）。日常 JS 修改不需要重编它。
- **`registry.js` 命令格式**：`Directory\Background` 用 `"%V\."`（`launcher.cpp` 会剥掉 `\.`，主要是保护盘符根目录）；`Directory`/`*` 用 `"%1" %*` + `MultiSelectModel=Player`：`%1` 覆盖单选，`%*` 补齐多选，`launch.ps1` 对重复项去重（实测本机 Win10 单文件选中时 `%*` 不展开，单用 `%*` 会无参数退出）。改命令格式后要重新验证 Windows Explorer；第三方文件管理器兼容性见下。
- **安装方式**：用 DSH 插件页添加本地目录，或 `plugin_manager` 的 `install_bundle`（target 为仓库绝对路径）。不要手写 profile 的 `package.json`/`cordis.patch.yml`，也不要在 profile 目录跑 pnpm。若当前还装着上游 `@reed-io/dsh-explorer-open`，先停用/卸载它，避免两个插件同时维护同一组菜单/路由/运行时目录。
- **不要杀 `explorer.exe`**，除非用户明确同意或明确要求你重启（他会知道会关闭文件夹窗口）。注册表命令变化后由 Shell 缓存引发的问题见「排障」。
- 注释统一中文；每次改动先读文件；完成后跑 `git diff --check` 和相关测试；不要覆盖用户的未提交改动。
- 本 fork 没有 npm 发布工作流。`origin` 是独立维护仓库，`upstream` 仅作上游参照；不要推送到 `upstream`。发布/打 tag 前先和用户确认。

## 测试

无运行时依赖，无需 `npm install`。必须使用隔离的 `USERPROFILE` 和测试注册表根；`test/host-test.mjs` 现在会硬性拒绝不在系统临时目录下的 `USERPROFILE`、以及不以 `__dsh_explorer_open_` 开头的测试注册表根：

```powershell
$testHome = 'C:\Users\PC\AppData\Local\Temp\dsh-explorer-open-test-home'
$env:USERPROFILE = $testHome
$env:DSH_EXPLORER_OPEN_TEST_HOME = '1'
$env:DSH_EXPLORER_OPEN_REG_BASE = 'HKCU\Software\Classes\__dsh_explorer_open_test'
npm test
# 清理：移除 $testHome，并 reg delete 上面的测试键
```

`npm test` 依次运行：

1. `test/menu-lifecycle-test.mjs`：安装/停用顺序、停用与安装竞态、安装失败后的清理、跨实例 HMR/重载接管时旧实例不误删新菜单。
2. `test/launcher-test.mjs`：真实 `dsh-launch.exe` 的 GUI 子系统、无控制台、参数转义/多选。
3. `test/launch-resolve-test.mjs`：真实 `lib/launch.ps1` 的目标解析（单文件夹、单文件、多选、混合、重复参数去重、工作区外过滤）。
4. `test/client-test.mjs`：ID、注入、新建/@引用、续接最近非空会话、跳过归档/空白/子代理/side、工作目录投影、快照未就绪刷新、异步 openState 与同步错误回退、草稿追加、窗口聚焦轮询、队列/HMR 注册。
5. `test/host-test.mjs`：运行时复制、旧证书文件清理、经典菜单三个键与多选声明、待办扫描/去重/过期/过滤、request/ack 路由的 403/请求头与 trace、停用清理；开头还会校验 `USERPROFILE` 与测试注册表命名空间。

注意：`client-test.mjs` 中加载 `client.js` 的「其它错误必须继续抛出」用例会产生预期内的动态 import 异常日志；以退出码和 `PASS/FAIL` 为准。测试日志里出现预期错误（如 `startSession failed` 回退）是正常的。

## 本机环境与排障经验

- 开发机：Windows 10 Education 22H2（build 19045）；DSH 0.4.0-rc.1；DSH profile `%USERPROFILE%\.dsh\profiles\desktop`；运行时目录 `%USERPROFILE%\.dsh\dsh-explorer-open`。端口/会话以当前运行环境为准，不要照抄历史值；当前插件的初始 DSH 版本以 `cordis_inspect` / `package.json` 与实测为准。
- **工具 shell 环境变量坑**：DSH 的工具 shell 带 `ELECTRON_RUN_AS_NODE=1`。从它 `Start-Process` 启动 GUI 程序会让该程序继承此变量，它再启动的 Electron 应用（VS Code、DSH、其他 Electron 应用）会以 Node 模式运行、不开窗。**不要用工具 shell 重启 OneCommander 等 GUI 程序**；若必须，先清除该环境变量，最佳做法是让用户从开始菜单/任务栏手动启动。验收也必须用用户正常启动的进程。2026-12-29 曾因此让 OneCommander 的 VS Code 菜单失效，用户干净重启 OneCommander 后恢复。
- 本 fork 的安装验证历史见下「当前状态」。测试时不要用真实 HKCU 菜单根；宿主测试的两个隔离环境变量是硬门禁。
- **点击无反应的第一排查顺序**：
  1. `%USERPROFILE%\.dsh\dsh-explorer-open\trace.log` 是否有本次的 `poll served` / `ack stage=ok|fail`（只有旧记录不算）。
  2. 没有 `poll served` 时，检查 Windows PowerShell 经典日志里 `launch.ps1` 的 HostApplication（ID 400/403）以及 `pending.json` 是否短暂出现。
  3. 若 `launch.ps1` 根本没被调用：很可能是 Explorer 缓存了旧的右键命令。重启资源管理器（用户同意后）或注销/重启后再试。**实测** 上游 0.1.10 升级后旧的 Explorer 进程会继续用旧命令；重启 Explorer 后 Explorer 空白处右键恢复（`ack stage=ok`）。
  4. 只有 `poll served` 没有 `ack`：页面里的客户端没跑或卡住，检查浏览器控制台、重启/刷新 DSH。
- **OneCommander 3.108 菜单（已恢复可用）**：用户最终确认真实右键「通过 Code 打开」和「通过 dsh 打开」均正常；`trace.log` 在 11:40:48 有一条文件夹请求的 `poll served → ack stage=ok`。早先 dsh 菜单失败时，10:08 对当时实例的探针显示 `dsh-launch.exe` 收到 argc=0；旧实例仍在使用缓存中的旧命令，后来完全退出重开（加载当前 `%V\.` 与 `"%1" %*` 命令）后恢复，**不是 OneCommander 的固有限制**。因此改经典菜单命令后，Explorer 和 OneCommander 都要重启；不要为此改回旧的全局注册表补丁方案。「通过 Code 打开」此前的失效来自该实例继承工具 shell 的 `ELECTRON_RUN_AS_NODE=1`，干净重启后恢复（见上一条）。
- **不要**用 CUA/鼠标自动化硬点右键来验收；真实右键需要用户配合。模拟背景右键可以临时用日志探针替换 `dsh-launch.exe` 抓 `CommandLine`/cwd（测完立即还原原始 exe 并清理日志），最近一次排查就是这么定位的。
- 上游的 `trace.log`、待办文件格式、请求头、`DSH_EXPLORER_OPEN_*` 环境变量都继续有效；本 fork 的日志前缀是 `[dsh-explorer-open-win10]`。

## 当前状态（实际进度）

- 2026-12-29：`win10` 分支完成去 Win11 化、续接最近会话、文件/文件夹 `@引用`、响应速度优化和代码审查加固；隔离环境 `npm test` 通过（87 项 PASS、0 FAIL）。
- 已安装到当前 DSH（0.4.0-rc.1）：`dsh-explorer-open-win10@0.2.0` 为本地 link bundle，上游 `@reed-io/dsh-explorer-open` 已移除；请求/ACK 路由正常，运行时 `launch.ps1` 与仓库一致。`NEED-TRUST.txt`、`.trust-prompt` 已被启动清理；旧 `trace.log` 保留。
- 注册表命令（HKCU）：`Directory\Background` 为 `"...\dsh-launch.exe" "%V\."`；`Directory` 与 `*` 为 `"...\dsh-launch.exe" "%1" %*`，`MultiSelectModel=Player`。Explorer 必须重启才会加载新命令。
- 真实界面验证（用户操作）：Explorer 文件夹空白处成功续接且响应快；单文件右键成功续接、草稿出现 `@引用`；文件夹图标右键成功。无 PowerShell 窗口或 UAC。PowerShell 事件与 `trace.log` 对应记录：文件点击 10:45:20、文件夹图标 10:45:48，均 `ack stage=ok`；真实点击从 `launch.ps1` 启动到 `ack stage=ok` 约 0.8 秒。
- 真实界面验证补充：OneCommander 3.108 的右键「通过 dsh 打开」与「通过 Code 打开」均经用户确认可用（需完全退出重启实例以加载当前命令）；`trace.log` 11:40:48 有成功记录。
- 仍有限制/未验证：多选文件/文件夹（含混合选择）仅由自动化测试覆盖；其他第三方文件管理器未验证；没有 npm 发布，未打 tag。
- GitHub：已推送到独立仓库 <https://github.com/voidobserve/dsh-explorer-open-win10> 的 `win10` 分支（默认分支，非 GitHub fork）。
- 安装前备份在 `C:\Users\PC\Documents\deepseek-harness\default-workspace\.backups\explorer-open-fork-20261229`（含 `profile/`、`upstream-plugin/`、`runtime/`、`registry.txt`），用于回滚；不要在未确认时删除。
- 审查后加固：排除 `side` 会话；续接等待 `openState` 并在异步 error 时回退；引用改用当前工作目录（含投影）；`mainFolder` 对齐 DSH 复用空白会话的主目录；ack fetch 加 `.catch`；菜单生命周期跨实例共享队列 + owner 防误删；host-test 隔离门禁、request/ack 双路由与 1.5 秒去重测试。菜单项曾因 Explorer 缓存旧 `%*` 命令而单文件点击无效，改为 `"%1" %*` + 去重并重启 Explorer 后修复。
- `scripts/diagnose-windows.ps1` 已改为本 fork 的只读诊断（经典菜单键、运行时文件、PowerShell 启动记录、trace 尾部）；`test/host-test.mjs` 现对隔离环境有硬门禁。
