// Win10 经典右键菜单的生命周期协调。
// 安装（写注册表）是异步的，插件可能在安装中途被停用，也可能在 HMR/重载时出现两个实例重叠：
// 旧实例的停用清理不能删掉新实例刚写好的菜单。因此把操作链和当前所有者放到模块级，
// 所有实例共用一条队列；只有当前所有者才能清理菜单。
let queue = Promise.resolve()
let nextOwner = 0
let currentOwner = 0

export function createMenuLifecycle({ install, remove, refresh, onError }) {
  const owner = ++nextOwner
  let active = true

  function enqueue(operation) {
    queue = queue.then(operation).catch(onError)
    return queue
  }

  return {
    /** 插件启用：安装经典菜单，然后通知 Shell 刷新。 */
    start() {
      return enqueue(async () => {
        if (!active) return
        currentOwner = owner
        await install()
        // 安装期间可能被停用，或已被更新的实例接管。
        if (!active || currentOwner !== owner) {
          if (currentOwner === owner) {
            currentOwner = 0
            await remove()
            await refresh()
          }
          return
        }
        await refresh()
      })
    },
    /** 插件停用：只有仍是当前所有者时才移除经典菜单；否则避免误删新实例的菜单。 */
    dispose() {
      active = false
      return enqueue(async () => {
        if (currentOwner !== owner) return
        currentOwner = 0
        await remove()
        await refresh()
      })
    },
  }
}
