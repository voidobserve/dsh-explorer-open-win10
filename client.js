// 这个 chunk 可能在同一个页面里被执行多次：启动时被重复注入，或者热重载（HMR）把旧工厂
// 删掉后重新执行。这两种情况的处理正好相反，所以不能用一个页面级标记一概挡住——
// 挡住热重载那一次执行，client-modules 就会报 "loaded without registering"。
;(function () {
  // 这个 id 必须与 npm 包名完全一致：client-modules 加载完 chunk 后会按包名查找注册记录，
  // 对不上同样报 "loaded without registering ... via __ModuleLoader__.load"。
  // ---------------------------------------------------------------------
  // Win10 fork 内置行为：右键打开工程时，若该工作区已有可续接的非空会话，
  // 打开最近一条并追加草稿引用；否则沿用上游的“复用空白/新建会话”流程。
  // ---------------------------------------------------------------------
  var ID = 'dsh-explorer-open-win10'

  var registration = {
    id: ID,
    factory(require) {
      const REQUEST_URL = '/api/plugins/dsh-explorer-open/request'
      const ACK_URL = '/api/plugins/dsh-explorer-open/ack'
      // 自定义请求头：跨站页面无法在不触发预检的情况下带上它，
      // 可以挡住别的网页偷偷 GET 掉排队中的请求。
      const REQUEST_HEADER = 'x-dsh-explorer-open'
      // 从资源管理器点击到页面领取请求的等待主要来自轮询间隔；500ms + Host 的 200ms 扫描
      // 能把最坏等待压到 1 秒以内，本地 HTTP 轮询的开销可以忽略。
      const POLL_MS = 500

      return {
        inject: ['uiWorkspace', 'sessions', 'workspaces'],
        apply(ctx) {
          const log = (message, error) => {
            if (error === undefined) console.info(`[dsh-explorer-open-win10] ${message}`)
            else console.warn(`[dsh-explorer-open-win10] ${message}`, error)
          }

          /** 把处理进度回报给宿主（写 trace.log），失败不影响主流程。 */
          function ack(stage, detail) {
            try {
              const url = `${ACK_URL}?stage=${encodeURIComponent(stage)}&detail=${encodeURIComponent(detail ?? '')}`
              void fetch(url, { cache: 'no-store', headers: { [REQUEST_HEADER]: '1' } }).catch(() => {})
            } catch {
              // 忽略
            }
          }

          /**
           * 打开工作区（已存在则复用）：优先续接最近的非空会话；找不到、同步抛错或
           * 异步打开失败（openState=error）时回退到上游的 startSession 流程新建/复用空白会话。
           * 选中的文件/文件夹作为草稿 @引用。
           */
          async function handle(folder, files, folderSet) {
            // create 对同一路径是幂等的：有就返回已有的，没有才新建
            const workspace = await ctx.workspaces.create({ path: folder })
            const workspaceId = workspace.workspaceId

            // 先找组内最近一条可续接的非空会话；任何异常都退回上游流程。
            let openable
            try {
              openable = await findOpenableSession(workspaceId)
            } catch (error) {
              log(`查找可续接会话失败，保持新建会话: ${folder}`, error)
              openable = undefined
            }
            if (openable !== undefined) {
              let opened = { status: 'missing' }
              try {
                ctx.uiWorkspace.openSession(openable.id)
                opened = await waitForSessionOpen(openable.id)
              } catch (error) {
                log(`续接会话失败，改为新建会话: ${folder}`, error)
              }
              if (opened.status === 'open') {
                // 引用按会话“当前工作目录”而不是 header 里的原始 cwd 计算。
                const cwd = workingDirectoryOf(opened.binding, openable.cwd ?? workspace.path)
                const resumePrompt = buildPrompt(cwd, files, folderSet)
                log(`已续接: ${folder} → 会话 ${openable.id}`)
                if (resumePrompt !== undefined) await seedDraft(openable.id, resumePrompt.prompt)
                return
              }
              if (opened.status === 'pending') {
                // 还在加载但尚未失败：保留续接导航，避免重复建会话；草稿引用跳过。
                log(`续接会话仍在加载，跳过引用: ${folder} → 会话 ${openable.id}`)
                return
              }
              log(`续接会话未能打开，改为新建会话: ${folder}`)
            }

            // startSession 只会复用位于 Workspace 主目录的空白会话；引用基准取环境主目录
            // （与 DSH mainFolder 一致），拿不到时退回 workspaces.create 返回的路径。
            const prepared = buildPrompt(mainFolderOf(workspace), files, folderSet)

            try {
              if (prepared === undefined) {
                ctx.uiWorkspace.startSession(workspaceId)
              } else {
                ctx.uiWorkspace.startSession(workspaceId, {
                  prompt: prepared.prompt,
                  whenDraftExists: 'append',
                })
              }
            } catch (error) {
              log(`新建会话失败，改为打开工作区: ${folder}`, error)
              await ctx.uiWorkspace.openWorkspace(workspaceId)
              return
            }
            log(prepared === undefined ? `已打开: ${folder}` : `已打开: ${folder}，引用: ${prepared.label}`)
          }

          /**
           * 等待会话异步打开结束：open → 可用；error → 失败；超时仍未出错 → 保留导航但不写引用；
           * 连 binding 都没有（超时）→ 视为失败以便回退新建。openSession 返回 void，真正的打开
           * 失败体现在 binding.session 的 openState 上，不能只靠 try/catch。
           */
          async function waitForSessionOpen(sessionId, timeoutMs = 2000) {
            const deadline = Date.now() + timeoutMs
            let sawBinding = false
            while (true) {
              let binding
              try {
                binding = ctx.sessions.binding?.(sessionId)
              } catch {
                binding = undefined
              }
              if (binding !== undefined) {
                sawBinding = true
                let openState
                try {
                  openState = binding.session?.getSnapshot?.().openState
                } catch {
                  openState = undefined
                }
                if (openState === 'open') return { status: 'open', binding }
                if (openState === 'error') return { status: 'error', binding }
              }
              if (Date.now() >= deadline) return { status: sawBinding ? 'pending' : 'missing', binding }
              await new Promise((resolve) => setTimeout(resolve, 50))
            }
          }

          /** 会话的当前工作目录（优先已打开的 Session 投影），取不到时用预计算值兜底。 */
          function workingDirectoryOf(binding, fallback) {
            try {
              const current = binding?.session?.workingDirectory?.()
              if (typeof current === 'string' && current !== '') return current
            } catch {
              // 投影不可用时回退
            }
            return fallback
          }

          /** 与 DSH 新建/复用空白会话时采用的 Workspace 主目录保持一致。 */
          function mainFolderOf(workspace) {
            try {
              const environments = ctx.workspaces.environments?.getSnapshot?.()
              if (Array.isArray(environments)) {
                const env = environments.find((row) => row && row.environmentId === workspace.defaultEnvironmentId)
                const first = env && Array.isArray(env.resources)
                  ? env.resources.find((item) => item && item.kind === 'dir' && typeof item.path === 'string' && item.path !== '')
                  : undefined
                if (first) return first.path
              }
            } catch {
              // 无环境信息时退回 Workspace 路径
            }
            return workspace.path
          }

          /**
           * 把被点中的文件写成草稿里的 @引用。
           * 引用按会话 cwd 解析，所以只接受位于工作区之内的文件；含空格的路径用 @"..." 形式。
           * 文件夹引用要带结尾 `/`，否则 DSH 不会渲染成蓝色文件引用。
           */
          function relativeMention(cwd, file, isDir) {
            const trim = (path) => path.replace(/[\\/]+$/u, '')
            const base = trim(cwd)
            const target = trim(file)
            const lower = (path) => path.toLowerCase()
            if (lower(target) === lower(base)) return undefined
            const prefix = lower(target).startsWith(`${lower(base)}\\`) || lower(target).startsWith(`${lower(base)}/`)
            if (!prefix) return undefined
            const relative = target.slice(base.length + 1)
            const reference = isDir ? `${relative}/` : relative
            return `${/\s/u.test(relative) ? `@"${reference}"` : `@${reference}`} `
          }

          /**
           * 把选中的文件/文件夹拼成草稿 prompt。
           * 引用按会话 cwd 解析，只接受工作区内的路径；含空格的用 @"..."，文件夹以 `/` 结尾。
           */
          function buildPrompt(cwd, files, folderSet) {
            const mentions = []
            for (const file of files) {
              const isDir = folderSet !== undefined && folderSet.has(file.toLowerCase())
              const mention = relativeMention(cwd, file, isDir)
              if (mention === undefined) {
                log(`不在工作区内，跳过引用: ${file}`)
                continue
              }
              mentions.push(mention)
            }
            if (mentions.length === 0) return undefined
            return {
              prompt: mentions.join(''),
              label: mentions.map((mention) => mention.trim()).join(' '),
            }
          }

          /**
           * 工作区里最近一条可续接的非空会话。
           * 读取官方客户端快照：workspace 成员关系 + 会话行（updatedAt/blank/origin），
           * 排除归档集合、空白会话、子代理行和 side 会话（DSH 自身也不在工作区列表显示后两者）。
           * 快照未就绪时先 refresh 一次；找不到或未就绪返回 undefined，由调用方沿用上游流程。
           */
          async function findOpenableSession(workspaceId) {
            const sessions = ctx.sessions
            if (sessions === undefined) return undefined
            try {
              if (sessions.list?.getSnapshot?.().phase !== 'ready') await sessions.refresh?.()
            } catch {
              // 刷新失败就用当前快照兜底
            }
            const sessionList = sessions.list?.getSnapshot?.()
            if (sessionList?.phase !== 'ready') return undefined
            const wsSnap = ctx.workspaces.list.getSnapshot()
            const view = wsSnap.items?.find((item) => item.workspaceId === workspaceId)
            if (view === undefined) return undefined
            const archived = new Set(wsSnap.archivedSessionIds ?? [])
            const rows = sessionList.byId ?? {}
            let latestId
            let latestCwd
            let latestAt = Number.NEGATIVE_INFINITY
            for (const id of view.sessionIds ?? []) {
              if (archived.has(id)) continue
              const row = rows[id]
              if (row === undefined || row.blank === true || row.origin === 'subagent' || row.origin === 'side') continue
              const at = typeof row.updatedAt === 'number' ? row.updatedAt : 0
              if (at > latestAt) {
                latestAt = at
                latestId = id
                const projected = row.projectionValues && row.projectionValues.workingDirectory
                const fallback = typeof row.cwd === 'string' && row.cwd !== '' ? row.cwd : undefined
                latestCwd = typeof projected === 'string' && projected !== '' ? projected : fallback
              }
            }
            return latestId === undefined ? undefined : { id: latestId, cwd: latestCwd }
          }

          /**
           * 续接已有会话时，把选中的 @引用 追加进该会话草稿，
           * 不覆盖那里还没发送的内容（whenDraftExists: 'append'）。会话刚打开时 binding
           * 可能晚一步就绪，短暂重试；失败只记日志，不改变已成功的会话切换。
           */
          async function seedDraft(sessionId, prompt) {
            let input
            try {
              input = ctx.get('conversation')?.input
            } catch {
              input = undefined
            }
            if (input?.requestDraftInitialization === undefined) {
              log('当前界面不支持预置草稿，跳过引用')
              return false
            }
            for (let attempt = 0; attempt < 20; attempt += 1) {
              const binding = ctx.sessions.binding?.(sessionId)
              if (binding !== undefined) {
                try {
                  const result = input.requestDraftInitialization(binding, {
                    prompt,
                    whenDraftExists: 'append',
                  })
                  if (result !== 'blocked') {
                    log(`已在草稿中追加引用: ${prompt.trim()}`)
                    return true
                  }
                } catch (error) {
                  log('写入草稿失败', error)
                  return false
                }
              }
              await new Promise((resolve) => setTimeout(resolve, 100))
            }
            log('草稿未就绪，跳过引用')
            return false
          }

          async function poll() {
            let data
            try {
              const res = await fetch(REQUEST_URL, { cache: 'no-store', headers: { [REQUEST_HEADER]: '1' } })
              if (!res.ok) return
              data = await res.json()
            } catch {
              return
            }
            if (data?.status !== 'open' || !Array.isArray(data.requests)) return
            for (const request of data.requests) {
              if (request === null || typeof request.folder !== 'string') continue
              const files = Array.isArray(request.files)
                ? request.files.filter((item) => typeof item === 'string')
                : typeof request.file === 'string'
                  ? [request.file]
                  : []
              // 宿主额外标注的文件夹集合：这些引用要写成 `@文件夹/`
              const folders = Array.isArray(request.folders)
                ? request.folders.filter((item) => typeof item === 'string')
                : []
              const folderSet = new Set(folders.map((item) => item.toLowerCase()))
              const label = files.length > 0 ? files.join(', ') : request.folder
              ack('start', label)
              try {
                await handle(request.folder, files, folderSet)
                ack('ok', label)
              } catch (error) {
                ack('fail', `${label} :: ${error?.message ?? error}`)
                log(`打开失败: ${request.folder}`, error)
              }
            }
          }

          let busy = false
          async function tick() {
            if (busy) return
            busy = true
            try {
              await poll()
            } finally {
              busy = false
            }
          }

          // 窗口重新获得焦点/从后台回到前台时立即轮询一次：从资源管理器右键切回 dsh 时
          // 不必等下一个轮询周期，响应更及时；后台定时器被节流时这一点尤其有用。
          function wake() {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
            void tick()
          }

          ctx.effect(() => {
            void tick()
            const timer = setInterval(() => void tick(), POLL_MS)
            const target = window
            const doc = typeof document !== 'undefined' ? document : undefined
            const onWindow = typeof target.addEventListener === 'function'
            const onDocument = Boolean(doc && typeof doc.addEventListener === 'function')
            if (onWindow) target.addEventListener('focus', wake)
            if (onDocument) doc.addEventListener('visibilitychange', wake)
            return () => {
              clearInterval(timer)
              if (onWindow && typeof target.removeEventListener === 'function') target.removeEventListener('focus', wake)
              if (onDocument && typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', wake)
            }
          })
        },
      }
    },
  }

  var loader = window.__ModuleLoader__

  // 队列模式：页面刚启动、模块系统还没 create。重复注入时只入队一次，否则 boot 时
  // client-modules 会抛 duplicate factory registration，整个 web 起不来。
  if (loader.mode === 'queue' && Array.isArray(loader.pendingQueue)) {
    if (loader.pendingQueue.some(function (item) { return item.id === ID })) return
    loader.load(registration)
    return
  }

  // 已经 boot 过：热重载会先删掉旧工厂再重新执行本 chunk，这时必须重新注册。真正重复注入
  // 时 load 会抛 duplicate factory registration，只有这一种错误可以忽略。
  try {
    loader.load(registration)
  } catch (error) {
    if (!String((error && error.message) || error).includes('duplicate factory registration')) throw error
  }
})()
