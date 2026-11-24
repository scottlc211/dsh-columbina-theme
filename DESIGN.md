# dsh-columbina-theme 设计说明

一个插件同时提供：**可切换 / 可扩展的主题** + **启动动画**。
主题取 `hyposelen1a/dsh-columbina-theme` 的配色与材质做法，启动动画取
`lxj5820/dsh-boot-animation` 的注入与交接时序。

---

## 一、为什么必须是「服务端存主题」而不是 localStorage

启动动画要跟主题同色，而动画在 React 挂载之前就要画出来。那一刻浏览器里
没有任何插件代码在跑，只有 Host 注入的那几行。所以：

> **Host 必须在渲染 index 的那一刻就知道「当前是哪套主题」。**

这个约束决定了整个数据流：主题选择存进 DSH 的插件配置（profile 的
`cordis.patch.yml` 里本插件条目的 `config`），走 DSH 0.2 的
`Config` + `.volatile()` 模型；**不存 localStorage**。

副作用是好的：多设备/多浏览器一致，换浏览器不用重选。

---

## 二、主题：三层扩展入口

### 数据结构（唯一真源）

一套主题就是一个普通对象，没有代码、没有继承：

```jsonc
{
  "id": "columbina-dawn",          // 持久化的值，唯一，[a-z0-9-]+
  "name": { "zh": "哥伦比娅 · 晨歌", "en": "Columbina · Dawn" },
  "scheme": "light",               // "light" | "dark"，决定 color-scheme 与深色标记
  "swatch": "#78007a",             // 选择器上的小圆点（可选，缺省取 brand-primary）
  "tokens": {                      // 覆盖 DSH 的 --dsw-* token
    "--dsw-alias-bg-base": "#ffffff",
    "--dsw-alias-label-primary": "#78007a",
    "--dsw-specific-sidebar-fill": "#e5eaff",
    "--dsw-specific-input-major": "#c8d1fe"
  },
  "surface": {                     // 本插件自己的 --columbina-* 变量
    "wallpaper": "columbina-1",
    "mask": 0.18,
    "glass": 0.32
  }
}
```

`tokens` 的键就是 DSH 自己的 alias 变量名——所以任何组件都会跟着变，
不需要逐个组件适配。`surface` 是本插件扩展出来的材质变量。

### 入口 1：内置（改代码）

`src/palettes.js` 导出一个数组，追加一套就是加一个对象。
这是随包分发的那几套。

### 入口 2：投放 JSON（不改代码、不改包）

扫描两个目录，**文件名即 id**（与 columbina 原版「放进 `assets/backgrounds/`
就自动成为预设」同一个思路）：

```
<包内>/palettes/*.json                          随包分发
$DSH_HOME/storages/dsh-columbina-theme/themes/*.json   用户 / 第三方
```

规则：
- 与内置**同 id** → 用户文件覆盖内置（改主题不用改包）
- 校验失败 → 跳过该文件并 `warn`，**绝不影响其他主题**（一个坏文件不能让
  主题系统整体失效）
- 每次渲染 index 时重新扫描（不缓存），所以改文件只需刷新页面

### 入口 3：设置界面里现场改（不改代码、不改文件）

设置卡片里的「自定义」区：

| 控件 | 作用 |
| --- | --- |
| 从…复制 | 以任意现有主题为起点复制成 `custom`（"修改内置主题"的唯一正路） |
| 底色 / 面板 / 边框 / 主色 / 主文字 / 次文字 / 侧栏 | 7 个颜色选择器，改动实时预览 |
| 蒙版不透明度 / 玻璃浓度 | 两个滑杆，调材质 |
| 保存 / 重置 | 写进 Config 的 `customTheme` 字段（volatile，立即生效） |

生成的主题 id 固定为 `custom`，与内置并列出现在选择器里。
选它时生效，改它时实时变——这就是「自定义化」和「修改主题」的入口。

### 入口 4：给别的插件用的编程接口

Host 侧 `ctx.provide('columbina-themes', registry)`，暴露：

```js
registry.register(definition)  // → disposer；重复 id 抛错
registry.list()                // → 当前生效的全部主题（内置 + 文件 + custom + 注入）
```

第三方插件在 `apply` 里注册，不用碰文件系统。卸载即撤回。
（内置的「跟随宿主」不是一个主题，而是"不覆盖"的开关，单独处理。）

---

## 三、生效链路：首帧静态 + 运行期热更

两边各有一份取值，**必须同步**（columbina 原版也是这么做的，它的 README
明确写了这个坑）：

| 时机 | 谁做 | 手段 |
| --- | --- | --- |
| 首帧（React 之前） | Host | `webserver/index-inject` 推 `<style>` 行 + 头部 `<script>` 行，把当前主题的 token 写成 `:root` 变量 |
| 运行期（切主题） | Client | `ctx.theme.overrideTokens(source, tokens)` + 写 `--columbina-*` 自定义属性 |

客户端切换后不重载页面，动画配色只在下次刷新时变——这是可接受的，
因为动画本来就只在打开页面时播。

---

## 四、启动动画：视频为主，CSS 回落

### 媒体池

```
<包内>/assets/videos/*.mp4                      随包分发
$DSH_HOME/storages/dsh-columbina-theme/videos/*  用户投放
```

Host 提供：
- `GET /api/dsh-columbina-theme/clips.json` → manifest（文件名、字节数、mime）
- `GET /api/dsh-columbina-theme/clip/<name>` → 字节流，**必须支持 Range**
- **一律 `cache-control: no-store`**

`no-store` 不是性能选择，是正确性问题：动画层切换时会 **abort** 正在进行的
媒体请求，任何可缓存的响应都会存下**被截断的 body**；下一次正常刷新解码这个
残片，而 `moov` 在尾部的 mp4 在残片里没有索引，结果是**一片空白**。
`ETag` / `no-cache` 都救不了——ETag 只声明"文件没变"，从不声明"你手里这份是完整的"。

### 三层回落（保证任何时候都有东西看）

注入脚本在 `<head>` 里跑，**同步**先画出 CSS 版动画（零依赖、零等待），
然后异步升级：

```
第 0 帧   渲染 CSS 动画（四瓣花描边 + 花心 + 扫光）
   │
   ├─ 取 manifest ──失败/为空──▶ 留在 CSS 版
   │
   ├─ 建 <video muted playsinline preload=auto>
   │      │
   │      ├─ readyState>=2 / loadeddata ──▶ 交叉溶解到视频层
   │      └─ 6s 内没解码出帧 ─────────────▶ 拆掉，留在 CSS 版
   │
   └─ 视频 ended ──▶ 溶解退出
```

离开的触发：

1. 视频 `ended`（视频层唯一可靠的交接信号）
2. CSS 版播满 `minDurationMs`
3. `client.js` 挂载后主动 `dismiss()`（说明界面已经能接受交互了）
4. `maxDurationMs` 定时器强制移除（**Client 加载失败也不能永久盖住页面**）

### 必须写对的几个细节（都是上游踩过的坑）

| 细节 | 为什么 |
| --- | --- |
| `<video muted>` **起播**，需要声音再 `muted = false` | Chromium 不会自动播放非静音媒体；不先静音视频根本起不来 |
| 启动路径上**每个等待都要有上界** | 没有上界的地方，一旦条件不满足就永久卡在启动页 |
| 探测"出画面"要看**解码数据**（`readyState >= 2` / `loadeddata` / 时间在走），不能只看 `requestVideoFrameCallback` | 元素初始 `opacity:0`，靠 reveal 才可见；等一个"合成帧"等于等它自己解除阻塞，死锁 |
| `play()` 的 promise resolve **不代表有画面** | 6s 重试要一直挂着，直到真的解出帧 |
| `prefers-reduced-motion` → 直接跳过视频，用静态帧 | 尊重系统设置；把"渐变"缩到 0 也行 |
| 溶解用**快照 canvas**，不是对媒体元素做 opacity 渐变 | 旧元素在新元素挂上的瞬间就没了，没有东西可淡 |
| 快照必须 `pointer-events:none`，并额外挂 `setTimeout` 兜底移除 | 否则全屏 canvas 会挡住点击；隐藏窗口里 rAF 不跑，快照会永远停在满不透明 |

---

## 五、设置界面

一个卡片，三个区块，注册到 `settings.general.item` + `plugins.bundle.config`：

1. **主题**：网格（跟随宿主 + 内置 + 投放的 + 自定义），点选即生效
2. **自定义**：颜色选择器 + 两个滑杆 + 保存/重置（入口 3）
3. **启动动画**：开关 / 选片（内置池 + 用户池）/ 静音 / 最短时长 / 预览一次

所有字段在 Host 侧必须标 `.volatile()`——DSH 0.2 的 settings 只投影 volatile
字段，一个都没有的话**命名空间不会被服务、卡片不会出现、也不会报错**。

---

## 六、与两个上游仓库的对应关系

| 能力 | 来源 | 本插件的处理 |
| --- | --- | --- |
| 明暗双套配色 | columbina | 直接采用它的 token 取值 |
| 壁纸 + 可调蒙版 | columbina | 采用 `--columbina-*` 变量与注入行做法 |
| 整窗材质 / 玻璃面板 | columbina | 采用（依赖若干哈希类名，见下） |
| `ctx.theme.overrideTokens` 热更 | columbina | 采用 |
| `webserver/index-inject` 首帧注入 | 两者相同 | 采用（合并成一张注入表） |
| 全窗口视频短片 + 溶解 | boot-animation | 采用视频形态 |
| Range 字节路由 + `no-store` | boot-animation | 采用 |
| 交接时序与上界 | boot-animation | 采用 |
| 闲置屏保 | boot-animation | **不做**（与"启动动画"是两件事，用户没要） |
| 四瓣花 CSS 动画 | 本插件新增 | 作为视频缺失时的回落 |

---

## 七、版本脆弱点（升级 DSH 时要复查）

- DSH 客户端样式是 CSS Module，类名哈希每次构建都变。能用 `data-*` 钩子的
  地方一律用 `data-composer-card` / `data-question-key` / `data-approval-key`；
  只有助手消息根类必须写哈希（columbina 把它集中成 `ASSISTANT_MD` 常量）。
- 整窗材质依赖 `_sidebarCol` / `_centerCol` / `_rightbarCol` / `_composerSeat`
  等哈希类名，DSH 调 DOM 时这些地板会重新出现底色。
- 桌面端壁纸依赖 `[class$="_frame"]` 与 `data-windows-titlebar`。
- 桌面端不走 `webServer.tapIndex`，所以壁纸/蒙版只能靠同一张注入表送达。

---

## 八、还需要你提供的

- **视频素材**。仓库里 `assets/videos/` 是作者自己的作品（README 明确写了
  "all rights reserved, not for resale or commercial use"），我没有下载，也
  不应该替你分发。三种给法：本机 clone 一份并告诉我路径 / 直接放几个 mp4 到
  `$DSH_HOME/storages/dsh-columbina-theme/videos/` / 先只用 CSS 回落，视频池留空。
- 背景图同理：`columbina-1.png` / `columbina-2.png` 版权归原作者，仓库的
  `ASSET_LICENSE.md` 要求发布前替换成自己的图。我按"壁纸可选、缺失即用纯色"
  实现，你把图放进 `palettes/` 或 storages 目录即可。

---

## 九、实现与本文初稿的差异

以下是实装过程中**与当初设计不同**的地方，都是拿两个上游仓库逐行核对之后改的：

| 项 | 初稿 | 实装 | 为什么改 |
| --- | --- | --- | --- |
| 设置存储 | `Export const Config` + schemastery + `ctx.settings` | 自带 `storages/…/config.json` | 本部署 profile 里 `@deepseek-ai/schemastery` 不可解析，静态 import 会让插件**加载失败**。上游自己也把它列进 `dependencies`，照抄就会踩同一个坑 |
| 设置卡片 | 依赖 DSH 设置表单 | 自绘卡片 | 没有 `Config` 就没有 namespace，也就没有表单；自绘不依赖这条链 |
| token 公式 | host / client 各一份 | **只在 host 算一次**，client 直接消费 | 上游 README 专门提醒两份公式必须同步；一份就不需要提醒 |
| 主题层 | `ctx.theme.overrideTokens` 传自定义变量 | 传 host 算好的 11 个 `{light,dark}` | 同上 |
| 启动动画取色 | CSS 里写死品牌紫 | 静态层写 `--columbina-boot-fg`，跟着 palette 的 `fontColor` 走 | 合并两个项目才可能做到：动画首帧就得有主题色 |
| `plugins.bundle.config` | 直接注册卡片 | `view === 'summary'` 时返回 `null` | 上游这么做：摘要行已经有一行简介，再画整卡就重复了 |
| patch 的 id | `columbina-theme` | `dsh-columbina-theme` | 与上游 `cordis.patch.yml` 一致 |
| 调色板 | 4 套按自己喜好编的 | 4 套 + 「跟随宿主」，取值改用 columbina 的真实值 | 你要的就是那套观感 |
| 蒙版/输入/侧栏公式 | 自拟 | 照抄上游常量（输入框 0.8 alpha、侧栏不透明、标签 0.82/0.6） | 换掉就不是同一个东西了 |
| 三个 localStorage 设置 | 留在 client | 全部搬进服务端设置 | 上游这三项存在 localStorage，清缓存就丢、换浏览器也不同步 |

实装第一版还有一个真 bug 被测试抓出来并修掉了：`enter()` 里几个定时器闭包共享外层
`video` 变量，`span+100` 的清理先把它置空，`span+1300` 的回收再去读就抛未捕获异常。
现在摘出去的视频用局部引用 `detached`。

