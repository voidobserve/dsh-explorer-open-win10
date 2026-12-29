import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installLegacy, isLegacyInstalled, refreshExplorer, removeLegacy } from './registry.js'
import { createMenuLifecycle } from './menus.js'

/**
 * Win10 专用 fork：只维护经典右键菜单（Directory\Background / Directory / *）。
 * 这里不安装 MSIX、不申请证书信任，也不触发任何自动提权。
 *
 * 运行时目录、HTTP 路由和请求头沿用上游的 `dsh-explorer-open` 名称：这些是实现细节，
 * 保留它们可以兼容旧脚本、旧待办文件与已有配置，真正区分 fork 的是包名和加载器 ID。
 */
const LOG_PREFIX = '[dsh-explorer-open-win10]'
const PENDING_DIR = join(homedir(), '.dsh', 'dsh-explorer-open')
const PENDING_FILE = join(PENDING_DIR, 'pending.json')

/** 页面询问「有没有新的右键请求」的接口。 */
export const REQUEST_PATH = '/api/plugins/dsh-explorer-open/request'

/** 页面回报处理结果的接口（诊断用，写 trace.log）。 */
export const ACK_PATH = '/api/plugins/dsh-explorer-open/ack'

/** 追踪日志：记录页面取走请求、以及处理结果。 */
const TRACE_FILE = join(PENDING_DIR, 'trace.log')

function trace(line) {
  try {
    appendFileSync(TRACE_FILE, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    // 诊断日志失败不影响主流程
  }
}

/** 页面轮询时必须带上的请求头，见 client.js。 */
const REQUEST_HEADER = 'x-dsh-explorer-open'

/** 超过这个时间的请求视为过期，不再执行。 */
const REQUEST_TTL_MS = 120_000

/** 同一路径连续请求（右键双击、菜单被重复触发）的合并窗口。 */
const DUPLICATE_WINDOW_MS = 1_500

/** 扫描待办文件的间隔。 */
const SCAN_MS = 200

/** 插件自带的启动器与图标；启用时复制到 PENDING_DIR，菜单指向那两份副本。 */
const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const LAUNCHER_SOURCE = join(PLUGIN_DIR, 'lib', 'launch.ps1')
const LAUNCHER_PATH = join(PENDING_DIR, 'launch.ps1')
const SILENT_LAUNCHER_SOURCE = join(PLUGIN_DIR, 'native', 'dsh-launch.exe')
const SILENT_LAUNCHER_PATH = join(PENDING_DIR, 'dsh-launch.exe')
const ICON_SOURCE = join(PLUGIN_DIR, 'assets', 'dsh.ico')
const ICON_PATH = join(PENDING_DIR, 'dsh.ico')
const CONFIG_FILE = join(PENDING_DIR, 'config.json')

/** 上游 Win11 版留下的证书提醒/冷却标记；Win10 fork 启动时顺手清掉。 */
const OBSOLETE_RUNTIME_FILES = ['NEED-TRUST.txt', '.trust-prompt']

function removeObsoleteRuntimeFiles() {
  for (const name of OBSOLETE_RUNTIME_FILES) {
    try {
      rmSync(join(PENDING_DIR, name), { force: true })
    } catch {
      // 清不掉也不影响经典菜单
    }
  }
}

/**
 * 把启动器和图标复制到固定位置，并写下 dsh 可执行文件的位置。
 * 菜单里写死的是这个固定位置的路径，这样插件目录被移动/删除后菜单仍然可用，
 * 也让注册表里不会出现一个指向开发目录的路径。
 * config.json 让启动器知道该唤起哪个 exe，不必猜安装目录。
 */
function ensureRuntime() {
  mkdirSync(PENDING_DIR, { recursive: true })
  for (const [source, target] of [
    [LAUNCHER_SOURCE, LAUNCHER_PATH],
    [SILENT_LAUNCHER_SOURCE, SILENT_LAUNCHER_PATH],
    [ICON_SOURCE, ICON_PATH],
  ]) {
    const bytes = readFileSync(source)
    const current = existsSync(target) ? readFileSync(target) : undefined
    if (current === undefined || !current.equals(bytes)) writeFileSync(target, bytes)
  }
  const config = `${JSON.stringify({ exe: process.execPath }, null, 2)}\n`
  if (!existsSync(CONFIG_FILE) || readFileSync(CONFIG_FILE, 'utf8') !== config) {
    writeFileSync(CONFIG_FILE, config)
  }
  removeObsoleteRuntimeFiles()
  return { launcher: SILENT_LAUNCHER_PATH, icon: ICON_PATH }
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** 判断 target 是否严格位于 folder 之内（不把 folder 自身算在内）。 */
function isInside(folder, target) {
  try {
    const rel = relative(folder, target)
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  } catch {
    return false
  }
}

function removePending() {
  try {
    rmSync(PENDING_FILE, { force: true })
  } catch {
    // 下次扫描会再试
  }
}

function readPending() {
  if (!existsSync(PENDING_FILE)) return undefined
  try {
    const payload = JSON.parse(readFileSync(PENDING_FILE, 'utf8'))
    if (typeof payload?.folder !== 'string' || typeof payload?.at !== 'number') {
      removePending()
      return undefined
    }
    // 新格式是 files 数组；兼容旧的单个 file 字段。
    if (payload.files !== undefined) {
      if (!Array.isArray(payload.files) || !payload.files.every((item) => typeof item === 'string')) {
        removePending()
        return undefined
      }
    } else if (payload.file !== undefined && typeof payload.file !== 'string') {
      removePending()
      return undefined
    }
    return payload
  } catch {
    // 可能正好写了一半，留着下次再读
    return undefined
  }
}

/**
 * 把 pending 里的 file / files 统一解析成已存在且在工作区内的路径列表。
 * 同时单独列出其中的文件夹，供页面把引用写成 `@文件夹/`（DSH 里文件夹引用需要结尾斜杠才有高亮）。
 */
function pendingFiles(payload) {
  const raw = Array.isArray(payload.files)
    ? payload.files
    : typeof payload.file === 'string'
      ? [payload.file]
      : []
  const files = []
  const folders = []
  for (const item of raw) {
    if (!isFile(item) && !isDirectory(item)) continue
    if (!isInside(payload.folder, item)) continue
    // 多选里文件夹也作为引用项保留
    if (isDirectory(item)) folders.push(item)
    files.push(item)
  }
  return { files, folders }
}

export function apply(ctx) {
  /** 待页面取走的请求；同一时刻只保留最新的一条。 */
  let queue = []

  const menus = createMenuLifecycle({
    install: async () => {
      const { launcher, icon } = ensureRuntime()
      await installLegacy(launcher, icon)
      ctx.logger?.info?.(`${LOG_PREFIX} 经典右键菜单已写入=${await isLegacyInstalled()} (${launcher})`)
    },
    remove: removeLegacy,
    refresh: refreshExplorer,
    onError: (error) => ctx.logger?.warn?.(`${LOG_PREFIX} 更新菜单失败: ${error}`),
  })

  // 1. 启用时安装经典菜单；停用时移除。所有菜单操作都串行执行，避免停用后又被迟到的安装写回。
  ctx.effect(() => {
    void menus.start()
    return () => { void menus.dispose() }
  })

  // 2. 扫描启动器留下的待办文件，转成内存里的请求
  ctx.effect(() => {
    let lastKey
    let lastAt = 0

    const tick = () => {
      const payload = readPending()
      if (payload === undefined) return
      removePending()

      if (Date.now() - payload.at > REQUEST_TTL_MS) return
      if (!isDirectory(payload.folder)) return
      // 文件/文件夹右键：只保留仍然存在且位于工作区内的选中项
      const { files, folders } = pendingFiles(payload)
      const key = `${payload.folder}\u0000${files.join('\u0001')}`
      // 1.5 秒内对同一目标的重复请求只算一次
      if (key === lastKey && Date.now() - lastAt < DUPLICATE_WINDOW_MS) return

      lastKey = key
      lastAt = Date.now()
      // 只保留最新一条；页面每秒来取一次
      const request = { folder: payload.folder, token: payload.token ?? '', at: payload.at }
      if (files.length > 0) request.files = files
      if (folders.length > 0) request.folders = folders
      queue = [request]
      ctx.logger?.info?.(`${LOG_PREFIX} 收到请求: ${files.length > 0 ? files.join(', ') : payload.folder}`)
    }

    const timer = setInterval(tick, SCAN_MS)
    return () => clearInterval(timer)
  })

  // 2b. 页面把处理结果回报到这里，写进 trace.log 便于排查
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() =>
      webCtx.webServer.register({
        kind: 'exact',
        path: ACK_PATH,
        resource: async (request) => {
          if (request?.headers?.get?.(REQUEST_HEADER) !== '1') {
            return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 })
          }
          const url = new URL(request.url, 'http://localhost')
          trace(`ack stage=${url.searchParams.get('stage') ?? ''} detail=${url.searchParams.get('detail') ?? ''}`)
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
          })
        },
      }),
    )
  })

  // 3. 页面轮询这个接口领取请求
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() =>
      webCtx.webServer.register({
        kind: 'exact',
        path: REQUEST_PATH,
        resource: async (request) => {
          // 只认页面自己发的请求：跨站页面带不上这个头（会先触发预检）
          if (request?.headers?.get?.(REQUEST_HEADER) !== '1') {
            return new Response(JSON.stringify({ error: 'forbidden' }), {
              status: 403,
              headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
            })
          }
          const now = Date.now()
          const taken = queue.filter((item) => now - item.at <= REQUEST_TTL_MS)
          queue = []
          if (taken.length > 0) trace(`poll served=${taken.map((item) => item.file ?? item.folder).join(',')}`)
          const reply = { status: taken.length === 0 ? 'idle' : 'open', requests: taken }
          return new Response(JSON.stringify(reply), {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
          })
        },
      }),
    )
  })
}
