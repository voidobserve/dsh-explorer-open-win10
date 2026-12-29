import { execFile } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** 右键菜单显示文本，用户要求严格保持这个措辞。 */
export const MENU_TEXT = '通过 dsh 打开'

/**
 * Win10 经典右键菜单的挂载点：
 * Directory\Background —— 在文件夹空白处右键（%V 是当前文件夹）；
 * Directory            —— 在文件夹图标上右键（%V 是被点中的文件夹）；
 * *                    —— 在任意文件上右键（%V 是该文件的完整路径，由启动器取所在目录）。
 * Win10 只有这一套菜单；本 fork 不再安装或维护 Win11 的 MSIX 原生扩展。
 */
/** 自测时可用环境变量指到一次性的假位置，避免动到真实菜单；默认就是真实的用户级 Classes。 */
const REG_BASE = process.env.DSH_EXPLORER_OPEN_REG_BASE || 'HKCU\\Software\\Classes'

/**
 * 三个经典菜单挂载点：
 * Directory\Background 只有单个目标（当前文件夹），用 %V；
 * Directory 和 * 支持选中多个文件夹/文件，必须用 MultiSelectModel=Player + %* 才会
 * 一次性把所有选中项传给同一个进程，否则系统会按 Document 模型每个文件各启一次。
 */
const LEGACY_VARIANTS = [
  { subkey: 'Directory\\Background', multiple: false },
  { subkey: 'Directory', multiple: true },
  { subkey: '*', multiple: true },
]

/** 由挂载点拼出完整的 verb 键路径。 */
function legacyKey(subkey) {
  return `${REG_BASE}\\${subkey}\\shell\\OpenWithDsh`
}

const LEGACY_SHELL_KEYS = LEGACY_VARIANTS.map((variant) => legacyKey(variant.subkey))

/** 旧式菜单里显示的图标。默认用插件自带的那份（安装时复制到固定位置）。 */
const FALLBACK_ICON_PATH = ''

const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

async function reg(args) {
  const { stdout } = await run('reg.exe', args, { windowsHide: true })
  return stdout
}

async function keyExists(key) {
  try {
    await reg(['query', key])
    return true
  } catch {
    return false
  }
}

/**
 * 文件夹空白处右键：只有一个目标（当前文件夹）。
 * 追加 \\. 避免盘符根目录的结尾反斜杠转义闭引号；GUI 启动器会移除该后缀。
 */
export function menuCommand(launcherPath) {
  return `"${launcherPath}" "%V\\."`
}

/**
 * 文件/文件夹图标上右键：%* 会把所有选中项作为独立参数传入，配合 MultiSelectModel=Player
 * 只启动一个进程。启动器会对每个参数安全加引号。
 */
export function multiMenuCommand(launcherPath) {
  // `%*` 在多选时给全部选中项，但在部分 Windows 10 的 Explorer 场景下单选不会展开；
  // `%1` 始终指向被点中的那一项。两个都传，由 launch.ps1 去重后再处理。
  return `"${launcherPath}" "%1" %*`
}

/**
 * 写入旧式右键菜单项。
 * %V 在 Background 键下是当前文件夹路径；Directory / * 键用 %* 接收全部选中项。
 * iconPath 为空时只写文字，不写图标。
 */
export async function installLegacy(launcherPath, iconPath = FALLBACK_ICON_PATH) {
  for (const variant of LEGACY_VARIANTS) {
    const key = legacyKey(variant.subkey)
    const command = variant.multiple ? multiMenuCommand(launcherPath) : menuCommand(launcherPath)
    await reg(['add', key, '/ve', '/d', MENU_TEXT, '/f'])
    // 多选挂载点显式声明 Player，确保系统一次性传入所有选中项。
    if (variant.multiple) await reg(['add', key, '/v', 'MultiSelectModel', '/d', 'Player', '/f'])
    if (iconPath) await reg(['add', key, '/v', 'Icon', '/d', iconPath, '/f'])
    await reg(['add', `${key}\\command`, '/ve', '/d', command, '/f'])
  }
}

/** 精确删除本插件写入的注册表键，不影响其他软件。 */
export async function removeLegacy() {
  for (const key of LEGACY_SHELL_KEYS) {
    try {
      await reg(['delete', key, '/f'])
    } catch {
      // 键本来就不存在，视为已清理干净
    }
  }
}

/** 用于确认启用/关闭是否真的生效。 */
export async function isLegacyInstalled() {
  const results = await Promise.all(LEGACY_SHELL_KEYS.map(keyExists))
  return results.every(Boolean)
}

/** 更新资源管理器，让右键菜单的改动立刻可见（失败不影响功能，只是可能要等一会）。 */
export async function refreshExplorer() {
  const script = [
    'Add-Type -Namespace GoW -Name Native -MemberDefinition \'[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, IntPtr i1, IntPtr i2);\';',
    '[GoW.Native]::SHChangeNotify(0x8000000, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)',
  ].join(' ')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-explorer-open-'))
  const file = join(dir, 'refresh.ps1')
  try {
    await writeFile(file, script, 'utf8')
    await run(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', file], {
      windowsHide: true,
      timeout: 10_000,
    })
  } catch {
    // 忽略：菜单项本身已经写好，资源管理器迟早会刷新
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
