> 文档语言口径（D3）：**中文版为权威文档**；英文 README/DESIGN/PUBLISHING/ROADMAP 只保留简明概览并指向本中文文档，不再逐段双语同步。

# 发布流程（维护者）

[English](PUBLISHING.md) · [简体中文](PUBLISHING.zh.md)

这份文档写给维护者：怎么把一个新版本发出去、发到哪里、以及发完要检查什么。

> **先读 §4。** npm 在 2026 年改了几条硬规则，不了解就会在发布时连撞几次 403/404：
> 新包必须先「暂存」再「批准」、bypass-2FA 的 token 不再允许做账号级操作、
> OIDC 可信发布要求 npm ≥ 11.5.1。细节见 [npm 2026 年的新规则（踩坑手册）](#4-npm-2026-年的新规则踩坑手册)。

## 一次发布的完整链路

```
改代码 → npm run check && npm test → 改版本号 → 合入 main → 打 tag vX.Y.Z
      → CI 校验 tag 与版本一致 → npm publish（OIDC，带 provenance）
      → GitHub Release → Sync plugin markets 工作流：等 npm 传播、重建并校验 market/index.json
      → GitHub Pages 发布索引 → 社区索引收录（人工，一次性或按需）
```

## 1. 发版前

```bash
npm run check          # client.js 与 client-src/ 同步 + 全文件语法检查
npm test               # 离线单测（数量以 npm test 输出为准）
npm pack --dry-run     # 确认打出来的文件清单
```

`npm pack --dry-run` 的清单里必须包含（且只包含需要的东西）：

```
index.js  client.js  src/  cordis.patch.yml  locale/*.json
assets/  screenshots.json  icon.svg  README.md  README.zh.md  LICENSE
docs/DETAIL.md  docs/DETAIL.zh.md  package.json（npm 自动附带）
```

`package.json` 的 `files` 白名单决定发布内容。**不要**把 `evaluation/`、`tests/`、`node_modules/` 放进 `files`；
`evaluation/` 与 `tests/` 留在 GitHub 仓库里，贡献者能看到，但不会进 npm 包。

两个容易漏的：

- **`assets/`**（`icon-180.png`、`preview.png`、`preview.zh.png`）——漏了它，市场详情页会退回作者头像；
- **`screenshots.json`**——漏了它，市场读不到截图列表。

## 2. 版本号与 tag

版本号是 SemVer：

- **patch**（`0.4.3`）：修 bug、不改行为。
- **minor**（`0.5.0`）：加功能、加配置项、改默认策略。
- **major**（`1.0.0`）：改配置字段名或默认行为，用户必须改自己的 `cordis.patch.yml`。

`engines.dsh` 是另一条独立的轴：它描述**这个版本能跑在哪些 DSH 上**，和插件自身的版本无关。
DSH 在安装时会检查它，不满足就拒绝安装。范围要跟着实测结论走，不要为了「装得上」而随便放宽。

tag 必须与 `package.json` 的 `version` 一致，CI 在 pack 阶段就会校验，不一致直接失败（不会碰 registry）。

## 3. 发布到 npm

推 tag 即可，CI 会自动发布：

```bash
npm version patch          # 或 minor / major；会改 package.json 并打 tag
git push origin main
git push origin v0.4.3
```

CI（`.github/workflows/publish.yml`）会：

1. 校验 tag 与 `package.json` 的 `version` 一致，不一致直接失败（不会碰 registry）；
2. 跑 `npm run check` 与 `npm test`；
3. `npm pack` 并把 tarball 作为 artifact 上传；
4. 执行 `npm publish ./dist/*.tgz --provenance --access public`；
5. 建 GitHub Release 并附上 tarball。

### 发布身份：可信发布（OIDC），不存 token

本仓库用 npm 的 **Trusted Publishing**：CI 用 GitHub Actions 的 OIDC 身份发布，
**仓库里不存任何 npm token，发布也不需要 2FA**。

配置位置：npmjs.com → 包页面 → **Settings → Trusted publishing**，填三项：

| 字段 | 值 |
|---|---|
| Organization / user | `brokenstring777` |
| Repository | `dsh-consult-advisor` |
| Workflow filename | `publish.yml` |
| Environment name | **留空** |

> **环境名两边必须一致。** `publish.yml` 里的 publish 作业刻意**没有**声明 `environment`，
> 所以 npm 侧的 Environment name 也要留空。填了名字而 CI 没声明（或反过来），
> registry 会以「OIDC 身份不符合信任关系」为由拒绝发布，且报错信息不直白。

用 CLI 配置也行：

```bash
npm trust github dsh-consult-advisor --file publish.yml \
  --repo brokenstring777/dsh-consult-advisor --allow-publish --yes
npm trust list dsh-consult-advisor      # 确认
```

> `npm trust` 需要账号**已开启 2FA**，否则 registry 直接回
> `403 {"message":"Please enable 2fa for your account"}`。
> 另外它属于「账号治理操作」，**bypass-2FA 的 granular token 不能执行**，
> 必须用会话 token（`npm login --auth-type=web`）并在浏览器里完成 2FA 挑战。

**Node 版本**：OIDC 可信发布要求 npm ≥ 11.5.1，Node 22 自带的 npm 10 不支持。
`publish.yml` 的两个作业都固定用 **Node 24**。

### 备选：仓库 secret `NPM_TOKEN`

如果不想用 OIDC，可以在 **Settings → Secrets and variables → Actions → New repository secret → `NPM_TOKEN`**
存一个 **Automation token**（npm → Settings → Access tokens → Generate New Token → Automation；
普通 publish token 在 CI 里会被 2FA 拒绝）。

`publish.yml` 里两套身份共存：有 `NPM_TOKEN` 就用它发，没有就用 OIDC。

> 注意 npm 2026 年的新限制：bypass-2FA 的 token 将于 **2027 年 1 月**停止支持直接发布；
> 而 **stage-only** 权限的 token（`read-write-stage-only`）永远不能直接发布，
> 只能 `npm stage publish` 再由维护者批准。详见 [§4](#4-npm-2026-年的新规则踩坑手册)。

### 不走 CI 的本地发布

```bash
npm login --registry=https://registry.npmjs.org/
npm publish --access public
```

两个注意点：

- 本机 npm 的默认 registry 是 **npmmirror**，发布必须显式指向官方 registry。
  `package.json` 里的 `publishConfig.registry` 已写死 `https://registry.npmjs.org/`，`npm publish` 会读它。
- **`--provenance` 只能在 CI 里用**（它需要 CI 的身份签名）。本地发布报
  `Automatic provenance generation not supported for provider: null` 是正常的，去掉 `--provenance` 即可。
  但本地发版**也过不了新包的限制**（见 §4.1），日常发版走 CI。

## 4. npm 2026 年的新规则（踩坑手册）

这一节记录本仓库实际撞过的坑。**第一次发一个新包名之前务必读完。**

### 4.1 新包必须先「暂存」再「批准」

npm 现在的策略：仓库里没有的包名，**不能直接 publish**，必须走两步：

```bash
npm stage publish          # 暂存，不需要 2FA，返回一个 stage id
npm stage list             # 查看暂存区
npm stage view <id>        # 看细节
npm stage approve <id>     # 批准发布，需要 2FA
```

暂存一个不存在的包时，registry 会先建一个占位版本 **`0.0.0-stage`**（公开可见，内容是空的）。
在批准之前，`npm view dsh-consult-advisor` 只会显示 `0.0.0-stage`——
这就是「包名刚发布却装不上」的来源，**不是包有问题**。

要点：

- 暂存版本与已发布版本**共享同一份 semver 索引**。0.4.1 被暂存占着，就不能再发 0.4.1，只能发 0.4.2。
- 暂存区和已发布版本互不阻塞，可以同时存在。
- `npm stage approve` / `reject` 都需要 2FA。

### 4.2 三种 403 的含义完全不同

registry 的错误信息经常不直白，按下表对照：

| 报错 | 真正的原因 | 解法 |
|---|---|---|
| `403 … this token can only publish to a staging area`（`E_STAGE_REQUIRED`） | token 是 stage-only 权限，或包名还没建出来 | `npm stage publish`，再让人批准 |
| `403 … may not perform this action`（bypass token） | 用了 bypass-2FA 的 token 做账号治理操作 | 换会话 token + 浏览器 2FA |
| `403 {"message":"Please enable 2fa for your account"}` | 账号根本没开 2FA | npmjs.com → Settings → 2FA 开启 |
| `404 … staged version "<id>" not found` | **不是 id 写错**，是缺 2FA 上下文时 registry 用 404 掩盖真实原因 | 先开 2FA，再重试 |
| `EOTP … requires a one-time password` | 需要交互式 2FA | 在真 TTY 里跑，让 npm 自己开浏览器 |

排查手法：**先用 `npm stage list` 确认记录还在**（列表返回 200 说明记录没问题），
再单独试 `npm stage view <id>`。两者行为不一致，就说明不是 id 的问题。

### 4.3 CLI 的网页 2FA 流程需要真 TTY

npm CLI 内置的网页 OTP 流程（`npm login --auth-type=web`、`npm stage approve`、`npm trust`）
会打印一个授权 URL、在浏览器里等确认、再轮询 `/-/v1/done?authId=…` 取一次性密码。

它的实现要求 **`process.stdin.isTTY` 与 `process.stdout.isTTY` 都为真**：

- 在管道 / 重定向 / 后台任务里跑 → 不会触发网页流程，直接报 403/404；
- 在真终端里跑 → 会自动开浏览器并自己轮询，**不要中途打断**，
  打断后 `authId` 就失效了（再点旧链接会得到 `Invalid or Expired Token`）。

所以：这类命令要在**交互式终端**里跑，并等它自己跑完。

### 4.4 DSH 的 PTY 不支持粘贴

DSH 的终端里向 `Read-Host` 之类的地方粘贴文本，会被转成 **Ctrl+V（`\x16`）**。
症状是 npm 报 `Bearer ^V is not a legal HTTP header value`——token 里混进了控制字符。

可靠的做法：

- **token** 交给 `npm config set`，或放进文件再读；
- **一次性密码 / 验证码** 用浏览器页面输入，不要往终端粘。

### 4.5 本机 npm 的 registry 是 npmmirror

`npm publish` / `npm view` 都要显式带 `--registry=https://registry.npmjs.org/`，
否则会往镜像发。`publishConfig.registry` 只覆盖 `publish`，不覆盖 `view` / `whoami`。

## 5. 插件索引（Discover 页）

`market/index.json` 是 DSH 的 format 1 索引，用户把它加进 **插件 → 发现 → 添加索引源** 就能浏览和安装本插件。

- 索引文件托管在 GitHub Pages：<https://brokenstring777.github.io/dsh-consult-advisor/index.json>
- `main` 分支一有提交，`.github/workflows/pages.yml` 会重建索引、校验格式、发布到 Pages。
- 索引里的 `source`：
  - 已经发到 npm 的版本用 `{ "type": "npm" }`；
  - 还没发到 npm 时，用 `node scripts/build-index.mjs --git` 生成 git commit 形式的条目，用户也能装。

`scripts/build-index.mjs` 会自动判断：npm 上能查到该版本就用 npm source，查不到就退回 git source。

发布后跑一次多市场同步（等 npm 传播 → 重建/校验索引 → 生成社区市场提交材料）：

```bash
npm run market:sync
# 或落盘为清单：node scripts/market-sync.mjs --out market-sync-checklist.md
```

GitHub 侧 `.github/workflows/market-sync.yml` 在 `Publish` 工作流成功后自动跑同样脚本，并把清单作为 artifact 上传；也可用 `workflow_dispatch` 手动触发。注意 `workflow_run` 只在默认分支读取工作流定义，所以该文件要先合入 `main` 才会真正自动触发。

改索引内容后本地自查：

```bash
npm run build:index
node scripts/check-index.mjs      # 用 DSH 官方的校验器检查格式
```

校验用的是 `@deepseek-ai/dsh-plugin-market-index`，和 DSH 读索引时同一份规则，所以这里能过，Discover 就能读。

## 6. 让更多人看到

| 渠道 | 怎么做 |
|---|---|
| npm | 发版后自动出现在 `dsh plugin --profile X add dsh-consult-advisor` |
| Discover 索引 | GitHub Pages 地址，用户手动添加索引源 |
| [开放插件市场](https://dshopen.org/zh/) | 在 [dsh-plugin-index](https://github.com/polang233/dsh-plugin-index) 提收录申请 |
| [DSH Marketplace](https://dshmarketplace.dev/zh/) | 给仓库加 `dsh-plugin` topic，它会自己爬；要求仓库公开、有 npm 包、提交数 ≥ 10 |
| awesome 列表 | [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提 PR |

仓库的 GitHub topic 已包含 `dsh-plugin` 与 `deepseek-harness`。

awesome 列表的两条硬性检查（CI 会自动跑）：

- 仓库必须声明 `dsh.bundle`（只声明 `dsh.client` 不算，无法安装）；
- 仓库**创建满 1 天**。这一条会自动重跑，**不用重提 PR**。

## 7. 发完检查

```bash
npm view dsh-consult-advisor --registry=https://registry.npmjs.org/
```

- `version` 是刚才的版本；
- `dist-tags.latest` 指向它；
- tarball 能下载：`https://registry.npmjs.org/dsh-consult-advisor/-/dsh-consult-advisor-<版本>.tgz`；
- 装一次试试：`dsh plugin --profile <临时 profile> add dsh-consult-advisor@<版本>`。

新版本发布后 npm 的 install-v1 abbreviated metadata 可能有 1–2 分钟延迟，
期间 `npm view` 正常但 `pnpm add` 找不到包——这是 registry 的传播延迟，不是包有问题。

CI 日志里 `Your package is being processed and may take a few minutes to become available.`
之后还会出现 `+ dsh-consult-advisor@<版本>`，这行才是真的发出去了。

## 8. 兼容性与安全

- 每周一 CI 会跑 `scripts/check-compat.mjs`：对比 npm 上最新的 `@deepseek-ai/dsh` 与本包声明的 `engines.dsh`。
  超出范围会自动开一个 issue，提醒扩大范围或发新版本。
- 漏洞不要走公开 issue，按 [SECURITY.md](../.github/SECURITY.md) 私下报告。

## 9. 依赖说明（别顺手改坏）

`@deepseek-ai/schemastery` **只声明在 `peerDependencies`**（范围 `>=3.18.4 <4`），不在 `dependencies`；`package.json` **没有 `dependencies` 字段**，这是现行硬契约（由 `tests/peer-deps.test.js` 守卫）：

- `peerDependencies` 表达「宿主提供 `@deepseek-ai/schemastery`（`>=3.18.4 <4`）」，插件侧不自带第二份 schema 校验库，避免与宿主运行时的 Schema 实例/类型判定不一致；
- **不要**把 `@deepseek-ai/schemastery` 或其他运行时库顺手写进 `dependencies`，也**不要**同时写进 `peerDependencies` 与 `dependencies`：`tests/peer-deps.test.js` 断言 `@deepseek-ai/schemastery` 不得出现在 `dependencies`、两者不得重复声明同名包、`package-lock.json` 根条目与 `package.json` 一致；`tests/usability-copy.test.js` 也会校验 README 的这一口径。

验证方法（离线即可，纳入 `npm test` 门禁）：

```bash
node --test tests/peer-deps.test.js   # 守卫 peerDependencies / dependencies / lock 一致性
npm pack --dry-run                   # 确认打出来的发布文件清单
```

在干净环境跑测试前按仓库惯例先执行 `npm install`（会按锁文件安装开发依赖与 peer 依赖）；在真实 DSH profile 中则由宿主与 peer 依赖解析提供 `@deepseek-ai/schemastery`。

## 10. 换机器 / 换账号时

- **换 npm 账号**：包会挂在**发布时登录的账号**下，与 GitHub 用户名无关。
  本包发布在 npm 账号 `waynezhou` 下（GitHub 是 `brokenstring777`）。
- **换 GitHub 账号**：需要在 npmjs.com 的 Trusted publishing 里重新配一份信任关系，
  workflow 文件名与仓库名都要改到新的值。
- **首次在一个新账号上发包**：先开 2FA（`npm trust` 和 `npm stage approve` 都要求），
  再 `npm stage publish` 建出包、批准一次，之后才能走 OIDC 直接发布。

## 11. 参考

- [Staged publishing for npm packages](https://docs.npmjs.com/staged-publishing/)
- [Trusted publishing for npm packages](https://docs.npmjs.com/trusted-publishers/)
- [npm Registry API](https://api-docs.npmjs.com/)（Stage / Trust / Tokens 三节的 header 与 2FA 要求写得最细）
- [About access tokens](https://docs.npmjs.com/about-access-tokens/)（stage-only token 的边界）
