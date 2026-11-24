/**
 * Steam Wallpaper Engine (AppID 431960) 扫描、scene.pkg 解析与 Scene 窗口激活。
 *
 * 作为 dsh-columbina-theme 的可选扩展能力，仅在用户主动选择 WE 壁纸时生效，
 * 不影响原有的调色板、本地壁纸上传、启动动画与 WebGL 液态玻璃功能。
 */

import { execFile, execFileSync } from 'node:child_process'
import { closeSync, createReadStream, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ACTIVATE_PY = join(PACKAGE_ROOT, 'scripts', 'activate_we_scene.py')

export const WE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export const WE_MIME_TYPES = Object.freeze({
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
})

let weCache = null
let weCacheDirMtime = 0

/** 定位 Steam Wallpaper Engine 创意工坊 (431960) 目录。 */
export function resolveWeWorkshopDir() {
  const envDir = process.env.DSH_WE_WORKSHOP_DIR || process.env.AGY_WE_WORKSHOP_DIR
  if (envDir && existsSync(envDir)) return envDir

  const candidates = []
  if (process.platform === 'win32') {
    try {
      const regOut = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
        { encoding: 'utf8', timeout: 1500, windowsHide: true },
      )
      const m = regOut.match(/SteamPath\s+REG_SZ\s+(.+)/i)
      if (m && m[1]) {
        const steamRoot = m[1].trim().replace(/\//g, '\\')
        candidates.push(join(steamRoot, 'steamapps', 'workshop', 'content', '431960'))
        const vdfPath = join(steamRoot, 'steamapps', 'libraryfolders.vdf')
        if (existsSync(vdfPath)) {
          const vdf = readFileSync(vdfPath, 'utf8')
          for (const match of vdf.matchAll(/"path"\s+"([^"]+)"/g)) {
            const libPath = match[1].replace(/\\\\/g, '\\')
            candidates.push(join(libPath, 'steamapps', 'workshop', 'content', '431960'))
          }
        }
      }
    } catch {}

    for (const drive of ['C:', 'D:', 'E:', 'F:']) {
      candidates.push(join(drive, 'Program Files (x86)', 'Steam', 'steamapps', 'workshop', 'content', '431960'))
      candidates.push(join(drive, 'Program Files', 'Steam', 'steamapps', 'workshop', 'content', '431960'))
      candidates.push(join(drive, 'SteamLibrary', 'steamapps', 'workshop', 'content', '431960'))
      candidates.push(join(drive, 'Steam', 'steamapps', 'workshop', 'content', '431960'))
    }
  } else {
    const home = homedir()
    candidates.push(join(home, '.local', 'share', 'Steam', 'steamapps', 'workshop', 'content', '431960'))
    candidates.push(join(home, 'Library', 'Application Support', 'Steam', 'steamapps', 'workshop', 'content', '431960'))
  }

  const seen = new Set()
  for (const c of candidates) {
    const norm = normalize(c)
    if (seen.has(norm)) continue
    seen.add(norm)
    if (existsSync(norm)) return norm
  }
  return null
}

/** 从 scene.pkg 中探测内嵌的 MP4 / PNG / JPG 主媒体切片。 */
export function inspectScenePkg(pkgPath) {
  let fd = null
  try {
    const stat = statSync(pkgPath)
    if (!stat.isFile() || stat.size < 64) return null
    fd = openSync(pkgPath, 'r')
    const hdrBuf = Buffer.alloc(Math.min(65536, stat.size))
    const hdrRead = readSync(fd, hdrBuf, 0, hdrBuf.length, 0)
    if (hdrRead < 16) return null

    let pos = 0
    const verLen = hdrBuf.readUInt32LE(pos)
    pos += 4
    if (verLen > 64 || pos + verLen + 4 > hdrRead) return null
    pos += verLen
    const entryCount = hdrBuf.readUInt32LE(pos)
    pos += 4
    if (entryCount > 5000) return null

    const entries = []
    for (let i = 0; i < entryCount; i++) {
      if (pos + 4 > hdrRead) return null
      const nameLen = hdrBuf.readUInt32LE(pos)
      pos += 4
      if (nameLen > 512 || pos + nameLen + 8 > hdrRead) return null
      const name = hdrBuf.toString('utf8', pos, pos + nameLen)
      pos += nameLen
      const ofs = hdrBuf.readUInt32LE(pos)
      const sz = hdrBuf.readUInt32LE(pos + 4)
      pos += 8
      entries.push({ name, ofs, sz })
    }

    const dataBase = pos
    entries.sort((a, b) => b.sz - a.sz)
    const peekBuf = Buffer.alloc(16384)
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const jpgMagic = Buffer.from([0xff, 0xd8, 0xff])
    const ftypMagic = Buffer.from('ftyp', 'ascii')

    for (const e of entries.slice(0, 12)) {
      if (e.sz < 25000) continue
      const absStart = dataBase + e.ofs
      if (absStart >= stat.size) continue
      const toRead = Math.min(peekBuf.length, e.sz, stat.size - absStart)
      const r = readSync(fd, peekBuf, 0, toRead, absStart)
      const slice = peekBuf.subarray(0, r)

      const ftypIdx = slice.indexOf(ftypMagic)
      if (ftypIdx >= 4 && ftypIdx < 256) {
        const startOfs = absStart + ftypIdx - 4
        const len = Math.min(e.sz - (ftypIdx - 4), stat.size - startOfs)
        return { mediaKind: 'video', mime: 'video/mp4', offset: startOfs, length: len }
      }

      const pngIdx = slice.indexOf(pngMagic)
      if (pngIdx !== -1) {
        const startOfs = absStart + pngIdx
        const len = Math.min(e.sz - pngIdx, stat.size - startOfs)
        return { mediaKind: 'image', mime: 'image/png', offset: startOfs, length: len }
      }

      const jpgIdx = slice.indexOf(jpgMagic)
      if (jpgIdx !== -1) {
        const startOfs = absStart + jpgIdx
        const len = Math.min(e.sz - jpgIdx, stat.size - startOfs)
        return { mediaKind: 'image', mime: 'image/jpeg', offset: startOfs, length: len }
      }
    }
    return null
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try { closeSync(fd) } catch {}
    }
  }
}

/** 扫描本地 Steam Wallpaper Engine 创意工坊壁纸清单（带目录 mtime 缓存）。 */
export function scanWallpaperEngineItems(forceRefresh = false) {
  const wsDir = resolveWeWorkshopDir()
  if (!wsDir) return { workshopDir: null, items: [] }

  try {
    const dirMtime = statSync(wsDir).mtimeMs
    if (!forceRefresh && weCache && weCacheDirMtime === dirMtime) {
      return weCache
    }
    weCacheDirMtime = dirMtime
  } catch {}

  const items = []
  let entries = []
  try {
    entries = readdirSync(wsDir, { withFileTypes: true })
  } catch {
    return { workshopDir: wsDir, items: [] }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const id = entry.name
    if (!WE_ID_RE.test(id)) continue
    const itemDir = join(wsDir, id)
    const origPjPath = join(itemDir, '.agy_orig_project.json')
    const pjPath = existsSync(origPjPath) ? origPjPath : join(itemDir, 'project.json')
    if (!existsSync(pjPath)) continue

    try {
      const raw = readFileSync(pjPath, 'utf8').replace(/^\uFEFF/, '')
      const data = JSON.parse(raw)
      const rawType = String(data.type || 'scene').toLowerCase()
      if (rawType !== 'video' && rawType !== 'web' && rawType !== 'scene') continue

      let previewFile = String(data.preview || '').replace(/\\/g, '/')
      if (!previewFile || !existsSync(resolve(itemDir, previewFile))) {
        const fallback = ['preview.gif', 'preview.jpg', 'preview.png', 'preview.webp'].find((f) =>
          existsSync(join(itemDir, f)),
        )
        previewFile = fallback || ''
      }

      let mtimeMs = 0
      try { mtimeMs = statSync(itemDir).mtimeMs } catch {}
      const title = String(data.title || id).trim()

      if (rawType === 'video' || rawType === 'web') {
        const relFile = String(data.file || '').replace(/\\/g, '/')
        if (!relFile) continue
        const fullFile = resolve(itemDir, relFile)
        if (!fullFile.startsWith(itemDir + sep) || !existsSync(fullFile)) continue
        try { mtimeMs = Math.max(mtimeMs, statSync(fullFile).mtimeMs) } catch {}
        items.push({
          id,
          type: rawType,
          category: rawType,
          title,
          relFile,
          previewFile,
          mtimeMs,
        })
      } else {
        const pkgPath = join(itemDir, 'scene.pkg')
        const pkgInfo = existsSync(pkgPath) ? inspectScenePkg(pkgPath) : null
        if (pkgInfo) {
          try { mtimeMs = Math.max(mtimeMs, statSync(pkgPath).mtimeMs) } catch {}
          items.push({
            id,
            type: pkgInfo.mediaKind === 'video' ? 'video' : 'image',
            category: pkgInfo.mediaKind === 'video' ? 'scene-video' : 'scene',
            title,
            relFile: '__pkg__',
            previewFile,
            pkgSlice: pkgInfo,
            mtimeMs,
          })
        } else if (previewFile) {
          items.push({
            id,
            type: 'image',
            category: 'scene',
            title,
            relFile: previewFile,
            previewFile,
            mtimeMs,
          })
        }
      }
    } catch {}
  }

  items.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
  weCache = { workshopDir: wsDir, items }
  return weCache
}

/** 按字节切片流式输出 scene.pkg 内嵌媒体（支持 HTTP 206 Range）。 */
export function streamPkgSlice(req, res, pkgPath, slice) {
  const sliceOffset = slice.offset
  const total = slice.length
  const contentType = slice.mime || 'application/octet-stream'
  const rangeHeader = req.headers.range

  if (rangeHeader) {
    const match = String(rangeHeader).match(/bytes=(\d*)-(\d*)/)
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), total - 1) : total - 1
      if (start >= total || start > end || !Number.isFinite(start) || !Number.isFinite(end)) {
        res.writeHead(416, { 'content-range': `bytes */${total}` })
        res.end()
        return
      }
      res.writeHead(206, {
        'content-range': `bytes ${start}-${end}/${total}`,
        'accept-ranges': 'bytes',
        'content-length': String(end - start + 1),
        'content-type': contentType,
        'cache-control': 'public, max-age=3600',
      })
      if (req.method === 'HEAD') { res.end(); return }
      const stream = createReadStream(pkgPath, { start: sliceOffset + start, end: sliceOffset + end })
      res.on('close', () => stream.destroy())
      stream.on('error', () => res.destroy())
      stream.pipe(res)
      return
    }
  }

  res.writeHead(200, {
    'accept-ranges': 'bytes',
    'content-length': String(total),
    'content-type': contentType,
    'cache-control': 'public, max-age=3600',
  })
  if (req.method === 'HEAD') { res.end(); return }
  const stream = createReadStream(pkgPath, { start: sliceOffset, end: sliceOffset + total - 1 })
  res.on('close', () => stream.destroy())
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}

/** 解析当前系统中可用的 Python 可执行文件。 */
function resolvePythonExe() {
  const candidates = ['C:\\Python314\\python.exe', 'python', 'python3']
  return candidates.find((p) => p === 'python' || p === 'python3' || existsSync(p)) || 'python'
}

/** 调用 scripts/activate_we_scene.py 控制离屏 Wallpaper Engine Scene 窗口（仅 Windows 有效）。 */
export function runWeSceneAction(wsDir, args, timeoutMs = 25000) {
  return new Promise((resolvePromise) => {
    if (process.platform !== 'win32' || !existsSync(ACTIVATE_PY)) {
      resolvePromise({ ok: false, error: 'Scene live capture is only supported on Windows.' })
      return
    }
    const pyExe = resolvePythonExe()
    execFile(pyExe, [ACTIVATE_PY, wsDir, ...args], { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        resolvePromise({ ok: false, error: String(stderr || err.message || 'Python execution failed') })
        return
      }
      try {
        const parsed = JSON.parse(String(stdout || '').trim())
        resolvePromise(parsed)
      } catch {
        resolvePromise({ ok: false, error: 'Invalid response from activate_we_scene.py' })
      }
    })
  })
}
