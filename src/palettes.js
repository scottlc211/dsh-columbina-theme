/**
 * 调色板系统。
 *
 * 一套调色板 = columbina 那 5 个「配色旋钮」的浅色/深色取值对，外加壁纸。
 * 之所以做成这个样子：columbina 原版的配色本来就是由这几个旋钮*计算*出来的
 * （输入框固定 0.8 透明度、侧栏不透明、标签色由 fontColor 派生出 0.82/0.6），
 * 换一套旋钮的值，比另造一套 token 覆盖更忠实于原作的观感。
 *
 * 扩展入口有四层，全部落到同一个 `normalizePalette()` 上：
 *   1. 内置      —— 本文件 BUILTIN 数组
 *   2. 投放 JSON —— <pkg>/palettes/*.json、$DSH_HOME/storages/<pkg>/themes/*.json
 *   3. 自定义    —— 设置界面里改出来的 custom（存 config.json）
 *   4. 编程接口  —— registry.register()，给别的插件用
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/** 「不覆盖」：交回 columbina 的原生默认配色。 */
export const FOLLOW_ID = 'follow'

/** 设置界面里现场调出来的那份，id 固定。 */
export const CUSTOM_ID = 'custom'

/** columbina 原版的浅/深默认旋钮，逐值照抄 src/index.js:168-183。 */
export const SCHEME_DEFAULTS = Object.freeze({
  light: Object.freeze({
    wallpaper: 'columbina-1',
    maskColor: '',
    inputColor: '#c8d1fe',
    sidebarColor: '#e5eaff',
    fontColor: '#78007a',
  }),
  dark: Object.freeze({
    wallpaper: 'columbina-2',
    maskColor: '',
    inputColor: '#140010',
    sidebarColor: '#140010',
    fontColor: '#acabf2',
  }),
})

/** 座位/蒙版的私有底色，照抄 src/index.js:513-525。 */
export const SEAT_RGB = Object.freeze({
  light: Object.freeze({ input: '255, 255, 255', sidebar: '249, 250, 251' }),
  dark: Object.freeze({ input: '44, 44, 46', sidebar: '27, 27, 28' }),
})

/** 蒙版默认 RGB：浅色纯白、深色 #151517。 */
export const MASK_RGB = Object.freeze({
  light: '255, 255, 255',
  dark: '21, 21, 23',
})

/** columbina 的默认标签色（未被 fontColor 覆盖时使用）。 */
export const BASE_LABELS = Object.freeze({
  light: Object.freeze({ primary: '#16233c', secondary: '#46536b', tertiary: '#6b7a92' }),
  dark: Object.freeze({ primary: '#eaf1fc', secondary: '#b7c5da', tertiary: '#8d9cb5' }),
})

const HEX_RE = /^#[0-9a-fA-F]{6}$/
const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/

/** 内置调色板。追加一套 = 往这里加一个对象，不需要改别处。 */
const BUILTIN = [
  {
    id: 'columbina-dawn',
    name: { zh: '哥伦比娅 · 晨歌', en: 'Columbina · Dawn' },
    swatch: '#78007a',
    light: { wallpaper: 'columbina-1', inputColor: '#c8d1fe', sidebarColor: '#e5eaff', fontColor: '#78007a', maskColor: '' },
    dark: { wallpaper: 'columbina-2', inputColor: '#140010', sidebarColor: '#140010', fontColor: '#acabf2', maskColor: '' },
  },
  {
    id: 'columbina-frost',
    name: { zh: '哥伦比娅 · 霜羽', en: 'Columbina · Frost' },
    swatch: '#0d6f92',
    light: { wallpaper: '', inputColor: '#cfeaf5', sidebarColor: '#e2f1fa', fontColor: '#00506e', maskColor: '' },
    dark: { wallpaper: '', inputColor: '#001820', sidebarColor: '#002230', fontColor: '#9fd8ee', maskColor: '' },
  },
  {
    id: 'columbina-nocturne',
    name: { zh: '哥伦比娅 · 夜想', en: 'Columbina · Nocturne' },
    swatch: '#6a4a92',
    light: { wallpaper: '', inputColor: '#e0d4f2', sidebarColor: '#ece2f7', fontColor: '#4a2a63', maskColor: '' },
    dark: { wallpaper: '', inputColor: '#170f22', sidebarColor: '#1d142c', fontColor: '#c9b3ea', maskColor: '' },
  },
  {
    id: 'columbina-abyss',
    name: { zh: '哥伦比娅 · 深溟', en: 'Columbina · Abyss' },
    swatch: '#1d7d86',
    light: { wallpaper: '', inputColor: '#cdecee', sidebarColor: '#e0f4f5', fontColor: '#1d5b62', maskColor: '' },
    dark: { wallpaper: '', inputColor: '#06171a', sidebarColor: '#0a1f24', fontColor: '#7fd6dd', maskColor: '' },
  },
]

/** 合法的十六进制色；不是就返回空串，绝不把脏值拼进 CSS。 */
export function isHex(value) {
  return typeof value === 'string' && HEX_RE.test(value.trim())
}

/** `#rrggbb` → `r, g, b`。非法输入返回兜底值。 */
export function hexToRgb(hex, fallback) {
  if (!isHex(hex)) return fallback
  const raw = hex.trim().slice(1)
  const r = Number.parseInt(raw.slice(0, 2), 16)
  const g = Number.parseInt(raw.slice(2, 4), 16)
  const b = Number.parseInt(raw.slice(4, 6), 16)
  return `${String(r)}, ${String(g)}, ${String(b)}`
}

/** `#rrggbb` + alpha → `rgba(r, g, b, a)`。 */
export function hexToRgba(hex, alpha, fallback) {
  const rgb = hexToRgb(hex, fallback === undefined ? null : fallback)
  if (rgb === null) return `rgba(0, 0, 0, ${String(alpha)})`
  return `rgba(${rgb}, ${String(alpha)})`
}

/**
 * 校验并补全一份调色板定义。
 *
 * 这是四层入口的唯一收口：不管来自内置数组、JSON 文件还是设置界面，
 * 都得到同一个形状，或者一个明确的失败原因（调用方 warn 后跳过）。
 */
export function normalizePalette(raw, origin, options = {}) {
  const where = typeof origin === 'string' ? origin : 'unknown'
  if (raw === null || typeof raw !== 'object') {
    return { ok: false, reason: `${where}: 不是一个对象` }
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!ID_RE.test(id)) {
    return { ok: false, reason: `${where}: id「${String(raw.id)}」不合法（只允许小写字母、数字、连字符）` }
  }
  // 保留字只对外部来源生效：JSON 文件与设置界面不能占用 follow/custom 这两个 id。
  // 但 resolveScheme 内部正是用 'custom' 构造自定义配色的，必须放行——它原本在这里
  // 被拦下，导致「选自定义 + 改颜色」静默退化成默认值，界面上改了却毫无反应。
  const allowReserved = options.allowReserved === true
  if (!allowReserved && (id === FOLLOW_ID || id === CUSTOM_ID)) {
    return { ok: false, reason: `${where}: id「${id}」是保留字` }
  }

  const name = raw.name
  const zh = typeof name?.zh === 'string' && name.zh.trim() !== '' ? name.zh.trim() : id
  const en = typeof name?.en === 'string' && name.en.trim() !== '' ? name.en.trim() : id

  /** 一个 scheme 的旋钮；缺的项退回 columbina 原版默认。 */
  const side = (scheme) => {
    const source = raw[scheme] !== null && typeof raw[scheme] === 'object' ? raw[scheme] : {}
    const base = SCHEME_DEFAULTS[scheme]
    const pick = (key) => (isHex(source[key]) ? source[key].trim() : source[key] === '' ? '' : base[key])
    return {
      wallpaper: typeof source.wallpaper === 'string' ? source.wallpaper.trim() : base.wallpaper,
      inputColor: pick('inputColor'),
      sidebarColor: pick('sidebarColor'),
      fontColor: pick('fontColor'),
      maskColor: isHex(source.maskColor) ? source.maskColor.trim() : '',
    }
  }

  return {
    ok: true,
    palette: {
      id,
      name: { zh, en },
      swatch: isHex(raw.swatch) ? raw.swatch.trim() : '',
      origin: where,
      light: side('light'),
      dark: side('dark'),
    },
  }
}

/** 内置调色板（已校验；内置数据写错在开发期就该暴露）。 */
export function builtinPalettes() {
  const list = []
  for (const raw of BUILTIN) {
    const result = normalizePalette(raw, 'builtin')
    if (result.ok) list.push(result.palette)
    else console.error('[dsh-columbina-theme] 内置调色板非法：', result.reason)
  }
  return list
}

/**
 * 扫描一个目录下的 *.json 调色板。
 *
 * 文件名不重要（id 取自内容），但目录里的坏文件只影响它自己：
 * 校验失败就跳过并记一条错误，绝不让整个调色板列表消失。
 */
export function scanPaletteDir(dir, origin) {
  const palettes = []
  const errors = []
  if (typeof dir !== 'string' || dir === '' || !existsSync(dir)) return { palettes, errors }
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    errors.push(`${origin}: 目录读不了（${error?.message ?? error}）`)
    return { palettes, errors }
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue
    const file = join(dir, entry.name)
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      // 允许一个文件里放多套（数组），省得为了三套配色建三个文件。
      const items = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of items) {
        const result = normalizePalette(item, `${origin}/${entry.name}`)
        if (result.ok) palettes.push(result.palette)
        else errors.push(result.reason)
      }
    } catch (error) {
      errors.push(`${origin}/${entry.name}: ${error?.message ?? error}`)
    }
  }
  return { palettes, errors }
}

/**
 * 调色板注册表。
 *
 * 合并顺序即覆盖顺序（后者胜）：内置 → 包内投放 → 用户投放 → 自定义 → 注册。
 * 「跟随宿主」不在这里，它不是一套配色，而是"什么都不覆盖"。
 */
export function createRegistry({ builtinDirs = [], scanExtra = [] } = {}) {
  const layers = new Map() // id → palette，Map 保留插入顺序
  const errors = []

  const put = (palette) => { layers.set(palette.id, palette) }

  for (const palette of builtinPalettes()) put(palette)
  for (const dir of builtinDirs) {
    const result = scanPaletteDir(dir, 'package')
    for (const palette of result.palettes) put(palette)
    errors.push(...result.errors)
  }
  for (const dir of scanExtra) {
    const result = scanPaletteDir(dir, 'user')
    for (const palette of result.palettes) put(palette)
    errors.push(...result.errors)
  }

  return {
    /** 当前生效的全部调色板（不含 follow / custom）。 */
    list() { return [...layers.values()] },
    /** 取一套；不存在返回 null。 */
    get(id) { return typeof id === 'string' ? layers.get(id) ?? null : null },
    /** 编程入口：给别的插件用。返回 disposer。 */
    register(raw) {
      const result = normalizePalette(raw, 'registered')
      if (!result.ok) throw new Error(result.reason)
      const previous = layers.get(result.palette.id)
      put(result.palette)
      return () => {
        // 只撤回自己那一份，别把同 id 的上一版也一起删掉。
        if (previous === undefined) layers.delete(result.palette.id)
        else layers.set(previous.id, previous)
      }
    },
    errors,
  }
}

/**
 * 解析出真正生效的旋钮。
 *
 * `id` 为 follow 或找不到时退回 columbina 原版默认——**永远有值**，
 * 不会因为选中的主题被删掉就变成无配色。
 */
export function resolveScheme(paletteId, custom, registry) {
  if (paletteId === CUSTOM_ID) {
    // id 与 name 放在展开之后再定，避免 settings.custom 里混进同名字段把 id 顶掉。
    const normalized = normalizePalette(
      { ...custom, id: CUSTOM_ID, name: { zh: '自定义', en: 'Custom' } },
      'custom',
      { allowReserved: true },
    )
    if (normalized.ok) return normalized.palette
  }
  const found = registry.get(paletteId)
  if (found !== null) return found
  return {
    id: FOLLOW_ID,
    name: { zh: '跟随宿主', en: 'Follow host' },
    swatch: '',
    origin: 'follow',
    light: { ...SCHEME_DEFAULTS.light },
    dark: { ...SCHEME_DEFAULTS.dark },
  }
}
