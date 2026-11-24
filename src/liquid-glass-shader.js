/**
 * WebGL 物理液态玻璃光学分层渲染引擎 (Physical Liquid Glass Optics Engine)
 * 移植自 Rainpomelo / dsh-liquid-glass-theme
 * 
 * 分层光学管线：
 *   - Layer 0: 全屏背景纹理 + 大尺度低频流体波动 (Water Stream Turbulence)
 *   - Layer 1: 侧边栏与主对话框 16-Tap 高斯雾面底板卷积 (16-Tap Gaussian Frosted Matte)
 *   - Layer 2: 多透镜物理液态阵列 (Multi-Lens Liquid Glass Array)
 *              支持 IOR 物理折射凸起、正弦微棱倒角光、彩虹色散与菲涅尔边缘光、点击水波涟漪
 * 
 * 0 外部依赖，原生 WebGL 1.0，开箱即用。
 */

export const VS_SRC = `
  attribute vec2 a_pos;
  void main() {
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`

export const FS_SRC = `
  precision mediump float;

  uniform sampler2D u_texture;
  uniform vec2 u_resolution;

  // Layer 1: 侧边栏、主对话区与导航底板
  uniform float u_sidebar_width_px;
  uniform float u_header_height_px;
  uniform vec4 u_modal_rect;
  uniform float u_modal_radius;
  uniform float u_modal_progress;
  uniform int u_has_modal;
  uniform int u_has_chat;
  uniform vec4 u_chat_rect;
  uniform float u_chat_radius;
  uniform int u_has_header;
  uniform vec4 u_header_rect;
  uniform float u_l1_blur;
  uniform float u_modal_blur;
  uniform float u_l1_opacity;
  uniform float u_l1_border;
  uniform float u_chat_blur;
  uniform float u_chat_opacity;

  // Layer 2: 多透镜物理液态阵列
  #define MAX_LENSES 64
  uniform vec4 u_lenses[MAX_LENSES];
  uniform float u_lens_radii[MAX_LENSES];
  uniform float u_lens_layers[MAX_LENSES];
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

  uniform float u_shadow_opacity;
  uniform float u_shadow_blur;
  uniform float u_shadow_offset_y;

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

  // 16-Tap 真实高斯雾面毛玻璃卷积函数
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
    float modalDist = u_has_modal == 1 ? sdRoundedBox(fragPx - u_modal_rect.xy, u_modal_rect.zw, u_modal_radius) : 10000.0;
    if (u_sidebar_width_px > 10.0 && fragPx.x <= u_sidebar_width_px) {
      // 左侧侧边栏：Layer 1 统一高斯毛玻璃
      color = sampleBackdrop(backdropUv, fragPx, u_l1_blur);
    } else if (u_header_height_px > 5.0 && fragPx.y >= (u_resolution.y - u_header_height_px)) {
      // 头部整体横梁（框1 窗口标题栏 + 框2 会话标题栏）：像左侧栏一样全量呈现晶莹剔透的 Layer 1 玻璃效果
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
    } else if (modalDist <= 0.0) {
      color = sampleBackdrop(backdropUv, fragPx, u_modal_blur * u_modal_progress);
    }

    // Layer 2 多透镜光学表面合成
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

export const DEFAULT_SHADER_OPTIONS = {
  l1Blur: 8,
  modalBlur: 20,
  l1Opacity: 0.12,
  l1Border: 0.16,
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
}

export function createLiquidGlassShader(canvas, currentOpts) {
  let opts = { ...DEFAULT_SHADER_OPTIONS, ...currentOpts }
  let disposed = false
  let animId = 0

  const sceneCanvas = document.createElement('canvas')
  sceneCanvas.width = 1920
  sceneCanvas.height = 1080
  const sceneCtx = sceneCanvas.getContext('2d')

  const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
  if (!gl || !sceneCtx) {
    return {
      update: (n) => { opts = { ...opts, ...n } },
      dispose: () => {},
    }
  }

  function compileShader(type, src) {
    const s = gl.createShader(type)
    if (!s) return null
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('[LiquidGlass] shader compile failed:', gl.getShaderInfoLog(s))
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
    console.error('[LiquidGlass] shader link failed:', gl.getProgramInfoLog(prog))
    gl.deleteProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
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
  const uModalRectLoc = gl.getUniformLocation(prog, 'u_modal_rect')
  const uModalRadiusLoc = gl.getUniformLocation(prog, 'u_modal_radius')
  const uModalProgressLoc = gl.getUniformLocation(prog, 'u_modal_progress')
  const uHasModalLoc = gl.getUniformLocation(prog, 'u_has_modal')
  const uL1Blur = gl.getUniformLocation(prog, 'u_l1_blur')
  const uModalBlurLoc = gl.getUniformLocation(prog, 'u_modal_blur')
  const uL1Opacity = gl.getUniformLocation(prog, 'u_l1_opacity')
  const uL1Border = gl.getUniformLocation(prog, 'u_l1_border')
  const uChatBlurLoc = gl.getUniformLocation(prog, 'u_chat_blur')
  const uChatOpacityLoc = gl.getUniformLocation(prog, 'u_chat_opacity')
  const uHasChatLoc = gl.getUniformLocation(prog, 'u_has_chat')
  const uChatRectLoc = gl.getUniformLocation(prog, 'u_chat_rect')
  const uChatRadiusLoc = gl.getUniformLocation(prog, 'u_chat_radius')
  const uHasHeaderLoc = gl.getUniformLocation(prog, 'u_has_header')
  const uHeaderRectLoc = gl.getUniformLocation(prog, 'u_header_rect')

  const uLensesLoc = gl.getUniformLocation(prog, 'u_lenses[0]') || gl.getUniformLocation(prog, 'u_lenses')
  const uLensRadiiLoc = gl.getUniformLocation(prog, 'u_lens_radii[0]') || gl.getUniformLocation(prog, 'u_lens_radii')
  const uLensLayersLoc = gl.getUniformLocation(prog, 'u_lens_layers[0]') || gl.getUniformLocation(prog, 'u_lens_layers')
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

  const uShadowOpacity = gl.getUniformLocation(prog, 'u_shadow_opacity')
  const uShadowBlur = gl.getUniformLocation(prog, 'u_shadow_blur')
  const uShadowOffsetY = gl.getUniformLocation(prog, 'u_shadow_offset_y')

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

  function loadWallpaper(url) {
    if (url === currentWallpaperUrl && (customImg || customVideo)) return
    currentWallpaperUrl = url

    if (!url) {
      if (customVideo) {
        customVideo.pause()
        customVideo.removeAttribute('src')
        customVideo.load()
        customVideo = null
      }
      customImg = null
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
      const videoHolder = document.querySelector('[data-dsh-glass-video-holder]') || document.body
      const nextVideo = document.createElement('video')
      nextVideo.crossOrigin = 'anonymous'
      nextVideo.autoplay = true
      nextVideo.loop = true
      nextVideo.muted = true
      nextVideo.defaultMuted = true
      nextVideo.volume = 0
      nextVideo.playsInline = true
      nextVideo.src = cleanUrl
      nextVideo.oncanplay = () => {
        customVideo = nextVideo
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
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        if (currentWallpaperUrl === url) customImg = img
      }
      img.src = cleanUrl
    }
  }

  if (opts.wallpaper) loadWallpaper(opts.wallpaper)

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
    const dpr = window.devicePixelRatio || 1
    canvas.width = window.innerWidth * dpr
    canvas.height = window.innerHeight * dpr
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
    const w = sceneCanvas.width
    const h = sceneCanvas.height

    sceneCtx.filter = opts.bgBlur > 0 ? `blur(${opts.bgBlur}px)` : 'none'

    if (customVideo && (customVideo.readyState >= 1 || customVideo.videoWidth > 0)) {
      if (customVideo.paused) customVideo.play().catch(() => {})
      sceneCtx.clearRect(0, 0, w, h)
      drawCover(customVideo, w, h)
      return
    }

    if (customImg && customImg.complete && customImg.naturalWidth > 0) {
      sceneCtx.clearRect(0, 0, w, h)
      drawCover(customImg, w, h)
      return
    }

    // 保底深邃深空渐变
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
  const layersBuffer = new Float32Array(64)

  let lensScanFrameCounter = 0
  let cachedLensElements = []

  function frame(now) {
    if (disposed) return
    try {
      const time = now * 0.001
      lensScanFrameCounter++
      drawScene()

      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sceneCanvas)

      const dpr = window.devicePixelRatio || 1
      const screenH = window.innerHeight

      // 侧边栏
      const sidebarEl = document.querySelector('[class*="sidebarCol"], [data-dsh-sidebar-root], [class*="SidebarRoot_root"]')
      let sidebarWidthPx = 0
      if (sidebarEl) {
        const sRect = sidebarEl.getBoundingClientRect()
        if (sRect.width > 0) sidebarWidthPx = (sRect.left + sRect.width) * dpr
      }
      gl.uniform1f(uSidebarWidthPx, sidebarWidthPx)

      // 主消息区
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

      // 模态弹窗关闭检测
      gl.uniform1i(uHasModalLoc, 0)
      gl.uniform4f(uModalRectLoc, 0, 0, 0, 0)
      gl.uniform1f(uModalRadiusLoc, 0)
      gl.uniform1f(uModalProgressLoc, 0)

      gl.uniform1f(uL1Blur, opts.l1Blur * dpr)
      gl.uniform1f(uModalBlurLoc, opts.modalBlur * dpr)
      gl.uniform1f(uL1Opacity, opts.l1Opacity)
      gl.uniform1f(uL1Border, opts.l1Border)
      gl.uniform1f(uChatBlurLoc, (opts.chatBlur || 0) * dpr)
      gl.uniform1f(uChatOpacityLoc, opts.chatOpacity || 0)

      // 扫描 Layer 2 多透镜 (仅限会话区主输入框；侧栏内部元素严禁作为透镜，杜绝色彩堆积与强光畸变)
      if (lensScanFrameCounter % 15 === 0 || cachedLensElements.length === 0) {
        cachedLensElements = Array.from(document.querySelectorAll(
          '[data-composer-card], [class*="InputTrigger_box"], [class*="ChatInput_container"], [data-slot="conversation.composer.bar"] [class*="_card"], [class*="composerCard"]'
        ))
      }

      let count = 0
      lensBuffer.fill(0)
      radiiBuffer.fill(0)
      layersBuffer.fill(0)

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
        layersBuffer[count] = 0.0
        count++
      }

      gl.uniform4fv(uLensesLoc, lensBuffer)
      gl.uniform1fv(uLensRadiiLoc, radiiBuffer)
      gl.uniform1fv(uLensLayersLoc, layersBuffer)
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

      gl.uniform1f(uShadowOpacity, opts.dropShadowOpacity)
      gl.uniform1f(uShadowBlur, opts.dropShadowBlur * dpr)
      gl.uniform1f(uShadowOffsetY, opts.dropShadowY * dpr)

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
      console.error('[LiquidGlass] frame render exception:', err)
    } finally {
      if (!disposed) {
        animId = requestAnimationFrame(frame)
      }
    }
  }

  animId = requestAnimationFrame(frame)

  return {
    update: (next) => {
      opts = { ...opts, ...next }
      if (next.wallpaper !== undefined) {
        loadWallpaper(next.wallpaper)
      }
    },
    dispose: () => {
      disposed = true
      cancelAnimationFrame(animId)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', resize)
      if (customVideo) {
        try {
          customVideo.pause()
          customVideo.removeAttribute('src')
          customVideo.load()
          customVideo.remove()
        } catch {}
        customVideo = null
      }
      customImg = null
    },
  }
}

export function attachLiquidGlassShader(canvas, currentOpts) {
  let lastOpts = { ...currentOpts }
  let active = createLiquidGlassShader(canvas, lastOpts)
  let disposed = false
  let contextLost = false

  const onContextLost = (event) => {
    event.preventDefault()
    contextLost = true
    active.dispose()
  }

  const onContextRestored = () => {
    if (disposed || !contextLost) return
    contextLost = false
    active = createLiquidGlassShader(canvas, lastOpts)
  }

  canvas.addEventListener('webglcontextlost', onContextLost, { passive: false })
  canvas.addEventListener('webglcontextrestored', onContextRestored)

  return {
    update: (next) => {
      lastOpts = { ...lastOpts, ...next }
      if (!contextLost && !disposed) active.update(next)
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      active.dispose()
    },
  }
}

export function ensureGlassAmbientScene() {
  const existing = document.querySelector('[data-dsh-glass-ambient]')
  if (existing !== null) return existing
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

export function removeGlassAmbientScene() {
  for (const node of document.querySelectorAll('[data-dsh-glass-ambient]')) {
    node.remove()
  }
}

export function startChatFadeMaskDriver() {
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
