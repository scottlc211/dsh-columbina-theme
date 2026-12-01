# 发 npm + 提市场：可执行清单

> 结论先说：**必须发 npm。** 不发 npm，市场里用户点安装走的是 `github:scottlc211/dsh-columbina-theme`，
> 而宿主在 pnpm 启动前会用 `git ls-remote` 探一次 github.com，默认 **5 秒**超时
> （`@deepseek-ai/dsh-plugin-manager` 的 `githubConnectionTimeoutMs`）。
> 国内用户浏览器走系统代理能开 GitHub，但 git 不读系统代理 → 直接报
> `dsh: connection to github.com timed out after 5000ms`，装不上。
>
> 发了 npm 之后，市场条目的安装目标就变成 registry 包名，这段 git 预检**根本不执行**
> （`checkGithubConnection()` 第一行就是 `if (spec.kind !== "git") return`），
> 而且 registry 有 npmmirror 兜底（`fallbackRegistries` 默认 `https://registry.npmmirror.com/`）。

---

## 0. 包名：已定 scoped（仓库两处已改好，profile 还差一步）

**裸名 `dsh-columbina-theme` 在 npm 上已被占**，实测：`0.2.3`、6 个版本、一个月前发布，
README 是上游 [hyposelen1a/dsh-columbina-theme](https://github.com/hyposelen1a/dsh-columbina-theme) 的
（<https://www.npmjs.com/package/dsh-columbina-theme>）。所以裸名既发不上去，
用户敲 `dsh plugin add dsh-columbina-theme` 还会装到别人的插件。

现用包名：

```
@scottlc/dsh-columbina-theme
```

> ✅ **已实测确认：npm 用户名是 `scottlc`，GitHub 是 `scottlc211`，两个不是一回事。**
> `@scottlc211` 在 npm 上是 404（<https://www.npmjs.com/~scottlc211> 不存在），
> `@scottlc` 存在（<https://www.npmjs.com/~scottlc>，已发过 `lc-workflow`）。
> 所以包名定死为 `@scottlc/dsh-columbina-theme`，而仓库地址仍是
> `github.com/scottlc211/dsh-columbina-theme`。
>
> 两个名字**不必一致**：市场的 `npm` 映射靠 `package.json` 的 `repository` 指回仓库，
> 不靠名字相同。但 scope 一旦写错，`npm publish` 会 403 `You do not have permission`。
>
> 三处身份必须同值，少一处 loader 就找不到模块、整层加载失败：
>
> | 位置 | 现值 | 状态 |
> | --- | --- | --- |
> | `package.json` 的 `name` | `@scottlc/dsh-columbina-theme` | ✅ 已改 |
> | `cordis.patch.yml` 的 `name:`（**必须加引号**，YAML 里 `@` 是保留指示符） | `'@scottlc/dsh-columbina-theme'` | ✅ 已改 |
> | profile 的 `package.json`：`dependencies` 键 + `dsh.profile.bundles` 数组项 | 仍是旧的裸名 | ⚠️ 二选一，见下 |
>
> profile 那步有两条路，**任选一条**；在它改好之前不要重启 DSH（仓库已改名、
> profile 还指旧名时，loader 会找不到模块，整层加载失败）：
>
> - **A. 直接卸载，改从 npm / 市场装**（推荐，也是当前选择）：旧裸名那行随
>   `remove` 一起消失，不必再迁就新名。
>
>   ```powershell
>   dsh plugin --profile desktop remove dsh-columbina-theme
>   ```
>
> - **B. 继续本地跑**（改了名还想立刻看到效果）：按新名重装一次。本地是
>   `file:` 链接，pnpm 会**复制**而不是软链，所以不改名就生效不了。
>
>   ```powershell
>   dsh plugin --profile desktop add file:C:\Users\Administrator\Documents\deepseek-harness\default-workspace\dsh-columbina-theme
>   ```
>
> 顺序：**仓库两处已改名（已完成）→ 卸载或重装 profile → 重启验证 → 最后才 `npm publish`**。
>
> 名字可用性再确认一次：
>
> ```powershell
> npm view @scottlc/dsh-columbina-theme version    # 404 = 可用
> ```

## 1. 发布前自检（已在本仓库做完，改了代码要重跑）

```powershell
npm run check          # node --check 全部源码
npm pack --dry-run     # 看清单
```

`npm pack --dry-run` 的清单里**必须没有**：

- `assets/backgrounds/*`、`assets/videos/*` —— 自用素材，版权归属上游作者，不随包分发
  （`files` 已只放行 `assets/README.md`）
- `_backup/`、`scripts/__pycache__/`、`*.pyc`
- `PUBLISH.md`（内部文档，不进包）

**必须有的**：`src/`、`lib/`、`palettes/`、`cordis.patch.yml`、`icon.svg`、`icon.png`、`README.md`、`LICENSE`。
少 `cordis.patch.yml` 会让 CI 和 loader 都判不合格。

## 2. 建仓并打标签

```powershell
cd 'C:\Users\Administrator\Documents\deepseek-harness\default-workspace\dsh-columbina-theme'
git init -b main
git add -A
git commit -m "dsh-columbina-theme: palettes + boot animation + optional WE wallpapers"
git remote add origin https://github.com/scottlc211/dsh-columbina-theme.git
git push -u origin main
```

两件必做：

1. 仓库页 → About 齿轮 → Topics 加 **`dsh-plugin`**（CI 会检查）。
2. 确认 `package.json` 的 `repository` / `homepage` / `bugs` 指向**真实**仓库
   （现在已经是 `scottlc211`，别留 `OWNER`）—— 这是 npm 包与仓库关联的依据，
   也是市场生成 `npm` 映射的依据。写错 = 发了 npm 市场也不认。

## 3. 发 npm

```powershell
npm login
cd 'C:\Users\Administrator\Documents\deepseek-harness\default-workspace\dsh-columbina-theme'
npm publish        # scoped 包需要 --access public；package.json 里 publishConfig 已声明，可省略
```

> 改了 scoped 名之后、`npm publish` 之前，记得把第 0 节那三处一起改掉。
> `prepack` 会自动跑 `npm run check`，语法错发布直接失败——这是好事。

发布后验证：

```powershell
npm view @scottlc/dsh-columbina-theme version
npm view @scottlc/dsh-columbina-theme repository.url   # 应指回 GitHub 仓库
```

## 4. 提市场（一个 PR，只加一个文件）

目录仓库：[awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。
市场界面是 [dsh-market](https://github.com/dsh-market/dsh-market)。

路径 **`data/plugins/scottlc211__dsh-columbina-theme.yml`**（分类必须是 `theme`，才会进「主题」Tab）：

```yaml
url: https://github.com/scottlc211/dsh-columbina-theme
name: scottlc211/dsh-columbina-theme
category: theme
description:
  en: 'Switches DSH between colour palettes — four built in, more from JSON files — and plays a boot animation that uses a video when one is present and a built-in CSS animation otherwise. Bundled wallpapers, custom uploads, liquid-glass panels, and an optional Wallpaper Engine library pickup.'
  zh: '在 DSH 里切换配色方案——内置四套，也可以用 JSON 文件追加——并在启动时播放动画：有短片就用短片，没有就用内置的 CSS 动画。含内置壁纸、自定义上传、液态玻璃面板，以及可选的 Wallpaper Engine 素材库接入。'
```

要点：

- **`description.en` 是唯一必填项**；描述里含 `: ` 必须整体加引号
- **不能有营销词**（"the best"、"powerful" 会被打回）
- **描述必须属实**，维护者会对着源码核。当前代码里确实是 4 套内置 + JSON 追加，
  所以别写"8 套的主题"；WE 那条要写「可选」，因为不装 WE 也完整可用
- 可选 `icon:` —— 必须是 **GitHub 托管的位图**（png/jpg/webp），SVG 会被拒
- **不要手改两个 README**，它们由脚本从 `data/plugins/*.yml` 生成

CI 会检查：每个 PR 最多 3 条；仓库 `package.json` 声明 **`dsh.bundle`**（本仓库 ✅ `dsh.bundle.patch`）；
仓库创建满 1 天；仓库有 `dsh-plugin` topic；`awesome-lint` 通过。报错就在同一分支继续推，不用重开 PR。

## 5. 保险丝：再加一个 Release tarball（可选但推荐）

市场的安装目标优先级是 **npm 名 > GitHub Release tarball > `github:owner/repo`**
（`dsh-market` 的 `installTargetFor()`）。所以再打一个资产包等于多一道退路：

```powershell
npm pack                                   # 生成 scottlc-dsh-columbina-theme-0.1.0.tgz（scoped 名去掉 @）
# 传到 Releases：v0.1.0，资产名 dsh-columbina-theme-0.1.0.tgz
```

条目里加一行（**必须是本仓库自己的** `releases/download/...`，市场会校验 owner/repo 一致）：

```yaml
tarball: https://github.com/scottlc211/dsh-columbina-theme/releases/download/v0.1.0/dsh-columbina-theme-0.1.0.tgz
```

tarball 规格同样跳过 git 预检；但下载仍走 github.com，所以它只是第二选择。

## 6. 发完之后：确认用户装的是哪条路

```powershell
# 看 profile 里记下来的依赖写法
Get-Content "$env:USERPROFILE\.dsh\profiles\<profile>\package.json"
```

- `"@scottlc/dsh-columbina-theme": "0.1.0"` → registry 安装 ✅ 不受 GitHub 抖动影响
- `"dsh-columbina-theme": "github:scottlc211/dsh-columbina-theme"` → 还在走 git，说明市场条目
  没拿到 `npm` 映射（检查 `repository` 三字段是否真的指回仓库），用户一旦网络抖就会 5000ms

## 7. 仍要保留的手动兜底（写进 README，已写）

用户报 `connection to github.com timed out after 5000ms` 时给三条：改 npm 装、给 git 配代理、
调大 `githubConnectionTimeoutMs`。README 的「连不上 GitHub」一节就是这份话术。
