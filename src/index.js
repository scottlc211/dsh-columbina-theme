/**
 * dsh-columbina-theme —— Host 半。
 *
 * 职责：
 *   1. 持久化设置（自己的 JSON 文件，不依赖 settings 服务与 schemastery）；
 *   2. 维护调色板注册表（内置 / 包内投放 / 用户投放 / 自定义 / 编程注册）；
 *   3. 用 `webserver/index-inject` 把主题与启动动画送到**首帧**；
 *   4. 提供状态读写与媒体字节路由。
 *
 * 关于「为什么不用 Config + schemastery」：本仓库的 profile 里
 * `@deepseek-ai/schemastery` 并不可解析（profile 的 node_modules 只 hoist 了
 * 第三方插件），静态 import 它会让整个插件加载失败。设置因此自带一份 JSON，
 * 界面也自带一张卡片——两件事都不依赖 DSH 的设置表单。
 */

import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CUSTOM_ID, FOLLOW_ID, createRegistry, hexToRgb, isHex, resolveScheme } from './palettes.js'
import { BOOT_SCREEN_SOURCE, BOOT_STYLE } from './boot-screen.js'
import { TITLE_BOOT_SCRIPT, buildStaticCss, buildTokens, bootBackground, clampMask, wallpaperValue } from './theme.js'
import {
  WE_ID_RE,
  WE_MIME_TYPES,
  resolveWeWorkshopDir,
  runWeSceneAction,
  scanWallpaperEngineItems,
  streamPkgSlice,
} from './wallpaper-engine.js'

export const name = 'dsh-columbina-theme'

export const version = '0.1.1'

/** 需要 webServer 才能注册路由；没有它插件照样能注入首帧样式。 */
export const inject = ['webServer']

/** 路由前缀。 */
const ROUTE = '/api/dsh-columbina-theme'

/** 媒体扩展名 → MIME。刻意不含 svg：上传/分发 SVG 等于给任意脚本开门。 */
const MEDIA_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
}

/** 壁纸允许的位图扩展名。 */
const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 默认设置。每一项都必须有默认值，配置文件缺项才是可恢复的。 */
const DEFAULT_SETTINGS = Object.freeze({
  palette: FOLLOW_ID,
  wallpaper: '',
  maskOpacity: 0.45,
  activeTitle: true,
  panelAlpha: 0.12,
  inputDeep: 0.5,
  material: 'liquid',
  chatOpacity: 0.0,       // 对话视图背景遮罩浓度，0 为全通透不遮盖背景
  chatBlur: 0,            // 对话视图背景模糊，0 为原画清晰
  bgLiquidEnabled: true,  // 背景水流流动开关
  bgLiquidSpeed: 0.10,    // 背景水流流动速度 (0.02 ~ 0.40)
  bgLiquidMode: 'stream', // 水波方式: 'stream' (缓流涌动) | 'waves' (层叠微波) | 'aurora' (极光水波)
  custom: {
    light: { wallpaper: '', inputColor: '#c8d1fe', sidebarColor: '#e5eaff', fontColor: '#78007a', maskColor: '' },
    dark: { wallpaper: '', inputColor: '#140010', sidebarColor: '#140010', fontColor: '#acabf2', maskColor: '' },
  },
  animation: {
    enabled: true,
    clip: '',
    muted: true,
    fadeMs: 2000,
    holdMs: 15000,
  },
  weWallpaper: {
    id: '',
    type: '',
    category: '',
    title: '',
    relFile: '',
    previewFile: '',
    volume: 0,
  },
})

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return join(homedir(), '.dsh')
}

function storageRoot() {
  return join(dshHome(), 'storages', 'dsh-columbina-theme')
}

function clampNumber(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, parsed))
}

function asHexOrEmpty(value) {
  return isHex(value) ? value.trim() : ''
}

function asWallpaper(value) {
  // 壁纸 id 只允许安全字符，避免被拿去拼路径。
  return typeof value === 'string' && /^[A-Za-z0-9._-]{0,64}$/.test(value.trim()) ? value.trim() : ''
}

/** 归一化设置：任何缺项/脏值都退回默认，绝不抛错。 */
function normalizeSettings(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const animation = source.animation !== null && typeof source.animation === 'object' ? source.animation : {}
  const custom = source.custom !== null && typeof source.custom === 'object' ? source.custom : {}
  const side = (scheme) => {
    const given = custom[scheme] !== null && typeof custom[scheme] === 'object' ? custom[scheme] : {}
    const base = DEFAULT_SETTINGS.custom[scheme]
    return {
      wallpaper: Object.prototype.hasOwnProperty.call(given, 'wallpaper') ? asWallpaper(given.wallpaper) : base.wallpaper,
      inputColor: Object.prototype.hasOwnProperty.call(given, 'inputColor') ? asHexOrEmpty(given.inputColor) : base.inputColor,
      sidebarColor: Object.prototype.hasOwnProperty.call(given, 'sidebarColor') ? asHexOrEmpty(given.sidebarColor) : base.sidebarColor,
      fontColor: Object.prototype.hasOwnProperty.call(given, 'fontColor') ? asHexOrEmpty(given.fontColor) : base.fontColor,
      maskColor: Object.prototype.hasOwnProperty.call(given, 'maskColor') ? asHexOrEmpty(given.maskColor) : base.maskColor,
    }
  }
  return {
    palette: typeof source.palette === 'string' && source.palette.trim() !== '' ? source.palette.trim() : DEFAULT_SETTINGS.palette,
    wallpaper: Object.prototype.hasOwnProperty.call(source, 'wallpaper') ? asWallpaper(source.wallpaper) : DEFAULT_SETTINGS.wallpaper,
    maskOpacity: clampNumber(source.maskOpacity, DEFAULT_SETTINGS.maskOpacity, 0, 1),
    activeTitle: typeof source.activeTitle === 'boolean' ? source.activeTitle : DEFAULT_SETTINGS.activeTitle,
    panelAlpha: clampNumber(source.panelAlpha, DEFAULT_SETTINGS.panelAlpha, 0, 0.6),
    inputDeep: clampNumber(source.inputDeep, DEFAULT_SETTINGS.inputDeep, 0, 1),
    material: source.material === 'gaussian' ? 'gaussian' : 'liquid',
    chatOpacity: clampNumber(source.chatOpacity, DEFAULT_SETTINGS.chatOpacity, 0, 1),
    chatBlur: clampNumber(source.chatBlur, DEFAULT_SETTINGS.chatBlur, 0, 30),
    bgLiquidEnabled: typeof source.bgLiquidEnabled === 'boolean' ? source.bgLiquidEnabled : DEFAULT_SETTINGS.bgLiquidEnabled,
    bgLiquidSpeed: clampNumber(source.bgLiquidSpeed, DEFAULT_SETTINGS.bgLiquidSpeed, 0.01, 0.5),
    bgLiquidMode: ['stream', 'waves', 'aurora'].includes(source.bgLiquidMode) ? source.bgLiquidMode : DEFAULT_SETTINGS.bgLiquidMode,
    custom: { light: side('light'), dark: side('dark') },
    animation: {
      enabled: typeof animation.enabled === 'boolean' ? animation.enabled : DEFAULT_SETTINGS.animation.enabled,
      clip: typeof animation.clip === 'string' ? animation.clip.trim().slice(0, 128) : DEFAULT_SETTINGS.animation.clip,
      muted: typeof animation.muted === 'boolean' ? animation.muted : DEFAULT_SETTINGS.animation.muted,
      fadeMs: clampNumber(animation.fadeMs, DEFAULT_SETTINGS.animation.fadeMs, 200, 5000),
      holdMs: clampNumber(animation.holdMs, DEFAULT_SETTINGS.animation.holdMs, 1000, 60000),
    },
    weWallpaper: (() => {
      const we = source.weWallpaper !== null && typeof source.weWallpaper === 'object' ? source.weWallpaper : {}
      const id = typeof we.id === 'string' && WE_ID_RE.test(we.id.trim()) ? we.id.trim() : ''
      return {
        id,
        type: typeof we.type === 'string' ? we.type.trim().slice(0, 24) : '',
        category: typeof we.category === 'string' ? we.category.trim().slice(0, 24) : '',
        title: typeof we.title === 'string' ? we.title.trim().slice(0, 160) : '',
        relFile: typeof we.relFile === 'string' ? we.relFile.trim().slice(0, 260) : '',
        previewFile: typeof we.previewFile === 'string' ? we.previewFile.trim().slice(0, 260) : '',
        volume: clampNumber(we.volume, 0, 0, 100),
      }
    })(),
  }
}

/**
 * 设置存储。
 *
 * 写盘走「临时文件 + rename」：直接覆写时断电/崩溃会留下半个 JSON，
 * 下次启动就读不回来了。
 */
function createStore() {
  const file = join(storageRoot(), 'config.json')
  let cache = null

  const read = () => {
    if (cache !== null) return cache
    let raw = null
    try {
      if (existsSync(file)) raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      console.error('[dsh-columbina-theme] 设置读不出来，用默认值：', error?.message ?? error)
      raw = null
    }
    cache = normalizeSettings(raw)
    return cache
  }

  const write = (patch) => {
    const next = normalizeSettings({ ...read(), ...patch })
    cache = next
    try {
      mkdirSync(storageRoot(), { recursive: true })
      const temp = `${file}.tmp`
      writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      renameSync(temp, file)
    } catch (error) {
      console.error('[dsh-columbina-theme] 设置写不进去：', error?.message ?? error)
      return { ok: false, error: '设置写不进去。' }
    }
    return { ok: true, settings: next }
  }

  return { file, read, write }
}

/** 扫描一个目录下的位图，返回 { 名字(不含扩展名): 绝对路径 }。 */
function indexImages(dir) {
  const found = new Map()
  if (!existsSync(dir)) return found
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch { return found }
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = extname(entry.name).toLowerCase()
    if (!Object.prototype.hasOwnProperty.call(IMAGE_TYPES, ext)) continue
    const id = entry.name.slice(0, -ext.length)
    if (!found.has(id)) found.set(id, join(dir, entry.name))
  }
  return found
}

function wallpaperDirs() {
  return [join(PACKAGE_ROOT, 'assets', 'backgrounds'), join(storageRoot(), 'backgrounds')]
}

/** 解析壁纸 id → 绝对路径；找不到返回 null。 */
function resolveWallpaper(id) {
  if (id === '') return null
  for (const dir of wallpaperDirs()) {
    const hit = indexImages(dir).get(id)
    if (hit !== undefined) return hit
  }
  return null
}

/** 扫描一个媒体池。 */
function indexClips(dir) {
  const found = []
  if (!existsSync(dir)) return found
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch { return found }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    const ext = extname(entry.name).toLowerCase()
    const type = MEDIA_TYPES[ext]
    if (type === undefined) continue
    let size = 0
    let mtime = 0
    try {
      const info = statSync(join(dir, entry.name))
      size = info.size
      mtime = Math.round(info.mtimeMs)
    } catch { continue }
    found.push({ name: entry.name, type, size, mtime, rev: `${String(mtime)}-${String(size)}` })
  }
  found.sort((a, b) => b.mtime - a.mtime)
  return found
}

function clipDirs() {
  return [join(PACKAGE_ROOT, 'assets', 'videos'), join(storageRoot(), 'videos')]
}

/** 全部可用短片，按「新的在前」排序。 */
function listClips() {
  const seen = new Set()
  const out = []
  for (const dir of clipDirs()) {
    for (const item of indexClips(dir)) {
      if (seen.has(item.name)) continue
      seen.add(item.name)
      out.push(item)
    }
  }
  return out
}

/** 拒绝跨站与远端来源：插件自己的写接口必须只对本机同源开放。 */
function isTrustedRequest(req) {
  const site = req.headers['sec-fetch-site']
  if (typeof site === 'string' && site === 'cross-site') return false
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin !== '') {
    let host
    try {
      host = new URL(origin).hostname
    } catch { return false }
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') return false
  }
  return true
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** `bytes=a-b` 解析；返回 undefined = 整份，unsatisfiable = 416。 */
function parseRange(header, size) {
  if (typeof header !== 'string' || header === '') return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return undefined
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return undefined
  if (rawStart === '') {
    const length = Number(rawEnd)
    if (!Number.isFinite(length) || length <= 0) return undefined
    const start = Math.max(0, size - length)
    return { start, end: size - 1 }
  }
  const start = Number(rawStart)
  const end = rawEnd === '' ? size - 1 : Number(rawEnd)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined
  if (start >= size || end < start) return { unsatisfiable: true }
  return { start, end: Math.min(end, size - 1) }
}

/** 把请求路径解析成目录内的真实文件，逐段校验，挡住穿越。 */
function resolveInside(baseDir, relative, allowedTypes) {
  let pathname
  try {
    pathname = decodeURIComponent(relative)
  } catch { return { status: 400 } }
  const segments = pathname.split('/').filter((segment) => segment !== '')
  if (segments.length === 0) return { status: 404 }
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes('\\') || segment.includes(sep)) return { status: 404 }
  }
  const name = segments[segments.length - 1]
  const ext = extname(name).toLowerCase()
  const type = allowedTypes[ext]
  if (type === undefined) return { status: 404 }
  // 只允许单层：两个池都是平铺的，没有子目录，也就没有穿越的余地。
  if (segments.length !== 1) return { status: 404 }
  const absolute = join(baseDir, name)
  if (!existsSync(absolute)) return { status: 404 }
  let size
  try {
    const info = statSync(absolute)
    if (!info.isFile()) return { status: 404 }
    size = info.size
  } catch { return { status: 404 } }
  return { absolute, type, size }
}

/** 统一的字节响应：支持 Range，且一律 no-store。 */
function streamFile(req, res, info) {
  const range = parseRange(req.headers.range, info.size)
  if (range !== undefined && range.unsatisfiable === true) {
    res.writeHead(416, { 'content-range': `bytes */${String(info.size)}` })
    res.end()
    return
  }
  const headers = {
    'content-type': info.type,
    'accept-ranges': 'bytes',
    // no-store 不是性能选择：动画层切换时会 abort 请求，
    // 可缓存的响应会存下**被截断**的 body，下次解码就是一片空白。
    'cache-control': info.cacheControl || 'no-store',
  }
  const from = range === undefined ? 0 : range.start
  const to = range === undefined ? info.size - 1 : range.end
  res.writeHead(range === undefined ? 200 : 206, {
    ...headers,
    'content-length': String(to - from + 1),
    ...(range === undefined ? {} : { 'content-range': `bytes ${String(from)}-${String(to)}/${String(info.size)}` }),
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(info.absolute, { start: from, end: to }).pipe(res)
}

/** 读出请求体，超过上限直接放弃（不为了一个设置项把内存吃满）。 */
function readBody(req, limit) {
  return new Promise((resolvePromise) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        resolvePromise({ ok: false, error: 'too-large' })
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolvePromise({ ok: true, body: Buffer.concat(chunks).toString('utf8') }))
    req.on('error', () => resolvePromise({ ok: false, error: 'read-failed' }))
  })
}

/** 读出二进制请求体。 */
function readBuffer(req, limit) {
  return new Promise((resolvePromise) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        resolvePromise({ ok: false, error: 'too-large' })
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolvePromise({ ok: true, buffer: Buffer.concat(chunks) }))
    req.on('error', () => resolvePromise({ ok: false, error: 'read-failed' }))
  })
}

/** 跨平台打开系统文件夹。 */
function openFolder(dir) {
  try {
    mkdirSync(dir, { recursive: true })
    if (process.platform === 'win32') {
      spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [dir], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
    }
    return true
  } catch {
    return false
  }
}

/**
 * 汇总当前状态。
 *
 * 客户端拿这一份就够：配置、调色板清单、算好的 token（客户端不再自己算公式）、
 * 短片清单、壁纸 URL。**计算只发生在这里**，两端不会漂移。
 */
function buildState(store, registry) {
  const settings = store.read()
  const palette = resolveScheme(settings.palette, settings.custom, registry)
  const wallpaperUrl = (scheme) => {
    // 优先采用全局指定的 wallpaper 设置，若未显式指定则跟随配色方案定义
    const id = (typeof settings.wallpaper === 'string' && settings.wallpaper.trim() !== '')
      ? settings.wallpaper.trim()
      : palette[scheme].wallpaper
    const file = resolveWallpaper(id)
    return file === null ? '' : `${ROUTE}/wallpaper/${encodeURIComponent(id)}`
  }
  const clips = listClips()
  const chosen = settings.animation.clip !== ''
    && clips.some((item) => item.name === settings.animation.clip)
    ? settings.animation.clip
    : clips.length > 0 ? clips[0].name : ''

  return {
    ok: true,
    version,
    settings,
    resolved: {
      paletteId: palette.id,
      isFollow: palette.id === FOLLOW_ID,
      name: palette.name,
      light: { ...palette.light, wallpaperUrl: wallpaperUrl('light') },
      dark: { ...palette.dark, wallpaperUrl: wallpaperUrl('dark') },
      bootBackground: { light: bootBackground(palette, 'light'), dark: bootBackground(palette, 'dark') },
    },
    // 客户端把它原样交给 ctx.theme.overrideTokens(source, tokens)。
    tokens: buildTokens(palette, settings.maskOpacity),
    palettes: [
      { id: FOLLOW_ID, name: { zh: '跟随宿主', en: 'Follow host' }, swatch: '', origin: 'follow', reserved: true },
      ...registry.list().map((item) => ({
        id: item.id,
        name: item.name,
        swatch: item.swatch !== '' ? item.swatch : item.light.fontColor,
        origin: item.origin,
      })),
      { id: CUSTOM_ID, name: { zh: '自定义', en: 'Custom' }, swatch: settings.custom.light.fontColor, origin: 'custom' },
    ],
    clips: clips.map((item) => ({ name: item.name, size: item.size, type: item.type })),
    chosenClip: chosen,
    wallpapers: wallpaperDirs().flatMap((dir) => [...indexImages(dir).keys()]),
    wallpaperItems: (() => {
      const all = wallpaperDirs().flatMap((dir) => [...indexImages(dir).keys()]).filter((v, i, a) => a.indexOf(v) === i)
      return all.map((id) => ({
        id,
        url: `${ROUTE}/wallpaper/${encodeURIComponent(id)}`,
      }))
    })(),
    we: (() => {
      const we = settings.weWallpaper
      if (!we || !we.id) return { active: false, id: '' }
      const encId = encodeURIComponent(we.id)
      const rel = we.relFile || we.previewFile
      const mediaUrl = rel
        ? `${ROUTE}/we/media/${encId}/${rel.split('/').map(encodeURIComponent).join('/')}`
        : ''
      const previewUrl = we.previewFile
        ? `${ROUTE}/we/media/${encId}/${we.previewFile.split('/').map(encodeURIComponent).join('/')}`
        : ''
      return {
        active: true,
        ...we,
        mediaUrl,
        previewUrl,
      }
    })(),
    errors: registry.errors.slice(0, 20),
  }
}

/** 单字段写入白名单：只认这些键，别的键一律丢弃。 */
const WRITABLE = new Set([
  'palette',
  'wallpaper',
  'maskOpacity',
  'activeTitle',
  'panelAlpha',
  'inputDeep',
  'material',
  'chatOpacity',
  'chatBlur',
  'bgLiquidEnabled',
  'bgLiquidSpeed',
  'bgLiquidMode',
  'custom',
  'animation',
  'weWallpaper',
])

function applyPatch(store, patch) {
  const clean = {}
  for (const [key, value] of Object.entries(patch)) {
    if (WRITABLE.has(key)) clean[key] = value
  }
  if (Object.keys(clean).length === 0) return { ok: false, error: '没有可写入的字段。' }
  return store.write(clean)
}

export function apply(ctx, rawConfig) {
  const logger = ctx.logger ?? console
  void rawConfig

  const store = createStore()

  const paletteDirs = () => ({
    builtinDirs: [join(PACKAGE_ROOT, 'palettes')],
    scanExtra: [join(storageRoot(), 'themes')],
  })

  /**
   * 调色板目录是「投放即生效」的：每次取用都重新扫盘，所以用户改完 JSON
   * 只需要刷新页面，不用重启。2 秒的短缓存避免一次渲染里连扫好几遍。
   */
  let registryCache = null
  let registryAt = 0
  const currentRegistry = () => {
    const now = Date.now()
    if (registryCache !== null && now - registryAt < 2000) return registryCache
    registryCache = createRegistry(paletteDirs())
    registryAt = now
    for (const error of registryCache.errors) logger.warn(`[dsh-columbina-theme] ${error}`)
    return registryCache
  }

  const initial = currentRegistry()
  logger.info?.(`[dsh-columbina-theme] 已装载 ${String(initial.list().length)} 套调色板，设置文件 ${store.file}`)

  /**
   * 首帧注入。
   *
   * 结构化行是唯一能同时到达 Web 与桌面端的方式：Electron 不跑
   * `webServer.tapIndex`。顺序是**载重的**——先配置（纯数据），
   * 再脚本（脚本要读配置），标题标记最后。
   */
  ctx.on('webserver/index-inject', (table) => {
    if (!Array.isArray(table)) return
    let state
    try {
      state = buildState(store, currentRegistry())
    } catch (error) {
      logger.error('[dsh-columbina-theme] 首帧注入取状态失败：', error)
      return
    }
    const settings = state.settings
    const palette = resolveScheme(settings.palette, settings.custom, currentRegistry())

    const css = `${buildStaticCss(palette, {
      maskOpacity: settings.maskOpacity,
      activeTitle: settings.activeTitle,
      lightWallpaper: state.resolved.light.wallpaperUrl === '' ? '' : state.resolved.light.wallpaperUrl,
      darkWallpaper: state.resolved.dark.wallpaperUrl === '' ? '' : state.resolved.dark.wallpaperUrl,
    })}${BOOT_STYLE}`

    const chosenItem = state.chosenClip
      ? listClips().find((item) => item.name === state.chosenClip)
      : null
    const bootCfg = {
      clipSrc: chosenItem ? `${ROUTE}/clip/${encodeURIComponent(chosenItem.name)}?v=${chosenItem.rev}` : '',
      clipsUrl: `${ROUTE}/clips.json`,
      fadeMs: settings.animation.fadeMs,
      holdMs: settings.animation.holdMs,
      muted: settings.animation.muted,
    }

    table.push({ kind: 'style', text: css })
    table.push({ kind: 'script', placement: 'body', text: `globalThis.__COLUMBINA_BOOT_CFG__=${JSON.stringify(bootCfg)}` })
    if (settings.animation.enabled) {
      table.push({ kind: 'script', placement: 'body', text: BOOT_SCREEN_SOURCE })
    }
    if (settings.activeTitle) {
      table.push({ kind: 'script', placement: 'body', text: TITLE_BOOT_SCRIPT })
    }
  }, { prepend: true })

  ctx.inject(['webServer'], (httpCtx) => {
    const server = httpCtx.webServer
    if (server === null || typeof server.register !== 'function') {
      logger.warn('[dsh-columbina-theme] 这个部署没有 webServer，设置界面将不可用。')
      return
    }

    // 状态：读。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/state`,
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { sendJson(res, 405, { ok: false, error: '只支持 GET。' }); return }
        try {
          sendJson(res, 200, buildState(store, currentRegistry()))
        } catch (error) {
          logger.error('[dsh-columbina-theme] 状态读取失败：', error)
          sendJson(res, 500, { ok: false, error: '状态读取失败。' })
        }
      },
    }), 'columbina-theme: 状态路由')

    // 设置：写。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/config`,
      handler: async (req, res) => {
        if (req.method !== 'PATCH' && req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 PATCH。' }); return }
        if (!isTrustedRequest(req)) { sendJson(res, 403, { ok: false, error: '拒绝跨站写入。' }); return }
        const body = await readBody(req, 64 * 1024)
        if (!body.ok) { sendJson(res, 413, { ok: false, error: '请求体过大。' }); return }
        let patch
        try {
          patch = JSON.parse(body.body)
        } catch { sendJson(res, 400, { ok: false, error: '不是合法 JSON。' }); return }
        if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
          sendJson(res, 400, { ok: false, error: '需要一个对象。' }); return
        }
        const result = applyPatch(store, patch)
        if (result.ok !== true) { sendJson(res, 400, result); return }
        sendJson(res, 200, buildState(store, currentRegistry()))
      },
    }), 'columbina-theme: 设置路由')

    // 短片清单。exact 而不是 prefix：prefix 会让 /clips.json/anything 也答 200。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/clips.json`,
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { sendJson(res, 405, { ok: false, error: '只支持 GET。' }); return }
        const chosen = store.read().animation?.clip ?? ''
        const clips = listClips()
        if (chosen) {
          const idx = clips.findIndex((c) => c.name === chosen)
          if (idx > 0) {
            const hit = clips.splice(idx, 1)[0]
            clips.unshift(hit)
          }
        }
        const items = clips.map((item) => ({
          src: `${ROUTE}/clip/${encodeURIComponent(item.name)}?v=${item.rev}`,
          name: item.name,
          kind: 'video',
          bytes: item.size,
        }))
        sendJson(res, 200, { ok: true, items })
      },
    }), 'columbina-theme: 短片清单')

    // 短片字节。
    httpCtx.effect(() => server.register({
      kind: 'prefix',
      path: `${ROUTE}/clip`,
      handler: async (req, res) => {
        let rawName = (req.url ?? '').split('?')[0].slice(`${ROUTE}/clip`.length).replace(/^\/+/, '')
        try { rawName = decodeURIComponent(rawName) } catch {}
        if (!rawName) { res.writeHead(404); res.end(); return }

        let file = null
        for (const dir of clipDirs()) {
          if (!existsSync(dir)) continue
          const direct = join(dir, rawName)
          if (existsSync(direct) && statSync(direct).isFile()) {
            file = direct
            break
          }
        }
        if (!file) {
          res.writeHead(404)
          res.end()
          return
        }
        const ext = extname(file).toLowerCase()
        const type = MEDIA_TYPES[ext] || 'video/mp4'
        const size = statSync(file).size
        streamFile(req, res, { absolute: file, type, size, cacheControl: 'public, max-age=3600' })
      },
    }), 'columbina-theme: 短片字节')

    // 壁纸字节：支持通过 id（带或不带扩展名）动态解析到绝对路径。
    httpCtx.effect(() => server.register({
      kind: 'prefix',
      path: `${ROUTE}/wallpaper`,
      handler: async (req, res) => {
        let rawId = (req.url ?? '').split('?')[0].slice(`${ROUTE}/wallpaper`.length).replace(/^\/+/, '')
        try { rawId = decodeURIComponent(rawId) } catch {}
        if (!rawId) { res.writeHead(404); res.end(); return }

        let file = resolveWallpaper(rawId)
        if (!file && rawId.includes('.')) {
          file = resolveWallpaper(rawId.slice(0, rawId.lastIndexOf('.')))
        }
        if (!file) {
          for (const dir of wallpaperDirs()) {
            if (!existsSync(dir)) continue
            const target = join(dir, rawId)
            if (existsSync(target) && statSync(target).isFile()) {
              file = target
              break
            }
          }
        }
        if (!file || !existsSync(file)) {
          res.writeHead(404)
          res.end()
          return
        }
        const ext = extname(file).toLowerCase()
        const type = IMAGE_TYPES[ext] || 'image/png'
        const size = statSync(file).size
        streamFile(req, res, { absolute: file, type, size })
      },
    }), 'columbina-theme: 壁纸字节')

    // 上传壁纸。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/upload/wallpaper`,
      handler: async (req, res) => {
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 POST。' }); return }
        if (!isTrustedRequest(req)) { sendJson(res, 403, { ok: false, error: '拒绝跨站写入。' }); return }
        const query = new URL(req.url, 'http://127.0.0.1').searchParams
        const customName = (query.get('name') ?? '').trim()
        const targetScheme = (query.get('scheme') ?? '').trim()
        const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
        const ext = (() => {
          if (customName && extname(customName)) return extname(customName).toLowerCase()
          if (contentType === 'image/jpeg' || contentType === 'image/jpg') return '.jpg'
          if (contentType === 'image/webp') return '.webp'
          if (contentType === 'image/gif') return '.gif'
          return '.png'
        })()
        if (!IMAGE_TYPES[ext]) {
          sendJson(res, 400, { ok: false, error: '只支持 png/jpg/webp/gif 图片格式。' })
          return
        }
        const result = await readBuffer(req, 30 * 1024 * 1024)
        if (!result.ok) { sendJson(res, 413, { ok: false, error: '图片过大（上限 30MB）。' }); return }
        const safeBase = customName ? customName.slice(0, -ext.length).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) : ''
        const id = safeBase ? `${safeBase}_${Date.now().toString(36)}` : `wallpaper_${Date.now()}`
        const filename = `${id}${ext}`
        const dir = join(storageRoot(), 'backgrounds')
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, filename), result.buffer)

        const currentSettings = store.read()
        const nextCustom = { ...currentSettings.custom }
        if (targetScheme === 'dark') {
          nextCustom.dark = { ...nextCustom.dark, wallpaper: id }
        } else if (targetScheme === 'light') {
          nextCustom.light = { ...nextCustom.light, wallpaper: id }
        } else {
          nextCustom.light = { ...nextCustom.light, wallpaper: id }
          nextCustom.dark = { ...nextCustom.dark, wallpaper: id }
        }
        store.write({ custom: nextCustom, wallpaper: id })
        sendJson(res, 200, { ok: true, id, filename, state: buildState(store, currentRegistry()) })
      },
    }), 'columbina-theme: 壁纸上传')

    // 上传启动短片。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/upload/clip`,
      handler: async (req, res) => {
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 POST。' }); return }
        if (!isTrustedRequest(req)) { sendJson(res, 403, { ok: false, error: '拒绝跨站写入。' }); return }
        const query = new URL(req.url, 'http://127.0.0.1').searchParams
        const customName = (query.get('name') ?? '').trim()
        const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
        const ext = (() => {
          if (customName && extname(customName)) return extname(customName).toLowerCase()
          if (contentType === 'video/webm') return '.webm'
          if (contentType === 'video/quicktime') return '.mov'
          if (contentType === 'video/x-m4v') return '.m4v'
          return '.mp4'
        })()
        if (!MEDIA_TYPES[ext]) {
          sendJson(res, 400, { ok: false, error: '只支持 mp4/webm/mov/m4v 视频格式。' })
          return
        }
        const result = await readBuffer(req, 200 * 1024 * 1024)
        if (!result.ok) { sendJson(res, 413, { ok: false, error: '短片过大（上限 200MB）。' }); return }
        const safeBase = customName ? customName.slice(0, -ext.length).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) : ''
        const filename = safeBase ? `${safeBase}_${Date.now().toString(36)}${ext}` : `clip_${Date.now()}${ext}`
        const dir = join(storageRoot(), 'videos')
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, filename), result.buffer)

        const currentSettings = store.read()
        store.write({ animation: { ...currentSettings.animation, clip: filename } })
        sendJson(res, 200, { ok: true, name: filename, state: buildState(store, currentRegistry()) })
      },
    }), 'columbina-theme: 短片上传')

    // 打开本地文件夹。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/open-folder`,
      handler: async (req, res) => {
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 POST。' }); return }
        if (!isTrustedRequest(req)) { sendJson(res, 403, { ok: false, error: '拒绝跨站操作。' }); return }
        const bodyRes = await readBody(req, 4096)
        let target = 'backgrounds'
        try {
          const parsed = JSON.parse(bodyRes.body)
          if (parsed && typeof parsed.target === 'string') target = parsed.target
        } catch {}
        const folderName = target === 'videos' ? 'videos' : target === 'themes' ? 'themes' : 'backgrounds'
        const dir = join(storageRoot(), folderName)
        const ok = openFolder(dir)
        sendJson(res, 200, { ok, path: dir })
      },
    }), 'columbina-theme: 打开文件夹')

    // Wallpaper Engine: 扫描本地创意工坊 (431960) 壁纸清单。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/we/list`,
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { sendJson(res, 405, { ok: false, error: '只支持 GET。' }); return }
        const query = new URL(req.url, 'http://127.0.0.1').searchParams
        const force = query.get('refresh') === '1'
        const result = scanWallpaperEngineItems(force)
        sendJson(res, 200, { ok: true, ...result })
      },
    }), 'columbina-theme: WE 清单')

    // Wallpaper Engine: 流式提供壁纸媒体文件或 scene.pkg 内嵌切片（支持 206 Range）。
    httpCtx.effect(() => server.register({
      kind: 'prefix',
      path: `${ROUTE}/we/media`,
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return }
        const wsDir = resolveWeWorkshopDir()
        if (!wsDir) { res.writeHead(404); res.end('Workshop dir not found'); return }
        const rest = (req.url ?? '').split('?')[0].slice(`${ROUTE}/we/media`.length).replace(/^\/+/, '')
        const slashIdx = rest.indexOf('/')
        if (slashIdx <= 0) { res.writeHead(400); res.end('Bad path'); return }
        const id = rest.slice(0, slashIdx)
        if (!WE_ID_RE.test(id)) { res.writeHead(400); res.end('Invalid id'); return }
        let relPath
        try { relPath = decodeURIComponent(rest.slice(slashIdx + 1)) } catch { res.writeHead(400); res.end('Invalid encoding'); return }
        if (!relPath) { res.writeHead(400); res.end('Missing file'); return }

        if (relPath === '__pkg__') {
          const catalog = scanWallpaperEngineItems(false)
          const found = catalog.items.find((x) => x.id === id && x.pkgSlice)
          const pkgPath = join(wsDir, id, 'scene.pkg')
          if (!found || !existsSync(pkgPath)) { res.writeHead(404); res.end('PKG slice not found'); return }
          streamPkgSlice(req, res, pkgPath, found.pkgSlice)
          return
        }

        const itemDir = resolve(wsDir, id)
        const fullPath = resolve(itemDir, relPath)
        if (!fullPath.startsWith(itemDir + sep) && fullPath !== itemDir) {
          res.writeHead(403); res.end('Forbidden'); return
        }
        if (!existsSync(fullPath)) { res.writeHead(404); res.end('Not found'); return }
        let stat
        try {
          stat = statSync(fullPath)
          if (!stat.isFile()) { res.writeHead(404); res.end('Not a file'); return }
        } catch { res.writeHead(404); res.end('Not found'); return }

        const ext = extname(fullPath).toLowerCase()
        const type = WE_MIME_TYPES[ext] || 'application/octet-stream'
        streamFile(req, res, { absolute: fullPath, type, size: stat.size, cacheControl: 'public, max-age=3600' })
      },
    }), 'columbina-theme: WE 媒体流')

    // Wallpaper Engine: 激活或关闭离屏 Scene 窗口（Windows 桌面端实时 DX11 捕获）。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/we/activate-scene`,
      handler: async (req, res) => {
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 POST。' }); return }
        if (!isTrustedRequest(req)) { sendJson(res, 403, { ok: false, error: '拒绝跨站操作。' }); return }
        const bodyRes = await readBody(req, 8192)
        if (!bodyRes.ok) { sendJson(res, 413, { ok: false, error: '请求体过大。' }); return }
        let payload = {}
        try { payload = JSON.parse(bodyRes.body || '{}') } catch { sendJson(res, 400, { ok: false, error: '不是合法 JSON。' }); return }

        const id = String(payload.id ?? '').trim()
        const slot = String(payload.slot ?? 'DSH_BG').trim() || 'DSH_BG'
        const volume = Math.max(0, Math.min(100, Math.round(Number(payload.volume ?? 0) || 0)))
        const wsDir = resolveWeWorkshopDir()
        if (!wsDir || !WE_ID_RE.test(id) || !WE_ID_RE.test(slot)) {
          sendJson(res, 400, { ok: false, error: '无效的工坊目录或壁纸 ID。' })
          return
        }
        const args = id === 'close' ? ['close', slot] : [id, '', String(volume), slot]
        const result = await runWeSceneAction(wsDir, args)
        sendJson(res, result.ok ? 200 : 500, result)
      },
    }), 'columbina-theme: WE Scene 激活')

    // Wallpaper Engine: 调节 Scene 音量。
    httpCtx.effect(() => server.register({
      kind: 'exact',
      path: `${ROUTE}/we/set-volume`,
      handler: async (req, res) => {
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 POST。' }); return }
        if (!isTrustedRequest(req)) { sendJson(res, 403, { ok: false, error: '拒绝跨站操作。' }); return }
        const bodyRes = await readBody(req, 4096)
        if (!bodyRes.ok) { sendJson(res, 413, { ok: false, error: '请求体过大。' }); return }
        let payload = {}
        try { payload = JSON.parse(bodyRes.body || '{}') } catch {}
        const volume = Math.max(0, Math.min(100, Math.round(Number(payload.volume ?? 0) || 0)))
        const wsDir = resolveWeWorkshopDir() || PACKAGE_ROOT
        const result = await runWeSceneAction(wsDir, ['volume', String(volume)], 5000)
        sendJson(res, 200, { ok: true, volume, ...result })
      },
    }), 'columbina-theme: WE 音量')
  })

}

/** 编程入口：别的插件在 apply 里注册自己的调色板。 */
export function createPaletteRegistry() {
  return createRegistry(paletteDirsOf())
}

/** `createRegistry` 需要的目录，供编程入口复用。 */
function paletteDirsOf() {
  return {
    builtinDirs: [join(PACKAGE_ROOT, 'palettes')],
    scanExtra: [join(storageRoot(), 'themes')],
  }
}
