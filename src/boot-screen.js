/**
 * 启动动画的脚本**文本**（不是模块）。
 *
 * 它在 shell 的模块脚本之前执行，所以不能 import、不能依赖任何页面状态；
 * 整体包在 try/catch 里，启动脚本绝不能把宿主页面搞挂。
 *
 * 形态照抄 boot-animation 的 src/boot-screen.js：IIFE、只用 var、
 * **全文不含反引号**（外层虽然是模板字符串，内层一律单引号拼接），
 * 不用 innerHTML，DOM 全部 createElement。
 *
 * 行为上是「视频为主 + CSS 回落」：
 *   第 0 帧就画出 CSS 版四瓣花（零依赖零等待），再异步升级成视频；
 *   任何一步失败都留在 CSS 版，绝不出现空白。
 */

/** 注入到 index 的启动脚本源码。 */
export const BOOT_SCREEN_SOURCE = `(function () {
  'use strict'
  var cfg = globalThis.__COLUMBINA_BOOT_CFG__
  if (!cfg || typeof cfg !== 'object') return
  if (globalThis.__COLUMBINA_BOOT__) return

  function num(value, fallback, min, max) {
    var parsed = Number(value)
    if (!isFinite(parsed)) return fallback
    return Math.max(min, Math.min(max, Math.round(parsed)))
  }

  // 上界全部写死在这里：启动路径上每个等待都必须有尽头，
  // 否则条件一旦不满足就会永久停在动画上。
  var FADE_MS = num(cfg.fadeMs, 2000, 200, 5000)
  var HOLD_MS = num(cfg.holdMs, 15000, 1000, 60000)
  var RETRY_MS = 6000
  var POLL_MS = 120
  var ENTER_GRACE_MS = 100

  var reduced = false
  try {
    reduced = !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches)
  } catch (error) { reduced = false }

  var startedAt = Date.now()
  var parts = null
  var video = null
  var poll = 0
  var timers = []
  var revealed = false
  var clipDone = false
  var ready = false
  var entered = false
  var mediaTried = false
  var mediaLoading = true
  var lastStall = 'init'

  function later(fn, ms) {
    var id = globalThis.setTimeout(fn, ms)
    timers.push(id)
    return id
  }

  function clearAll() {
    for (var i = 0; i < timers.length; i += 1) globalThis.clearTimeout(timers[i])
    timers = []
    if (poll) { globalThis.clearInterval(poll); poll = 0 }
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined) node.textContent = text
    return node
  }

  // 四瓣花：外环 + 两片花瓣 + 花心。纯描边，颜色跟随品牌色。
  function mark() {
    var NS = 'http://www.w3.org/2000/svg'
    var svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('class', 'cbt-boot-mark')
    svg.setAttribute('viewBox', '0 0 120 120')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('aria-hidden', 'true')
    var shapes = [
      ['circle', { class: 'cbt-boot-ring', cx: '60', cy: '60', r: '45', stroke: 'currentColor', 'stroke-width': '1.2', opacity: '0.35' }],
      ['path', { class: 'cbt-boot-petal', d: 'M60 12c12 14 19 29 19 48s-7 34-19 48c-12-14-19-29-19-48s7-34 19-48Z', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linejoin': 'round' }],
      ['path', { class: 'cbt-boot-petal cbt-boot-petal-b', d: 'M12 60c14-12 29-19 48-19s34 7 48 19c-14 12-29 19-48 19s-34-7-48-19Z', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linejoin': 'round' }],
      ['circle', { class: 'cbt-boot-core', cx: '60', cy: '60', r: '6.5', fill: 'currentColor' }],
    ]
    for (var i = 0; i < shapes.length; i += 1) {
      var node = document.createElementNS(NS, shapes[i][0])
      var attrs = shapes[i][1]
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key])
      }
      svg.appendChild(node)
    }
    return svg
  }

  function build() {
    var root = el('div', 'cbt-boot')
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-label', 'DSH 启动动画')
    root.setAttribute('data-state', 'idle')
    root.setAttribute('data-hint', '1')
    if (typeof cfg.clipSrc === 'string' && cfg.clipSrc !== '') {
      root.setAttribute('data-has-video', '1')
    }

    var fallback = el('div', 'cbt-boot-fallback')
    fallback.appendChild(mark())
    root.appendChild(fallback)

    var veil = el('div', 'cbt-boot-veil')
    root.appendChild(veil)

    var ui = el('div', 'cbt-boot-ui')
    ui.appendChild(el('div', 'cbt-boot-title', 'DeepSeek Harness'))
    var bar = el('div', 'cbt-boot-bar')
    bar.appendChild(el('i', null))
    ui.appendChild(bar)
    var hint = el('div', 'cbt-boot-hint', '点击任意位置或按 Esc 跳过')
    ui.appendChild(hint)
    root.appendChild(ui)

    return { root: root, fallback: fallback, ui: ui, hint: hint, bar: bar }
  }

  function setState(next) {
    if (parts) parts.root.setAttribute('data-state', next)
  }

  function setHint(text) {
    if (parts) parts.hint.textContent = text
  }

  /** 交接：淡出整层，等 span 之后再摘掉节点。 */
  function enter(fadeMs) {
    if (entered || !parts) return
    entered = true
    mediaLoading = false
    clearAll()
    try { globalThis.removeEventListener('keydown', onKeyDown) } catch (error) {}

    var span = typeof fadeMs === 'number' && fadeMs > 0
      ? Math.max(Math.min(fadeMs, FADE_MS), 120)
      : FADE_MS

    var detached = revealed && video !== null && !video.paused && !video.ended
      && document.body && document.body.contains(video)
      ? video
      : null
    video = null

    if (detached !== null) {
      detached.style.position = 'fixed'
      detached.style.inset = '0'
      detached.style.width = '100%'
      detached.style.height = '100%'
      detached.style.objectFit = 'cover'
      detached.style.transition = 'opacity ' + String(span / 2 / 1000) + 's ease'
      detached.style.pointerEvents = 'none'
      detached.style.zIndex = '2147483646'
      document.body.appendChild(detached)
      later(function () { detached.style.opacity = '0' }, 0)
      later(function () {
        try { detached.pause() } catch (error) { /* 已停 */ }
        if (detached.parentNode) detached.parentNode.removeChild(detached)
      }, span + 1300)
    }

    parts.root.style.transitionDuration = String(span / 1000) + 's'
    setState('leaving')
    later(function () {
      if (parts && parts.root.parentNode) parts.root.parentNode.removeChild(parts.root)
      parts = null
    }, span + ENTER_GRACE_MS)
  }

  /** 界面已经能接受交互了 —— 由客户端插件调用。 */
  function clientReady() {
    if (ready) return false
    ready = true
    if (parts) {
      parts.root.setAttribute('data-state', 'ready')
      setHint('点击任意位置或按 Esc 跳过')
    }
    // 只有在没有短片或短片已经播放完毕时才直接进入；如果视频正在加载或播放中，等待其播放
    if (!mediaLoading && (clipDone || video === null)) {
      enter(FADE_MS)
    }
    return true
  }

  function press() {
    if (entered) return
    mediaLoading = false
    enter(Math.min(FADE_MS, 260))
  }

  function wireRoot(root) {
    if (!root) return
    root.addEventListener('pointerdown', function () {
      press()
    }, true)
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter') {
      press()
    }
  }

  function giveUp(reason) {
    lastStall = reason
    mediaLoading = false
    setHint('')
    if (parts && parts.root) parts.root.removeAttribute('data-has-video')
    if (video !== null) {
      try { video.pause() } catch (error) { /* 已停 */ }
      if (video.parentNode) video.parentNode.removeChild(video)
      video = null
    }
    if (poll) { globalThis.clearInterval(poll); poll = 0 }
    clipDone = true
    if (ready) {
      enter(FADE_MS)
    } else {
      later(function () {
        if (!entered) {
          if (ready) enter(FADE_MS)
          else setHint('点击任意位置进入')
        }
      }, 1200)
    }
  }

  /** 有解码出来的画面才算数——play() resolve 不代表有画面。 */
  function hasPicture() {
    if (video === null) return false
    if (video.readyState < 2) return false
    return !video.paused || video.currentTime > 0
  }

  function reveal() {
    if (revealed || video === null || !parts) return
    revealed = true
    video.setAttribute('data-shown', '1')
    parts.root.setAttribute('data-media', 'on')
    lastStall = 'revealed'
  }

  function tryPlay() {
    if (video === null) return
    var played = video.play()
    if (played && typeof played.catch === 'function') {
      played.catch(function () { lastStall = 'play-refused' })
    }
  }

  function startMedia() {
    if (mediaTried) return
    mediaTried = true
    if (reduced) { lastStall = 'reduced-motion'; giveUp('reduced-motion'); return }
    if (typeof cfg.clipSrc === 'string' && cfg.clipSrc !== '') {
      mountVideo(cfg.clipSrc)
      return
    }
    var url = typeof cfg.clipsUrl === 'string' ? cfg.clipsUrl : ''
    if (url === '') { giveUp('no-manifest-url'); return }

    var request
    try {
      request = new XMLHttpRequest()
    } catch (error) { giveUp('no-xhr'); return }

    request.open('GET', url + (url.indexOf('?') >= 0 ? '&' : '?') + 't=' + String(Date.now()), true)
    request.responseType = 'text'
    request.onerror = function () { giveUp('manifest-error') }
    request.onreadystatechange = function () {
      if (request.readyState !== 4) return
      if (request.status < 200 || request.status >= 300) { giveUp('manifest-' + String(request.status)); return }
      var items
      try {
        items = JSON.parse(request.responseText).items
      } catch (error) { giveUp('manifest-parse'); return }
      if (!items || !items.length) { giveUp('pool-empty'); return }
      mountVideo(items[0].src)
    }
    try {
      request.send()
    } catch (error) { giveUp('manifest-send') }
  }

  function mountVideo(src) {
    if (!parts || entered) return
    video = document.createElement('video')
    // 静音起播：Chromium 不会自动播放带声音的媒体，不先静音根本起不来。
    video.muted = true
    video.defaultMuted = true
    video.setAttribute('muted', '')
    video.setAttribute('playsinline', '')
    video.setAttribute('preload', 'auto')
    video.setAttribute('aria-hidden', 'true')
    video.className = 'cbt-boot-media'
    // 刻意**不设 loop**：ended 是交接信号，循环的媒体永远不会触发它。
    video.addEventListener('ended', function () {
      clipDone = true
      mediaLoading = false
      enter(FADE_MS)
    })
    video.addEventListener('error', function () { giveUp('media-error') })
    parts.root.insertBefore(video, parts.root.firstChild)
    video.src = src
    tryPlay()

    var deadline = Date.now() + RETRY_MS
    poll = globalThis.setInterval(function () {
      if (entered) { globalThis.clearInterval(poll); poll = 0; return }
      if (hasPicture()) { reveal(); globalThis.clearInterval(poll); poll = 0; return }
      if (Date.now() > deadline) { giveUp('decode-timeout'); return }
      // 重试要一直挂着：play() 成功过一次不等于这次真有画面。
      if (video !== null && video.paused && video.readyState >= 1) tryPlay()
    }, POLL_MS)
  }

  function start() {
    if (!document.body) { later(start, 30); return }
    parts = build()
    wireRoot(parts.root)
    try { globalThis.addEventListener('keydown', onKeyDown) } catch (error) {}
    document.body.appendChild(parts.root)
    startedAt = Date.now()

    // 兜底一：按用户设定的停留上限自动淡出（最小 1s，绝不允许永久盖住页面）。
    later(function () { if (!entered) { lastStall = 'hold-timeout'; enter(FADE_MS) } }, HOLD_MS)
    // 兜底二：整段启动的总上限。
    later(function () { if (!entered) { lastStall = 'endless-timeout'; enter(FADE_MS) } }, Math.max(HOLD_MS + 3000, 8000))

    startMedia()
  }

  globalThis.__COLUMBINA_BOOT__ = {
    el: function () { return parts ? parts.root : null },
    clientReady: clientReady,
    dismiss: function () { enter(300) },
    preview: function (src) {
      clearAll()
      if (parts && parts.root && parts.root.parentNode) {
        parts.root.parentNode.removeChild(parts.root)
      }
      entered = false
      ready = false
      revealed = false
      clipDone = false
      mediaTried = true
      mediaLoading = true
      parts = build()
      wireRoot(parts.root)
      try { globalThis.addEventListener('keydown', onKeyDown) } catch (error) {}
      document.body.appendChild(parts.root)
      if (src) {
        mountVideo(src)
      } else {
        startMedia()
      }
    },
    // 诊断口：看不到状态就只能靠猜，而"没出现"的原因有五种。
    state: function () {
      return {
        entered: entered,
        ready: ready,
        revealed: revealed,
        clipDone: clipDone,
        mediaTried: mediaTried,
        lastStall: lastStall,
        hasVideo: video !== null,
        readyState: video === null ? null : video.readyState,
        currentTime: video === null ? null : video.currentTime,
        elapsedMs: Date.now() - startedAt,
        reducedMotion: reduced,
      }
    },
  }

  try {
    start()
  } catch (error) {
    if (globalThis.console && globalThis.console.error) {
      globalThis.console.error('[dsh-columbina-theme] 启动动画失败：', error)
    }
    if (parts && parts.root && parts.root.parentNode) parts.root.parentNode.removeChild(parts.root)
    parts = null
  }
})()`

/** 启动动画的样式，跟静态主题样式一起走 style 行。 */
export const BOOT_STYLE = [
  '.cbt-boot{position:fixed;inset:0;z-index:2147483647;overflow:hidden;',
  'background:rgb(var(--columbina-mask-rgb,21,21,23));',
  // 描边穿当前主题的主标签色：静态层已经把 --columbina-boot-fg 写好了，
  // 所以即使主题是深色，启动动画也不会是那块写死的紫。
  'color:var(--columbina-boot-fg,#8a6fa8);',
  'cursor:pointer;-webkit-user-select:none;user-select:none;',
  'opacity:1;transition:opacity 2s ease}',
  '.cbt-boot[data-state=leaving]{opacity:0;pointer-events:none!important}',
  '.cbt-boot-media{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;',
  'background:transparent;opacity:0;transition:opacity 1.1s ease}',
  '.cbt-boot-media[data-shown="1"]{opacity:1}',
  // 视频上来之后把 CSS 版收掉，两者只留一个；若已配置启动视频，首帧即隐藏手画 CSS。
  '.cbt-boot[data-has-video="1"] .cbt-boot-fallback{display:none}',
  '.cbt-boot[data-media=on] .cbt-boot-fallback{opacity:0}',
  '.cbt-boot-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;',
  'transition:opacity .8s ease}',
  '.cbt-boot-veil{position:absolute;inset:0;pointer-events:none;',
  'background:radial-gradient(circle at 50% 42%,rgba(0,0,0,0) 0%,rgba(0,0,0,.35) 78%,rgba(0,0,0,.6) 100%)}',
  '.cbt-boot-mark{width:104px;height:104px;overflow:visible}',
  '.cbt-boot-ring{stroke-dasharray:283;stroke-dashoffset:283;animation:cbt-draw 1100ms cubic-bezier(.4,0,.2,1) 80ms forwards}',
  '.cbt-boot-petal{stroke-dasharray:230;stroke-dashoffset:230;animation:cbt-draw 900ms cubic-bezier(.4,0,.2,1) forwards}',
  '.cbt-boot-petal-b{animation-delay:120ms}',
  '.cbt-boot-core{opacity:0;animation:cbt-pop 640ms cubic-bezier(.34,1.56,.64,1) 520ms forwards}',
  '.cbt-boot-ui{position:absolute;left:0;right:0;bottom:56px;display:flex;flex-direction:column;',
  'align-items:center;gap:16px;pointer-events:none}',
  '.cbt-boot-title{font:600 15px/1.2 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;',
  'letter-spacing:.34em;text-transform:uppercase;color:var(--dsw-alias-label-primary,#eaf1fc);',
  'opacity:0;animation:cbt-rise 620ms cubic-bezier(.22,.61,.36,1) 360ms forwards}',
  '.cbt-boot-bar{position:relative;width:184px;height:2px;border-radius:999px;',
  'background:rgba(127,127,127,.28);overflow:hidden;opacity:0;animation:cbt-rise 480ms ease 520ms forwards}',
  '.cbt-boot-bar i{position:absolute;top:0;bottom:0;left:0;width:40%;border-radius:999px;',
  'background:currentColor;animation:cbt-sweep 1400ms cubic-bezier(.5,0,.5,1) infinite}',
  '.cbt-boot-hint{font:400 12px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;',
  'letter-spacing:.08em;color:var(--dsw-alias-label-secondary,#b7c5da);min-height:18px}',
  '.cbt-boot[data-state=ready] .cbt-boot-bar i{animation-duration:700ms}',
  '@keyframes cbt-draw{to{stroke-dashoffset:0}}',
  '@keyframes cbt-pop{to{opacity:1}}',
  '@keyframes cbt-rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',
  '@keyframes cbt-sweep{0%{transform:translateX(-110%)}100%{transform:translateX(360%)}}',
  // 尊重系统设置：动画全停，静态帧留着。
  '@media (prefers-reduced-motion: reduce){',
  '.cbt-boot *{animation:none!important}',
  '.cbt-boot-ring,.cbt-boot-petal{stroke-dashoffset:0}',
  '.cbt-boot-core,.cbt-boot-title,.cbt-boot-bar{opacity:1}',
  '.cbt-boot-bar i{display:none}',
  '}',
].join('')
