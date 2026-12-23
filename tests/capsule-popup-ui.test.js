/**
 * 顾问 UI 重构守卫：
 * 1) 单页弹窗必须有实底（不透明背景）、边框、阴影、顶层 z-index，且窄屏不溢出；
 * 2) 弹窗/胶囊用到的每个 ca-* 类名都必须在注入的 CSS 中有定义（防止再次“有类名无样式”导致透明）；
 * 3) 顾问设置页仅恢复四项全局高级配置（不恢复旧设置页其余项、统计卡片或胶囊跳设置页按钮）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createCordisLikeCtx, createReactHarness, loadClientModule } from './client-harness.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

function captureCss() {
  const styles = []
  const document = {
    querySelector: () => null,
    createElement: () => ({ dataset: {} }),
    head: { appendChild: tag => { styles.push(tag) } },
  }
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react, { document })
  const ctx = createCordisLikeCtx()
  mod.apply(ctx)
  assert.equal(styles.length, 1, 'ensureCss 应注入一个 style 标签')
  assert.equal(styles[0].dataset.pluginCss, 'dsh-consult-advisor/ui.css')
  return styles[0].textContent
}

/** 提取某个选择器（精确前缀）的声明块。 */
function ruleBody(css, selector) {
  const idx = css.indexOf(selector + '{')
  assert.ok(idx >= 0, `缺少 CSS 规则：${selector}`)
  const start = idx + selector.length + 1
  const end = css.indexOf('}', start)
  return css.slice(start, end)
}

test('单页弹窗 .ca-pop：对齐原生菜单材质、边框阴影、顶层 z-index、窄屏夹取', () => {
  const css = captureCss()
  const body = ruleBody(css, '.ca-pop')
  assert.match(body, /position:fixed/)
  assert.match(body, /z-index:2147483000/)
  assert.match(body, /background-color:var\(--dsw-menu-surface-fill,rgba\(255,255,255,\.96\)\)/)
  assert.match(body, /backdrop-filter:var\(--dsw-menu-backdrop-filter,blur\(40px\) saturate\(150%\)\)/)
  assert.match(body, /background-image:none/)
  assert.match(body, /border:0/)
  assert.match(body, /box-shadow:var\(--dsw-elevation-prominent/)
  assert.match(body, /width:min\(248px,calc\(100vw - 24px\)\)/)
  assert.match(body, /max-width:calc\(100vw - 24px\)/)
  assert.match(body, /max-height:min\(380px,calc\(100vh - 24px\)\)/)
  assert.match(body, /max-height:min\(380px,calc\(100dvh - 24px\)\)/)
  assert.match(body, /display:flex/)
  assert.match(body, /flex-direction:column/)
  assert.match(body, /overflow:hidden/)
  assert.match(body, /color:var\(--dsw-alias-label-primary/)
  assert.match(body, /box-sizing:border-box/)
})

test('浅/深主题都可读：深色主题有独立材质/文字/阴影覆盖，告警与提示文字有深色对比度覆盖', () => {
  const css = captureCss()
  const dark = ruleBody(css, 'body[data-ds-dark-theme] .ca-pop')
  assert.match(dark, /background-color:var\(--dsw-menu-surface-fill,rgba\(48,48,46,\.96\)\)/)
  assert.match(dark, /color:var\(--dsw-alias-label-primary/)
  assert.match(dark, /box-shadow:var\(--dsw-elevation-prominent/)
  assert.match(css, /body\[data-ds-dark-theme\] \.ca-pop \.ca-warnBanner\{color:#fcd34d/)
  assert.match(css, /body\[data-ds-dark-theme\] \.ca-pop \.ca-hint\{color:var\(--dsw-alias-label-tertiary/)
})

test('弹窗入场动画不再淡入：keyframes 不出现 opacity，弹窗从第一帧起完全不透明', () => {
  const css = captureCss()
  const body = ruleBody(css, '@keyframes ca-pop-in')
  assert.ok(body.length > 0)
  assert.ok(!/opacity/.test(body), 'ca-pop-in 不得再动画 opacity')
  assert.match(body, /transform:translateY\(4px\) scale\(\.985\)/)
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.ca-pop\{animation:none\}/)
})

test('弹窗内部控件与胶囊类名全部有样式定义（无裸奔类名）', () => {
  const css = captureCss()
  const defined = new Set([...css.matchAll(/\.((?:ca|dsh)-[A-Za-z0-9_-]+)/g)].map(m => m[1]))
  const files = ['settings-section.js', 'composer-capsule.js', 'browser.js', 'catalog.js', 'review-row.js']
  const missing = []
  for (const file of files) {
    const src = read(`client-src/${file}`)
    const used = new Set()
    for (const m of src.matchAll(/className:\s*['"]([^'"]+)['"]/g)) {
      for (const cls of m[1].split(/\s+/)) if (cls.startsWith('ca-')) used.add(cls)
    }
    for (const cls of used) if (!defined.has(cls)) missing.push(`${file}:${cls}`)
  }
  assert.deepEqual(missing, [], `以下类名缺少 CSS 定义：${missing.join(', ')}`)
  // 关键控件：开关必须命中 aria-checked 与 ca-switchKnob，而不是旧 data-on/.ca-knob。
  assert.match(css, /\.ca-switch\[aria-checked="true"\]/)
  assert.match(css, /\.ca-switchKnob\{/)
  assert.match(css, /\.ca-switch\[aria-checked="true"\] \.ca-switchKnob/)
  // 单页布局：原生菜单行、返回栏、子列表选项、禁用开关。
  for (const sel of ['.ca-popMenuList{', '.ca-popCell{', '.ca-popCellLabel{', '.ca-popCellValue{', '.ca-popCellChevron{', '.ca-menuHeader{', '.ca-menuBackBtn{', '.ca-subList{', '.ca-menuOption{', '.ca-menuOptionName{', '.ca-menuOptionCheck{']) {
    assert.ok(css.includes(sel), `缺少样式 ${sel}`)
  }
})

test('顾问设置页精简恢复：仅保留四项全局高级配置，胶囊不回退跳转设置页', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'client-src/settings-section.js')), true, 'client-src/settings-section.js 应存在')
  const built = read('client.js')
  assert.ok(built.includes("name: 'settings.section'"), 'client.js 应重新注册 settings.section')
  assert.ok(read('scripts/build-client.mjs').includes("'client-src/settings-section.js'"), '构建脚本应包含 settings-section.js')
  assert.ok(read('package.json').includes('node --check client-src/settings-section.js'), 'check 脚本应校验 settings-section.js')
  for (const needle of ['open-settings', 'openSettings', 'openFullSettings', 'canOpenFullSettings', 'data-per-chat-notice', 'data-per-chat-trigger-notice', '按对话单独配置', '没有全局硬刹车', 'renderStatsBody']) {
    assert.ok(!built.includes(needle), `client.js 不得残留旧设置页内容 ${needle}`)
  }
  const settings = read('client-src/settings-section.js')
  for (const needle of ['statsTitle', 'renderStatsBody', 'ca-heroCard', 'ca-statsGrid', 'fetchStats', 'loadCatalog', 'finalReview', 'reasoningEffort', 'strategy']) {
    assert.ok(!settings.includes(needle), `settings-section.js 不得包含 ${needle}`)
  }
  const capsule = read('client-src/composer-capsule.js')
  for (const needle of ['settings.section', 'settings-section', 'createAdvisorSection', 'openFullSettings', 'open-settings']) {
    assert.ok(!capsule.includes(needle), `composer-capsule.js 不得残留 ${needle}`)
  }
})

test('client.js 与 client-src 同步（build-client --check 的字节级一致性）', async () => {
  const { buildClientSource } = await import('../scripts/build-client.mjs')
  assert.equal(read('client.js').replace(/\r\n/g, '\n'), buildClientSource())
})

test('原生风格单页与子菜单：紧凑胶囊、248px/4px/10px 外框、34px 行与选项、13px 字体与主题令牌', () => {
  const css = captureCss()
  const capsule = ruleBody(css, '.ca-capsule')
  assert.match(capsule, /border:0/)
  assert.match(capsule, /background:transparent/)
  assert.match(capsule, /font-size:13px/)
  assert.match(capsule, /font-weight:400/)
  const single = ruleBody(css, '.ca-pop.ca-popSingle')
  assert.match(single, /width:min\(248px,calc\(100vw - 24px\)\)/)
  assert.match(single, /padding:4px/)
  assert.match(single, /border-radius:var\(--dsw-radius-lg,10px\)/)
  const modelPop = ruleBody(css, '.ca-pop.ca-popSingle.ca-popModel')
  assert.match(modelPop, /width:min\(300px,calc\(100vw - 24px\)\)/)
  const cell = ruleBody(css, '.ca-popCell')
  assert.match(cell, /height:34px/)
  assert.match(cell, /padding:0 8px/)
  assert.match(cell, /font-size:13px/)
  assert.match(cell, /font-weight:400/)
  const option = ruleBody(css, '.ca-menuOption')
  assert.match(option, /min-height:34px/)
  assert.match(option, /padding:5px 8px/)
  assert.match(option, /gap:6px/)
  const name = ruleBody(css, '.ca-menuOptionName')
  assert.match(name, /font-size:13px/)
  assert.match(name, /line-height:18px/)
  assert.match(name, /font-weight:400/)
  assert.match(css, /\.ca-menuOption:hover:not\(:disabled\),\.ca-menuOption:focus-visible\{background-color:var\(--dsw-alias-interactive-bg-hover/)
  assert.match(css, /\.ca-menuOptionCheck\{[^}]*color:var\(--dsw-alias-label-primary/)
  assert.ok(!css.includes('.ca-effortMenu{'), '思考深度改为单弹窗内下钻，不再保留嵌套浮层')
  assert.ok(css.includes('@media (max-width:300px)'))
  assert.ok(css.includes('.ca-pop .ca-switch:disabled{opacity:.42;cursor:not-allowed}'))
  assert.match(capsule, /justify-content:center/)
  assert.match(capsule, /min-width:28px/)
  assert.match(css, /\.ca-capsuleDot\[data-dot-state="off"\]\{background-color:var\(--dsw-static-neutral-400,#9ca3af\)\}/)
  assert.match(css, /\.ca-capsuleDot\[data-enabled-dot="true"\],\.ca-capsuleDot\[data-dot-state="on"\]\{background-color:var\(--dsw-alias-state-success-primary,#10b981\)\}/)
  assert.match(css, /\.ca-capsuleDot\[data-dot-state="pending"\],\.ca-capsuleDot\[data-dot-state="warn"\]\{background-color:var\(--dsw-alias-state-warn-primary,#f59e0b\)\}/)
})
