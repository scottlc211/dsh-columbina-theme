# dsh-columbina-theme

把 [hyposelen1a/dsh-columbina-theme](https://github.com/hyposelen1a/dsh-columbina-theme)
的配色与 [lxj5820/dsh-boot-animation](https://github.com/lxj5820/dsh-boot-animation)
的启动动画合成一个 DSH 插件：**可以切换主题，打开界面时有启动动画**。

两件事共用一份服务端设置，所以启动动画的第一帧就已经是当前主题的颜色，
不会先闪一下白色再变色。

---

## 装

三种装法，按国内网络的可靠性排序。

### 1. npm（推荐）

```powershell
dsh plugin add @scottlc/dsh-columbina-theme
# 桌面端加 --profile desktop，Web 端加 --profile web，不带则用当前 profile
```

registry 安装**不经过**宿主对 github.com 的连通性预检，还能落到 npmmirror 镜像上，
国内网络基本不会因为连不上 GitHub 而失败。

### 2. GitHub 源

```powershell
dsh plugin add github:scottlc211/dsh-columbina-theme
```

⚠️ 这条路径会先跑一次 `git ls-remote` 探 github.com，**默认 5 秒超时**
（`@deepseek-ai/dsh-plugin-manager` 的 `githubConnectionTimeoutMs`）。
超时报 `dsh: connection to github.com timed out after 5000ms`，此时 pnpm 还没启动，
`package.json` / `pnpm-lock.yaml` 都不会被改动，重试即可。见下面「连不上 GitHub」。

### 3. 本机 link（开发调试）

```powershell
dsh plugin --profile desktop add link:C:\path\to\dsh-columbina-theme
```

或者手动：把整个目录拷进 `$DSH_HOME/profiles/<profile>/node_modules/@scottlc/dsh-columbina-theme`，
再在 profile 的 `package.json` 里加依赖与 bundle（**键名必须是带 scope 的完整包名**，
要和插件自己的 `package.json` 的 `name`、`cordis.patch.yml` 的 `name:` 三处一致）：

```json
{
  "dependencies": { "@scottlc/dsh-columbina-theme": "file:C:/path/to/dsh-columbina-theme" },
  "dsh": { "profile": { "bundles": ["@scottlc/dsh-columbina-theme"] } }
}
```

装完重启 DSH，并硬刷新浏览器（Ctrl+F5）。设置 → 通用里出现「哥伦比娅主题」卡片即成功。

> 没装成也不会崩：所有导入都在 `try/catch` 里，失败只是没有卡片。

### 连不上 GitHub：`timed out after 5000ms`

**浏览器能打开 github.com 不能证明 git 能连** —— 浏览器走 Windows 系统代理，
而 `git` 只认 `git config` 的 `http.proxy` 和 `http_proxy` / `https_proxy` / `ALL_PROXY` 环境变量，
从来不读系统代理。宿主的检查跑的正是 `git ls-remote`。

先看真实错误（这一步决定后面哪种办法有用）：

```
$DSH_HOME/profiles/<profile>/.plugin-manager/logs/github-connection-*/git.log
```

按命中率排：

1. **改用 npm 装**（上面第 1 种）。最省事，绕开整段检查。
2. **给 git 单独配代理**，保留 GitHub 安装方式：

   ```powershell
   git config --global http.https://github.com.proxy http://127.0.0.1:7890   # 端口换成自己的
   git ls-remote https://github.com/scottlc211/dsh-columbina-theme HEAD      # 先验证通
   ```

3. **调大超时**（只能救"慢"，救不了"连不上"）。在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 里加：

   ```yaml
   - id: plugin-manager
     name: "@deepseek-ai/dsh-plugin-manager"
     config:
       githubConnectionTimeoutMs: 30000   # 单位 ms，最小 1000
   ```

   注意 patch 是**整体替换**该行的 `config`，不是合并；改完重启 DSH。

### 壁纸与 Wallpaper Engine

**不需要装 Wallpaper Engine。** 插件自带壁纸、自定义上传、启动动画、液态玻璃全都不依赖 WE；
只有这三件事会用到本机 WE 的创意工坊（AppID `431960`）目录：
扫到壁纸清单、从 `scene.pkg` 抽内嵌媒体、离屏 Scene 实时捕获（仅 Windows，且需要 Python 3）。
没装 WE 时那一段列表为空，其余功能照常。

## 用

设置 → 通用 →「哥伦比娅主题」，一张卡片管完：

| 分区 | 内容 |
| --- | --- |
| 配色 | 7 个选项（跟随宿主 / 4 套内置 / 自定义 / 你投放的） |
| 自定义配色 | 明暗各 4 个颜色 + 壁纸 |
| 材质 | 蒙版不透明度、消息面板浓度、输入框玻璃深度、液态/高斯 |
| 其它 | 选中会话的标题特效 |
| 启动动画 | 开关、选片、淡出时长、最长停留 |

所有选择都写进 `$DSH_HOME/storages/dsh-columbina-theme/config.json`，
换浏览器、清缓存都不丢。

---

## 换主题：四个入口

这是你问的重点。四层都能加、能改，都是同一套数据形状。

### 1. 内置（改代码）

`src/palettes.js` 里的 `BUILTIN` 数组，加一个对象就多一套：

```js
{
  id: 'columbina-dawn',                       // 小写字母/数字/连字符，不能叫 follow 或 custom
  name: { zh: '哥伦比娅 · 晨歌', en: 'Columbina · Dawn' },
  swatch: '#78007a',                          // 卡片上的小圆点，可省
  light: { wallpaper: '', inputColor: '#c8d1fe', sidebarColor: '#e5eaff', fontColor: '#78007a', maskColor: '' },
  dark:  { wallpaper: '', inputColor: '#140010', sidebarColor: '#140010', fontColor: '#acabf2', maskColor: '' },
}
```

五个旋钮的含义（这套取值的公式照抄上游，不是随便定的）：

- `fontColor` — 主标签色。次级标签自动取 0.82 透明度，三级/说明/变暗取 0.6
- `inputColor` — 输入框底色，固定按 0.8 透明度参与合成
- `sidebarColor` — 侧栏底色，**不透明**（带 alpha 会在侧栏边缘留一条暗带）
- `maskColor` — 蒙版颜色，留空则浅色纯白、深色 `#151517`
- `wallpaper` — 壁纸 id，留空 = 不要壁纸

### 2. 投放 JSON（不碰代码，推荐）

把 `.json` 丢进：

```
$DSH_HOME/storages/dsh-columbina-theme/themes/
```

**刷新页面就生效，不用重启。** 文件名随意（id 取自内容）；一个文件里放
数组可以一次加多套。`palettes/example-nord.json` 是可用的模板。

- 同一个 `id` 会**覆盖**内置的那套 —— 想微调内置主题就这么做
- 某个文件写坏了只影响它自己：卡片上不出现，日志里给一行原因，别的照常加载

### 3. 界面里现场调

选「自定义」，明暗两侧各改 4 个颜色。改的是 `custom` 这一套，不污染内置。

### 4. 编程接口（给别的插件）

```js
import { createPaletteRegistry } from '@scottlc/dsh-columbina-theme'

const registry = createPaletteRegistry()
const dispose = registry.register({ id: 'acme-dark', name: { zh: 'ACME' }, light: {...}, dark: {...} })
```

---

## 启动动画

视频优先，**CSS 兜底**。

叠层的产出顺序是三条路，任何一条断了都往下掉，不会白屏：

1. **第 0 帧**：纯 CSS 四瓣花 + 进度条 + 标题，零依赖零等待；
2. **升级**：异步取 `clips.json`，拿到片子就淡入视频。判定「真的有画面」用的是
   `readyState >= 2` 且时间在走 —— `play()` resolve 不算，它只代表允许播放；
3. **回落**：清单为空 / 播放被拒 / 6 秒内解不出画面 / 系统开了「减少动态效果」，
   全部停在 CSS 版，并记录原因（`__COLUMBINA_BOOT__.state().lastStall`）。

什么时候收：客户端插件挂载后调 `__COLUMBINA_BOOT__.clientReady()`。另有四道硬上界
兜底 —— 片尾 `ended`、`holdMs`（默认 15 秒）、20 秒总上限、以及 `dismiss()`。

几个必须这么做的细节：

- `<video>` **先静音起播**再考虑取消静音（Chromium 不自动播放带声音的媒体）
- 刻意**不设 `loop`**：循环的媒体永远不会触发 `ended`，而 `ended` 是交接信号
- 字节路由一律 `cache-control: no-store`：动画层切换会 abort 请求，
  可缓存的响应会存下**被截断**的 body，下次解码就是一片空白
- 支持 HTTP Range（200/206/416），否则长片不能拖动、不能 seek

素材怎么放见 [assets/README.md](assets/README.md)。

---

## 它是怎么工作的

```
                      ┌─────────────────────────────────────────┐
  首帧（React 之前）  │ webserver/index-inject 推 4 行：        │
                      │   style  主题 token + 壁纸 + 启动动画样式│
                      │   script __COLUMBINA_BOOT_CFG__         │
                      │   script 启动动画（视频 + CSS 兜底）    │
                      │   script 标题特效标记                    │
                      └─────────────────────────────────────────┘
                                      ↓
  React 挂载         客户端包：取 /state → ctx.theme.overrideTokens(...)
                     写 --columbina-* 到 body → 注入皮肤层 → clientReady()
```

**token 只在 Host 算一次**，客户端直接应用算好的结果。上游是两端各存一份
公式、靠 README 提醒同步；这里没有第二份，也就不会漂移。

`--columbina-*` 变量写在 `<body>` 的行内样式上，不是 `<html>`：样式表里
`body[data-ds-dark-theme]` 那条会盖住写在 `html` 上的变量，深色下改色就不生效了。

## 接口

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/dsh-columbina-theme/state` | 设置 + 调色板清单 + 算好的 token + 短片清单 |
| PATCH | `/api/dsh-columbina-theme/config` | 写设置（只认白名单字段，跨站拒绝） |
| GET | `/api/dsh-columbina-theme/clips.json` | 短片清单 |
| GET | `/api/dsh-columbina-theme/clip/<name>` | 短片字节（Range） |
| GET | `/api/dsh-columbina-theme/wallpaper/<id>` | 壁纸字节 |

## 已知脆弱点

- **皮肤层**靠 `[class$="_sidebarCol"]` 这类后缀匹配定位 DSH 的内部节点。
  DSH 改结构或改类名缩写时可能失效，表现是某块重新出现底色，不会崩。
- 依赖 `webserver/index-inject` 的行格式 `{ kind, placement, text }`，
  以及 `ctx.slots` / `ctx.theme.overrideTokens` 的现有签名。
- **不依赖** `@deepseek-ai/schemastery`：本部署的 profile 里它不可解析，
  静态 import 会让插件直接加载失败，所以设置自带存储与卡片。
- 素材版权见 [LICENSE](LICENSE)，上游视频/图片**没有**随本插件分发。

## 文件

| 路径 | 作用 |
| --- | --- |
| `src/index.js` | Host 入口：设置存储、注册表、首帧注入、路由 |
| `src/palettes.js` | 调色板数据、校验、四层加载、注册表 |
| `src/theme.js` | token 与静态 CSS 生成（公式照抄上游） |
| `src/boot-screen.js` | 启动动画脚本文本 + 样式 |
| `lib/client.js` | 浏览器包：主题应用、皮肤层、设置卡片 |
| `palettes/` | 随包投放的调色板示例 |
| `src/liquid-glass-shader.js` | 液态玻璃的 WebGL 着色器 |
| `src/wallpaper-engine.js` | 可选扩展：扫本地 WE 创意工坊、解析 `scene.pkg`、激活离屏 Scene |
| `scripts/activate_we_scene.py` | 上面那条的 Windows 侧实现（`ctypes` 调 Win32，需 Python 3） |
| `assets/` | 壁纸与启动短片的落地目录，**不上 npm**（见下） |
| [PUBLISH.md](PUBLISH.md) | 发 npm / 提市场的可执行清单 |
| [DESIGN.md](DESIGN.md) | 设计取舍与逐项对照上游 |

> `assets/` 里的图片和视频是作者自用素材，`package.json` 的 `files` 只放行 `assets/README.md`，
> 所以 `npm pack` / `npm publish` 不会把它们带上；本机 link 安装仍然能用。
> 用户自己的素材放 `$DSH_HOME/storages/dsh-columbina-theme/{backgrounds,videos,themes}/`。
