/**
 * 主题 token 与 CSS 的生成。
 *
 * 公式逐行照抄 columbina 的 host 侧（src/index.js:488-620），包括那些看起来
 * 奇怪的常量：输入框固定 0.8 透明度、侧栏不透明、fontColor 派生 0.82/0.6。
 * 换掉它们会让观感偏离原作。
 *
 * 与原版的一处不同：原版 host 和 client 各存一份公式（它的 README 专门提醒
 * 两边必须同步），这里只在 host 算一次，客户端直接消费算好的结果。
 */

import { BASE_LABELS, MASK_RGB, SEAT_RGB, hexToRgb, hexToRgba, isHex } from './palettes.js'

/** 蒙版不透明度夹到 0..1；脏值退回 columbina 的默认 0.45。 */
export function clampMask(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0.45
  return Math.max(0, Math.min(1, parsed))
}

/**
 * 表面 token，照抄 surfaceTokens(maskAlpha, inputColor, sidebarColor)。
 *
 * 注意输入框是 `rgba(..., 0.8)`（两个 scheme 都是），侧栏是 `rgb(...)`
 * 不带 alpha——侧栏必须不透明，否则它那 24px 的渐变会露成一条暗带。
 */
function surfaceTokens(scheme, maskAlpha, inputColor, sidebarColor) {
  const inputRgb = hexToRgb(inputColor, SEAT_RGB[scheme].input)
  const sidebarRgb = hexToRgb(sidebarColor, SEAT_RGB[scheme].sidebar)
  const a = String(maskAlpha)
  return scheme === 'light'
    ? {
        '--dsw-alias-bg-base': `rgba(255, 255, 255, ${a})`,
        '--dsw-specific-input-major': `rgba(${inputRgb}, 0.8)`,
        '--dsw-specific-tip': `rgba(245, 246, 247, ${a})`,
        '--dsw-specific-bubble': `rgba(237, 243, 254, ${a})`,
        '--dsw-specific-bubble-highlight': `rgba(211, 226, 255, ${a})`,
        '--dsw-specific-sidebar-fill': `rgb(${sidebarRgb})`,
      }
    : {
        '--dsw-alias-bg-base': `rgba(21, 21, 23, ${a})`,
        '--dsw-specific-input-major': `rgba(${inputRgb}, 0.8)`,
        '--dsw-specific-tip': `rgba(44, 44, 46, ${a})`,
        '--dsw-specific-bubble': `rgba(44, 44, 46, ${a})`,
        '--dsw-specific-bubble-highlight': `rgba(53, 54, 56, ${a})`,
        '--dsw-specific-sidebar-fill': `rgb(${sidebarRgb})`,
      }
}

/**
 * 标签 token，照抄 labelPair()。
 *
 * fontColor 合法时五个标签全由它派生（主色原样、次级 0.82、其余 0.6），
 * **两种 scheme 都用它**——这是原版的行为：自定义字体色一旦设了，
 * 明暗两边都用同一个色。
 */
function labelTokens(scheme, fontColor) {
  const base = BASE_LABELS[scheme]
  if (!isHex(fontColor)) {
    return {
      '--dsw-alias-label-primary': base.primary,
      '--dsw-alias-label-secondary': base.secondary,
      '--dsw-alias-label-tertiary': base.tertiary,
      '--dsw-alias-label-caption': base.tertiary,
      '--dsw-alias-label-dimmed': base.tertiary,
    }
  }
  const color = fontColor.trim()
  const soft = hexToRgba(color, 0.82)
  const faint = hexToRgba(color, 0.6)
  return {
    '--dsw-alias-label-primary': color,
    '--dsw-alias-label-secondary': soft,
    '--dsw-alias-label-tertiary': faint,
    '--dsw-alias-label-caption': faint,
    '--dsw-alias-label-dimmed': faint,
  }
}

/**
 * 生成 `{ [cssVar]: { light, dark } }`。
 *
 * 这个形状直接喂给客户端的 `ctx.theme.overrideTokens(source, tokens)`
 * （主题运行时要求每个 token 给 light/dark 一对），同时也是首帧
 * 静态样式表的数据源——两端同一份数据，不会漂移。
 */
export function buildTokens(palette, maskOpacity) {
  const mask = clampMask(maskOpacity)
  const light = {
    ...surfaceTokens('light', mask, palette.light.inputColor, palette.light.sidebarColor),
    ...labelTokens('light', palette.light.fontColor),
  }
  const dark = {
    ...surfaceTokens('dark', mask, palette.dark.inputColor, palette.dark.sidebarColor),
    ...labelTokens('dark', palette.dark.fontColor),
  }
  const names = new Set([...Object.keys(light), ...Object.keys(dark)])
  const out = {}
  for (const name of names) {
    out[name] = { light: light[name] ?? '', dark: dark[name] ?? '' }
  }
  return out
}

/** 蒙版 RGB：palette 的 maskColor 合法就用它，否则用隐式底色。 */
function maskRgb(palette, scheme) {
  return hexToRgb(palette[scheme].maskColor, MASK_RGB[scheme])
}

/** 启动瞬间的实底：不能用带 alpha 的 bg-base，否则会透出黑。 */
export function bootBackground(palette, scheme) {
  const rgb = maskRgb(palette, scheme)
  return `rgb(${rgb})`
}

/** `selector{k:v;k:v}`，无空格——照抄 tokenBlock 的写法，省字节。 */
function tokenBlock(selector, tokens) {
  const body = Object.entries(tokens).map(([name, value]) => `${name}:${value}`).join(';')
  return `${selector}{${body}}`
}

/** 壁纸值：拿得到就用 `url("…")`，否则 `none`。 */
export function wallpaperValue(url) {
  return typeof url === 'string' && url !== '' ? `url("${url}")` : 'none'
}

/**
 * 首帧静态样式。
 *
 * 选择器用 `html body` 而不是 `body`：columbina 用这个提权，让静态层能压过
 * DSH 自己的基础规则，同时主题运行时写的**行内**变量仍然能盖过这一层。
 *
 * 走 `webserver/index-inject` 的结构化行——Electron 端不会执行
 * `webServer.tapIndex`，只有这张表能同时送到 Web 与桌面端。
 */
export function buildStaticCss(palette, options) {
  const mask = clampMask(options?.maskOpacity)
  const lightTokens = {
    ...surfaceTokens('light', mask, palette.light.inputColor, palette.light.sidebarColor),
    ...labelTokens('light', palette.light.fontColor),
  }
  const darkTokens = {
    ...surfaceTokens('dark', mask, palette.dark.inputColor, palette.dark.sidebarColor),
    ...labelTokens('dark', palette.dark.fontColor),
  }

  const layers = [
    '/* dsh-columbina-theme */',
    // 启动动画在 React 之前就要用色，所以这几个值必须进静态层。
    // `--columbina-boot-fg` 让动画的描边穿当前主题的色，而不是写死一个紫。
    `:root{--columbina-bg-image:${wallpaperValue(options?.lightWallpaper)};--columbina-mask-alpha:${String(mask)};--columbina-mask-rgb:${maskRgb(palette, 'light')};--columbina-boot-fg:${lightTokens['--dsw-alias-label-primary']}}`,
    `body[data-ds-dark-theme]{--columbina-bg-image:${wallpaperValue(options?.darkWallpaper)};--columbina-mask-rgb:${maskRgb(palette, 'dark')};--columbina-boot-fg:${darkTokens['--dsw-alias-label-primary']}}`,
    // 壁纸在最底，蒙版压在上面，界面内容再压上去。z-index 为负，
    // 不需要给 body 造 stacking context。
    'body::before{content:"";position:fixed;inset:0;z-index:-2;background:var(--columbina-bg-image) center/cover no-repeat;pointer-events:none}',
    'body::after{content:"";position:fixed;inset:0;z-index:-1;background:rgba(var(--columbina-mask-rgb),var(--columbina-mask-alpha));pointer-events:none}',
    tokenBlock('html body', lightTokens),
    tokenBlock('html body[data-ds-dark-theme]', darkTokens),
    // Windows 标题栏全透以透出底层真实玻璃效果，与侧栏完全一致
    'html[data-windows-titlebar] [class$="_frame"]{background:transparent!important}',
    'html[data-windows-titlebar] [class$="_frame"]::before{background:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;border-bottom:1px solid rgba(255,255,255,0.08)!important}',
  ]

  if (options?.activeTitle !== false) {
    layers.push(
      'body[data-columbina-title="on"] [role="treeitem"][aria-selected="true"]{background:linear-gradient(90deg,rgba(126,170,255,0.32),rgba(126,170,255,0.12) 55%,rgba(126,170,255,0.04))!important}',
      '@supports ((-webkit-background-clip:text) or (background-clip:text)){',
      'body[data-columbina-title="on"] [role="treeitem"][aria-selected="true"]>span[class$="_title"]{background:linear-gradient(92deg,#8ecbff 0%,#b9a8ff 48%,#eef4ff 100%);-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:600;filter:drop-shadow(0 0 6px rgba(126,170,255,0.5))}',
      '}',
    )
  }

  return layers.join('')
}

/** 标记当前会话标题是否启用特效的启动脚本，照抄原版的一行做法。 */
export const TITLE_BOOT_SCRIPT =
  'document.body&&document.body.setAttribute(\'data-columbina-title\',\'on\')'
