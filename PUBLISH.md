# 投稿到 DSH 插件市场

目录仓库：[awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)
（24.2k star）。npm 上的 `dsh-plugin-catalog` 是它自动生成的产物，市场界面是
[dsh-market](https://github.com/dsh-market/dsh-market)。

**投稿 = 一个 PR，只加一个文件。** 不需要联系任何人，不需要往任何表单里填东西。

---

## 0. 先做仓库

市场收的是 **GitHub 仓库**，不是本地目录。所以：

```powershell
cd 'C:\Users\Administrator\Documents\deepseek-harness\default-workspace\dsh-columbina-theme'
git init -b main
git add -A
git commit -m "dsh-columbina-theme: switchable palettes + boot animation"
```

建一个公开仓库 `dsh-columbina-theme`，然后：

```powershell
git remote add origin https://github.com/<你的用户名>/dsh-columbina-theme.git
git push -u origin main
```

两件必须做的事：

1. **给仓库打 `dsh-plugin` topic**（仓库页 → About 右侧齿轮 → Topics）。CI 会检查。
2. **把 `package.json` 里的 `OWNER` 换成你的 GitHub 用户名**（`repository` / `homepage` / `bugs` 三个字段）。这三个字段也是 npm 关联的依据，写错了市场不会把包和仓库关联起来。

⚠️ 仓库要**创建满 1 天**才收。CI 自动查这一项，卡住的话几小时后自己就达标，重提不影响。

---

## 1. 加一个条目文件

路径：`data/plugins/<owner>__<repo>.yml`，对我就是：

**`data/plugins/<你的用户名>__dsh-columbina-theme.yml`**

内容（分类必须是 `theme`，主题类插件放这里才会进市场的「主题 Tab」）：

```yaml
url: https://github.com/<你的用户名>/dsh-columbina-theme
name: <你的用户名>/dsh-columbina-theme
category: theme
description:
  en: 'Switches DSH between colour palettes — four built in, more from JSON files — and plays a boot animation that uses a video when one is present and a built-in CSS animation otherwise.'
  zh: '在 DSH 里切换配色方案——内置四套，也可以用 JSON 文件追加——并在启动时播放动画：有短片就用短片，没有就用内置的 CSS 动画。'
```

要点：

- **`description.en` 是唯一必填项**；写不了中文就留空，维护者会补，不会因此打回
- 描述里含 `: ` 必须整体加引号（上面已经加了）
- **不能有营销词**（"the best"、"powerful" 之类会被打回）
- **描述必须属实**，会被拿去对着代码核。所以别写"支持 8 套主题"除非真的 8 套——我这里是 4 套内置 + 任意追加，就照着写
- 可选 `icon:` —— 必须是一张**GitHub 托管的位图**（png/jpg/webp），**SVG 会被拒**。不写就回退到你的头像。我现在的 `icon.svg` 只能给插件自己用，要市场图标得另出一张 180×180 的 png

## 2. 提 PR

```powershell
# fork 之后
git clone https://github.com/<你的用户名>/awesome-dsh-plugin.git
cd awesome-dsh-plugin
git checkout -b add-dsh-columbina-theme
# 写入上面那个 yml
git add data/plugins/<你的用户名>__dsh-columbina-theme.yml
git commit -m "add dsh-columbina-theme"
git push -u origin add-dsh-columbina-theme
```

然后在 GitHub 上开 PR。**不要手改两个 README**——它们由脚本从 `data/plugins/*.yml` 生成，合并后自动重建。

## 3. CI 会检查什么

| 检查 | 我的状态 |
| --- | --- |
| 每个 PR 最多 3 条 | ✅ 1 条 |
| 仓库 `package.json` 声明 **`dsh.bundle`** | ✅ 有 `dsh.bundle.patch` —— 这是**最常见被打回的原因**，只声明 `dsh.client` 不合格 |
| 仓库满 1 天 | ⏳ 建仓后等一天 |
| 仓库有 `dsh-plugin` topic | ⏳ 需要你加 |
| `awesome-lint` + 站点构建 | 由 CI 判定 |

CI 报错会直接说该改什么，**在同一分支继续推**即可，不用重开 PR。

之后维护者会**真的读你的代码**，把描述里的每句话对着源码核一遍。所以要改过就打上 `held: author` 标签——那不是拒绝，是在等你改。

---

## 4. 可选：发到 npm

不是收录的必要条件，但用户装起来更顺（预构建、免 `allowBuilds` 授权），市场也能显示下载量。

```powershell
npm login
cd dsh-columbina-theme
npm publish --access public
```

发之前我已经把包改成可发布状态：

- `private: true` → **`false`**（原来是 true，npm 会直接拒收）
- 补了 `repository` / `homepage` / `bugs` / `author` / `license`
- 关键词加了 `deepseek-harness`、`skin`、`palette`、`dark-mode`、`splash`（原来只有 4 个）
- 加了 `prepack: npm run check`（发布前自动跑语法检查）
- `dsh.client.immediately: true`（参照已上架的 `dsh-token-metrics`，主题包尽早应用以减少首次渲染闪动）

**唯一还缺的是 `repository` 里的 `OWNER`**——现在是占位符，替换成你的用户名才能 publish 也能被市场关联。

---

## 需要你做的三件事（我无法代做）

1. 建 GitHub 仓库、推上去、打 `dsh-plugin` topic
2. 把 `package.json` 里三处 `OWNER` 换成你的用户名
3. 满 1 天后提 PR

如果你想让我现在就把仓库初始化好（`git init` + 首次 commit + 去掉占位符），告诉我你的 GitHub 用户名，我直接改完并提交本地仓库，你只需要 `git remote add` + `push`。
