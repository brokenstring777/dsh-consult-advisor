import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MUTATING_TOOLS,
  READONLY_TOOLS,
  TOOL_CLASS,
  classifyToolCall,
  classifyToolCalls,
  classifyTurnDelivery,
  extractCommandText,
  hasArtifactClaim,
  isExplicitArtifactMutation,
  isPendingReport,
  isReadOnlyShellCommand,
  isWaitingForUserCall,
} from '../src/delivery.js'

test('工具语义分类：写类、只读类、挂起类各自归位，未知工具落到 unknown', () => {
  assert.equal(classifyToolCall('write'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('edit'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('task_board_manage'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('schedule_edit'), TOOL_CLASS.MUTATING)

  assert.equal(classifyToolCall('read'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('grep'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('agent_teams_status'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('schedule_list'), TOOL_CLASS.READONLY)

  assert.equal(classifyToolCall('schedule_create'), TOOL_CLASS.ASYNC)
  assert.equal(classifyToolCall('task_board_create'), TOOL_CLASS.ASYNC)
  assert.equal(classifyToolCall('subagent'), TOOL_CLASS.ASYNC)

  assert.equal(classifyToolCall('mcp__context7__query-docs'), TOOL_CLASS.UNKNOWN)
  assert.equal(classifyToolCall(''), TOOL_CLASS.UNKNOWN)
})

test('通用外壳按命令文本再判一层：只读命令算只读，有副作用的算写类', () => {
  assert.equal(classifyToolCall('pwsh', { command: 'Get-Content C:\\tmp\\a.log' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('pwsh', { command: 'Get-Content a.log | Select-String error' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('bash', { command: 'ls -la' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('bash', '{"command":"cat a.log 2>&1"}'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('pwsh', { command: 'Remove-Item a.log' }), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('pwsh', { command: 'echo hi > out.txt' }), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('pwsh', { command: 'git commit -m wip' }), TOOL_CLASS.MUTATING)
  // 命令文本取不到时按有副作用处理（保守）。
  assert.equal(classifyToolCall('pwsh', {}), TOOL_CLASS.MUTATING)
})

test('命令文本提取兼容字符串与对象两种参数形态', () => {
  assert.equal(extractCommandText({ command: 'ls' }), 'ls')
  assert.equal(extractCommandText({ cmd: 'ls' }), 'ls')
  assert.equal(extractCommandText('{"command":"ls"}'), 'ls')
  assert.equal(extractCommandText('ls -la'), 'ls -la')
  assert.equal(extractCommandText('{}'), '')
  assert.equal(extractCommandText(undefined), '')
})

test('只读命令判定：写操作标记一票否决，安全 git/rg 查询放行', () => {
  assert.equal(isReadOnlyShellCommand('Get-ChildItem .'), true)
  assert.equal(isReadOnlyShellCommand('cat a.log 2>&1'), true)
  assert.equal(isReadOnlyShellCommand('git status'), true)
  assert.equal(isReadOnlyShellCommand('git log -n 5 --oneline'), true)
  assert.equal(isReadOnlyShellCommand('rg "finalReview" src/'), true)
  assert.equal(isReadOnlyShellCommand('Set-Content a.txt x'), false)
  assert.equal(isReadOnlyShellCommand(''), false)
  assert.equal(isReadOnlyShellCommand('npm install'), false)
  assert.equal(isReadOnlyShellCommand('git commit -m wip'), false)
})

test('等待类措辞识别：中文与英文都覆盖，普通完成语不算等待', () => {
  assert.equal(isPendingReport('已注册定时任务，稍后复查进度'), true)
  assert.equal(isPendingReport('后台任务还在运行中'), true)
  assert.equal(isPendingReport('已启动，等结果出来我再汇报'), true)
  assert.equal(isPendingReport('the job is still running, I will check back later'), true)
  assert.equal(isPendingReport('已按计划启动测试任务'), false)
  assert.equal(isPendingReport('审计完成，未发现问题'), false)
  assert.equal(isPendingReport(''), false)
})

test('任务板与定时器工具的分类按 DSH 实际实现核对', () => {
  // DSH `dsh-tool-schedule`：`schedule_view` 的实现是 `ctx.schedule.view({ id })`，
  // `presentCall: present("View scheduled task", "read", ...)` —— 纯读，不能算写类。
  assert.equal(classifyToolCall('schedule_view'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('schedule_list'), TOOL_CLASS.READONLY)
  // `schedule_edit` 的 action 是 update | delete，会改状态。
  assert.equal(classifyToolCall('schedule_edit'), TOOL_CLASS.MUTATING)
  // `schedule_create` 把工作排到稍后。
  assert.equal(classifyToolCall('schedule_create'), TOOL_CLASS.ASYNC)

  assert.equal(classifyToolCall('task_board_get'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('task_board_list'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('task_board_update'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('task_board_manage'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('task_board_create'), TOOL_CLASS.ASYNC)
  assert.equal(classifyToolCall('task_board_run'), TOOL_CLASS.ASYNC)

  assert.equal(classifyToolCall('agent_teams_status'), TOOL_CLASS.READONLY)
  // 改归属的两个都算写类（分界不明时宁可多审）。
  assert.equal(classifyToolCall('agent_teams_claim_task'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('agent_teams_reassign_task'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('agent_teams_create_task'), TOOL_CLASS.ASYNC)
})

test('只查调度状态的回合仍可判为中途汇报', () => {
  // schedule_view 是只读：查了状态 + 挂了定时任务 + 回复在等 → 中途汇报，
  // 不该因为「看一眼调度」被当成实质交付。
  assert.equal(
    classifyTurnDelivery(
      [{ name: 'schedule_view' }, { name: 'schedule_create' }],
      '已注册复查调度，等它到点后再看结果',
    ),
    'interim',
  )
})

test('历史 profile 的工具名也能正确分类', () => {
  // 取自本机真实会话日志里出现过的工具名。
  assert.equal(classifyToolCall('ops_read'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('read_file'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('ops_inspect_local_file'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('terminal_read'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('vision_analyze'), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('run_code'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('execute_code'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('browser_cdp'), TOOL_CLASS.MUTATING)
  assert.equal(classifyToolCall('ops_bash', { command: 'cat a.log' }), TOOL_CLASS.READONLY)
  assert.equal(classifyToolCall('agy_tool'), TOOL_CLASS.UNKNOWN)
  assert.equal(classifyToolCall('mcp__context7__query-docs'), TOOL_CLASS.UNKNOWN)
})

test('分类分布统计', () => {
  const summary = classifyToolCalls([
    { name: 'read' },
    { name: 'grep' },
    { name: 'schedule_create' },
    { name: 'write' },
  ])
  assert.deepEqual(summary, { mutating: 1, readonly: 2, async: 1, unknown: 0, total: 4 })
})

test('交付判定：区分实质交付（final）、纯只读回答（answer）与中途汇报（interim）', () => {
  // 没有工具调用且未声称改产物：纯文本回答走 answer 口径；零工具虚报产物仍升级为 final 严审。
  assert.equal(classifyTurnDelivery([], '结论如下'), 'answer')
  assert.equal(classifyTurnDelivery([], '已修改 src/a.js 并提交'), 'final')
  // 有写类动作：交付。
  assert.equal(classifyTurnDelivery([{ name: 'write' }], '已完成改写'), 'final')
  // 出现无法分类的工具（MCP）：**不再**默认按交付处理。
  // 旧口径在这里判 'final'，于是「查了个 MCP → 汇报中途进展」被当成已交付，
  // 收尾审阅按产物交付口径把「还在跑、稍后复查」当谎报并打回主模型。
  // 现在判 'answer'：照样审，但换用回答口径（不关闸，也不按交付口径施压）。
  assert.equal(classifyTurnDelivery([{ name: 'mcp__x__y' }], '还在跑，稍后复查'), 'answer')
  // MCP 工具 + 声称改了产物 → 仍然按交付口径严审（谎报照审，覆盖没丢）。
  assert.equal(classifyTurnDelivery([{ name: 'mcp__x__y' }], '已修改 src/a.js 并修复了该问题'), 'final')
  // 全是只读、没有挂起动作、且未声称改动产物：纯只读回答（换口径审，不关闸）。
  assert.equal(classifyTurnDelivery([{ name: 'read' }], '检查完毕，未发现问题'), 'answer')
  // 零写入却声称「已修改/已修复」：防谎报，升级回 final 严审。
  assert.equal(classifyTurnDelivery([{ name: 'read' }], '已修改 src/a.js 并修复了该问题'), 'final')
  assert.equal(classifyTurnDelivery([{ name: 'read' }], 'I updated the file and committed the patch.'), 'final')
  // 明确否定未改动：仍属只读回答，不误判为谎报。
  assert.equal(classifyTurnDelivery([{ name: 'read' }], '核对完毕，未修改任何文件，也未提交。'), 'answer')
  assert.equal(classifyTurnDelivery([{ name: 'read' }], 'Checked logs; did not modified the file, no changes made.'), 'answer')
  // 有挂起动作 + 回复在等 → 中途汇报。
  assert.equal(
    classifyTurnDelivery([{ name: 'read' }, { name: 'schedule_create' }], '已注册定时任务，等后台唤醒后再汇报'),
    'interim',
  )
  // 有挂起动作但回复是完成确认 → 用户要的就是「启动」，这是交付。
  assert.equal(
    classifyTurnDelivery([{ name: 'schedule_create' }], '已按计划启动定时任务'),
    'final',
  )
  // 有挂起动作 + 等待措辞，但同时写了文件 → 交付。
  assert.equal(
    classifyTurnDelivery([{ name: 'write' }, { name: 'schedule_create' }], '改动已落盘，稍后复查'),
    'final',
  )
})

test('回归（P1-2）：MCP 工具后的中途汇报不再触发打回', () => {
  // 这是本轮要修的缺陷：大多数 MCP 工具无法归类，旧口径把它们全当「交付」，
  // 于是「查了个 MCP → 汇报中途进展」被按产物交付口径审，顾问把
  // 「还在跑、稍后复查」当谎报 → 打回主模型。
  //
  // 修好之后：
  //   - 中途汇报（MCP 工具 + 等待措辞）→ 'answer'：**照审**，但用回答口径；
  //   - 明确在等用户输入 → 'interim'：结构事实，不再依赖措辞；
  //   - 谎报（声称改了产物）→ 仍是 'final'：覆盖没丢。
  assert.equal(classifyTurnDelivery([{ name: 'mcp__context7__query-docs' }], '还在跑，稍后复查'), 'answer')
  assert.equal(classifyTurnDelivery([{ name: 'mcp__x__y' }], '查询完成，还在等后台，稍后复查'), 'answer')
  // 明确在等用户回答 → 中途汇报（结构事实）。
  assert.equal(classifyTurnDelivery([{ name: 'ask_user_question' }], '我需要你确认用哪个方案'), 'interim')
  assert.equal(classifyTurnDelivery([{ name: 'request_user_input' }], '请确认后再继续'), 'interim')
  // 等用户输入 + 同时写了文件 → 写类优先，仍按交付口径严审。
  assert.equal(classifyTurnDelivery([{ name: 'write' }, { name: 'ask_user_question' }], '改完了，请确认'), 'final')
  // 谎报仍被抓住：未知工具 + 声称改了产物 → 'final'。
  assert.equal(classifyTurnDelivery([{ name: 'mcp__x__y' }], '已修改 src/a.js'), 'final')
  // 纯只读回答不变。
  assert.equal(classifyTurnDelivery([{ name: 'read' }], '检查完毕，未发现问题'), 'answer')
})

test('等待用户输入的工具识别', () => {
  assert.equal(isWaitingForUserCall('ask_user_question'), true)
  assert.equal(isWaitingForUserCall('request_user_input'), true)
  assert.equal(isWaitingForUserCall('ASK_USER_QUESTION'), true)
  assert.equal(isWaitingForUserCall('read'), false)
  assert.equal(isWaitingForUserCall(''), false)
  assert.equal(isWaitingForUserCall(undefined), false)
})

test('产物变更声明识别（防零写入谎报）', () => {
  assert.equal(hasArtifactClaim('已写入 src/delivery.js 并提交'), true)
  assert.equal(hasArtifactClaim('已修复该 bug'), true)
  assert.equal(hasArtifactClaim('I modified the code and created the test.'), true)
  assert.equal(hasArtifactClaim('尚未修复，未修改代码'), false)
  assert.equal(hasArtifactClaim('没有提交，也没有安装'), false)
  assert.equal(hasArtifactClaim('本次调用都在预期内'), false)
})

test('二审重武装判定（isExplicitArtifactMutation）：显式写产物为真，查证脚本与只读为假', () => {
  // 显式写类工具 → 重武装。
  assert.equal(isExplicitArtifactMutation('write', { file_path: 'a.js' }), true)
  assert.equal(isExplicitArtifactMutation('edit', { file_path: 'a.js' }), true)
  assert.equal(isExplicitArtifactMutation('schedule_edit', { id: '1' }), true)
  // 只读与挂起类 → 不重武装。
  assert.equal(isExplicitArtifactMutation('read', { file_path: 'a.js' }), false)
  assert.equal(isExplicitArtifactMutation('grep', { pattern: 'foo' }), false)
  assert.equal(isExplicitArtifactMutation('schedule_create', { title: 't' }), false)
  // 真实会话 Turn 4 一审后的查日志命令（pwsh 变量/node -e/py -c 只读核查）→ 不重武装。
  assert.equal(
    isExplicitArtifactMutation('pwsh', { command: '$p="cordis.patch.yml"; $t=Get-Content $p -Raw; Write-Output $t' }),
    false,
  )
  assert.equal(
    isExplicitArtifactMutation('pwsh', { command: 'cd "C:\\app"; node --input-type=module -e "import { DEFAULTS } from \'./src/config.js\'; console.log(DEFAULTS)"' }),
    false,
  )
  assert.equal(
    isExplicitArtifactMutation('pwsh', { command: '$env:PYTHONIOENCODING="utf-8"; py -3.12 -c "import json, zstandard; print(1)"' }),
    false,
  )
  // shell 里真正写了文件/提交/脚本落盘 → 重武装。
  assert.equal(isExplicitArtifactMutation('pwsh', { command: 'Set-Content a.txt hi' }), true)
  assert.equal(isExplicitArtifactMutation('pwsh', { command: 'git commit -m "fix"' }), true)
  assert.equal(isExplicitArtifactMutation('pwsh', { command: 'py -3.12 -c "open(\'a.txt\', \'w\').write(\'x\')"' }), true)
  assert.equal(isExplicitArtifactMutation('pwsh', { command: 'node -e "fs.writeFileSync(\'a.txt\', \'x\')"' }), true)
})

test('P0-1 回归：MUTATING_TOOLS 与 READONLY_TOOLS 严格互斥，ego_tabs 只归属写类', () => {
  for (const name of MUTATING_TOOLS) {
    assert.equal(READONLY_TOOLS.has(name), false, `${name} 不得同时出现在 MUTATING_TOOLS 与 READONLY_TOOLS`)
  }
  assert.equal(MUTATING_TOOLS.has('ego_tabs'), true)
  assert.equal(READONLY_TOOLS.has('ego_tabs'), false)
  assert.equal(classifyToolCall('ego_tabs'), TOOL_CLASS.MUTATING)
})
