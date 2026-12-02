/**
 * dsh-columbina-theme —— Client 半（浏览器）。
 *
 * 手写的 ModuleLoader 包：没有构建步骤，依赖只能 require('react')。
 *
 * 分工：
 *   - 主题 token 由 **Host 算好**，这里只负责应用（`ctx.theme.overrideTokens`），
 *     所以配色公式只有一份，两端不可能漂移；
 *   - 皮肤层（壁纸 + 蒙版 + 玻璃）在这里注入，因为它需要在文案/语言/明暗
 *     变化时重建；
 *   - 设置卡片注册到 `settings.general.item` 与 `plugins.bundle.config`。
 */

window.__ModuleLoader__.load({
  // DSH 按 package.json 的 name 加载前端模块，作用域也必须匹配。
  id: '@scottlc/dsh-columbina-theme',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports

    const React = require('react')
    const h = React.createElement

    /** 与 Host 约定的路由前缀。 */
    const ROUTE = '/api/dsh-columbina-theme'
    /** overrideTokens 的层名；同名即替换，不会叠层。 */
    const SOURCE = 'dsh-columbina-theme'
    /** 通用设置卡片的稳定标识，独立于前端模块 ID。 */
    const CARD_ID = 'dsh-columbina-theme'
    /**
     * 包名。keyed slot（`plugins.bundle.config` / `settings.plugin.item`）的 key
     * 必须是**包名**而不是入口 id：宿主渲染时用 `entryKey: pkg.name` 去匹配注册，
     * 改名却漏改这里，插件页那整块配置区就不会渲染（不是空卡片，是压根没有）。
     */
    const PACKAGE_NAME = '@scottlc/dsh-columbina-theme'
    /** 文案命名空间。与内置的 `settings.theme` 区分开。 */
    const NS = 'settings.columbinaTheme'

    const FOLLOW_ID = 'follow'
    const CUSTOM_ID = 'custom'

    // ———————————————————————— 状态 ————————————————————————

    /**
     * 全局共享的一份状态。
     *
     * 卡片可能同时挂在设置页和插件详情页，两个实例必须看到同一份数据；
     * 放模块级比各自 fetch 更简单，也避免了"改一处另一处不刷新"。
     */
    const store = {
      state: null,
      loading: false,
      saving: false,
      error: '',
      listeners: new Set(),
    }

    function emit() {
      for (const listener of store.listeners) {
        try { listener() } catch { /* 单个订阅者出错不影响其他 */ }
      }
    }

    function subscribe(listener) {
      store.listeners.add(listener)
      return () => { store.listeners.delete(listener) }
    }

    function patchLocal(patch) {
      if (store.state === null) return
      const next = { ...store.state, settings: { ...store.state.settings, ...patch } }
      store.state = next
      emit()
    }

    async function loadState() {
      store.loading = true
      emit()
      try {
        const response = await fetch(`${ROUTE}/state`, { cache: 'no-store' })
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        store.state = await response.json()
        store.error = ''
      } catch (error) {
        store.error = error?.message ?? String(error)
      } finally {
        store.loading = false
        emit()
      }
      return store.state
    }

    async function savePatch(patch) {
      patchLocal(patch)
      store.saving = true
      emit()
      try {
        const response = await fetch(`${ROUTE}/config`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok || payload === null || payload.ok !== true) {
          throw new Error(payload?.error ?? `HTTP ${String(response.status)}`)
        }
        store.state = payload
        store.error = ''
        return true
      } catch (error) {
        store.error = error?.message ?? String(error)
        return false
      } finally {
        store.saving = false
        emit()
      }
    }

    // ———————————————————————— 应用 ————————————————————————

    /** 当前深色与否；读 body 上的标记，跟 DSH 自己的判定保持一致。 */
    function isDark() {
      try {
        return document.body?.hasAttribute('data-ds-dark-theme') === true
      } catch {
        return false
      }
    }

    function scheme() {
      return isDark() ? 'dark' : 'light'
    }

    /**
     * 把算好的 token 交给主题运行时。
     *
     * `overrideTokens` 要求每个 token 给 `{ light, dark }` 一对；同名来源
     * 再次调用会**替换**那一层，所以不需要自己清旧的。
     */
    function applyThemeTokens(ctx, tokens) {
      const theme = ctx?.theme ?? null
      if (theme === null || typeof theme.overrideTokens !== 'function') return null
      try {
        return theme.overrideTokens(SOURCE, tokens) ?? null
      } catch (error) {
        console.warn('[dsh-columbina-theme] token 覆盖失败：', error)
        return null
      }
    }

    // ———————————————————————— WebGL 物理液态玻璃光学引擎 ————————————————————————
    const VS_SRC = `
      attribute vec2 a_pos;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `

    const FS_SRC = `
      precision mediump float;

      uniform sampler2D u_texture;
      uniform vec2 u_resolution;

      // Layer 1
      uniform float u_sidebar_width_px;
      uniform float u_header_height_px;
      uniform int u_has_chat;
      uniform vec4 u_chat_rect;
      uniform float u_chat_radius;
      uniform int u_has_header;
      uniform vec4 u_header_rect;
      uniform float u_l1_blur;
      uniform float u_l1_opacity;
      uniform float u_chat_blur;
      uniform float u_chat_opacity;

      // Layer 2
      #define MAX_LENSES 64
      uniform vec4 u_lenses[MAX_LENSES];
      uniform float u_lens_radii[MAX_LENSES];
      uniform int u_lens_count;

      uniform float u_time;
      uniform float u_ior;
      uniform float u_bulge;
      uniform float u_dispersion;
      uniform float u_bevel_width;
      uniform float u_lens_blur;
      uniform float u_darkening;
      uniform float u_rim_intensity;
      uniform float u_light_angle;
      uniform float u_vibrancy;
      uniform float u_ripple_amp;

      // Layer 0: 背景流体
      uniform int u_bg_liquid_enabled;
      uniform int u_bg_liquid_mode; // 0: stream, 1: waves, 2: aurora
      uniform float u_bg_amp;
      uniform float u_bg_scale;
      uniform float u_bg_speed;
      uniform float u_bg_dispersion;

      uniform vec4 u_ripple0;
      uniform vec4 u_ripple1;

      float sdRoundedBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
      }

      vec2 hash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
      }

      float snoise(vec2 p) {
        const float K1 = 0.366025404;
        const float K2 = 0.211324865;
        vec2 i = floor(p + (p.x + p.y) * K1);
        vec2 a = p - i + (i.x + i.y) * K2;
        vec2 o = step(a.yx, a.xy);
        vec2 b = a - o + K2;
        vec2 c = a - 1.0 + 2.0 * K2;
        vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
        vec3 n = h * h * h * h * vec3(dot(a, hash22(i)), dot(b, hash22(i + o)), dot(c, hash22(i + 1.0)));
        return dot(n, vec3(70.0));
      }

      vec2 streamFlow(vec2 uv, float t) {
        if (u_bg_amp <= 0.0001) return vec2(0.0);
        vec2 p = uv * max(u_bg_scale, 0.1) * 1.6;
        vec2 q = vec2(
          snoise(p * 0.85 + vec2(t * 0.35, t * 0.20)),
          snoise(p * 0.85 + vec2(-t * 0.25, t * 0.30))
        );
        vec2 r = vec2(
          snoise((p + q * 0.85) * 1.5 + vec2(t * 0.45, -t * 0.40)),
          snoise((p + q * 0.85) * 1.5 + vec2(-t * 0.35, t * 0.50))
        );
        return (q * 0.65 + r * 0.35) * 0.055 * u_bg_amp;
      }

      vec2 waveFlow(vec2 uv, float t) {
        if (u_bg_amp <= 0.0001) return vec2(0.0);
        float freq = 12.0 * max(u_bg_scale, 0.2);
        float w1 = sin(uv.x * freq + t * 2.2 + sin(uv.y * freq * 0.5 + t));
        float w2 = cos(uv.y * freq * 0.8 - t * 1.8 + cos(uv.x * freq * 0.6 - t));
        float w3 = sin((uv.x + uv.y) * freq * 0.7 + t * 1.5);
        return vec2(w1 + w3 * 0.5, w2 + w3 * 0.5) * 0.022 * u_bg_amp;
      }

      vec2 auroraFlow(vec2 uv, float t) {
        if (u_bg_amp <= 0.0001) return vec2(0.0);
        vec2 p = uv * 2.2;
        float a1 = sin(p.x * 2.0 + t * 0.8) + cos(p.y * 3.0 - t * 0.6);
        float a2 = cos(p.x * 1.5 - t * 0.5) + sin(p.y * 2.5 + t * 0.9);
        vec2 n = vec2(
          snoise(uv * 1.5 + vec2(t * 0.2, -t * 0.15)),
          snoise(uv * 1.5 + vec2(-t * 0.15, t * 0.2))
        );
        return (vec2(a1, a2) * 0.015 + n * 0.035) * u_bg_amp;
      }

      vec2 calcBgFlow(vec2 uv, float t) {
        if (u_bg_liquid_enabled != 1 || u_bg_amp <= 0.0001) return vec2(0.0);
        if (u_bg_liquid_mode == 1) return waveFlow(uv, t);
        if (u_bg_liquid_mode == 2) return auroraFlow(uv, t);
        return streamFlow(uv, t);
      }

      vec3 sampleGaussianFrosted(vec2 baseUv, float blurPx, vec2 fragCoord) {
        if (blurPx <= 0.2) {
          return texture2D(u_texture, vec2(baseUv.x, 1.0 - baseUv.y)).rgb;
        }
        vec2 step = vec2((blurPx * 3.5) / u_resolution.x, (blurPx * 3.5) / u_resolution.y);
        vec2 noise = hash22(fragCoord * 0.8) * step * 0.50;
        vec2 centerUv = baseUv + noise;

        vec3 acc = vec3(0.0);
        float totalW = 0.0;

        acc += texture2D(u_texture, vec2(centerUv.x, 1.0 - centerUv.y)).rgb * 0.2270;
        totalW += 0.2270;

        vec2 s1 = step * 0.38;
        acc += texture2D(u_texture, vec2(centerUv.x + s1.x, 1.0 - centerUv.y)).rgb * 0.0790;
        acc += texture2D(u_texture, vec2(centerUv.x - s1.x, 1.0 - centerUv.y)).rgb * 0.0790;
        acc += texture2D(u_texture, vec2(centerUv.x, 1.0 - (centerUv.y + s1.y))).rgb * 0.0790;
        acc += texture2D(u_texture, vec2(centerUv.x, 1.0 - (centerUv.y - s1.y))).rgb * 0.0790;
        totalW += 0.3160;

        vec2 s2 = step * 0.53;
        acc += texture2D(u_texture, vec2(centerUv.x + s2.x, 1.0 - (centerUv.y + s2.y))).rgb * 0.0700;
        acc += texture2D(u_texture, vec2(centerUv.x - s2.x, 1.0 - (centerUv.y + s2.y))).rgb * 0.0700;
        acc += texture2D(u_texture, vec2(centerUv.x - s2.x, 1.0 - (centerUv.y - s2.y))).rgb * 0.0700;
        acc += texture2D(u_texture, vec2(centerUv.x + s2.x, 1.0 - (centerUv.y - s2.y))).rgb * 0.0700;
        totalW += 0.2800;

        vec2 s3 = step * 0.92;
        acc += texture2D(u_texture, vec2(centerUv.x + s3.x * 0.924, 1.0 - (centerUv.y + s3.y * 0.383))).rgb * 0.0442;
        acc += texture2D(u_texture, vec2(centerUv.x - s3.x * 0.924, 1.0 - (centerUv.y + s3.y * 0.383))).rgb * 0.0442;
        acc += texture2D(u_texture, vec2(centerUv.x - s3.x * 0.383, 1.0 - (centerUv.y - s3.y * 0.924))).rgb * 0.0442;
        acc += texture2D(u_texture, vec2(centerUv.x + s3.x * 0.383, 1.0 - (centerUv.y - s3.y * 0.924))).rgb * 0.0442;
        totalW += 0.1770;

        return acc / totalW;
      }

      vec3 sampleBackdrop(vec2 uvSample, vec2 fragPxSample, float blurPx) {
        vec3 color = blurPx > 0.2
          ? sampleGaussianFrosted(uvSample, blurPx, fragPxSample)
          : texture2D(u_texture, vec2(uvSample.x, 1.0 - uvSample.y)).rgb;
        if (u_l1_opacity > 0.001) {
          color = mix(color, vec3(0.04, 0.07, 0.12), clamp(u_l1_opacity, 0.0, 0.95));
        }
        return color;
      }

      vec3 sampleDispersed(vec2 uv, vec2 offset, float dispersion) {
        vec2 uvR = clamp(uv + offset * (1.0 - dispersion), 0.001, 0.999);
        vec2 uvG = clamp(uv + offset, 0.001, 0.999);
        vec2 uvB = clamp(uv + offset * (1.0 + dispersion), 0.001, 0.999);
        return vec3(
          texture2D(u_texture, vec2(uvR.x, 1.0 - uvR.y)).r,
          texture2D(u_texture, vec2(uvG.x, 1.0 - uvG.y)).g,
          texture2D(u_texture, vec2(uvB.x, 1.0 - uvB.y)).b
        );
      }

      void main() {
        vec2 fragPx = gl_FragCoord.xy;
        vec2 uv = fragPx / u_resolution;
        vec2 flowOffset = vec2(0.0);
        if (u_bg_liquid_enabled == 1) {
          flowOffset = calcBgFlow(uv, u_time * u_bg_speed);
        }
        vec2 backdropUv = clamp(uv + flowOffset, 0.001, 0.999);
        float activeDispersion = u_bg_liquid_mode == 2 ? max(u_bg_dispersion, 0.035) : u_bg_dispersion;

        vec3 color = sampleDispersed(backdropUv, flowOffset, activeDispersion);
        float bestD = 10000.0;
        vec2 bestCenter = vec2(0.0);
        vec2 bestHalf = vec2(0.0);
        float bestRadius = 0.0;

        for (int i = 0; i < MAX_LENSES; i++) {
          if (i >= u_lens_count) break;
          float d = sdRoundedBox(fragPx - u_lenses[i].xy, u_lenses[i].zw, u_lens_radii[i]);
          if (d < bestD) {
            bestD = d;
            bestCenter = u_lenses[i].xy;
            bestHalf = u_lenses[i].zw;
            bestRadius = u_lens_radii[i];
          }
        }

        float chatDist = u_has_chat == 1 ? sdRoundedBox(fragPx - u_chat_rect.xy, u_chat_rect.zw, u_chat_radius) : 10000.0;
        float headerDist = u_has_header == 1 ? sdRoundedBox(fragPx - u_header_rect.xy, u_header_rect.zw, 0.0) : 10000.0;
        if (u_sidebar_width_px > 10.0 && fragPx.x <= u_sidebar_width_px) {
          // 左侧栏：Layer 1 统一高斯毛玻璃
          color = sampleBackdrop(backdropUv, fragPx, u_l1_blur);
        } else if (u_header_height_px > 5.0 && fragPx.y >= (u_resolution.y - u_header_height_px)) {
          // 头部整体横梁（框1窗口标题栏 + 框2会话标题栏）：像左侧栏一样全量呈现晶莹剔透的 Layer 1 玻璃效果
          color = sampleBackdrop(backdropUv, fragPx, u_l1_blur);
        } else if (headerDist <= 0.0) {
          color = sampleBackdrop(backdropUv, fragPx, u_l1_blur);
        } else if (chatDist <= 0.0) {
          if (u_chat_blur > 0.2 || u_chat_opacity > 0.001) {
            vec3 frosted = u_chat_blur > 0.2
              ? sampleGaussianFrosted(backdropUv, u_chat_blur, fragPx)
              : color;
            if (u_chat_opacity > 0.001) {
              frosted = mix(frosted, vec3(0.04, 0.07, 0.12), clamp(u_chat_opacity, 0.0, 0.95));
            }
            color = mix(color, frosted, clamp(max(u_chat_opacity, u_chat_blur / 20.0), 0.0, 1.0));
          }
        }

        // Layer 2 多透镜光学物理折射
        if (bestD <= 0.0) {
          vec2 p = fragPx - bestCenter;
          float eps = 2.0;
          vec2 grad = vec2(
            sdRoundedBox(p + vec2(eps, 0.0), bestHalf, bestRadius) - sdRoundedBox(p - vec2(eps, 0.0), bestHalf, bestRadius),
            sdRoundedBox(p + vec2(0.0, eps), bestHalf, bestRadius) - sdRoundedBox(p - vec2(0.0, eps), bestHalf, bestRadius)
          );
          vec2 edgeDir = length(grad) > 0.0001 ? normalize(grad) : vec2(0.0);
          vec2 normPos = clamp(p / max(bestHalf, vec2(1.0)), -1.0, 1.0);
          vec2 internalBulge = normPos * (1.0 - length(normPos) * 0.35) * 0.35 * u_bulge;
          float bevelPx = max(u_bevel_width * u_resolution.y, 8.0);
          float edgeSlope = sin(clamp(-bestD / bevelPx, 0.0, 1.0) * 3.14159265);
          vec2 edgeOffset = edgeDir * (edgeSlope * 0.35 + exp(-(-bestD) * 0.08) * 0.18);
          vec2 lensOffset = (internalBulge + edgeOffset) * max(u_ior - 1.0, 0.08) * 1.6 + flowOffset;

          vec2 scenePos = vec2(
            (fragPx.x / u_resolution.x - 0.5) * (u_resolution.x / u_resolution.y),
            0.5 - fragPx.y / u_resolution.y
          );
          vec2 rippleOffset = vec2(0.0);
          float rippleTime0 = u_time - u_ripple0.z;
          if (rippleTime0 > 0.0 && rippleTime0 < 2.5 && u_ripple0.w > 0.0) {
            vec2 delta0 = scenePos - u_ripple0.xy;
            float radius0 = length(delta0);
            vec2 direction0 = radius0 > 0.0001 ? delta0 / radius0 : vec2(0.0);
            float wave0 = sin(radius0 * 35.0 - rippleTime0 * 14.0) * exp(-radius0 * 5.0 - rippleTime0 * 2.0);
            rippleOffset += direction0 * wave0 * 0.03 * u_ripple0.w * u_ripple_amp;
          }
          float rippleTime1 = u_time - u_ripple1.z;
          if (rippleTime1 > 0.0 && rippleTime1 < 2.5 && u_ripple1.w > 0.0) {
            vec2 delta1 = scenePos - u_ripple1.xy;
            float radius1 = length(delta1);
            vec2 direction1 = radius1 > 0.0001 ? delta1 / radius1 : vec2(0.0);
            float wave1 = sin(radius1 * 35.0 - rippleTime1 * 14.0) * exp(-radius1 * 5.0 - rippleTime1 * 2.0);
            rippleOffset += direction1 * wave1 * 0.03 * u_ripple1.w * u_ripple_amp;
          }
          lensOffset += rippleOffset;

          float disp = u_dispersion * 3.0 * mix(0.5, 2.5, edgeSlope);
          color = sampleDispersed(uv, lensOffset, disp);
          if (u_lens_blur > 0.2) {
            color = mix(color, sampleGaussianFrosted(clamp(uv + lensOffset, 0.001, 0.999), u_lens_blur, fragPx), clamp(u_lens_blur / 20.0, 0.0, 0.8));
          }
          float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
          color = mix(vec3(lum), color, u_vibrancy);
          color = mix(color, vec3(0.04, 0.07, 0.12), clamp(u_darkening, 0.0, 0.85));
          if (u_rim_intensity > 0.001) {
            float angle = radians(u_light_angle);
            float specular = max(dot(edgeDir, vec2(cos(angle), sin(angle))), 0.0);
            color += vec3(0.92, 0.96, 1.0) * pow(specular, 12.0) * edgeSlope * u_rim_intensity;
          }
        }

        gl_FragColor = vec4(color, 1.0);
      }
    `

    const LiquidGlassEngine = (() => {
      let activeShader = null
      let maskDisposer = null
      let isEnabled = false

      function createShader(canvas, currentOpts) {
        let opts = {
          l1Blur: 8,
          l1Opacity: 0.12,
          chatOpacity: 0.0,
          chatBlur: 0.0,
          ior: 1.32,
          bulge: 0.28,
          dispersion: 0.015,
          bevel: 0.012,
          lensBlur: 0,
          darkening: 0.02,
          rimIntensity: 0.35,
          lightAngle: 105,
          vibrancy: 1.25,
          rippleAmp: 0.5,
          dropShadowOpacity: 0.2,
          dropShadowBlur: 24,
          dropShadowY: 6,
          wallpaper: '',
          bgBlur: 0,
          bgLiquidEnabled: true,
          bgLiquidMode: 'stream',
          bgLiquidSpeed: 0.10,
          bgLiquidAmp: 0.35,
          bgLiquidScale: 0.4,
          bgLiquidDispersion: 0.02,
          ...currentOpts,
        }
        let disposed = false
        let animId = 0

        const sceneCanvas = document.createElement('canvas')
        sceneCanvas.width = 1920
        sceneCanvas.height = 1080
        const sceneCtx = sceneCanvas.getContext('2d')

        const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
        if (!gl || !sceneCtx) {
          return { update: () => {}, dispose: () => {} }
        }

        function compileShader(type, src) {
          const s = gl.createShader(type)
          if (!s) return null
          gl.shaderSource(s, src)
          gl.compileShader(s)
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
            gl.deleteShader(s)
            return null
          }
          return s
        }

        const vs = compileShader(gl.VERTEX_SHADER, VS_SRC)
        const fs = compileShader(gl.FRAGMENT_SHADER, FS_SRC)
        if (!vs || !fs) return { update: () => {}, dispose: () => {} }

        const prog = gl.createProgram()
        if (!prog) return { update: () => {}, dispose: () => {} }
        gl.attachShader(prog, vs)
        gl.attachShader(prog, fs)
        gl.linkProgram(prog)
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          gl.deleteProgram(prog)
          return { update: () => {}, dispose: () => {} }
        }
        gl.useProgram(prog)

        const buf = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, buf)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
          -1, -1,  1, -1, -1,  1,
          -1,  1,  1, -1,  1,  1,
        ]), gl.STATIC_DRAW)

        const aPos = gl.getAttribLocation(prog, 'a_pos')
        gl.enableVertexAttribArray(aPos)
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

        const tex = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

        const uRes = gl.getUniformLocation(prog, 'u_resolution')
        const uSidebarWidthPx = gl.getUniformLocation(prog, 'u_sidebar_width_px')
        const uHeaderHeightPxLoc = gl.getUniformLocation(prog, 'u_header_height_px')
        const uL1Blur = gl.getUniformLocation(prog, 'u_l1_blur')
        const uL1Opacity = gl.getUniformLocation(prog, 'u_l1_opacity')
        const uChatBlurLoc = gl.getUniformLocation(prog, 'u_chat_blur')
        const uChatOpacityLoc = gl.getUniformLocation(prog, 'u_chat_opacity')
        const uHasChatLoc = gl.getUniformLocation(prog, 'u_has_chat')
        const uChatRectLoc = gl.getUniformLocation(prog, 'u_chat_rect')
        const uChatRadiusLoc = gl.getUniformLocation(prog, 'u_chat_radius')
        const uHasHeaderLoc = gl.getUniformLocation(prog, 'u_has_header')
        const uHeaderRectLoc = gl.getUniformLocation(prog, 'u_header_rect')

        const uLensesLoc = gl.getUniformLocation(prog, 'u_lenses[0]') || gl.getUniformLocation(prog, 'u_lenses')
        const uLensRadiiLoc = gl.getUniformLocation(prog, 'u_lens_radii[0]') || gl.getUniformLocation(prog, 'u_lens_radii')
        const uLensCountLoc = gl.getUniformLocation(prog, 'u_lens_count')

        const uTime = gl.getUniformLocation(prog, 'u_time')
        const uIor = gl.getUniformLocation(prog, 'u_ior')
        const uBulge = gl.getUniformLocation(prog, 'u_bulge')
        const uDispersion = gl.getUniformLocation(prog, 'u_dispersion')
        const uBevel = gl.getUniformLocation(prog, 'u_bevel_width')
        const uLensBlur = gl.getUniformLocation(prog, 'u_lens_blur')
        const uDarkening = gl.getUniformLocation(prog, 'u_darkening')
        const uRimIntensity = gl.getUniformLocation(prog, 'u_rim_intensity')
        const uLightAngle = gl.getUniformLocation(prog, 'u_light_angle')
        const uVibrancy = gl.getUniformLocation(prog, 'u_vibrancy')
        const uRippleAmp = gl.getUniformLocation(prog, 'u_ripple_amp')

        const uBgLiquidEnabled = gl.getUniformLocation(prog, 'u_bg_liquid_enabled')
        const uBgLiquidModeLoc = gl.getUniformLocation(prog, 'u_bg_liquid_mode')
        const uBgAmp = gl.getUniformLocation(prog, 'u_bg_amp')
        const uBgScale = gl.getUniformLocation(prog, 'u_bg_scale')
        const uBgSpeed = gl.getUniformLocation(prog, 'u_bg_speed')
        const uBgDispersion = gl.getUniformLocation(prog, 'u_bg_dispersion')
        const uRip0 = gl.getUniformLocation(prog, 'u_ripple0')
        const uRip1 = gl.getUniformLocation(prog, 'u_ripple1')

        let customImg = null
        let customVideo = null
        let currentWallpaperUrl = ''
        let currentStream = null
        // 场景画布只在壁纸变化时才重绘、才重传 GPU。静态壁纸下 frame() 里那段
        // 每帧都不执行——原来每帧一次全屏 blur 加一次全屏 texImage2D，是卡死的根因。
        let sceneDirty = true
        let lastSceneAt = 0
        // 动态图源（视频／动画 GIF）要持续推进，GIF 限速 24fps，视频随显示器 60fps。
        const SCENE_MIN_MS = 1000 / 24
        let animatedImg = false
        let videoFrameDirty = false

        function attachVideoFramePump(vid) {
          if (typeof vid.requestVideoFrameCallback !== 'function') return
          const onFrame = () => {
            if (disposed || customVideo !== vid) return
            videoFrameDirty = true
            vid.requestVideoFrameCallback(onFrame)
          }
          vid.requestVideoFrameCallback(onFrame)
        }

        function loadWallpaper(url, streamObj = null) {
          if (url === currentWallpaperUrl && streamObj === currentStream && (customImg || customVideo)) return
          currentWallpaperUrl = url
          currentStream = streamObj
          sceneDirty = true

          if (!url) {
            if (customVideo) {
              customVideo.pause()
              customVideo.srcObject = null
              customVideo.removeAttribute('src')
              customVideo.load()
              customVideo = null
            }
            customImg = null
            animatedImg = false
            return
          }

          if (url === 'stream:we-scene' && streamObj) {
            if (customVideo && customVideo.srcObject === streamObj) return
            if (customVideo) {
              customVideo.pause()
              customVideo.srcObject = null
              customVideo.removeAttribute('src')
              customVideo.load()
              customVideo = null
            }
            customImg = null
            animatedImg = false
            const videoHolder = document.querySelector('[data-dsh-glass-video-holder]') || document.body
            const nextVideo = document.createElement('video')
            nextVideo.autoplay = true
            nextVideo.muted = true
            nextVideo.playsInline = true
            nextVideo.srcObject = streamObj
            nextVideo.onloadedmetadata = () => {
              customVideo = nextVideo
              sceneDirty = true
              videoFrameDirty = true
              attachVideoFramePump(nextVideo)
              nextVideo.play().catch(() => {})
            }
            videoHolder.appendChild(nextVideo)
            return
          }

          const isVideo = url.startsWith('video:') ||
            url.startsWith('data:video/') ||
            url.includes('.mp4') ||
            url.includes('.webm') ||
            url.includes('.mov') ||
            url.includes('/clip/')

          const cleanUrl = url.replace(/^(video:)+/, '')

          if (isVideo) {
            if (customVideo && customVideo.src !== cleanUrl) {
              customVideo.pause()
              customVideo.removeAttribute('src')
              customVideo.load()
              customVideo = null
            }
            customImg = null
            animatedImg = false
            const videoHolder = document.querySelector('[data-dsh-glass-video-holder]') || document.body
            const nextVideo = document.createElement('video')
            nextVideo.crossOrigin = 'anonymous'
            nextVideo.preload = 'auto'
            nextVideo.autoplay = true
            nextVideo.loop = true
            nextVideo.muted = true
            nextVideo.defaultMuted = true
            nextVideo.volume = 0
            nextVideo.playsInline = true
            nextVideo.src = cleanUrl
            nextVideo.oncanplay = () => {
              customVideo = nextVideo
              sceneDirty = true
              videoFrameDirty = true
              attachVideoFramePump(nextVideo)
              if (nextVideo.paused) nextVideo.play().catch(() => {})
            }
            videoHolder.appendChild(nextVideo)
            nextVideo.load()
          } else {
            if (customVideo) {
              customVideo.pause()
              customVideo.removeAttribute('src')
              customVideo.load()
              customVideo = null
            }
            customImg = null
            animatedImg = /\.gif(?:$|[?#])/i.test(cleanUrl)
            const img = new Image()
            img.crossOrigin = 'anonymous'
            img.onload = () => {
              if (currentWallpaperUrl === url) {
                customImg = img
                sceneDirty = true
              }
            }
            img.src = cleanUrl
          }
        }

        if (opts.wallpaper) loadWallpaper(opts.wallpaper, opts.stream || null)

        const ripples = [
          { x: 0, y: 0, time: -10, amp: 0 },
          { x: 0, y: 0, time: -10, amp: 0 },
        ]
        let ripIdx = 0

        const onPointerDown = (e) => {
          const x = (e.clientX / window.innerWidth - 0.5) * (window.innerWidth / window.innerHeight)
          const y = 0.5 - e.clientY / window.innerHeight
          ripples[ripIdx] = { x, y, time: performance.now() * 0.001, amp: 1.0 }
          ripIdx = (ripIdx + 1) % 2
        }
        window.addEventListener('pointerdown', onPointerDown, { passive: true })

        function resize() {
          const dpr = Math.min(window.devicePixelRatio || 1, 1.25)
          canvas.width = Math.max(1, Math.round(window.innerWidth * dpr))
          canvas.height = Math.max(1, Math.round(window.innerHeight * dpr))
          gl.viewport(0, 0, canvas.width, canvas.height)
        }
        window.addEventListener('resize', resize)
        resize()

        function drawCover(media, w, h) {
          try {
            const mw = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth
            const mh = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight
            if (mw <= 0 || mh <= 0) return
            const sRatio = w / h
            const mRatio = mw / mh
            let dw = w
            let dh = h
            let dx = 0
            let dy = 0
            if (sRatio > mRatio) {
              dh = w / mRatio
              dy = (h - dh) * 0.5
            } else {
              dw = h * mRatio
              dx = (w - dw) * 0.5
            }
            sceneCtx.drawImage(media, dx, dy, dw, dh)
          } catch {}
        }

        function drawScene() {
          const targetW = customVideo !== null ? 1280 : 1920
          const targetH = customVideo !== null ? 720 : 1080
          if (sceneCanvas.width !== targetW || sceneCanvas.height !== targetH) {
            sceneCanvas.width = targetW
            sceneCanvas.height = targetH
          }
          const w = sceneCanvas.width
          const h = sceneCanvas.height

          const wantFilter = opts.bgBlur > 0 ? `blur(${opts.bgBlur}px)` : 'none'
          if (sceneCtx.filter !== wantFilter) sceneCtx.filter = wantFilter

          if (customVideo && (customVideo.readyState >= 1 || customVideo.videoWidth > 0)) {
            if (customVideo.paused) customVideo.play().catch(() => {})
            drawCover(customVideo, w, h)
            return
          }

          if (customImg && customImg.complete && customImg.naturalWidth > 0) {
            drawCover(customImg, w, h)
            return
          }

          sceneCtx.clearRect(0, 0, w, h)
          const bg = sceneCtx.createLinearGradient(0, 0, w, h)
          bg.addColorStop(0, '#040915')
          bg.addColorStop(0.35, '#071f30')
          bg.addColorStop(0.7, '#004a44')
          bg.addColorStop(1, '#00aa88')
          sceneCtx.fillStyle = bg
          sceneCtx.fillRect(0, 0, w, h)
        }

        const lensBuffer = new Float32Array(64 * 4)
        const radiiBuffer = new Float32Array(64)
        let lensScanFrameCounter = 0
        let cachedLensElements = []

        function frame(now) {
          if (disposed || document.hidden) {
            animId = 0
            return
          }
          try {
            const time = now * 0.001
            lensScanFrameCounter++
            // 场景重绘与纹理上传只在需要时发生。静态壁纸下，每帧都跳过这一段；
            // 动态视频限制在 1280x720 @ 30fps（由 requestVideoFrameCallback 驱动避免重复上传），
            // 既保证流畅不卡顿，又把 CPU/GPU 占用压到最低。
            const hasVideoRvf = customVideo !== null && typeof customVideo.requestVideoFrameCallback === 'function'
            const videoIntervalOk = now - lastSceneAt >= (1000 / 30)
            const shouldUploadVideo = customVideo !== null && videoIntervalOk && (!hasVideoRvf || videoFrameDirty)
            const shouldUploadGif = animatedImg && (now - lastSceneAt >= SCENE_MIN_MS)
            if (sceneDirty || shouldUploadVideo || shouldUploadGif) {
              drawScene()
              gl.bindTexture(gl.TEXTURE_2D, tex)
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sceneCanvas)
              sceneDirty = false
              videoFrameDirty = false
              lastSceneAt = now
            }

            const dpr = Math.min(window.devicePixelRatio || 1, 1.25)
            const screenH = window.innerHeight

            // 侧栏
            const sidebarEl = document.querySelector('[class*="sidebarCol"], [data-dsh-sidebar-root], [class*="SidebarRoot_root"]')
            let sidebarWidthPx = 0
            if (sidebarEl) {
              const sRect = sidebarEl.getBoundingClientRect()
              if (sRect.width > 0) sidebarWidthPx = (sRect.left + sRect.width) * dpr
            }
            gl.uniform1f(uSidebarWidthPx, sidebarWidthPx)

            // 对话区
            const chatEl = document.querySelector(
              '[data-phase="active"] [class*="ConversationRoot_scrollBody"], [data-phase="active"] [class*="wSkVaW_scrollBody"], [data-phase="active"] [data-conversation-scroll], [data-dsh-chat-scroll]'
            )
            let hasChat = 0
            let chatCenterX = 0
            let chatCenterY = 0
            let chatHalfW = 0
            let chatHalfH = 0
            let chatRadius = 0
            if (chatEl && chatEl.offsetWidth > 0 && chatEl.offsetHeight > 0) {
              const cRect = chatEl.getBoundingClientRect()
              if (cRect.width > 20 && cRect.height > 20 && cRect.bottom > 0 && cRect.top < screenH) {
                hasChat = 1
                chatCenterX = (cRect.left + cRect.width * 0.5) * dpr
                chatCenterY = (screenH - (cRect.top + cRect.height * 0.5)) * dpr
                chatHalfW = (cRect.width * 0.5) * dpr
                chatHalfH = (cRect.height * 0.5) * dpr
                chatRadius = 18.0 * dpr
              }
            }
            gl.uniform1i(uHasChatLoc, hasChat)
            gl.uniform4f(uChatRectLoc, chatCenterX, chatCenterY, chatHalfW, chatHalfH)
            gl.uniform1f(uChatRadiusLoc, chatRadius)

            // 会话顶部导航条与窗口顶栏贯通（整条横梁统一呈现 Layer 1 晶莹玻璃模糊）
            const headerEl = document.querySelector('[data-phase="active"] [class*="header"]:has([class*="title"]), [class*="ConversationRoot_header"]')
            let titlebarH = 36
            try {
              const rawH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height'))
              if (rawH > 0) titlebarH = rawH
            } catch {}

            let totalH = titlebarH + 46
            if (headerEl && headerEl.offsetWidth > 0 && headerEl.offsetHeight > 0) {
              const hRect = headerEl.getBoundingClientRect()
              if (hRect.width > 20 && hRect.bottom > 0 && hRect.top < screenH) {
                totalH = Math.max(totalH, hRect.bottom)
              }
            }

            const totalW = window.innerWidth
            const headerCenterX = (totalW * 0.5) * dpr
            const headerCenterY = (screenH - totalH * 0.5) * dpr
            const headerHalfW = (totalW * 0.5) * dpr
            const headerHalfH = (totalH * 0.5) * dpr

            gl.uniform1i(uHasHeaderLoc, 1)
            gl.uniform4f(uHeaderRectLoc, headerCenterX, headerCenterY, headerHalfW, headerHalfH)
            gl.uniform1f(uHeaderHeightPxLoc, totalH * dpr)

            gl.uniform1f(uL1Blur, opts.l1Blur * dpr)
            gl.uniform1f(uL1Opacity, opts.l1Opacity)
            gl.uniform1f(uChatBlurLoc, (opts.chatBlur || 0) * dpr)
            gl.uniform1f(uChatOpacityLoc, opts.chatOpacity || 0)

            // 扫描透镜 (仅限会话区主输入框；侧栏内部元素严禁作为透镜，杜绝色彩堆积与强光畸变)
            if (lensScanFrameCounter % 15 === 0 || cachedLensElements.length === 0) {
              cachedLensElements = Array.from(document.querySelectorAll(
                '[data-composer-card], [class*="InputTrigger_box"], [class*="ChatInput_container"], [data-slot="conversation.composer.bar"] [class*="_card"], [class*="composerCard"]'
              ))
            }

            let count = 0
            lensBuffer.fill(0)
            radiiBuffer.fill(0)

            for (let i = 0; i < cachedLensElements.length && count < 64; i++) {
              const el = cachedLensElements[i]
              if (!el || (el.offsetWidth === 0 && el.offsetHeight === 0)) continue
              if (el.closest('[role="dialog"], [class*="SettingsRoot_panel"], [class*="Modal_panel"]')) continue
              // 彻底杜绝侧边栏内部元素被作为透镜渲染，保护侧栏 Layer 1 磨砂玻璃平整纯净
              if (el.closest('[class*="sidebarCol"], [data-dsh-sidebar-root], [class*="SidebarRoot_root"]')) continue

              const rect = el.getBoundingClientRect()
              if (rect.width < 14 || rect.height < 14 || rect.bottom <= 0 || rect.top >= screenH) continue

              const classStr = typeof el.className === 'string' ? el.className : ''
              const rPx = classStr.includes('trigger') || classStr.includes('newSession') ? 999 : 14

              const centerX = (rect.left + rect.width * 0.5) * dpr
              const centerY = (screenH - (rect.top + rect.height * 0.5)) * dpr
              const halfW = (rect.width * 0.5) * dpr
              const halfH = (rect.height * 0.5) * dpr
              const radius = Math.min(rPx * dpr, halfH, halfW)

              lensBuffer[count * 4 + 0] = centerX
              lensBuffer[count * 4 + 1] = centerY
              lensBuffer[count * 4 + 2] = halfW
              lensBuffer[count * 4 + 3] = halfH
              radiiBuffer[count] = radius
              count++
            }

            gl.uniform4fv(uLensesLoc, lensBuffer)
            gl.uniform1fv(uLensRadiiLoc, radiiBuffer)
            gl.uniform1i(uLensCountLoc, count)

            gl.uniform2f(uRes, canvas.width, canvas.height)
            gl.uniform1f(uTime, time)
            gl.uniform1f(uIor, opts.ior)
            gl.uniform1f(uBulge, opts.bulge)
            gl.uniform1f(uDispersion, opts.dispersion)
            gl.uniform1f(uBevel, opts.bevel)
            gl.uniform1f(uLensBlur, opts.lensBlur * dpr)
            gl.uniform1f(uDarkening, opts.darkening)
            gl.uniform1f(uRimIntensity, opts.rimIntensity)
            gl.uniform1f(uLightAngle, opts.lightAngle)
            gl.uniform1f(uVibrancy, opts.vibrancy)
            gl.uniform1f(uRippleAmp, opts.rippleAmp)

            gl.uniform1i(uBgLiquidEnabled, opts.bgLiquidEnabled ? 1 : 0)
            const modeInt = typeof opts.bgLiquidMode === 'number' ? opts.bgLiquidMode : (opts.bgLiquidMode === 'waves' ? 1 : opts.bgLiquidMode === 'aurora' ? 2 : 0)
            gl.uniform1i(uBgLiquidModeLoc, modeInt)
            gl.uniform1f(uBgAmp, opts.bgLiquidAmp)
            gl.uniform1f(uBgScale, opts.bgLiquidScale)
            gl.uniform1f(uBgSpeed, opts.bgLiquidSpeed)
            gl.uniform1f(uBgDispersion, opts.bgLiquidDispersion)

            gl.uniform4f(uRip0, ripples[0].x, ripples[0].y, ripples[0].time, ripples[0].amp)
            gl.uniform4f(uRip1, ripples[1].x, ripples[1].y, ripples[1].time, ripples[1].amp)

            gl.drawArrays(gl.TRIANGLES, 0, 6)
          } catch (err) {
            console.error('[LiquidGlass] render exception:', err)
          } finally {
            if (!disposed && !document.hidden) animId = requestAnimationFrame(frame)
          }
        }

        function onVisibilityChange() {
          if (disposed) return
          if (document.hidden) {
            if (animId) {
              cancelAnimationFrame(animId)
              animId = 0
            }
            if (customVideo && !customVideo.paused) {
              try { customVideo.pause() } catch {}
            }
          } else {
            if (customVideo && customVideo.paused) {
              customVideo.play().catch(() => {})
            }
            if (!animId) animId = requestAnimationFrame(frame)
          }
        }
        document.addEventListener('visibilitychange', onVisibilityChange)

        if (!document.hidden) animId = requestAnimationFrame(frame)

        return {
          update: (next) => {
            opts = { ...opts, ...next }
            // 任何选项变化都可能改变场景的样子（bgBlur 等），下一次重绘是必须的。
            sceneDirty = true
            if (next.wallpaper !== undefined || next.stream !== undefined) loadWallpaper(next.wallpaper ?? currentWallpaperUrl, next.stream ?? null)
          },
          dispose: () => {
            disposed = true
            if (animId) cancelAnimationFrame(animId)
            document.removeEventListener('visibilitychange', onVisibilityChange)
            window.removeEventListener('pointerdown', onPointerDown)
            window.removeEventListener('resize', resize)
            if (customVideo) {
              try {
                customVideo.pause()
                customVideo.removeAttribute('src')
                customVideo.remove()
              } catch {}
              customVideo = null
            }
            customImg = null
          },
        }
      }

      function ensureAmbient() {
        let existing = document.querySelector('[data-dsh-glass-ambient]')
        if (existing) return existing
        const holder = document.createElement('div')
        holder.innerHTML = `
          <div data-dsh-glass-ambient aria-hidden="true" style="position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; background: transparent;">
            <canvas data-dsh-glass-canvas style="position: absolute; inset: 0; width: 100%; height: 100%; display: block;"></canvas>
            <div data-dsh-glass-video-holder style="position: absolute; width: 1px; height: 1px; opacity: 0.001; pointer-events: none; overflow: hidden;"></div>
          </div>
        `
        const node = holder.firstElementChild
        document.body.prepend(node)
        return node
      }

      function removeAmbient() {
        for (const node of document.querySelectorAll('[data-dsh-glass-ambient]')) node.remove()
      }

      function startChatFadeMask() {
        let scroller = null
        let viewArea = null
        let rafId = 0

        function update() {
          if (!scroller || !viewArea) return
          const s = scroller.scrollTop
          const h = scroller.clientHeight
          if (h <= 0) return

          const composerEl = scroller.querySelector('[class*="composerSeat"], [data-conversation-composer], [data-composer-card]')
          const composerH = composerEl && composerEl.offsetHeight > 0 ? composerEl.offsetHeight : 120

          const fadeStart = Math.max(0, s + h - composerH - 60)
          const fadeMid1 = Math.max(0, s + h - composerH - 30)
          const fadeMid2 = Math.max(0, s + h - composerH - 10)
          const fadeEnd = Math.max(0, s + h - composerH + 15)

          const maskStr = `linear-gradient(to bottom, #000 0px, #000 ${fadeStart}px, rgba(0, 0, 0, 0.75) ${fadeMid1}px, rgba(0, 0, 0, 0.25) ${fadeMid2}px, transparent ${fadeEnd}px, transparent 100%)`
          viewArea.style.setProperty('-webkit-mask-image', maskStr, 'important')
          viewArea.style.setProperty('mask-image', maskStr, 'important')
        }

        function onScroll() {
          cancelAnimationFrame(rafId)
          rafId = requestAnimationFrame(update)
        }

        function bind() {
          const nextScroller = document.querySelector(
            '[data-phase="active"] [class*="scrollBody"], [data-phase="active"] [data-conversation-scroll]'
          )
          const nextViewArea = nextScroller
            ? (nextScroller.querySelector('[class*="viewArea"], [class*="ChatView_root"]') || nextScroller.firstElementChild)
            : null

          if (nextScroller !== scroller) {
            if (scroller) scroller.removeEventListener('scroll', onScroll)
            scroller = nextScroller
            if (scroller) scroller.addEventListener('scroll', onScroll, { passive: true })
          }
          viewArea = nextViewArea
          if (scroller && viewArea) update()
        }

        bind()
        const obs = new MutationObserver(() => { bind() })
        obs.observe(document.documentElement, { childList: true, subtree: true })

        return () => {
          cancelAnimationFrame(rafId)
          obs.disconnect()
          if (scroller) scroller.removeEventListener('scroll', onScroll)
          if (viewArea) {
            viewArea.style.removeProperty('-webkit-mask-image')
            viewArea.style.removeProperty('mask-image')
          }
        }
      }

      return {
        enable(wallpaperUrl, opts = {}) {
          isEnabled = true
          ensureAmbient()
          const canvas = document.querySelector('[data-dsh-glass-canvas]')
          if (canvas) {
            if (activeShader === null) {
              activeShader = createShader(canvas, { wallpaper: wallpaperUrl, ...opts })
            } else {
              activeShader.update({ wallpaper: wallpaperUrl, ...opts })
            }
          }
          if (maskDisposer === null) {
            maskDisposer = startChatFadeMask()
          }
        },
        disable() {
          if (!isEnabled && activeShader === null) return
          isEnabled = false
          if (activeShader) {
            activeShader.dispose()
            activeShader = null
          }
          if (maskDisposer) {
            maskDisposer()
            maskDisposer = null
          }
          removeAmbient()
        },
      }
    })()

    /**
     * Wallpaper Engine 背景层运行时（仅在用户选中 WE 壁纸时激活）。
     */
    const WeRuntime = (() => {
      let activeSceneId = ''
      let activeStream = null
      let pendingSceneId = ''
      let sceneFallback = false

      function removeEl(id) {
        const el = document.getElementById(id)
        if (el) el.remove()
      }

      function stopStream() {
        if (activeStream) {
          try { activeStream.getTracks().forEach((t) => t.stop()) } catch {}
          activeStream = null
        }
        if (activeSceneId) {
          activeSceneId = ''
          fetch(`${ROUTE}/we/activate-scene`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: 'close', slot: 'DSH_BG' }),
          }).catch(() => {})
        }
      }

      function ensureWebFrame(url) {
        removeEl('columbina-we-video-bg')
        let frame = document.getElementById('columbina-we-web-frame')
        if (!frame) {
          frame = document.createElement('iframe')
          frame.id = 'columbina-we-web-frame'
          frame.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;pointer-events:none;z-index:-2;'
          document.body.prepend(frame)
        }
        if (frame.getAttribute('src') !== url) frame.setAttribute('src', url)
      }

      function ensureFallbackVideo(src, streamObj, volume) {
        removeEl('columbina-we-web-frame')
        let vid = document.getElementById('columbina-we-video-bg')
        if (!vid) {
          vid = document.createElement('video')
          vid.id = 'columbina-we-video-bg'
          vid.autoplay = true
          vid.loop = true
          vid.playsInline = true
          vid.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;pointer-events:none;z-index:-2;'
          document.body.prepend(vid)
        }
        const vol = Math.max(0, Math.min(1, (Number(volume) || 0) / 100))
        vid.muted = vol === 0
        vid.volume = vol
        if (streamObj) {
          if (vid.srcObject !== streamObj) {
            vid.removeAttribute('src')
            vid.srcObject = streamObj
            vid.play().catch(() => {})
          }
        } else if (src && vid.getAttribute('src') !== src) {
          vid.srcObject = null
          vid.setAttribute('src', src)
          vid.play().catch(() => {})
        }
      }

      async function tryActivateScene(we) {
        if (pendingSceneId === we.id || activeSceneId === we.id) return
        pendingSceneId = we.id
        sceneFallback = false
        try {
          if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
            throw new Error('getUserMedia unavailable')
          }
          const resp = await fetch(`${ROUTE}/we/activate-scene`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: we.id, volume: we.volume ?? 0, slot: 'DSH_BG' }),
          })
          const data = await resp.json().catch(() => null)
          if (!resp.ok || !data || !data.ok || !data.sourceId) {
            throw new Error(data?.error || 'activate-scene failed')
          }
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              mandatory: {
                chromeMediaSource: 'desktop',
                chromeMediaSourceId: data.sourceId,
                maxWidth: 1920,
                maxHeight: 1080,
                maxFrameRate: 60,
              },
            },
          })
          if (store.state?.we?.id !== we.id) {
            stream.getTracks().forEach((t) => t.stop())
            return
          }
          activeSceneId = we.id
          activeStream = stream
          if (store.state) applyCustomProperties(store.state)
        } catch {
          sceneFallback = true
          if (store.state) applyCustomProperties(store.state)
        } finally {
          if (pendingSceneId === we.id) pendingSceneId = ''
        }
      }

      return {
        resolve(state, isLiquid) {
          const we = state.we
          if (!we || !we.active || !we.id) {
            removeEl('columbina-we-web-frame')
            removeEl('columbina-we-video-bg')
            stopStream()
            sceneFallback = false
            return null
          }

          if (we.type === 'web') {
            removeEl('columbina-we-video-bg')
            stopStream()
            if (we.mediaUrl) ensureWebFrame(we.mediaUrl)
            return { wallpaperUrl: '', stream: null, isWeWeb: true }
          }

          removeEl('columbina-we-web-frame')

          if (we.category === 'scene') {
            if (activeSceneId && activeSceneId !== we.id) {
              stopStream()
              sceneFallback = false
            }
            if (activeSceneId === we.id && activeStream) {
              if (!isLiquid) ensureFallbackVideo('', activeStream, we.volume)
              else removeEl('columbina-we-video-bg')
              return { wallpaperUrl: 'stream:we-scene', stream: activeStream, isWeWeb: false }
            }
            if (!sceneFallback) {
              void tryActivateScene(we)
            }
            const fallbackUrl = we.mediaUrl || we.previewUrl || ''
            removeEl('columbina-we-video-bg')
            return { wallpaperUrl: fallbackUrl, stream: null, isWeWeb: false }
          }

          stopStream()
          if (we.type === 'video' && we.mediaUrl) {
            if (!isLiquid) {
              ensureFallbackVideo(we.mediaUrl, null, we.volume)
              return { wallpaperUrl: '', stream: null, isWeWeb: false }
            }
            removeEl('columbina-we-video-bg')
            return { wallpaperUrl: `video:${we.mediaUrl}`, stream: null, isWeWeb: false }
          }

          removeEl('columbina-we-video-bg')
          return { wallpaperUrl: we.mediaUrl || we.previewUrl || '', stream: null, isWeWeb: false }
        },
        cleanup() {
          removeEl('columbina-we-web-frame')
          removeEl('columbina-we-video-bg')
          stopStream()
        },
      }
    })()

    /**
     * 把 `--columbina-*` 写进 body 的**行内样式**。
     *
     * 必须写 body 而不是 html：样式表里 `body[data-ds-dark-theme]` 那条规则
     * 会盖住写在 html 上的变量，深色下改色就不生效了。
     */
    function applyCustomProperties(state) {
      const body = document.body
      if (body === null) return
      const current = state.resolved[scheme()]
      const wallpaperIsGif = /\.gif(?:$|[?#])/i.test(current.wallpaperUrl) && !(state.we && state.we.active)
      const isLiquid = state.settings.material === 'liquid' && !wallpaperIsGif
      const weOverride = WeRuntime.resolve(state, isLiquid)
      const effectiveWallpaperUrl = weOverride ? weOverride.wallpaperUrl : current.wallpaperUrl
      const effectiveStream = weOverride ? weOverride.stream : null
      const bgVal = effectiveWallpaperUrl === '' || effectiveWallpaperUrl.startsWith('video:') || effectiveWallpaperUrl.startsWith('stream:')
        ? 'none'
        : `url("${effectiveWallpaperUrl}")`
      const set = (name, value) => {
        body.style.setProperty(name, value)
        document.documentElement.style.setProperty(name, value)
      }
      set('--columbina-bg-image', bgVal)
      set('--columbina-mask-alpha', String(state.settings.maskOpacity))
      const maskRgb = (() => {
        const hex = current.maskColor
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return scheme() === 'dark' ? '21, 21, 23' : '255, 255, 255'
        const raw = hex.slice(1)
        return `${Number.parseInt(raw.slice(0, 2), 16)}, ${Number.parseInt(raw.slice(2, 4), 16)}, ${Number.parseInt(raw.slice(4, 6), 16)}`
      })()
      set('--columbina-mask-rgb', maskRgb)
      set('--columbina-panel-alpha', String(state.settings.panelAlpha))
      // 0.12 是默认浓度，作为模糊与描边的缩放基准。
      set('--columbina-panel-scale', String(Math.min(3, state.settings.panelAlpha / 0.12)))
      set('--columbina-input-deep', String(state.settings.inputDeep))
      body.setAttribute('data-columbina-skin', scheme())

      // 动画 GIF 强制走 CSS 背景，不进 WebGL 纹理。
      // 塞进纹理后，动画每一帧都要重新解码并整张上传，代价高、还会被限速卡住，
      // 表现就是"图在但不动"。CSS 路径由浏览器自己合成动图，动画正常且不吃主线程。
      // 代价：GIF 壁纸期间没有液态折射效果（`--columbina-bg-image` 照常生效，画面不缺）。
      const chatOpacity = typeof state.settings.chatOpacity === 'number' ? state.settings.chatOpacity : 0.0
      const chatBlur = typeof state.settings.chatBlur === 'number' ? state.settings.chatBlur : 0
      const bgLiquidEnabled = state.settings.bgLiquidEnabled !== false
      const bgLiquidSpeed = typeof state.settings.bgLiquidSpeed === 'number' ? state.settings.bgLiquidSpeed : 0.10
      const bgLiquidMode = state.settings.bgLiquidMode || 'stream'

      set('--columbina-chat-opacity', String(chatOpacity))
      set('--columbina-chat-blur', `${chatBlur}px`)

      body.setAttribute('data-columbina-material', isLiquid ? 'liquid' : 'gaussian')
      if (isLiquid && !(weOverride && weOverride.isWeWeb)) {
        document.documentElement.setAttribute('data-dsh-liquid-glass', 'true')
        LiquidGlassEngine.enable(effectiveWallpaperUrl, {
          l1Blur: 8,
          l1Opacity: Math.max(0.08, state.settings.panelAlpha * 0.8),
          chatOpacity,
          chatBlur,
          bgLiquidEnabled,
          bgLiquidSpeed,
          bgLiquidMode,
          wallpaper: effectiveWallpaperUrl,
          stream: effectiveStream,
        })
      } else {
        document.documentElement.removeAttribute('data-dsh-liquid-glass')
        LiquidGlassEngine.disable()
      }

      if (state.settings.activeTitle === true) body.setAttribute('data-columbina-title', 'on')
      else body.removeAttribute('data-columbina-title')
    }

    /** 撤掉本插件写过的行内变量，避免热重载残留。 */
    function clearCustomProperties() {
      const body = document.body
      LiquidGlassEngine.disable()
      document.documentElement.removeAttribute('data-dsh-liquid-glass')
      if (body === null) return
      for (const name of [
        '--columbina-bg-image',
        '--columbina-mask-alpha',
        '--columbina-mask-rgb',
        '--columbina-panel-alpha',
        '--columbina-panel-scale',
        '--columbina-input-deep',
      ]) {
        body.style.removeProperty(name)
      }
      body.removeAttribute('data-columbina-skin')
      body.removeAttribute('data-columbina-material')
      body.removeAttribute('data-columbina-title')
    }

    /**
     * 皮肤层。
     *
     * 选择器刻意不写哈希类名：CSS Module 的哈希每次构建都会变。能用
     * 后缀匹配的（`[class$="_name"]`）就用后缀，能用 `data-*` 的用 `data-*`。
     * 仍然属于"DSH 改结构就可能失效"的一层，失效的表现是某块重新出现底色，
     * 不会崩。
     */
    function skinCss() {
      const role = (name) => `:is([class$="_${name}"],[class*="_${name} "])`
      return `
/* 全局固定壁纸与蒙版底层：以 fixed 铺满整个应用窗口 */
body[data-columbina-skin]::before{
content:""!important;
display:block!important;
position:fixed!important;
inset:0!important;
z-index:-2!important;
background-image:var(--columbina-bg-image)!important;
background-position:center!important;
background-size:cover!important;
background-repeat:no-repeat!important;
pointer-events:none!important;
}
body[data-columbina-skin]::after{
content:""!important;
display:block!important;
position:fixed!important;
inset:0!important;
z-index:-1!important;
background-color:rgba(var(--columbina-mask-rgb),var(--columbina-mask-alpha))!important;
pointer-events:none!important;
}

/* 当处于液态玻璃模式时，由 WebGL 底层 Canvas 呈现动态水流与光学折射壁纸 */
[data-dsh-liquid-glass] body[data-columbina-skin]::before,
[data-dsh-liquid-glass] body[data-columbina-skin]::after{
display:none!important;
}

body[data-columbina-skin]{
background-color:transparent!important;
--cb-glass-blur:10px;
--cb-glass-sat:130%;
}
body[data-columbina-material="gaussian"]{
--cb-glass-blur:4px;
--cb-glass-sat:100%;
}

/* 整窗材质贯通：让壁纸能透过侧栏、主内容区与插件设置页 */
body[data-columbina-skin]{--dsw-specific-sidebar-fill:transparent!important}
body[data-columbina-skin]{--dsw-alias-bg-base:transparent!important}

/* 输入框触发弹窗（斜杠命令、@ 文件、会话、技能共用同一个 MenuSurface）。
   皮肤层让壁纸透上来，各种面板都做成了通透玻璃；但这一层是要读字的浮层，
   底色一透，列表就和壁纸糊在一起。所以只补一条底色。
   刻意不加边框、圆角、阴影、backdrop-filter——那些是 DSH 自己的视觉，
   加上去就是在改全局样式，而不是修这一处的可读性。
   选择器用 data-trigger-menu：MenuSurface 打在弹窗根上的语义属性，不随构建哈希变化。 */
body[data-columbina-skin] [data-trigger-menu]{
background-color:rgba(250,250,252,0.98)!important;
}
body[data-columbina-skin][data-ds-dark-theme] [data-trigger-menu],
html[data-ds-dark-theme] body[data-columbina-skin] [data-trigger-menu]{
background-color:rgba(26,26,30,0.98)!important;
}
/* 内层列表若自带底色，会把实底重新透回壁纸，这里压掉。 */
body[data-columbina-skin] [data-trigger-menu] [role='listbox']{
background:transparent!important;
}
body[data-columbina-skin] #root,
body[data-columbina-skin] [data-dsh-frame],
body[data-columbina-skin] [class*='AppFrame_frame'],
body[data-columbina-skin] [class*='AppFrame_centerCol'],
body[data-columbina-skin] [class*='AppFrame_sidebarCol'],
body[data-columbina-skin] [class*='centerCol'],
body[data-columbina-skin] [class*='sidebarCol'],
body[data-columbina-skin] [class*='centerSurface'],
body[data-columbina-skin] [class*='ConversationRoot_root'],
body[data-columbina-skin] [class*='ConversationRoot_body'],
body[data-columbina-skin] [data-phase],
body[data-columbina-skin] [data-primary-page],
body[data-columbina-skin] [data-primary-page]>div,
body[data-columbina-skin] ${role('sidebarCol')},
body[data-columbina-skin] ${role('centerCol')},
body[data-columbina-skin] ${role('rightbarCol')},
body[data-columbina-skin] [class*='AppFrame_rightbarCol'],
body[data-columbina-skin] [class*='rightbarCol'],
[data-dsh-liquid-glass] ${role('rightbarCol')},
[data-dsh-liquid-glass] [class*='AppFrame_rightbarCol'],
[data-dsh-liquid-glass] [class*='rightbarCol'] {
background-color:transparent!important;
border-color:transparent!important;
box-shadow:none!important;
}

/* ----------------------------------------------------
 * 右侧抽屉面板容器（定位外壳）：默认及收起状态下绝对透明，绝不残留死黑遮罩
 * ---------------------------------------------------- */
body[data-columbina-skin] [class*='SidebarRight_panel'],
body[data-columbina-skin] [class*='acoR2W_panel'],
body[data-columbina-skin] [data-sidebar-right-panel],
[data-dsh-liquid-glass] [class*='SidebarRight_panel'],
[data-dsh-liquid-glass] [class*='acoR2W_panel'],
[data-dsh-liquid-glass] [data-sidebar-right-panel],
[class*='acoR2W_panel']:not([data-sidebar-right-open]),
[data-sidebar-right-panel]:not([data-sidebar-right-open]) {
background-color: transparent !important;
backdrop-filter: none !important;
-webkit-backdrop-filter: none !important;
box-shadow: none !important;
border-color: transparent !important;
}

/* ----------------------------------------------------
 * 右侧面板（查看文件、Markdown预览、代码、网页、DockKit）：
 * 1. 分栏模式（Push展开）：半透明晶莹毛玻璃，透出背景水流，绝非死黑色
 * ---------------------------------------------------- */
body[data-columbina-skin] [data-sidebar-right-open] [data-dockkit-host="dock"],
body[data-columbina-skin] [data-sidebar-right-open] [data-dockkit-empty],
[data-dsh-liquid-glass] [data-sidebar-right-open] [data-dockkit-host="dock"],
[data-dsh-liquid-glass] [data-sidebar-right-open] [data-dockkit-empty] {
background-color: rgba(var(--columbina-mask-rgb), 0.42) !important;
backdrop-filter: blur(24px) saturate(140%) !important;
-webkit-backdrop-filter: blur(24px) saturate(140%) !important;
border-left: 1px solid rgba(255, 255, 255, 0.12) !important;
box-shadow: -6px 0 28px rgba(0, 0, 0, 0.35) !important;
pointer-events: auto !important;
}

/* ----------------------------------------------------
 * 2. 全屏模式（全屏展开查看文件/网页）：深度毛玻璃模糊彻底打散底层会话文本，杜绝重叠冲突，适度半透保持通透感
 * ---------------------------------------------------- */
body[data-columbina-skin] [data-sidebar-right-panel="fullscreen"] [data-dockkit-host="dock"],
body[data-columbina-skin] [data-sidebar-right-panel="fullscreen"] [data-dockkit-empty],
[data-dsh-liquid-glass] [data-sidebar-right-panel="fullscreen"] [data-dockkit-host="dock"],
[data-dsh-liquid-glass] [data-sidebar-right-panel="fullscreen"] [data-dockkit-empty] {
background-color: rgba(var(--columbina-mask-rgb), 0.65) !important;
backdrop-filter: blur(36px) saturate(150%) !important;
-webkit-backdrop-filter: blur(36px) saturate(150%) !important;
border-left: 1px solid rgba(255, 255, 255, 0.16) !important;
box-shadow: 0 12px 48px rgba(0, 0, 0, 0.5) !important;
z-index: 50 !important;
}

/* ----------------------------------------------------
 * 3. 浮动窗口（Dockkit Float 独立浮窗模式）
 * ---------------------------------------------------- */
body[data-columbina-skin] [data-dockkit-host="float"] [data-dockkit-pane],
body[data-columbina-skin] [data-dockkit-float],
[data-dsh-liquid-glass] [data-dockkit-host="float"] [data-dockkit-pane],
[data-dsh-liquid-glass] [data-dockkit-float] {
background-color: rgba(var(--columbina-mask-rgb), 0.55) !important;
backdrop-filter: blur(24px) saturate(140%) !important;
-webkit-backdrop-filter: blur(24px) saturate(140%) !important;
border: 1px solid rgba(255, 255, 255, 0.16) !important;
border-radius: 12px !important;
box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45) !important;
}

/* ----------------------------------------------------
 * 4. Dockkit 宿主内部子元素全部透明化，杜绝多层叠加叠黑
 * ---------------------------------------------------- */
[data-dockkit-host="dock"] [data-dockkit-pane],
[data-dockkit-host="dock"] [class*='tabHost'],
[data-dockkit-host="dock"] [class*='tabHostBody'],
[data-dockkit-host="dock"] [class*='tabBody'],
[data-dockkit-host="dock"] [class*='panelBody'],
[data-dockkit-host="dock"] [class*='emptyTabHost'] {
background-color: transparent !important;
backdrop-filter: none !important;
-webkit-backdrop-filter: none !important;
box-shadow: none !important;
border-left-color: transparent !important;
}

/* ----------------------------------------------------
 * 5. 顶栏标签栏（Tab Strip）微光与通透
 * ---------------------------------------------------- */
body[data-columbina-skin] [data-dockkit-strip],
body[data-columbina-skin] [class*='tabStrip'],
[data-dsh-liquid-glass] [data-dockkit-strip],
[data-dsh-liquid-glass] [class*='tabStrip'] {
background-color: rgba(255, 255, 255, 0.04) !important;
border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
}

body[data-columbina-skin] [data-dockkit-tab],
[data-dsh-liquid-glass] [data-dockkit-tab] {
background-color: transparent !important;
transition: background-color 0.15s ease !important;
}
body[data-columbina-skin] [data-dockkit-tab]:hover,
[data-dsh-liquid-glass] [data-dockkit-tab]:hover {
background-color: rgba(255, 255, 255, 0.08) !important;
}
body[data-columbina-skin] [data-dockkit-tab][data-dockkit-tab-active],
body[data-columbina-skin] [data-dockkit-tab][aria-selected="true"],
[data-dsh-liquid-glass] [data-dockkit-tab][data-dockkit-tab-active],
[data-dsh-liquid-glass] [data-dockkit-tab][aria-selected="true"] {
background-color: rgba(255, 255, 255, 0.14) !important;
}

/* 侧栏固定头部（Logo、新建会话按钮、功能导航菜单 panelList）：层级最高（z-index: 20），绝不被下方滚动的工作区遮挡 */
[class*='SidebarRoot_root'] > [class*='logoRow'],
[class*='SidebarRoot_root'] > button[class*='newSession'],
[class*='SidebarRoot_root'] > [class*='panelList'],
[class*='SidebarRoot_root'] nav[class*='panelList'],
[class*='SidebarRoot_root'] nav {
position: relative !important;
z-index: 20 !important;
}

[data-dsh-liquid-glass] button[class*='newSession']{
background-color:rgba(255,255,255,0.06)!important;
border:1px solid rgba(255,255,255,0.20)!important;
border-radius:10px!important;
backdrop-filter:blur(10px)!important;
-webkit-backdrop-filter:blur(10px)!important;
box-shadow:inset 0 1px 0 rgba(255,255,255,0.28),0 4px 12px rgba(0,0,0,0.25)!important;
position: relative !important;
z-index: 20 !important;
}

/* 功能导航区（插件、自动化任务、Token、更多）：带半透明毛玻璃底板，严防下方滚动穿透 */
[class*='SidebarRoot_root'] [class*='panelList'],
[class*='SidebarRoot_root'] nav {
background-color: rgba(var(--columbina-mask-rgb), 0.45) !important;
backdrop-filter: blur(16px) !important;
-webkit-backdrop-filter: blur(16px) !important;
border-radius: 10px !important;
padding: 4px 0 !important;
position: relative !important;
z-index: 20 !important;
}

/* 侧边栏工作区列表容器：处于底层（z-index: 1），严格在自己的视口内滚动，严禁向上溢出覆盖功能菜单 */
[class*='SidebarRoot_root'] > [class*='regionArea'],
[class*='SidebarRoot_root'] [class*='regionArea'],
[class*='regionArea'] {
position: relative !important;
z-index: 1 !important;
overflow-y: auto !important;
overflow-x: hidden !important;
contain: paint !important;
clip-path: inset(0 0 0 0) !important;
}

/* 工作区折叠卡片：普通底层（z-index: 1），绝不高出功能菜单 */
[data-dsh-liquid-glass] [class*='groupSection']{
background-color:rgba(12,18,30,0.22)!important;
border:1px solid rgba(255,255,255,0.14)!important;
border-radius:12px!important;
backdrop-filter:blur(12px)!important;
-webkit-backdrop-filter:blur(12px)!important;
box-shadow:inset 0 1px 0 rgba(255,255,255,0.18)!important;
position: relative !important;
z-index: 1 !important;
contain: content !important;
}

/* Windows 顶栏容器：全透以完美透出底层 WebGL 的 Layer 1 真实晶莹玻璃模糊，像左侧栏一样质感纯净 */
html[data-windows-titlebar] [class*='_frame']::before,
html[data-windows-titlebar] [class$='_frame']::before,
html[data-windows-titlebar] [class*='AppFrame_frame']::before,
html[data-windows-titlebar] [class*='frame']::before,
[data-windows-titlebar] [class*='frame']::before,
[data-windows-titlebar] [class*='_frame']::before {
background: transparent !important;
background-color: transparent !important;
backdrop-filter: none !important;
-webkit-backdrop-filter: none !important;
border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
box-shadow: none !important;
}

html[data-windows-titlebar] [class*='windowControls'],
html[data-windows-titlebar] [class*='captionControls'],
html[data-windows-titlebar] [class*='titlebar'] {
background: transparent !important;
}

/* 会话顶部导航栏：全透以完美透出底层 WebGL Layer 1 玻璃模糊，与左侧栏完全一致，绝无死灰阴影与双重模糊 */
body[data-columbina-skin] [class*='ConversationRoot_header'],
body[data-columbina-skin] [class*='wSkVaW_header'],
body[data-columbina-skin] [class*='header']:has([class*='title']),
body[data-columbina-skin] [class*='JObwrW_header'],
body[data-columbina-skin] header[class*='header'],
[data-dsh-liquid-glass] [class*='ConversationRoot_header'],
[data-dsh-liquid-glass] [class*='wSkVaW_header'],
[data-dsh-liquid-glass] [class*='header']:has([class*='title']),
[data-dsh-liquid-glass] [class*='JObwrW_header'],
[data-dsh-liquid-glass] header[class*='header'] {
background: transparent !important;
background-color: transparent !important;
backdrop-filter: none !important;
-webkit-backdrop-filter: none !important;
border: none !important;
border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
box-shadow: none !important;
}

body[data-columbina-skin] [class*='ConversationRoot_header']::after,
body[data-columbina-skin] [class*='wSkVaW_header']::after,
body[data-columbina-skin] [class*='header']:has([class*='title'])::after,
[data-dsh-liquid-glass] [class*='ConversationRoot_header']::after,
[data-dsh-liquid-glass] [class*='wSkVaW_header']::after,
[data-dsh-liquid-glass] [class*='header']:has([class*='title'])::after {
display: none !important;
content: none !important;
}

/* 对话视图主体区域：默认完全通透展现壁纸，绝不强行盖上死灰磨砂大框！ */
[data-dsh-liquid-glass] [data-phase='active'] [class*='ConversationRoot_scrollBody'],
[data-dsh-liquid-glass] [data-phase='active'] [class*='wSkVaW_scrollBody'],
[data-dsh-liquid-glass] [data-phase='active'] [data-conversation-scroll],
[data-dsh-liquid-glass] [data-phase='active'] [data-dsh-chat-scroll] {
background: transparent !important;
backdrop-filter: none !important;
-webkit-backdrop-filter: none !important;
border: 1px solid rgba(255, 255, 255, calc(var(--columbina-chat-opacity, 0) * 0.18)) !important;
box-shadow: 0 8px 32px rgba(0, 0, 0, calc(var(--columbina-chat-opacity, 0) * 0.35)) !important;
}

/* 输入框核心：高透物理透镜倒角与水晶高光 */
[data-dsh-liquid-glass] :is(
  [data-composer-card],
  [data-slot="conversation.composer.bar"] [class*="_card"],
  [class*="_composerCard"],
  [class*="_composerBar"],
  [class*="_composerSeat"] [class*="_card"],
  [class*="_composerStack"] [class*="_card"],
  [class*="ChatInput_container"]
){
background-color:rgba(10,16,28,0.30)!important;
backdrop-filter:blur(12px) saturate(140%)!important;
-webkit-backdrop-filter:blur(12px) saturate(140%)!important;
border-radius:var(--dsw-radius-panel,22px)!important;
border:1px solid rgba(255,255,255,0.24)!important;
box-shadow:inset 0 1px 0 rgba(255,255,255,0.40),0 12px 36px rgba(0,0,0,0.45)!important;
}

/* 非液态玻璃模式下的输入框保底样式 */
body[data-columbina-material="gaussian"] :is(
  [data-composer-card],
  [data-slot="conversation.composer.bar"] [class*="_card"],
  [class*="_composerCard"],
  [class*="_composerBar"],
  [class*="_composerSeat"] [class*="_card"],
  [class*="_composerStack"] [class*="_card"],
  [class*="_composer"] textarea,
  [class*="_composer"] form
){
background-color:rgba(var(--columbina-mask-rgb),0.94)!important;
backdrop-filter:blur(24px) saturate(130%)!important;
-webkit-backdrop-filter:blur(24px) saturate(130%)!important;
border-radius:var(--dsw-radius-panel,24px)!important;
border:1px solid rgba(255,255,255,0.14)!important;
box-shadow:0 8px 32px rgba(0,0,0,0.35)!important;
}

/* 输入框底部的 dock：渐变遮罩挡住向上穿入的会话文本 */
body[data-columbina-skin] [data-slot="conversation.input.dock"]{
background:linear-gradient(180deg,transparent 0%,rgba(var(--columbina-mask-rgb),0.6) 28%,rgba(var(--columbina-mask-rgb),0.96) 100%)!important;
border-color:transparent!important;
box-shadow:none!important;
}

/* 消息面板玻璃。浓度 0 时模糊与描边一起归零，不留一个空壳。 */
body[data-columbina-skin] ${role('userRow')} ${role('bubble')}{
border-radius:20px!important;
border:1px solid rgba(255,255,255,calc(.10 * var(--columbina-panel-scale)))!important;
background:rgba(var(--columbina-mask-rgb),var(--columbina-panel-alpha))!important;
backdrop-filter:blur(calc((var(--cb-glass-blur) + 8px) * var(--columbina-panel-scale)))!important;
}

/* 下拉菜单在深色下会白底白字，单独修。 */
body[data-columbina-skin] select,
body[data-columbina-skin] option{
background-color:var(--dsw-alias-bg-layer-2);
color:var(--dsw-alias-label-primary);
}
`
    }

    /**
     * 注入皮肤样式。
     *
     * 每次都先删同名的旧标签：热重载会替换模块但不执行销毁逻辑，
     * 写成"已存在就跳过"会让改动永远看不到。
     */
    function insertSkin() {
      for (const stale of document.querySelectorAll('style[data-columbina-skin-style]')) stale.remove()
      const tag = document.createElement('style')
      tag.setAttribute('data-columbina-skin-style', '1')
      tag.setAttribute('data-plugin', 'dsh-columbina-theme')
      tag.textContent = skinCss()
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    // ———————————————————————— 文案 ————————————————————————

    const zh = {
      'card.title': '哥伦比娅主题',
      'card.subtitle': '配色、壁纸、蒙版与启动动画。选择保存在本机 DSH 的配置里，换浏览器也一样。',
      'palette.section': '配色',
      'palette.hint': '「跟随宿主」交回内置的浅色 / 深色 / 跟随系统。其余主题各自带一套明暗取值。',
      'palette.follow': '跟随宿主',
      'palette.custom': '自定义',
      'palette.origin.builtin': '内置',
      'palette.origin.package': '随包投放',
      'palette.origin.user': '用户投放',
      'custom.section': '自定义配色',
      'custom.hint': '改「自定义」这套的取值；它不会影响内置主题。留空 = 跟随明暗默认。',
      'custom.light': '浅色',
      'custom.dark': '深色',
      'custom.fontColor': '字体',
      'custom.inputColor': '输入框',
      'custom.sidebarColor': '侧边栏',
      'custom.maskColor': '蒙版',
      'custom.wallpaper': '壁纸',
      'custom.wallpaperNone': '无壁纸',
      'wallpaper.section': '背景壁纸',
      'wallpaper.hint': '支持上传 PNG / JPEG / WebP / GIF 图片（≤30MB），或直接放入壁纸文件夹。点击卡片可切换，再次点击当前项恢复自动。',
      'we.section': 'Wallpaper Engine 联动',
      'we.refresh': '扫描工坊壁纸',
      'we.loading': '扫描中…',
      'we.disable': '关闭 WE 壁纸',
      'we.search': '搜索壁纸名称…',
      'we.empty': '未检测到 Steam Wallpaper Engine (431960) 壁纸，或点击上方「扫描工坊壁纸」。',
      'we.hint': '支持 Video、Web 及 Scene（桌面端实时 DX11 捕获，或自动提取内嵌视频/预览图）。不影响原壁纸与启动动画。',
      'wallpaper.upload': '上传背景图',
      'wallpaper.uploading': '上传中…',
      'wallpaper.openFolder': '打开壁纸文件夹',
      'wallpaper.auto': '自动 / 默认',
      'wallpaper.current': '当前壁纸',
      'animation.uploadClip': '上传启动短片',
      'animation.uploading': '上传中…',
      'animation.openFolder': '打开视频文件夹',
      'animation.selectClip': '选择启动短片',
      'animation.hintEmpty': '暂无可用短片，支持直接上传 mp4/webm/mov 视频文件，或放入视频文件夹。',
      'material.section': '材质',
      'material.maskOpacity': '蒙版不透明度',
      'material.maskHint': '0 = 原图效果，越高越不透明，100 = 完全覆盖为底色。',
      'material.panelAlpha': '消息面板浓度',
      'material.panelHint': '用户气泡与助手消息块那层玻璃的浓度；0 时模糊与描边一起归零。',
      'material.inputDeep': '输入框玻璃深度',
      'material.inputHint': '输入框比页面多压的深度；0 与页面同深。',
      'material.liquid': '液态玻璃',
      'material.gaussian': '高斯模糊',
      'material.liquidHint': '强模糊 + 高饱和，观感更透，占资源更多。',
      'material.gaussianHint': '静态模糊，更省资源。',
      'material.chatOpacity': '对话区遮罩浓度',
      'material.chatOpacityHint': '对话视图中央遮罩的浓度；0% 为完全通透展现壁纸。',
      'material.chatBlur': '对话区背景模糊',
      'material.chatBlurHint': '对话视图背后的模糊强度；0px 为原图清晰。',
      'liquid.section': '水流与液态玻璃',
      'liquid.bgEnabled': '背景水流涌动',
      'liquid.bgEnabledHint': '开启全屏背景物理微流体动态折射与水波波动。',
      'liquid.bgSpeed': '水流流动速度',
      'liquid.bgSpeedHint': '水波与微流体扰动的漫移速度。',
      'liquid.bgMode': '水波流动形态',
      'liquid.bgModeHint': '选择背景水波的物理曲率与波动样式。',
      'liquid.modeStream': '缓流涌动',
      'liquid.modeWaves': '层叠微波',
      'liquid.modeAurora': '极光水波',
      'misc.section': '其它',
      'misc.activeTitle': '选中会话标题特效',
      'misc.activeTitleHint': '当前会话标题使用渐变文字与光晕。',
      'animation.section': '启动动画',
      'animation.enabled': '打开界面时播放',
      'animation.hint': '视频优先；没有可用短片、或画面解不出来时，自动回落到内置的 CSS 动画，不会白屏。',
      'animation.clip': '短片',
      'animation.clipFirst': '自动（最新的一个）',
      'animation.fadeMs': '淡出时长',
      'animation.holdMs': '最长停留',
      'animation.preview': '预览一次',
      'animation.previewUnavailable': '当前页面没有启动层，刷新后可见',
      'animation.noClips': '没有找到短片。把 mp4 放进 storages/dsh-columbina-theme/videos/ 即可。',
      'palette.origin.follow': '跟随宿主',
      'palette.origin.custom': '自定义',
      'palette.origin.builtin': '内置',
      'palette.origin.package': '扩展预设',
      'palette.origin.user': '用户导入',
      'common.close': '关闭',
      'common.save': '保存中…',
      'common.saved': '已保存',
      'common.failed': '保存失败',
      'common.loading': '读取中…',
      'common.retry': '重试',
      'common.seconds': '秒',
      'common.percent': '%',
       }
    const en = {
      'card.title': 'Columbina Theme',
      'card.subtitle': 'Palette, wallpaper, mask and boot animation. Stored in this DSH profile, so it follows you across browsers.',
      'palette.section': 'Palette',
      'palette.hint': '"Follow host" hands control back to the built-in light / dark / system setting. Every other palette carries its own light and dark values.',
      'palette.follow': 'Follow host',
      'palette.custom': 'Custom',
      'palette.origin.builtin': 'built-in',
      'palette.origin.package': 'bundled',
      'palette.origin.user': 'user',
      'custom.section': 'Custom palette',
      'custom.hint': 'Edits the values of the "Custom" palette only; built-in palettes are untouched. Blank = follow the scheme default.',
      'custom.light': 'Light',
      'custom.dark': 'Dark',
      'custom.fontColor': 'Text',
      'custom.inputColor': 'Input',
      'custom.sidebarColor': 'Sidebar',
      'custom.maskColor': 'Mask',
      'custom.wallpaper': 'Wallpaper',
      'custom.wallpaperNone': 'No wallpaper',
      'wallpaper.section': 'Wallpaper',
      'wallpaper.hint': 'Supports PNG / JPEG / WebP / GIF (≤30MB), or drop into the wallpapers folder. Click to apply, re-click to follow default.',
      'we.section': 'Wallpaper Engine',
      'we.refresh': 'Scan Workshop',
      'we.loading': 'Scanning…',
      'we.disable': 'Disable WE',
      'we.search': 'Search wallpapers…',
      'we.empty': 'No Steam Wallpaper Engine (431960) items found. Click "Scan Workshop" to retry.',
      'we.hint': 'Supports Video, Web, and Scene (desktop live DX11 capture or pkg fallback). Keeps existing wallpapers & boot animation.',
      'wallpaper.upload': 'Upload wallpaper',
      'wallpaper.uploading': 'Uploading…',
      'wallpaper.openFolder': 'Open wallpapers folder',
      'wallpaper.auto': 'Auto / default',
      'wallpaper.current': 'Current wallpaper',
      'animation.uploadClip': 'Upload video clip',
      'animation.uploading': 'Uploading…',
      'animation.openFolder': 'Open videos folder',
      'animation.selectClip': 'Select clip',
      'animation.hintEmpty': 'No video clips available. Upload a clip or place files into the videos folder.',
      'material.section': 'Material',
      'material.maskOpacity': 'Mask opacity',
      'material.maskHint': '0 = original image, higher = more opaque, 100 = fully the base colour.',
      'material.panelAlpha': 'Message panel density',
      'material.panelHint': 'Density of the glass under user bubbles and assistant blocks; 0 also removes blur and border.',
      'material.inputDeep': 'Composer glass depth',
      'material.inputHint': 'How much deeper the composer sits than the page; 0 = same depth.',
      'material.liquid': 'Liquid glass',
      'material.gaussianHint': 'Static blur, cheaper to render.',
      'material.liquidHint': 'Strong blur with a saturation boost; prettier, heavier.',
      'material.gaussian': 'Gaussian blur',
      'material.chatOpacity': 'Chat area mask density',
      'material.chatOpacityHint': 'Mask opacity of the central chat conversation; 0% is fully transparent.',
      'material.chatBlur': 'Chat area backdrop blur',
      'material.chatBlurHint': 'Blur intensity behind chat conversation; 0px is crystal sharp.',
      'liquid.section': 'Liquid Glass & Fluid',
      'liquid.bgEnabled': 'Background fluid flow',
      'liquid.bgEnabledHint': 'Enable full-screen physical fluid dynamics and ripple waves.',
      'liquid.bgSpeed': 'Flow drift speed',
      'liquid.bgSpeedHint': 'Drifting and displacement speed of the water surface.',
      'liquid.bgMode': 'Water wave pattern',
      'liquid.bgModeHint': 'Select physical wave curvature and ripple turbulence.',
      'liquid.modeStream': 'Stream flow',
      'liquid.modeWaves': 'Ripples & waves',
      'liquid.modeAurora': 'Aurora chromatic',
      'misc.section': 'Other',
      'misc.activeTitle': 'Highlight the active conversation title',
      'misc.activeTitleHint': 'Gradient text plus a soft glow on the selected conversation.',
      'animation.section': 'Boot animation',
      'animation.enabled': 'Play on load',
      'animation.hint': 'Video first; if no clip is available or a frame never decodes, it falls back to the built-in CSS animation. Never a blank screen.',
      'animation.clip': 'Clip',
      'animation.clipFirst': 'Auto (newest)',
      'animation.fadeMs': 'Fade out',
      'animation.holdMs': 'Maximum hold',
      'animation.preview': 'Preview once',
      'animation.previewUnavailable': 'No boot layer on this page; reload to see it',
      'animation.noClips': 'No clips found. Drop an mp4 into storages/dsh-columbina-theme/videos/.',
      'common.save': 'Saving…',
      'common.saved': 'Saved',
      'common.failed': 'Save failed',
      'common.loading': 'Loading…',
      'common.retry': 'Retry',
      'common.seconds': 's',
      'common.percent': '%',
    }

    // ———————————————————————— 组件 ————————————————————————

    async function uploadWallpaper(file) {
      if (!file) return
      store.saving = true
      store.error = ''
      emit()
      try {
        const url = `/api/dsh-columbina-theme/upload/wallpaper?name=${encodeURIComponent(file.name)}`
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        })
        const data = await res.json()
        if (!res.ok || !data.ok) throw new Error(data.error || '上传壁纸失败')
        if (data.state) store.state = data.state
      } catch (error) {
        store.error = error?.message ?? String(error)
      } finally {
        store.saving = false
        emit()
      }
    }

    async function uploadClip(file) {
      if (!file) return
      store.saving = true
      store.error = ''
      emit()
      try {
        const url = `/api/dsh-columbina-theme/upload/clip?name=${encodeURIComponent(file.name)}`
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        })
        const data = await res.json()
        if (!res.ok || !data.ok) throw new Error(data.error || '上传短片失败')
        if (data.state) store.state = data.state
      } catch (error) {
        store.error = error?.message ?? String(error)
      } finally {
        store.saving = false
        emit()
      }
    }

    async function openFolder(target) {
      try {
        await fetch('/api/dsh-columbina-theme/open-folder', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ target }),
        })
      } catch (error) {
        console.warn('[dsh-columbina-theme] 打开文件夹失败：', error)
      }
    }

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || bytes <= 0) return ''
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }

    function previewVideo(url) {
      if (!url) {
        const first = store.state?.clips?.[0]?.name
        if (first) url = `/api/dsh-columbina-theme/clip/${encodeURIComponent(first)}`
      }
      if (!url) return
      const wrap = document.createElement('div')
      wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;display:flex;align-items:center;justify-content:center;cursor:pointer'
      const vid = document.createElement('video')
      vid.src = url
      vid.autoplay = true
      vid.playsInline = true
      vid.muted = true
      vid.style.cssText = 'width:100%;height:100%;object-fit:cover'
      wrap.appendChild(vid)
      const tip = document.createElement('div')
      tip.textContent = '正在播放启动短片 · 点击任意处关闭'
      tip.style.cssText = 'position:absolute;bottom:24px;left:50%;transform:translateX(-50%);color:#fff;background:rgba(0,0,0,0.6);padding:6px 18px;border-radius:20px;font-size:12px;font-weight:600'
      wrap.appendChild(tip)
      const close = () => {
        try { vid.pause() } catch {}
        wrap.remove()
      }
      wrap.onclick = close
      vid.onended = close
      document.body.appendChild(wrap)
    }

    function label(t, key, locale) {
      const val = typeof t === 'function' ? t(key) : key
      if (val !== key && val !== undefined && val !== null) return val
      if (locale === 'en') return en[key] ?? zh[key] ?? key
      return zh[key] ?? en[key] ?? key
    }

    function formatOrigin(tr, origin, locale) {
      if (!origin || origin === 'builtin') return label(tr, 'palette.origin.builtin', locale)
      if (origin === 'follow') return label(tr, 'palette.origin.follow', locale)
      if (origin === 'custom') return label(tr, 'palette.origin.custom', locale)
      if (typeof origin === 'string' && origin.startsWith('package')) return '扩展预设'
      if (typeof origin === 'string' && origin.startsWith('user')) return '用户导入'
      return origin
    }

    function Swatch({ palette, locale }) {
      const name = (locale === 'en' ? palette.name?.en : palette.name?.zh) || palette.name?.zh || palette.name?.en || palette.id
      return h('span', { className: 'cbt-chip' }, [
        h('span', { key: 'dot', className: 'cbt-chip-dot', style: { background: palette.swatch || 'currentColor' } }),
        h('span', { key: 'name' }, name ?? palette.id),
      ])
    }

    function Row({ title, hint, children }) {
      return h('div', { className: 'cbt-row' }, [
        h('div', { key: 'text', className: 'cbt-row-text' }, [
          h('span', { key: 'title', className: 'cbt-row-title' }, title),
          hint ? h('span', { key: 'hint', className: 'cbt-row-hint' }, hint) : null,
        ]),
        h('div', { key: 'control', className: 'cbt-row-control' }, children),
      ])
    }

    function Slider({ value, min, max, step, onCommit }) {
      const [draft, setDraft] = React.useState(value)
      React.useEffect(() => { setDraft(value) }, [value])
      // 只在松手/失焦时提交：每次 onChange 都写盘会跟拖动的手打架。
      const commit = () => { if (draft !== value) onCommit(draft) }
      return h('input', {
        className: 'cbt-slider',
        type: 'range',
        min,
        max,
        step,
        value: draft,
        onChange: (event) => setDraft(Number(event.target.value)),
        onPointerUp: commit,
        onKeyUp: commit,
        onBlur: commit,
      })
    }

    function ColorField({ labelText, value, onChange }) {
      const [draft, setDraft] = React.useState(value)
      React.useEffect(() => { setDraft(value) }, [value])
      const commit = (next) => {
        setDraft(next)
        if (/^#[0-9a-fA-F]{6}$/.test(next) || next === '') onChange(next)
      }
      return h('label', { className: 'cbt-field' }, [
        h('span', { key: 'label', className: 'cbt-field-label' }, labelText),
        h('input', {
          key: 'color',
          className: 'cbt-color',
          type: 'color',
          value: /^#[0-9a-fA-F]{6}$/.test(draft) ? draft : '#000000',
          onChange: (event) => commit(event.target.value),
        }),
        h('input', {
          key: 'text',
          className: 'cbt-input',
          type: 'text',
          placeholder: '—',
          value: draft,
          onChange: (event) => commit(event.target.value.trim()),
        }),
        h('button', {
          key: 'clear',
          type: 'button',
          className: 'cbt-mini',
          title: '跟随默认',
          onClick: () => commit(''),
        }, '×'),
      ])
    }

    function ThemeCard(props) {
      const { t, locale } = props ?? {}
      const loc = locale === 'en' ? 'en' : 'zh'
      const tr = typeof t === 'function' ? t : (key) => zh[key] ?? key
      const [tick, setTick] = React.useState(0)
      const [weItems, setWeItems] = React.useState([])
      const [weLoading, setWeLoading] = React.useState(false)
      const [weQuery, setWeQuery] = React.useState('')
      const [weFilter, setWeFilter] = React.useState('all')
      const wallFileRef = React.useRef(null)
      const clipFileRef = React.useRef(null)

      const loadWeItems = React.useCallback(async (force = false) => {
        setWeLoading(true)
        try {
          const res = await fetch(`${ROUTE}/we/list${force ? '?refresh=1' : ''}`, { cache: 'no-store' })
          const data = await res.json().catch(() => null)
          if (res.ok && data && Array.isArray(data.items)) {
            setWeItems(data.items)
          }
        } catch {}
        setWeLoading(false)
      }, [])

      React.useEffect(() => subscribe(() => setTick((value) => value + 1)), [])
      React.useEffect(() => {
        if (store.state === null && store.loading === false) void loadState()
        void loadWeItems(false)
      }, [])

      const state = store.state
      const settings = state?.settings ?? null

      if (state === null) {
        return h('div', { className: 'cbt-root' }, [
          h('div', { key: 'title', className: 'cbt-title' }, label(tr, 'card.title', loc)),
          h('div', { key: 'status', className: 'cbt-status', role: 'status' },
            store.loading ? label(tr, 'common.loading', loc) : store.error || label(tr, 'common.failed', loc)),
          h('button', {
            key: 'retry',
            type: 'button',
            className: 'cbt-button',
            onClick: () => { void loadState() },
          }, label(tr, 'common.retry', loc)),
        ])
      }

      const palettes = Array.isArray(state.palettes) ? state.palettes : []
      const clips = Array.isArray(state.clips) ? state.clips : []
      const custom = settings.custom ?? { light: {}, dark: {} }
      const wallpaperItems = Array.isArray(state.wallpaperItems) ? state.wallpaperItems : []
      const activeWallpaper = typeof settings.wallpaper === 'string' && settings.wallpaper.trim() !== ''
        ? settings.wallpaper.trim()
        : (state.resolved?.[scheme()]?.wallpaper || '')

      const patchCustom = (schemeKey, field, value) => {
        const next = {
          ...custom,
          [schemeKey]: { ...(custom[schemeKey] ?? {}), [field]: value },
        }
        void savePatch({ custom: next })
      }

      return h('div', { className: 'cbt-root' }, [
        // 隐藏的文件上传 input
        h('input', {
          key: 'wall-file-input',
          ref: wallFileRef,
          type: 'file',
          accept: 'image/png,image/jpeg,image/webp,image/gif',
          style: { display: 'none' },
          onChange: (event) => {
            const file = event.target.files?.[0]
            if (file) void uploadWallpaper(file)
            event.target.value = ''
          },
        }),
        h('input', {
          key: 'clip-file-input',
          ref: clipFileRef,
          type: 'file',
          accept: 'video/mp4,video/webm,video/quicktime,video/x-m4v',
          style: { display: 'none' },
          onChange: (event) => {
            const file = event.target.files?.[0]
            if (file) void uploadClip(file)
            event.target.value = ''
          },
        }),

        h('div', { key: 'head', className: 'cbt-head' }, [
          h('span', { key: 'title', className: 'cbt-title' }, label(tr, 'card.title', loc)),
          h('span', { key: 'sub', className: 'cbt-subtitle' }, label(tr, 'card.subtitle', loc)),
        ]),

        // —— 配色方案 ——
        h('div', { key: 'palette', className: 'cbt-section' }, [
          h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'palette.section', loc)),
          h('div', { key: 'grid', className: 'cbt-grid' }, palettes.map((palette) => {
            const active = settings.palette === palette.id
            return h('button', {
              key: palette.id,
              type: 'button',
              className: 'cbt-card',
              'data-active': active ? 'true' : 'false',
              'aria-pressed': active ? 'true' : 'false',
              onClick: () => { void savePatch({ palette: palette.id }) },
            }, [
              h(Swatch, { key: 'swatch', palette, locale: loc }),
              h('span', { key: 'origin', className: 'cbt-card-origin' },
                formatOrigin(tr, palette.origin, loc)),
            ])
          })),
          h('span', { key: 'hint', className: 'cbt-hint' }, label(tr, 'palette.hint', loc)),
        ]),

        // —— 背景壁纸 ——
        h('div', { key: 'wallpaper', className: 'cbt-section' }, [
          h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'wallpaper.section', loc)),
          h('div', { key: 'btn-row', className: 'cbt-btn-row' }, [
            h('button', {
              key: 'upload-wall-btn',
              type: 'button',
              className: 'cbt-button',
              disabled: store.saving,
              onClick: () => wallFileRef.current?.click(),
            }, store.saving ? label(tr, 'wallpaper.uploading', loc) : label(tr, 'wallpaper.upload', loc)),
            h('button', {
              key: 'open-wall-folder-btn',
              type: 'button',
              className: 'cbt-button',
              onClick: () => { void openFolder('backgrounds') },
            }, label(tr, 'wallpaper.openFolder', loc)),
            (settings.wallpaper || settings.weWallpaper?.id) ? h('button', {
              key: 'reset-wall-btn',
              type: 'button',
              className: 'cbt-button',
              title: label(tr, 'wallpaper.auto', loc),
              onClick: () => {
                void savePatch({
                  wallpaper: '',
                  weWallpaper: { id: '', type: '', category: '', title: '', relFile: '', previewFile: '', volume: 0 },
                })
              },
            }, label(tr, 'wallpaper.auto', loc)) : null,
          ]),
          wallpaperItems.length > 0 ? h('div', { key: 'wall-grid', className: 'cbt-wall-grid' }, wallpaperItems.map((item) => {
            const isWeActive = Boolean(settings.weWallpaper?.id)
            const isActive = !isWeActive && activeWallpaper === item.id
            return h('button', {
              key: item.id,
              type: 'button',
              className: 'cbt-wall-card',
              'data-active': isActive ? 'true' : 'false',
              'aria-pressed': isActive ? 'true' : 'false',
              title: item.id,
              onClick: () => {
                const clearWe = { id: '', type: '', category: '', title: '', relFile: '', previewFile: '', volume: 0 }
                if (!isWeActive && settings.wallpaper === item.id) {
                  void savePatch({ wallpaper: '', weWallpaper: clearWe })
                } else {
                  void savePatch({ wallpaper: item.id, weWallpaper: clearWe })
                }
              },
            }, [
              h('img', {
                key: 'thumb',
                className: 'cbt-wall-thumb',
                src: item.url,
                alt: item.id,
                loading: 'lazy',
              }),
              h('div', { key: 'meta', className: 'cbt-wall-meta' }, [
                h('span', { key: 'name', className: 'cbt-wall-name' }, item.id),
                isActive ? h('span', { key: 'badge', className: 'cbt-wall-badge' }, '✓') : null,
              ]),
            ])
          })) : h('span', { key: 'empty-hint', className: 'cbt-hint' }, '暂无壁纸，请点击上方按钮上传或放入文件夹。'),
          h('span', { key: 'hint', className: 'cbt-hint' }, label(tr, 'wallpaper.hint', loc)),
        ]),

        // —— Wallpaper Engine 联动 ——
        (() => {
          const activeWeId = settings.weWallpaper?.id || ''
          const q = weQuery.trim().toLowerCase()
          const filteredWe = weItems.filter((it) => {
            if (weFilter === 'video' && it.type !== 'video') return false
            if (weFilter === 'scene' && it.category !== 'scene') return false
            if (weFilter === 'web' && it.type !== 'web') return false
            if (q && !String(it.title || '').toLowerCase().includes(q) && !String(it.id || '').includes(q)) return false
            return true
          }).slice(0, 60)

          return h('div', { key: 'we-section', className: 'cbt-section' }, [
            h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'we.section', loc)),
            h('div', { key: 'we-actions', className: 'cbt-btn-row' }, [
              h('button', {
                key: 'we-refresh',
                type: 'button',
                className: 'cbt-button',
                disabled: weLoading,
                onClick: () => { void loadWeItems(true) },
              }, weLoading ? label(tr, 'we.loading', loc) : label(tr, 'we.refresh', loc)),
              activeWeId ? h('button', {
                key: 'we-disable',
                type: 'button',
                className: 'cbt-button',
                onClick: () => {
                  void savePatch({
                    weWallpaper: { id: '', type: '', category: '', title: '', relFile: '', previewFile: '', volume: 0 },
                  })
                },
              }, label(tr, 'we.disable', loc)) : null,
            ]),
            h('div', {
              key: 'we-toolbar',
              style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
            }, [
              h('input', {
                key: 'we-search',
                type: 'text',
                value: weQuery,
                placeholder: label(tr, 'we.search', loc),
                onChange: (e) => setWeQuery(e.target.value),
                style: {
                  flex: '1 1 160px',
                  minWidth: '140px',
                  padding: '5px 10px',
                  borderRadius: '6px',
                  border: '1px solid rgba(128,128,128,0.28)',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: '12px',
                  outline: 'none',
                },
              }),
              ...['all', 'video', 'scene', 'web'].map((fKey) => h('button', {
                key: `f-${fKey}`,
                type: 'button',
                className: 'cbt-button',
                'data-active': weFilter === fKey ? 'true' : 'false',
                style: weFilter === fKey ? { borderColor: 'currentColor', fontWeight: '600' } : { opacity: 0.72 },
                onClick: () => setWeFilter(fKey),
              }, fKey === 'all' ? '全部' : fKey === 'video' ? '视频' : fKey === 'scene' ? 'Scene' : 'Web')),
            ]),
            filteredWe.length > 0 ? h('div', { key: 'we-grid', className: 'cbt-wall-grid' }, filteredWe.map((it) => {
              const isActive = activeWeId === it.id
              const prevUrl = it.previewFile
                ? `${ROUTE}/we/media/${encodeURIComponent(it.id)}/${it.previewFile.split('/').map(encodeURIComponent).join('/')}`
                : ''
              return h('button', {
                key: it.id,
                type: 'button',
                className: 'cbt-wall-card',
                'data-active': isActive ? 'true' : 'false',
                'aria-pressed': isActive ? 'true' : 'false',
                title: `${it.title} (${it.category})`,
                onClick: () => {
                  if (isActive) {
                    void savePatch({
                      weWallpaper: { id: '', type: '', category: '', title: '', relFile: '', previewFile: '', volume: 0 },
                    })
                  } else {
                    void savePatch({
                      weWallpaper: {
                        id: it.id,
                        type: it.type,
                        category: it.category,
                        title: it.title,
                        relFile: it.relFile || '',
                        previewFile: it.previewFile || '',
                        volume: settings.weWallpaper?.volume ?? 0,
                      },
                    })
                  }
                },
              }, [
                prevUrl ? h('img', {
                  key: 'thumb',
                  className: 'cbt-wall-thumb',
                  src: prevUrl,
                  alt: it.title,
                  loading: 'lazy',
                }) : h('div', {
                  key: 'thumb-empty',
                  className: 'cbt-wall-thumb',
                  style: { display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', opacity: 0.6 },
                }, it.category.toUpperCase()),
                h('div', { key: 'meta', className: 'cbt-wall-meta' }, [
                  h('span', { key: 'name', className: 'cbt-wall-name' }, `[${it.category}] ${it.title}`),
                  isActive ? h('span', { key: 'badge', className: 'cbt-wall-badge' }, '✓') : null,
                ]),
              ])
            })) : h('span', { key: 'we-empty', className: 'cbt-hint' }, label(tr, 'we.empty', loc)),
            h('span', { key: 'we-hint', className: 'cbt-hint' }, label(tr, 'we.hint', loc)),
          ])
        })(),

        // —— 自定义配色：只在选中「自定义」时出现 ——
        // 内置主题的取值是写死在调色板里的，改这里对它们没有任何影响；一直显示
        // 只会让人以为"改了没反应"。所以没有选中自定义时，这一整块不渲染。
        ...(settings.palette === CUSTOM_ID ? [h('div', { key: 'custom', className: 'cbt-section' }, [
          h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'custom.section', loc)),
          ...['light', 'dark'].map((schemeKey) => h('div', { key: schemeKey, className: 'cbt-group' }, [
            h('span', { key: 'scheme', className: 'cbt-group-title' },
              label(tr, `custom.${schemeKey}`, loc)),
            h(ColorField, {
              key: 'font',
              labelText: label(tr, 'custom.fontColor', loc),
              value: custom[schemeKey]?.fontColor ?? '',
              onChange: (value) => patchCustom(schemeKey, 'fontColor', value),
            }),
            h(ColorField, {
              key: 'input',
              labelText: label(tr, 'custom.inputColor', loc),
              value: custom[schemeKey]?.inputColor ?? '',
              onChange: (value) => patchCustom(schemeKey, 'inputColor', value),
            }),
            h(ColorField, {
              key: 'sidebar',
              labelText: label(tr, 'custom.sidebarColor', loc),
              value: custom[schemeKey]?.sidebarColor ?? '',
              onChange: (value) => patchCustom(schemeKey, 'sidebarColor', value),
            }),
            h(ColorField, {
              key: 'mask',
              labelText: label(tr, 'custom.maskColor', loc),
              value: custom[schemeKey]?.maskColor ?? '',
              onChange: (value) => patchCustom(schemeKey, 'maskColor', value),
            }),
            h('label', { key: 'wallpaper', className: 'cbt-field' }, [
              h('span', { key: 'label', className: 'cbt-field-label' }, label(tr, 'custom.wallpaper', loc)),
              h('select', {
                key: 'select',
                className: 'cbt-input',
                value: custom[schemeKey]?.wallpaper ?? '',
                onChange: (event) => patchCustom(schemeKey, 'wallpaper', event.target.value),
              }, [
                h('option', { key: 'none', value: '' }, label(tr, 'custom.wallpaperNone', loc)),
                ...(Array.isArray(state.wallpapers) ? state.wallpapers : []).map((id) => h('option', { key: id, value: id }, id)),
              ]),
            ]),
          ])),
          h('span', { key: 'hint', className: 'cbt-hint' }, label(tr, 'custom.hint', loc)),
        ])] : []),

        // —— 材质 ——
        h('div', { key: 'material', className: 'cbt-section' }, [
          h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'material.section', loc)),
          h(Row, {
            key: 'mask',
            title: label(tr, 'material.maskOpacity', loc),
            hint: label(tr, 'material.maskHint', loc),
          }, [
            h(Slider, {
              key: 'slider',
              value: settings.maskOpacity,
              min: 0,
              max: 1,
              step: 0.05,
              onCommit: (value) => { void savePatch({ maskOpacity: value }) },
            }),
            h('span', { key: 'value', className: 'cbt-value' },
              `${Math.round(settings.maskOpacity * 100)}${label(tr, 'common.percent', loc)}`),
          ]),
          h(Row, {
            key: 'panel',
            title: label(tr, 'material.panelAlpha', loc),
            hint: label(tr, 'material.panelHint', loc),
          }, [
            h(Slider, {
              key: 'slider',
              value: settings.panelAlpha,
              min: 0,
              max: 0.6,
              step: 0.02,
              onCommit: (value) => { void savePatch({ panelAlpha: value }) },
            }),
            h('span', { key: 'value', className: 'cbt-value' },
              `${Math.round((settings.panelAlpha / 0.6) * 100)}${label(tr, 'common.percent', loc)}`),
          ]),
          h(Row, {
            key: 'deep',
            title: label(tr, 'material.inputDeep', loc),
            hint: label(tr, 'material.inputHint', loc),
          }, [
            h(Slider, {
              key: 'slider',
              value: settings.inputDeep,
              min: 0,
              max: 1,
              step: 0.05,
              onCommit: (value) => { void savePatch({ inputDeep: value }) },
            }),
            h('span', { key: 'value', className: 'cbt-value' },
              `${Math.round(settings.inputDeep * 100)}${label(tr, 'common.percent', loc)}`),
          ]),
          // 当处于液态玻璃模式时，提供对话区遮罩与模糊调节
          ...(settings.material === 'liquid' ? [
            h(Row, {
              key: 'chat-opacity',
              title: label(tr, 'material.chatOpacity', loc),
              hint: label(tr, 'material.chatOpacityHint', loc),
            }, [
              h(Slider, {
                key: 'slider',
                value: settings.chatOpacity ?? 0,
                min: 0,
                max: 1,
                step: 0.05,
                onCommit: (value) => { void savePatch({ chatOpacity: value }) },
              }),
              h('span', { key: 'value', className: 'cbt-value' },
                `${Math.round((settings.chatOpacity ?? 0) * 100)}${label(tr, 'common.percent', loc)}`),
            ]),
            h(Row, {
              key: 'chat-blur',
              title: label(tr, 'material.chatBlur', loc),
              hint: label(tr, 'material.chatBlurHint', loc),
            }, [
              h(Slider, {
                key: 'slider',
                value: settings.chatBlur ?? 0,
                min: 0,
                max: 25,
                step: 1,
                onCommit: (value) => { void savePatch({ chatBlur: value }) },
              }),
              h('span', { key: 'value', className: 'cbt-value' },
                `${Math.round(settings.chatBlur ?? 0)}px`),
            ]),
          ] : []),
          h(Row, {
            key: 'effect',
            title: label(tr, settings.material === 'gaussian' ? 'material.gaussian' : 'material.liquid', loc),
            hint: label(tr, settings.material === 'gaussian' ? 'material.gaussianHint' : 'material.liquidHint', loc),
          }, [
            h('button', {
              key: 'toggle',
              type: 'button',
              className: 'cbt-button',
              onClick: () => {
                void savePatch({ material: settings.material === 'gaussian' ? 'liquid' : 'gaussian' })
              },
            }, label(tr, settings.material === 'gaussian' ? 'material.liquid' : 'material.gaussian', loc)),
          ]),
        ]),

        // —— 液态玻璃与水流（仅在 liquid 模式展现） ——
        ...(settings.material === 'liquid' ? [
          h('div', { key: 'liquid-flow', className: 'cbt-section' }, [
            h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'liquid.section', loc)),
            h(Row, {
              key: 'bg-liquid-enabled',
              title: label(tr, 'liquid.bgEnabled', loc),
              hint: label(tr, 'liquid.bgEnabledHint', loc),
            }, [
              h('button', {
                key: 'toggle',
                type: 'button',
                className: 'cbt-switch',
                role: 'switch',
                'aria-checked': settings.bgLiquidEnabled !== false ? 'true' : 'false',
                'data-on': settings.bgLiquidEnabled !== false ? 'true' : 'false',
                onClick: () => { void savePatch({ bgLiquidEnabled: settings.bgLiquidEnabled === false }) },
              }),
            ]),
            h(Row, {
              key: 'bg-liquid-speed',
              title: label(tr, 'liquid.bgSpeed', loc),
              hint: label(tr, 'liquid.bgSpeedHint', loc),
            }, [
              h(Slider, {
                key: 'slider',
                value: settings.bgLiquidSpeed ?? 0.10,
                min: 0.02,
                max: 0.35,
                step: 0.01,
                onCommit: (value) => { void savePatch({ bgLiquidSpeed: value }) },
              }),
              h('span', { key: 'value', className: 'cbt-value' },
                `${Math.round(((settings.bgLiquidSpeed ?? 0.10) / 0.20) * 100)}${label(tr, 'common.percent', loc)}`),
            ]),
            h(Row, {
              key: 'bg-liquid-mode',
              title: label(tr, 'liquid.bgMode', loc),
              hint: label(tr, 'liquid.bgModeHint', loc),
            }, [
              h('div', { key: 'modes', style: { display: 'flex', gap: '8px' } }, [
                { id: 'stream', labelKey: 'liquid.modeStream' },
                { id: 'waves', labelKey: 'liquid.modeWaves' },
                { id: 'aurora', labelKey: 'liquid.modeAurora' },
              ].map((m) => {
                const isActive = (settings.bgLiquidMode || 'stream') === m.id
                return h('button', {
                  key: m.id,
                  type: 'button',
                  className: `cbt-button ${isActive ? 'cbt-button-primary' : ''}`,
                  style: isActive ? { background: 'var(--dsw-alias-color-primary, #6366f1)', color: '#fff', borderColor: 'transparent' } : {},
                  onClick: () => { void savePatch({ bgLiquidMode: m.id }) },
                }, label(tr, m.labelKey, loc))
              })),
            ]),
          ]),
        ] : []),

        // —— 其它 ——
        h('div', { key: 'misc', className: 'cbt-section' }, [
          h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'misc.section', loc)),
          h(Row, {
            key: 'title-effect',
            title: label(tr, 'misc.activeTitle', loc),
            hint: label(tr, 'misc.activeTitleHint', loc),
          }, [
            h('button', {
              key: 'toggle',
              type: 'button',
              className: 'cbt-switch',
              role: 'switch',
              'aria-checked': settings.activeTitle ? 'true' : 'false',
              'data-on': settings.activeTitle ? 'true' : 'false',
              onClick: () => { void savePatch({ activeTitle: !settings.activeTitle }) },
            }),
          ]),
        ]),

        // —— 启动动画 ——
        h('div', { key: 'animation', className: 'cbt-section' }, [
          h('span', { key: 'label', className: 'cbt-section-title' }, label(tr, 'animation.section', loc)),
          h(Row, {
            key: 'enabled',
            title: label(tr, 'animation.enabled', loc),
            hint: label(tr, 'animation.hint', loc),
          }, [
            h('button', {
              key: 'toggle',
              type: 'button',
              className: 'cbt-switch',
              role: 'switch',
              'aria-checked': settings.animation.enabled ? 'true' : 'false',
              'data-on': settings.animation.enabled ? 'true' : 'false',
              onClick: () => {
                void savePatch({ animation: { ...settings.animation, enabled: !settings.animation.enabled } })
              },
            }),
          ]),
          h('div', { key: 'clip-actions', className: 'cbt-btn-row' }, [
            h('button', {
              key: 'upload-clip-btn',
              type: 'button',
              className: 'cbt-button',
              disabled: store.saving,
              onClick: () => clipFileRef.current?.click(),
            }, store.saving ? label(tr, 'animation.uploading', loc) : label(tr, 'animation.uploadClip', loc)),
            h('button', {
              key: 'open-clip-folder-btn',
              type: 'button',
              className: 'cbt-button',
              onClick: () => { void openFolder('videos') },
            }, label(tr, 'animation.openFolder', loc)),
            h('button', {
              key: 'preview-btn',
              type: 'button',
              className: 'cbt-button',
              onClick: () => {
                const chosen = settings.animation?.clip || (clips[0] ? clips[0].name : '')
                const clipUrl = chosen ? `/api/dsh-columbina-theme/clip/${encodeURIComponent(chosen)}` : ''
                const boot = globalThis.__COLUMBINA_BOOT__
                if (boot && typeof boot.preview === 'function') {
                  boot.preview(clipUrl)
                } else {
                  previewVideo(clipUrl)
                }
              },
            }, label(tr, 'animation.preview', loc)),
          ]),
          h(Row, {
            key: 'clip',
            title: label(tr, 'animation.clip', loc),
            hint: clips.length === 0 ? label(tr, 'animation.hintEmpty', loc) : '',
          }, [
            h('select', {
              key: 'select',
              className: 'cbt-input',
              value: settings.animation.clip,
              onChange: (event) => {
                void savePatch({ animation: { ...settings.animation, clip: event.target.value } })
              },
            }, [
              h('option', { key: 'auto', value: '' }, label(tr, 'animation.clipFirst', loc)),
              ...clips.map((clip) => h('option', { key: clip.name, value: clip.name }, `${clip.name}${clip.size ? ` (${formatBytes(clip.size)})` : ''}`)),
            ]),
          ]),
          h(Row, {
            key: 'fade',
            title: label(tr, 'animation.fadeMs', loc),
            hint: loc === 'en' ? 'Fade-out duration when exiting boot screen.' : '启动动画结束时的淡出过渡时间。',
          }, [
            h(Slider, {
              key: 'slider',
              value: settings.animation.fadeMs,
              min: 200,
              max: 3000,
              step: 100,
              onCommit: (value) => {
                void savePatch({ animation: { ...settings.animation, fadeMs: value } })
              },
            }),
            h('span', { key: 'value', className: 'cbt-value' },
              `${(settings.animation.fadeMs / 1000).toFixed(1)}${label(tr, 'common.seconds', loc)}`),
          ]),
          h(Row, {
            key: 'hold',
            title: label(tr, 'animation.holdMs', loc),
            hint: loc === 'en' ? 'Max duration before auto-entering. Click anywhere or press Esc to skip early.' : '最长播放/停留时间（支持点击任意位置或按 Esc / 空格提前关闭）。',
          }, [
            h(Slider, {
              key: 'slider',
              value: settings.animation.holdMs,
              min: 1000,
              max: 30000,
              step: 1000,
              onCommit: (value) => {
                void savePatch({ animation: { ...settings.animation, holdMs: value } })
              },
            }),
            h('span', { key: 'value', className: 'cbt-value' },
              `${Math.round(settings.animation.holdMs / 1000)}${label(tr, 'common.seconds', loc)}`),
          ]),
        ]),

        store.error !== '' ? h('span', { key: 'error', className: 'cbt-error', role: 'status' },
          `${label(tr, 'common.failed', loc)}：${store.error}`) : null,
        store.saving ? h('span', { key: 'saving', className: 'cbt-status', role: 'status' },
          label(tr, 'common.save', loc)) : null,
      ])
    }

    // ———————————————————————— 样式 ————————————————————————

    const CARD_CSS = `
.cbt-root{display:flex;flex-direction:column;gap:20px;color:var(--dsw-alias-label-primary,#16233c);font-size:13px}
.cbt-head{display:flex;flex-direction:column;gap:5px}
.cbt-title{font-size:15px;font-weight:650;line-height:1.3}
.cbt-subtitle{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#46536b)}
.cbt-section{display:flex;flex-direction:column;gap:10px}
.cbt-section-title{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#6b7a92)}
.cbt-hint{font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#6b7a92)}
.cbt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:9px}
.cbt-card{display:flex;flex-direction:column;gap:6px;padding:10px 11px;border-radius:11px;border:1px solid var(--dsw-alias-border-l2,#d8dde8);background:var(--dsw-alias-bg-layer-2,#f6f8fc);color:inherit;font:inherit;text-align:left;cursor:pointer;transition:border-color 140ms ease,box-shadow 140ms ease}
.cbt-card:hover{border-color:var(--dsw-alias-label-tertiary,#6b7a92)}
.cbt-card[data-active="true"]{border-color:var(--dsw-alias-brand-primary,#78007a);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary,#78007a)}
.cbt-chip{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600}
.cbt-chip-dot{width:13px;height:13px;border-radius:50%;flex:none;box-shadow:0 0 0 1px rgba(0,0,0,.12) inset}
.cbt-card-origin{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#6b7a92)}
.cbt-group{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:9px 11px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f6f8fc)}
.cbt-group-title{font-size:11px;font-weight:700;min-width:34px;color:var(--dsw-alias-label-secondary,#46536b)}
.cbt-field{display:flex;align-items:center;gap:6px}
.cbt-field-label{font-size:11.5px;color:var(--dsw-alias-label-secondary,#46536b)}
.cbt-color{width:26px;height:24px;padding:0;border:1px solid var(--dsw-alias-border-l2,#d8dde8);border-radius:7px;background:transparent;cursor:pointer}
.cbt-input{font:inherit;font-size:12px;padding:4px 7px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2,#d8dde8);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;min-width:82px}
.cbt-mini{appearance:none;width:20px;height:20px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#d8dde8);background:transparent;color:var(--dsw-alias-label-tertiary,#6b7a92);cursor:pointer;font-size:12px;line-height:1;padding:0}
.cbt-row{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:10px 11px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f6f8fc)}
.cbt-row-text{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
.cbt-row-title{font-size:12.5px;font-weight:600}
.cbt-row-hint{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#6b7a92)}
.cbt-row-control{display:flex;align-items:center;gap:8px;flex:none}
.cbt-slider{width:112px;accent-color:var(--dsw-alias-brand-primary,#78007a)}
.cbt-value{font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#46536b);min-width:38px;text-align:right}
.cbt-switch{position:relative;width:38px;height:21px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,#d8dde8);background:transparent;padding:0;cursor:pointer;transition:background-color 160ms ease,border-color 160ms ease}
.cbt-switch::after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#6b7a92);transition:transform 160ms ease,background-color 160ms ease}
.cbt-switch[data-on="true"]{background:var(--dsw-alias-brand-primary,#78007a);border-color:var(--dsw-alias-brand-primary,#78007a)}
.cbt-switch[data-on="true"]::after{transform:translateX(17px);background:#fff}
.cbt-button{appearance:none;font:inherit;font-size:12px;font-weight:600;padding:6px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#d8dde8);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;cursor:pointer;transition:border-color 140ms ease,color 140ms ease}
.cbt-button:hover{border-color:var(--dsw-alias-brand-primary,#78007a);color:var(--dsw-alias-brand-primary,#78007a)}
.cbt-btn-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.cbt-wall-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:9px}
.cbt-wall-card{position:relative;display:flex;flex-direction:column;gap:5px;padding:5px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,#d8dde8);background:var(--dsw-alias-bg-layer-2,#f6f8fc);color:inherit;cursor:pointer;overflow:hidden;transition:border-color 140ms ease,box-shadow 140ms ease,transform 140ms ease;text-align:left}
.cbt-wall-card:hover{border-color:var(--dsw-alias-label-tertiary,#6b7a92);transform:translateY(-1px)}
.cbt-wall-card[data-active="true"]{border-color:var(--dsw-alias-brand-primary,#78007a);box-shadow:inset 0 0 0 1.5px var(--dsw-alias-brand-primary,#78007a),0 4px 12px rgba(0,0,0,0.12)}
.cbt-wall-thumb{width:100%;height:68px;border-radius:6px;object-fit:cover;background:rgba(0,0,0,0.06);display:block}
.cbt-wall-meta{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 2px}
.cbt-wall-name{font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}
.cbt-wall-badge{font-size:9.5px;padding:1px 5px;border-radius:4px;background:var(--dsw-alias-brand-primary,#78007a);color:#fff;font-weight:600;flex:none}
.cbt-actions{display:flex;gap:8px}
.cbt-status{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#6b7a92)}
.cbt-error{font-size:11.5px;color:var(--dsw-alias-state-error-primary,#c4453f)}
`

    function insertCardStyles() {
      for (const stale of document.querySelectorAll('style[data-columbina-card-style]')) stale.remove()
      const tag = document.createElement('style')
      tag.setAttribute('data-columbina-card-style', '1')
      tag.setAttribute('data-plugin', 'dsh-columbina-theme')
      tag.textContent = CARD_CSS
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    // ———————————————————————— 注册 ————————————————————————

    function apply(ctx) {
      // 客户端就绪信号第一时间发出，确保启动屏尽早解除
      try {
        globalThis.__COLUMBINA_BOOT__?.clientReady?.()
      } catch { /* 忽略启动层未挂载 */ }

      let t = (key) => zh[key] ?? key
      try {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'columbina-theme: 文案')
          if (typeof ctx.locale.bind === 'function') {
            t = ctx.locale.bind(NS)
          }
        }
      } catch (error) {
        console.warn('[dsh-columbina-theme] 文案注册降级，使用内置文案：', error)
      }
      const locale = () => {
        try {
          if (!ctx.locale) return 'zh'
          const snapshot = ctx.locale?.getSnapshot?.() ?? ctx.locale?.getLocale?.()
          const id = snapshot?.active
          return typeof id === 'string' && id.startsWith('zh') ? 'zh' : 'en'
        } catch {
          return 'zh'
        }
      }

      ctx.effect(() => insertSkin(), 'columbina-theme: 皮肤')
      ctx.effect(() => insertCardStyles(), 'columbina-theme: 卡片样式')

      // 主题覆盖必须在皮肤之后应用：皮肤负责壁纸/蒙版，主题运行时负责 token。
      let disposeTokens = null
      let applying = false
      let lastScheme = scheme()
      let lastTokens = null

      const applyAll = (state, force = false) => {
        if (state === null || applying) return
        applying = true
        try {
          if (state.tokens !== null && (force || state.tokens !== lastTokens)) {
            lastTokens = state.tokens
            disposeTokens = applyThemeTokens(ctx, state.tokens)
          }
          applyCustomProperties(state)
        } catch (error) {
          console.warn('[dsh-columbina-theme] 自定义属性写入失败：', error)
        } finally {
          applying = false
        }
      }

      ctx.effect(() => {
        void loadState().then((state) => { applyAll(state, true) })
        const off = subscribe(() => { applyAll(store.state, true) })
        return off
      }, 'columbina-theme: 状态与应用')

      // 明暗切换要重算一遍变量。两个来源都要听：主题运行时的广播，
      // 以及 body 上的标记（DSH 某些路径只改属性）。
      // 必须带 flip guard 守卫，防止我们自己的 overrideTokens 循环递归导致栈溢出！
      const syncScheme = (rawScheme) => {
        if (applying) return
        const next = rawScheme === 'dark' || rawScheme === 'light' ? rawScheme : scheme()
        if (next === lastScheme) return
        lastScheme = next
        applyAll(store.state, false)
      }

      try {
        ctx.on?.('theme/change', (snapshot) => {
          syncScheme(snapshot?.active?.colorScheme)
        })
      } catch { /* 没有主题服务就只靠下面的 observer */ }

      ctx.effect(() => {
        const body = document.body
        if (body === null || typeof MutationObserver !== 'function') return () => {}
        const observer = new MutationObserver(() => {
          syncScheme(scheme())
        })
        observer.observe(body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
        return () => observer.disconnect()
      }, 'columbina-theme: 明暗监听')

      // 我们活了 = React 已经挂载，启动动画可以收了。
      try {
        globalThis.__COLUMBINA_BOOT__?.clientReady?.()
      } catch { /* 没有启动层就算了 */ }

      const inject = () => ({ t, locale: locale() })

      // 设置 → 通用：这是主题这类设置最自然的位置。
      try {
        ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item',
          id: CARD_ID,
          order: 12,
          label: () => label(t, 'card.title', locale()),
          inject,
        }, ThemeCard))
      } catch (error) {
        console.error('[dsh-columbina-theme] 设置卡片注册失败：', error)
      }

      // 插件管理器里的本包页面。summary 视图就是那一行简介，再画一张完整
      // 卡片会跟它重复；上游也是这么处理的。
      try {
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PACKAGE_NAME,
          inject,
        }, (ownerProps) => (ownerProps?.view === 'summary' ? null : h(ThemeCard, inject()))))
      } catch (error) {
        console.error('[dsh-columbina-theme] 插件页注册失败：', error)
      }

      // DSH 0.1.x 的设置列表卡片，留着做兼容。
      try {
        ctx.slots.inject('settings.plugin.item', () => ctx.slots.register({
          name: 'settings.plugin.item',
          key: PACKAGE_NAME,
          order: 30,
          inject,
        }, ThemeCard))
      } catch (error) {
        console.error('[dsh-columbina-theme] 兼容卡片注册失败：', error)
      }

      ctx.effect(() => () => {
        try { disposeTokens?.() } catch { /* 已经撤了 */ }
        disposeTokens = null
        clearCustomProperties()
      }, 'columbina-theme: 清理')
    }

    exports.name = 'dsh-columbina-theme-client'
    exports.inject = ['slots', 'theme', 'locale']
    exports.apply = apply
    return module.exports
  },
})
