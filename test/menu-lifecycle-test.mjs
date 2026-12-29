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

console.log('DONE')
