// 客户端逻辑自测：用假的 dsh 服务 + 假的 fetch，验证调用顺序与参数。
// 覆盖：新建会话与 @引用、续接最近非空会话、草稿追加、失败回退，以及加载器/HMR 注册规则。
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const PACKAGE_ID = 'dsh-explorer-open-win10'

let failures = 0
const ok = (cond, label) => {
  if (!cond) failures++
  console.log(cond ? `PASS ${label}` : `FAIL ${label}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const EMPTY_SESSIONS = { phase: 'ready', byId: {} }
const EMPTY_WORKSPACES = { items: [{ workspaceId: 'ws-1', sessionIds: [] }], archivedSessionIds: [] }

async function run(label, {
  payload,
  failStart = false,
  sessionsSnapshot = EMPTY_SESSIONS,
  workspacesSnapshot = EMPTY_WORKSPACES,
  refreshTo,
  failRefresh = false,
  openThrows = false,
  failLookup = false,
  conversationMissing = false,
  bindingOpenState = 'open',
  bindingWorkingDirectory = 'E:\\demo',
} = {}) {
  const calls = []
  const cleanups = []
  let currentSessions = sessionsSnapshot
  const binding = {
    fake: 'binding',
    session: {
      getSnapshot: () => ({ openState: bindingOpenState }),
      workingDirectory: () => bindingWorkingDirectory,
    },
  }

  const ctx = {
    workspaces: {
      async create(input) {
        calls.push(['workspaces.create', input])
        return { workspaceId: 'ws-1', path: input.path, title: 't' }
      },
      list: {
        getSnapshot() {
          if (failLookup) throw new Error('workspace list failed')
          return workspacesSnapshot
        },
      },
    },
    sessions: {
      list: { getSnapshot: () => currentSessions },
      async refresh() {
        calls.push(['sessions.refresh'])
        if (failRefresh) throw new Error('refresh failed')
        if (refreshTo !== undefined) currentSessions = refreshTo
      },
      binding(id) {
        calls.push(['sessions.binding', id])
        return binding
      },
    },
    uiWorkspace: {
      openSession(id) {
        calls.push(['uiWorkspace.openSession', id])
        if (openThrows) throw new Error('openSession failed')
      },
      startSession(workspaceId, options) {
        calls.push(['uiWorkspace.startSession', workspaceId, options])
        if (failStart) throw new Error('startSession failed')
      },
      async openWorkspace(id) {
        calls.push(['uiWorkspace.openWorkspace', id])
      },
    },
    get(name) {
      if (name !== 'conversation' || conversationMissing) return undefined
      return {
        input: {
          requestDraftInitialization(bindingArg, options) {
            calls.push(['conversation.requestDraftInitialization', bindingArg, options])
            return 'applied'
          },
        },
      }
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
  }

  let mod
  globalThis.window = {
    __ModuleLoader__: {
      load({ id, factory }) {
        mod = factory(() => {})
        mod.id = id
      },
    },
  }
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push(['fetch', url, init?.headers])
    return { ok: true, json: async () => payload ?? { status: 'idle', requests: [] } }
  }
  try {
    await import(`data:text/javascript,${encodeURIComponent(source)}#${Math.random()}`)
    mod.apply(ctx)
    // apply 会立即执行一次 tick；测试中的服务和接口都是即时的，等它走完即可。
    await sleep(80)
  } finally {
    for (const cleanup of cleanups.reverse()) {
      try { cleanup() } catch { /* 测试清理失败不影响断言 */ }
    }
    globalThis.fetch = origFetch
  }
  return { calls, mod }
}

const findCall = (calls, name) => calls.find((call) => call[0] === name)
const findStart = (calls) => findCall(calls, 'uiWorkspace.startSession')

console.log('--- 正常路径（没有旧会话，新建）---')
const a = await run('ok', { payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] } })
console.log(a.calls.map((c) => JSON.stringify(c)).join('\n'))
ok(a.mod.id === PACKAGE_ID, '注册 id 与包名一致')
ok(a.mod.inject.includes('sessions') && a.mod.inject.includes('workspaces'), 'inject 包含续接所需的 sessions/workspaces')
ok(a.calls.some((c) => c[0] === 'workspaces.create' && c[1].path === 'E:\\demo'), '调用 workspaces.create({path})')
ok(findStart(a.calls)?.[1] === 'ws-1', '没有可续接会话时调用 uiWorkspace.startSession(workspaceId)')
ok(a.calls.some((c) => c[0] === 'fetch' && c[2] && c[2]['x-dsh-explorer-open'] === '1'), '轮询带上自定义请求头')

console.log('--- 空闲时不该有动作 ---')
const b = await run('idle', { payload: { status: 'idle', requests: [] } })
ok(b.calls.filter((c) => c[0] !== 'fetch').length === 0, '空闲时只轮询不动作')

console.log('--- startSession 同步抛错 → 退回 openWorkspace ---')
const c = await run('fail-start', {
  payload: { status: 'open', requests: [{ folder: 'E:\\demo2', token: 't', at: 1 }] },
  failStart: true,
})
ok(c.calls.some((x) => x[0] === 'uiWorkspace.openWorkspace' && x[1] === 'ws-1'), 'startSession 失败时打开工作区')

console.log('--- 文件右键 → 草稿里预置 @ 引用 ---')
const e = await run('file', {
  payload: { status: 'open', requests: [{ folder: 'E:\\demo4', token: 't', at: 1, file: 'E:\\demo4\\sub\\a b.txt' }] },
})
const fileStart = findStart(e.calls)
ok(fileStart !== undefined && fileStart[1] === 'ws-1', `startSession 绑定到工作区 (${fileStart?.[1]})`)
ok(fileStart?.[2]?.prompt === '@"sub\\a b.txt" ', `含空格的相对路径用引号形式 (${JSON.stringify(fileStart?.[2]?.prompt)})`)
ok(fileStart?.[2]?.whenDraftExists === 'append', '新会话使用 whenDraftExists=append（不覆盖旧草稿）')

console.log('--- 文件在工作区之外 → 不写引用 ---')
const f = await run('outside', {
  payload: { status: 'open', requests: [{ folder: 'E:\\demo5', token: 't', at: 1, file: 'D:\\other\\x.txt' }] },
})
const outsideStart = findStart(f.calls)
ok(outsideStart !== undefined && outsideStart[2]?.prompt === undefined, '工作区外的文件不写引用')
ok(f.calls.some((x) => x[0] === 'uiWorkspace.startSession'), '工作区外的文件仍然打开会话')

console.log('--- 多选文件 → 草稿里预置多个 @ 引用 ---')
const g = await run('multi', {
  payload: {
    status: 'open',
    requests: [
      { folder: 'E:\\demo6', token: 't', at: 1, files: ['E:\\demo6\\a.txt', 'E:\\demo6\\sub\\b c.txt', 'E:\\demo6\\sub'], folders: ['E:\\demo6\\sub'] },
    ],
  },
})
const multi = findStart(g.calls)
ok(multi !== undefined, '多选时调用 startSession')
ok(multi?.[1] === 'ws-1', `多选绑定到工作区 (${multi?.[1]})`)
ok(
  multi?.[2]?.prompt === '@a.txt @"sub\\b c.txt" @sub/ ',
  `多选引用（文件夹带结尾斜杠）拼接 (${JSON.stringify(multi?.[2]?.prompt)})`,
)

console.log('--- 含空格的文件夹引用 ---')
const g2 = await run('folder-space', {
  payload: {
    status: 'open',
    requests: [
      { folder: 'E:\\demo6', token: 't', at: 1, files: ['E:\\demo6\\sub folder'], folders: ['E:\\demo6\\sub folder'] },
    ],
  },
})
const spaceFolder = findStart(g2.calls)
ok(spaceFolder?.[2]?.prompt === '@"sub folder/" ', `含空格文件夹引用 (${JSON.stringify(spaceFolder?.[2]?.prompt)})`)

console.log('--- 多选里混入工作区外的项 → 只引用工作区内的 ---')
const h = await run('multi-outside', {
  payload: {
    status: 'open',
    requests: [{ folder: 'E:\\demo7', token: 't', at: 1, files: ['E:\\demo7\\a.txt', 'D:\\other\\x.txt'] }],
  },
})
const mixed = findStart(h.calls)
ok(mixed?.[2]?.prompt === '@a.txt ', `工作区外的项被跳过 (${JSON.stringify(mixed?.[2]?.prompt)})`)

console.log('--- 全部选中项都在工作区外 → 不写引用但仍开会话 ---')
const i = await run('all-outside', {
  payload: { status: 'open', requests: [{ folder: 'E:\\demo8', token: 't', at: 1, files: ['D:\\x.txt', 'D:\\y.txt'] }] },
})
const allOutside = findStart(i.calls)
ok(allOutside !== undefined && allOutside[2]?.prompt === undefined, '全在工作区外时不写引用')
ok(i.calls.some((x) => x[0] === 'uiWorkspace.startSession'), '全在工作区外时仍然打开会话')

console.log('--- 续接最近的非空会话 ---')
{
  const sessionsSnapshot = {
    phase: 'ready',
    byId: {
      's-old': { updatedAt: 100, blank: false, origin: 'user', cwd: 'E:\\demo' },
      's-new': { updatedAt: 300, blank: false, origin: 'user', cwd: 'E:\\demo' },
      's-blank': { updatedAt: 400, blank: true, origin: 'user', cwd: 'E:\\demo' },
      's-archived': { updatedAt: 500, blank: false, origin: 'user', cwd: 'E:\\demo' },
      's-subagent': { updatedAt: 600, blank: false, origin: 'subagent', cwd: 'E:\\demo' },
      's-side': { updatedAt: 700, blank: false, origin: 'side', cwd: 'E:\\demo' },
    },
  }
  const workspacesSnapshot = {
    items: [{ workspaceId: 'ws-1', sessionIds: ['s-old', 's-new', 's-blank', 's-archived', 's-subagent', 's-side'] }],
    archivedSessionIds: ['s-archived'],
  }
  const j = await run('resume', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] },
    sessionsSnapshot,
    workspacesSnapshot,
  })
  ok(j.calls.some((x) => x[0] === 'uiWorkspace.openSession' && x[1] === 's-new'), '打开最近的非空会话（跳过空白/归档/子代理/side）')
  ok(findStart(j.calls) === undefined, '续接成功时不再新建会话')
  ok(!j.calls.some((x) => x[0] === 'sessions.refresh'), '快照已就绪时不刷新 sessions')
}

console.log('--- 续接会话 + 文件引用 → 追加草稿 ---')
{
  const sessionsSnapshot = {
    phase: 'ready',
    byId: {
      's-new': {
        updatedAt: 300,
        blank: false,
        origin: 'user',
        cwd: 'E:\\demo',
        projectionValues: { workingDirectory: 'E:\\demo\\sub' },
      },
    },
  }
  const workspacesSnapshot = {
    items: [{ workspaceId: 'ws-1', sessionIds: ['s-new'] }],
    archivedSessionIds: [],
  }
  const k = await run('resume-file', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1, files: ['E:\\demo\\sub\\a.txt'] }] },
    sessionsSnapshot,
    workspacesSnapshot,
    bindingWorkingDirectory: 'E:\\demo\\sub',
  })
  ok(k.calls.some((x) => x[0] === 'uiWorkspace.openSession' && x[1] === 's-new'), '带引用时也续接最近会话')
  const draft = findCall(k.calls, 'conversation.requestDraftInitialization')
  ok(draft !== undefined && draft[2]?.prompt === '@a.txt ' && draft[2]?.whenDraftExists === 'append', '引用按当前工作目录计算并追加到续接会话草稿')
  ok(findStart(k.calls) === undefined, '带引用续接时不新建会话')
}

console.log('--- 会话快照未就绪 → 刷新一次再续接 ---')
{
  const ready = {
    phase: 'ready',
    byId: { 's-new': { updatedAt: 300, blank: false, origin: 'user', cwd: 'E:\\demo' } },
  }
  const l = await run('resume-refresh', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] },
    sessionsSnapshot: { phase: 'loading', byId: {} },
    refreshTo: ready,
    workspacesSnapshot: { items: [{ workspaceId: 'ws-1', sessionIds: ['s-new'] }], archivedSessionIds: [] },
  })
  const refreshIndex = l.calls.findIndex((x) => x[0] === 'sessions.refresh')
  const openIndex = l.calls.findIndex((x) => x[0] === 'uiWorkspace.openSession')
  ok(refreshIndex >= 0 && openIndex > refreshIndex, '快照未就绪时先 sessions.refresh 再 openSession')
}

console.log('--- 续接失败 → 退回新建会话 ---')
{
  const sessionsSnapshot = {
    phase: 'ready',
    byId: { 's-new': { updatedAt: 300, blank: false, origin: 'user', cwd: 'E:\\demo' } },
  }
  const workspacesSnapshot = { items: [{ workspaceId: 'ws-1', sessionIds: ['s-new'] }], archivedSessionIds: [] }
  const m = await run('open-throws', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] },
    sessionsSnapshot,
    workspacesSnapshot,
    openThrows: true,
  })
  ok(m.calls.some((x) => x[0] === 'uiWorkspace.openSession') && findStart(m.calls)?.[1] === 'ws-1', 'openSession 抛错时改为新建会话')
}

console.log('--- 续接异步打开失败（openState=error）→ 退回新建会话 ---')
{
  const sessionsSnapshot = {
    phase: 'ready',
    byId: { 's-new': { updatedAt: 300, blank: false, origin: 'user', cwd: 'E:\\demo' } },
  }
  const workspacesSnapshot = { items: [{ workspaceId: 'ws-1', sessionIds: ['s-new'] }], archivedSessionIds: [] }
  const asyncFailed = await run('open-state-error', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] },
    sessionsSnapshot,
    workspacesSnapshot,
    bindingOpenState: 'error',
  })
  ok(
    asyncFailed.calls.some((x) => x[0] === 'uiWorkspace.openSession')
      && findStart(asyncFailed.calls)?.[1] === 'ws-1',
    '会话异步打开失败时回退到新建会话',
  )
}

console.log('--- 快照读取失败 → 退回新建会话 ---')
{
  const n = await run('lookup-fails', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] },
    failLookup: true,
  })
  ok(findStart(n.calls)?.[1] === 'ws-1', '工作区列表读取失败时退回新建会话')
}

console.log('--- 只有空白会话 → 新建会话 ---')
{
  const sessionsSnapshot = {
    phase: 'ready',
    byId: { 's-blank': { updatedAt: 400, blank: true, origin: 'user', cwd: 'E:\\demo' } },
  }
  const o = await run('blank-only', {
    payload: { status: 'open', requests: [{ folder: 'E:\\demo', token: 't', at: 1 }] },
    sessionsSnapshot,
    workspacesSnapshot: { items: [{ workspaceId: 'ws-1', sessionIds: ['s-blank'] }], archivedSessionIds: [] },
  })
  ok(findStart(o.calls)?.[1] === 'ws-1', '只有空白会话时不续接，走新建/复用空白流程')
}

console.log('--- 窗口重新聚焦 → 立即轮询 ---')
{
  let focusHandler = null
  let mod
  const calls = []
  const cleanups = []
  const payloads = [
    { status: 'idle', requests: [] },
    { status: 'open', requests: [{ folder: 'E:\\wake', token: 't', at: 1 }] },
  ]
  let fetchCount = 0
  const ctx = {
    workspaces: {
      async create(input) { return { workspaceId: 'ws-wake', path: input.path, title: 'w' } },
      list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-wake', sessionIds: [] }], archivedSessionIds: [] }) },
    },
    sessions: { list: { getSnapshot: () => ({ phase: 'ready', byId: {} }) } },
    uiWorkspace: {
      openSession() {},
      startSession() { calls.push('startSession') },
      async openWorkspace() {},
    },
    get() { return undefined },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
  }
  const origFetch = globalThis.fetch
  const origDocument = globalThis.document
  globalThis.window = {
    __ModuleLoader__: {
      load({ factory }) { mod = factory(() => {}) },
    },
    addEventListener(type, handler) { if (type === 'focus') focusHandler = handler },
    removeEventListener() {},
  }
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.fetch = async () => {
    const payload = payloads[Math.min(fetchCount, payloads.length - 1)]
    fetchCount += 1
    return { ok: true, json: async () => payload }
  }
  try {
    await import(`data:text/javascript,${encodeURIComponent(source)}#wake-${Math.random()}`)
    mod.apply(ctx)
    await sleep(80)
    const before = calls.filter((name) => name === 'startSession').length
    if (typeof focusHandler !== 'function') throw new Error('focus listener was not registered')
    focusHandler()
    await sleep(80)
    const after = calls.filter((name) => name === 'startSession').length
    ok(before === 0 && after === 1, '窗口聚焦时立即领取并处理请求')
  } finally {
    for (const cleanup of cleanups.reverse()) {
      try { cleanup() } catch { /* ignore */ }
    }
    globalThis.fetch = origFetch
    globalThis.document = origDocument
  }
}

console.log('--- 启动阶段重复注入（queue 模式）---')
{
  // 页面刚启动时 __ModuleLoader__ 处于 queue 模式：chunk 被注入两次只能入队一次，
  // 否则 boot 时 client-modules 会抛 duplicate factory registration，整个 web 起不来。
  const pendingQueue = []
  globalThis.window = {
    __ModuleLoader__: {
      mode: 'queue',
      pendingQueue,
      load(registration) {
        pendingQueue.push(registration)
      },
    },
  }
  await import(`data:text/javascript,${encodeURIComponent(source)}#queue-a-${Math.random()}`)
  await import(`data:text/javascript,${encodeURIComponent(source)}#queue-b-${Math.random()}`)
  ok(pendingQueue.length === 1, `重复注入只入队一次 (入队 ${pendingQueue.length} 条)`)
  ok(pendingQueue[0]?.id === PACKAGE_ID, '入队 id 与包名一致')
}

console.log('--- 热重载后重新执行（live 模式）---')
{
  // 回归用例：HMR 会先删掉旧工厂再把 chunk 重新执行一遍。这次执行必须真的重新注册，
  // 否则 client-modules 报 "loaded without registering"，页面插件加载失败。
  const factories = new Map()
  globalThis.window = {
    __ModuleLoader__: {
      mode: 'live',
      load({ id, factory }) {
        if (factories.has(id)) {
          throw new Error(`client-modules: duplicate factory registration for "${id}" (bundle executed twice without invalidate?)`)
        }
        factories.set(id, factory)
      },
    },
  }
  await import(`data:text/javascript,${encodeURIComponent(source)}#live-a-${Math.random()}`)
  ok(factories.has(PACKAGE_ID), '首次执行注册工厂')

  // 模拟 HMR invalidate：删掉旧工厂
  factories.delete(PACKAGE_ID)
  await import(`data:text/javascript,${encodeURIComponent(source)}#live-b-${Math.random()}`)
  ok(factories.has(PACKAGE_ID), '热重载后重新注册工厂，不再被页面级标记挡住')

  // 真正重复注入（工厂还在）：只能吞掉这一种错误，别的错误要照常抛出
  let threw = false
  try {
    await import(`data:text/javascript,${encodeURIComponent(source)}#live-c-${Math.random()}`)
  } catch {
    threw = true
  }
  ok(!threw, '工厂仍在时重复注入不抛错')
}

console.log('--- 其它错误必须继续抛出 ---')
{
  globalThis.window = {
    __ModuleLoader__: {
      mode: 'live',
      load() {
        throw new Error('client-modules: something else broke')
      },
    },
  }
  let message = ''
  try {
    await import(`data:text/javascript,${encodeURIComponent(source)}#err-${Math.random()}`)
  } catch (error) {
    message = error?.cause?.message ?? error?.message ?? ''
  }
  ok(message.includes('something else broke'), `非重复注册的错误照常抛出 (${message})`)
}

console.log('DONE')
process.exit(failures ? 1 : 0)
