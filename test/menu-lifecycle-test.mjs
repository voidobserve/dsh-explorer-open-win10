import assert from 'node:assert/strict'
import { createMenuLifecycle } from '../lib/menus.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const ok = (condition, label) => {
  assert.ok(condition, label)
  console.log(`PASS ${label}`)
}

// 正常启用与停用
{
  const calls = []
  const menus = createMenuLifecycle({
    install: async () => calls.push('install'),
    remove: async () => calls.push('remove'),
    refresh: async () => calls.push('refresh'),
    onError: (error) => { throw error },
  })
  await menus.start()
  ok(calls.join(',') === 'install,refresh', '启动时安装经典菜单并刷新 Shell')
  await menus.dispose()
  ok(calls.slice(-2).join(',') === 'remove,refresh', '停用时移除经典菜单并刷新 Shell')
}

// 停用与未完成安装竞态：安装返回后再次清理，不能复活菜单
{
  const calls = []
  let completeInstall
  const menus = createMenuLifecycle({
    install: async () => {
      calls.push('install-start')
      await new Promise((resolve) => { completeInstall = resolve })
      calls.push('install-done')
    },
    remove: async () => calls.push('remove'),
    refresh: async () => calls.push('refresh'),
    onError: (error) => { throw error },
  })
  const starting = menus.start()
  while (!completeInstall) await sleep(0)
  const disposing = menus.dispose()
  completeInstall()
  await Promise.all([starting, disposing])
  ok(calls.indexOf('remove') > calls.indexOf('install-done'), '安装过程中停用会在安装结束后再次清理菜单')
  ok(calls.at(-1) === 'refresh', '清理后刷新 Shell')
}

// 安装失败不应阻断后续停用清理
{
  const errors = []
  const calls = []
  const menus = createMenuLifecycle({
    install: async () => {
      calls.push('install')
      throw new Error('boom')
    },
    remove: async () => calls.push('remove'),
    refresh: async () => calls.push('refresh'),
    onError: (error) => errors.push(error.message),
  })
  await menus.start()
  await menus.dispose()
  ok(errors.length === 1 && errors[0] === 'boom', '安装错误交给 onError，不向调用方抛出')
  ok(calls.join(',') === 'install,remove,refresh', '安装失败后停用仍会清理菜单')
}

// 跨实例（HMR/重载）：旧实例的迟到清理不能删掉新实例刚安装的菜单
{
  const calls = []
  let finishA
  const a = createMenuLifecycle({
    install: async () => {
      calls.push('A-install-start')
      await new Promise((resolve) => { finishA = resolve })
      calls.push('A-install-done')
    },
    remove: async () => calls.push('A-remove'),
    refresh: async () => calls.push('A-refresh'),
    onError: (error) => { throw error },
  })
  const b = createMenuLifecycle({
    install: async () => calls.push('B-install'),
    remove: async () => calls.push('B-remove'),
    refresh: async () => calls.push('B-refresh'),
    onError: (error) => { throw error },
  })
  const startingA = a.start()
  while (!finishA) await sleep(0)
  const disposingA = a.dispose()
  const startingB = b.start()
  finishA()
  await Promise.all([startingA, disposingA, startingB])
  ok(calls.at(-1) === 'B-refresh', '新实例安装完成后才做最终刷新')
  ok(calls.indexOf('B-install') > calls.indexOf('A-install-done'), '旧实例安装收尾后新实例才安装')
  ok(calls.filter((name) => name === 'B-remove').length === 0, '旧实例的停用不会移除新实例的菜单')
  const afterB = calls.slice()
  await b.dispose()
  ok(afterB.at(-1) === 'B-refresh' && calls.at(-1) === 'B-refresh' && calls.includes('B-remove'), '新实例正常停用时移除自己的菜单')
}

console.log('DONE')
