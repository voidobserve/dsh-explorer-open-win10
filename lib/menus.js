// Win10 经典右键菜单的生命周期协调。
// 安装（写注册表）是异步的，插件可能在安装中途被停用；这里串行化启动与停用操作，
// 保证停用后不会再被一次迟到的安装把菜单写回来。
export function createMenuLifecycle({ install, remove, refresh, onError }) {
  let active = true
  let pending = Promise.resolve()

  function enqueue(operation) {
    pending = pending.then(operation).catch(onError)
    return pending
  }

  return {
    /** 插件启用：安装经典菜单，然后通知 Shell 刷新。 */
    start() {
      return enqueue(async () => {
        if (!active) return
        await install()
        if (!active) {
          await remove()
          await refresh()
          return
        }
        await refresh()
      })
    },
    /** 插件停用：移除经典菜单；若此时安装仍在进行，会在安装结束后再清理一次。 */
    dispose() {
      active = false
      return enqueue(async () => {
        await remove()
        await refresh()
      })
    },
  }
}
