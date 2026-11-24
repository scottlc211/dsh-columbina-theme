# dsh-columbina-theme

把 [hyposelen1a/dsh-columbina-theme](https://github.com/hyposelen1a/dsh-columbina-theme)
的配色与 [lxj5820/dsh-boot-animation](https://github.com/lxj5820/dsh-boot-animation)
的启动动画合成一个 DSH 插件：**可以切换主题，打开界面时有启动动画**。

两件事共用一份服务端设置，所以启动动画的第一帧就已经是当前主题的颜色，
不会先闪一下白色再变色。

---

## 装

```
C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-columbina-theme\
```

1. 把整个目录拷进上面的路径；
2. 在 profile 的 `package.json` 里加依赖与 bundle：

   ```json
   {
     "dependencies": { "dsh-columbina-theme": "0.1.0" },
     "dsh": { "profile": { "bundles": ["dsh-columbina-theme"] } }
   }
   ```

3. 重启 DSH。设置 → 通用里会出现「哥伦比娅主题」卡片。

> 没装成也不会崩：所有导入都在 `try/catch` 里，失败只是没有卡片。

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
import { createPaletteRegistry } from 'dsh-columbina-theme'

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
| [DESIGN.md](DESIGN.md) | 设计取舍与逐项对照上游 |
