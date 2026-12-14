/**
 * 工具语义分类与「这一轮是不是最终交付」判定（纯函数，无外部依赖）。
 *
 * 为什么要有这一层
 * ----------------
 * 交付前收尾审阅用的是 `REVIEW_NOTE_FINAL`：它逐字告诉顾问「此刻没有任何东西
 * 留到以后」，于是顾问会把「稍后复查」「等后台跑完」当成「把没做完的事当成做完了」
 * 并要求主模型改写回复。实机表现是：用户只是问「后台任务进展如何」，主模型读了日志、
 * 查了进程、注册了一个定时任务，然后输出「进度更新 + 稍后复查」，这一轮就被当成
 * 「交付完了」送去审阅——每次 30–90 秒，还屡次要求删掉「稍后复查」这句话。
 *
 * 这一层用**结构事实**（这一轮调了哪些工具）而不是措辞猜测来判断「中途汇报」，
 * 并且只在**高置信**时压掉这一次收尾审阅：
 *
 * 判定为「中途汇报（interim）」需要满足其一：
 *   1. 这一轮**明确在等用户输入**（调了 `ask_user_question` / `request_user_input`）——
 *      结构事实，不依赖措辞；
 *   2. 全部工具调用都归类为**只读**或**挂到稍后**——出现任何写类就按「这是交付」处理
 *      （宁可多审，不漏审）；**且**至少有一次「挂到稍后」的动作（注册定时任务、
 *      派发子代理、建看板卡片…）；**且**收尾回复明确在说「还在等什么」（等待类措辞）。
 *
 * 条件 2 的三个子条件一起把两种情形分开：
 *   - 「用户要测试结论，回复『已启动，等结果』」→ 有挂起动作 + 等待措辞 → 中途汇报，不审；
 *   - 「用户只要把任务启动起来，回复『已按计划启动』」→ 有挂起动作但没有等待措辞 → 交付，照审。
 *
 * **未知工具（大多数 MCP 调用）不再默认按交付处理**——旧口径那样做会把
 * 「查了个 MCP → 汇报中途进展」误判成交付并打回主模型。详见
 * {@link classifyTurnDelivery} 的说明。
 */

/** 工具语义分类。 */
export const TOOL_CLASS = Object.freeze({
  /** 产出或改变状态：写文件、跑命令、改配置。 */
  MUTATING: 'mutating',
  /** 只读检查：读文件、检索、查状态。 */
  READONLY: 'readonly',
  /** 把事情挂到稍后：定时任务、子代理、看板卡片。 */
  ASYNC: 'async',
  /** 不分类（未知工具、通用外壳等）：按保守口径处理。 */
  UNKNOWN: 'unknown',
})

/**
 * 分类口径（三类的分界）
 * ----------------------
 * - **写类**：这次调用**改变交付物本身**或改变既有记录的内容——写文件、跑命令、
 *   改任务卡内容、删任务、改调度（`schedule_edit` 的 action 是 update/delete）。
 * - **挂起类**：这次调用把工作**排到稍后**，本轮拿不到结果——建任务卡
 *   （`task_board_create`）、起调度（`schedule_create`）、批准计划、派发子代理。
 * - **只读类**：看一眼，不改任何东西——`schedule_view`（DSH `dsh-tool-schedule`
 *   的实现是 `ctx.schedule.view({ id })`，`present(..., "read")`，纯读）、
 *   `schedule_list`、`task_board_get`/`list`、`agent_teams_status`。
 *
 * 分界不明时一律归**写类**（宁可多审，不漏审）：例如 `agent_teams_claim_task`
 * 与 `agent_teams_reassign_task` 都改动了任务归属，归写类而不是挂起类。
 */

/** 写类工具：产出了东西或改变了状态。 */
export const MUTATING_TOOLS = new Set([
  'write', 'edit', 'apply_patch', 'patch', 'str_replace_editor', 'write_file', 'edit_file', 'multiedit',
  'ops_write', 'ops_edit', 'ops_apply_patch',
  'present', 'archive_pack', 'config_backup', 'plugin_manager', 'purge_apply',
  'word_create', 'word_update', 'excel_create', 'excel_update', 'visualize',
  'generate_image', 'generate_images', 'edit_image', 'doubao_image', 'doubao_video', 'decompose_image_layers',
  'doubao_checkin', 'doubao_task', 'doubao_login',
  'obsidian_new', 'obsidian_append', 'obsidian_edit', 'obsidian_delete', 'obsidian_move',
  'obsidian_insert_image', 'obsidian_batch', 'obsidian_frontmatter',
  'mnemon_remember', 'mnemon_document_create', 'mnemon_document_manage', 'mnemon_runtime_memory',
  'mnemon_memory_body_create', 'mnemon_memory_body_merge', 'mnemon_memory_body_update',
  'mnemon_link', 'mnemon_forget', 'mnemon_view_action', 'mnemon_view_route',
  'agent_teams_edit_plan', 'agent_teams_update_task', 'agent_teams_amend_task',
  'agent_teams_remove_member', 'agent_teams_delete', 'agent_teams_send_message',
  'agent_teams_claim_task', 'agent_teams_reassign_task',
  'task_board_update', 'task_board_manage', 'task_board_set_parent',
  'schedule_edit',
  'terminal_send', 'terminal_open',
  'browser_cdp', 'run_code', 'execute_code',
  'ego_navigate', 'ego_click', 'ego_fill', 'ego_key', 'ego_upload', 'ego_download',
  'ego_drag', 'ego_hover', 'ego_check', 'ego_script', 'ego_cli',
  'remote_upload_file', 'remote_download_file',
  'ego_auth_flush', 'ego_space_close', 'ego_tabs',
  'codex_subscription_preferences',
])

/** 只读工具：看一眼，不改变任何东西。 */
export const READONLY_TOOLS = new Set([
  'read', 'grep', 'glob', 'file_search', 'list_dir', 'ls', 'read_image', 'markitdown',
  'read_file', 'view_file', 'read_slices', 'cat', 'head', 'tail', 'rg', 'find', 'search', 'batch_search',
  'ops_read', 'ops_inspect_local_file', 'terminal_read',
  'vision_analyze', 'skill_view',
  'excel_read', 'word_read',
  'web_fetch', 'webfetch', 'fetch', 'web_search', 'search_web', 'read_page', 'x_search',
  'list_papers', 'search_paper', 'study_progress', 'transcribe_pdf',
  'obsidian_info', 'obsidian_list', 'obsidian_read', 'obsidian_query', 'obsidian_search',
  'list_mcp_resources', 'read_mcp_resource', 'list_mcp_resource_templates',
  'list_subagent_models', 'list_agents',
  'agent_teams_status',
  'task_board_list', 'task_board_get',
  'schedule_list', 'schedule_view',
  'doubao_quota', 'doubao_status', 'doubao_accounts',
  'mnemon_recall', 'mnemon_document_search', 'mnemon_status', 'mnemon_memory_bodies',
  'mnemon_subagent_result',
  'archive_status', 'archive_verify',
  'session_search', 'session_event_read', 'session_event_search', 'session_trace',
  'session_event_trace',
  'canvas_state', 'view_canvas',
  'find_inspiration', 'skill',
  'job_list', 'job_output', 'wait_agent', 'ask_user_question',
  'ego_snapshot', 'ego_page_info', 'ego_read_element', 'ego_status',
  'ego_doctor', 'ego_verify', 'ego_help', 'ego_captcha', 'ego_login_import',
])

/** 挂起类工具：这一轮把事情排到了稍后（结果不在本轮）。 */
const ASYNC_TOOLS = new Set([
  'schedule_create',
  'task_board_create', 'task_board_run', 'task_board_schedule',
  'agent_teams_create', 'agent_teams_approve', 'agent_teams_add_member',
  'agent_teams_create_task', 'agent_teams_resume',
  'subagent', 'subagent_fork',
  'ralph', 'workflow',
  'remote_create_session', 'remote_send_message',
])

/** 通用外壳：同一条命令可能只读也可能写，靠命令文本再判一层。 */
const SHELL_TOOLS = new Set(['bash', 'pwsh', 'shell', 'run_command', 'terminal', 'ops_bash'])

/**
 * 明确在等用户输入的工具。
 *
 * 模型主动问了用户一个问题（而不是自己把活干完），这一轮就**停在问题上**：
 * 后面还有回复要等用户给出答案，所以它是「中途汇报」而不是「交付」。
 *
 * 这是**结构事实**（调了这个工具），比回复措辞可靠——措辞可以写得含糊，
 * 「问了用户」这件事不会。
 */
const WAITING_FOR_USER_TOOLS = new Set(['ask_user_question', 'request_user_input'])

/**
 * 判断一次工具调用是不是「在等用户回答」。
 * @param {unknown} name 工具名。
 * @returns {boolean} 是否在等用户输入。
 */
export function isWaitingForUserCall(name) {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : ''
  if (key === '') return false
  return WAITING_FOR_USER_TOOLS.has(key)
}

/** 只读命令动词（出现在命令开头时视为只读）。 */
const READONLY_SHELL_VERBS = /^(?:get-content|get-item|get-childitem|get-process|get-service|get-date|get-location|select-string|measure-object|test-path|resolve-path|compare-object|cat|ls|dir|head|tail|wc|grep|rg|find|stat|type|more|where|which|tasklist|echo|write-output|select-object|sort-object|format-table|out-string|print|git\s+(?:status|diff|log|show|branch))\b/i

/** 写命令标记：出现即视为有副作用。 */
const MUTATION_SHELL_MARKERS = /(?:remove-item|set-content|add-content|out-file|new-item|move-item|copy-item|rename-item|start-process|stop-process|invoke-webrequest|invoke-restmethod|register-scheduledtask|unregister-scheduledtask|taskkill|tee|npm\s+(?:install|uninstall|publish|run\s+build)|pnpm\s+(?:install|publish|add|remove)|yarn\s+add|pip\s+install|git\s+(?:commit|push|checkout|reset|clean|merge|rebase)|cargo\s+build|mvn\s+package|gradle\s+build|docker\s+(?:run|build|rm|rmi))|(?<![&])>\s*(?!&)/i

/** 脚本内联写操作标记（供二审重武装识别 `py -c` / `node -e` 里真正的产物写入）。 */
const SCRIPT_MUTATION_MARKERS = /(?:write_text|write_bytes|writeFileSync|writeFile|appendFileSync|appendFile|fs\.(?:rm|rmSync|unlink|unlinkSync|rename|renameSync|mkdir|mkdirSync|cp|cpSync|copyFile|copyFileSync)|os\.(?:remove|unlink|rename|replace|makedirs)|shutil\.(?:copy|copy2|copytree|move|rmtree)|Path\([^)]*\)\.(?:unlink|rename|replace)|open\([^)]*,\s*['"][wax+])/i

/** 回复中声称已产生实质改动/交付产物的措辞（防零写入谎报）。 */
const ARTIFACT_CLAIM_RE = /(?<!(?:未|没|没有|并未|尚未|不曾|无需|不用|不作|不做|no\s|not\s|didn't\s|haven't\s|never\s))(?:已(?:经)?(?:修改|改写|写入|创建|新建|删除|移除|修复|更新(?:了)?(?:文件|代码|配置|文档|记录)|安装|提交|落盘|推送|升级|保存|补齐|合并)|(?:wrote|written|created|modified|edited|updated|deleted|removed|patched|committed|installed|pushed)\s+(?:the\s+)?(?:file|files|code|config|doc|docs|test|tests|patch|package|commit))/iu

/** 等待类措辞：收尾回复里出现，说明这一轮在等某个还没到的东西。 */
const PENDING_MARKERS = [
  '稍后', '待会', '待会儿', '一会', '晚点', '回头', '稍候', '稍后复查',
  '已安排', '已排期', '已挂', '已注册', '已提交后台',
  '等待', '等结果', '等它', '等后台', '等任务', '等完成',
  '后台', '唤醒', '轮询',
  '未完成', '尚未完成', '还在', '进行中',
  'pending', 'waiting', 'will check', 'scheduled', 'background', 'in progress',
  'not yet', 'still running', 'follow up', 'follow-up', 'later',
]

/**
 * 从工具调用参数里取出命令文本。
 * @param {unknown} args 原始 arguments 字段（字符串或对象）。
 * @returns {string} 命令文本，取不到时是空串。
 */
export function extractCommandText(args) {
  let raw = args
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '{}') return ''
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed
    } catch {
      return trimmed
    }
  }
  if (raw === null || typeof raw !== 'object') return ''
  const candidate = raw.command ?? raw.cmd ?? raw.script ?? raw.input ?? raw.text
  return typeof candidate === 'string' ? candidate : ''
}

/**
 * 判断一条 shell 命令是否只读。
 *
 * 判据：按 `;`/`&&`/`||`/换行/`|` 拆成若干语句，每句的首个动词都必须在只读动词表里，
 * 且整条命令不含写操作标记。任何一条语句判不出来就整体判为有副作用。
 * @param {string} command 命令文本。
 * @returns {boolean} 是否只读。
 */
export function isReadOnlyShellCommand(command) {
  const text = typeof command === 'string' ? command.trim() : ''
  if (text === '') return false
  if (MUTATION_SHELL_MARKERS.test(text)) return false
  const statements = text.split(/[;\n]|&&|\|\||\|/u).map(part => part.trim()).filter(part => part !== '')
  if (statements.length === 0) return false
  return statements.every(statement => READONLY_SHELL_VERBS.test(statement))
}

/**
 * 判定一次工具调用的语义类别。
 * @param {unknown} name 工具名。
 * @param {unknown} [args] 工具调用参数（用于通用外壳再判一层）。
 * @returns {string} TOOL_CLASS 之一。
 */
export function classifyToolCall(name, args) {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : ''
  if (key === '') return TOOL_CLASS.UNKNOWN
  if (ASYNC_TOOLS.has(key)) return TOOL_CLASS.ASYNC
  if (MUTATING_TOOLS.has(key)) return TOOL_CLASS.MUTATING
  if (READONLY_TOOLS.has(key)) return TOOL_CLASS.READONLY
  if (SHELL_TOOLS.has(key)) {
    return isReadOnlyShellCommand(extractCommandText(args)) ? TOOL_CLASS.READONLY : TOOL_CLASS.MUTATING
  }
  return TOOL_CLASS.UNKNOWN
}

/**
 * 统计一批工具调用的语义分布。
 * @param {readonly {name?: string, args?: unknown}[]} calls 工具调用列表。
 * @returns {{mutating: number, readonly: number, async: number, unknown: number, total: number}} 分布。
 */
export function classifyToolCalls(calls) {
  const summary = { mutating: 0, readonly: 0, async: 0, unknown: 0, total: 0 }
  if (!Array.isArray(calls)) return summary
  for (const call of calls) {
    const kind = classifyToolCall(call?.name, call?.args)
    summary[kind] += 1
    summary.total += 1
  }
  return summary
}

/**
 * 判断一段回复是不是在「等某个还没到的东西」。
 * @param {unknown} text 回复正文。
 * @returns {boolean} 是否为等待类措辞。
 */
export function isPendingReport(text) {
  if (typeof text !== 'string' || text.trim() === '') return false
  const lower = text.toLowerCase()
  return PENDING_MARKERS.some(marker => lower.includes(marker.toLowerCase()))
}

/**
 * 判断一次工具调用是否构成「显式产物变更」（专供收尾审阅二审重武装使用）。
 *
 * 与首次审阅的保守口径（`classifyToolCall`）刻意分层：
 * - 首次审阅宁可多审不漏审，任意未知 shell 命令都归为 `mutating`；
 * - 二审重武装要求确实发生了产物写入（显式写类工具，或含明确写/脚本落盘标记的
 *   shell 命令），从而把一审后的纯只读查证（`read`/`grep`、无写标记的 `pwsh` /
 *   `py -c` / `node -e` 读日志）挡在二审之外，打断「审阅 → 查证据 → 再审」的循环。
 * @param {unknown} name 工具名。
 * @param {unknown} [args] 工具调用参数。
 * @returns {boolean} 是否为显式产物变更。
 */
export function isExplicitArtifactMutation(name, args) {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : ''
  if (key === '') return false
  if (MUTATING_TOOLS.has(key)) return true
  if (READONLY_TOOLS.has(key) || ASYNC_TOOLS.has(key)) return false
  if (SHELL_TOOLS.has(key)) {
    const command = extractCommandText(args).trim()
    if (command === '') return false
    return MUTATION_SHELL_MARKERS.test(command) || SCRIPT_MUTATION_MARKERS.test(command)
  }
  return false
}

/**
 * 判断一段回复是否声称自己修改、创建、提交或安装了产物（防零写入谎报）。
 * @param {unknown} text 回复正文。
 * @returns {boolean} 是否包含产物变更声明。
 */
export function hasArtifactClaim(text) {
  if (typeof text !== 'string' || text.trim() === '') return false
  return ARTIFACT_CLAIM_RE.test(text)
}

/**
 * 判定这一轮的交付类型：
 * - `'final'`：实质产物交付（有写类工具，或零写入却声称改了产物）；
 * - `'interim'`：中途汇报（明确在等用户输入，或有挂起动作且回复明确在等待）；
 * - `'answer'`：纯只读回答（没有交付类证据且回复未声称改动产物，收尾审阅换用回答口径而非关闸）。
 *
 * 未知工具不再默认按「交付」处理
 * ------------------------------
 * 旧口径把「出现任何无法分类的工具」都当作交付证据（`summary.unknown > 0 → 'final'`）。
 * 那个口径**太保守**：绝大多数 MCP 工具（`mcp__x__y` 这类）无法归类，于是
 * 「查了个 MCP → 汇报中途进展」这种回合被当成「已经交付」，收尾审阅按**产物交付
 * 口径**（`REVIEW_NOTE_FINAL`）去审，顾问于是把「还在跑、稍后复查」当成谎报并
 * 打回主模型——用户根本没让交付什么，却被打回一次。
 *
 * 现在的口径：
 * - **交付类证据只有一份白名单**：明确写类工具（`MUTATING_TOOLS`），或回复里
 *   声称改了产物（`hasArtifactClaim`）。shell 命令仍按原口径保守处理
 *   （判不出只读就算有副作用）——shell 真的可能写文件，而 MCP 调用多半只是查询。
 * - **未知工具不再加证据**：它既不证明交付，也不证明中途汇报。
 * - **明确在等用户输入是独立信号**：模型主动问了用户问题（`ask_user_question`
 *   / `request_user_input`），这一轮就停在问题上，判为中途汇报。
 *
 * 覆盖没有丢：未知工具 + 声称改了产物仍然判 `'final'`（谎报照审）；纯只读回答
 * 判 `'answer'`（**照样审**，只是换用回答口径，不是关闸）。
 *
 * @param {readonly {name?: string, args?: unknown}[]} calls 这一轮的工具调用。
 * @param {unknown} reply 这一轮的收尾回复正文。
 * @returns {'final'|'interim'|'answer'} 判定结果。
 */
export function classifyTurnDelivery(calls, reply) {
  const list = Array.isArray(calls) ? calls : []
  if (list.length === 0) return hasArtifactClaim(reply) ? 'final' : 'answer'
  const summary = classifyToolCalls(list)
  // ① 交付类证据：写类工具。
  if (summary.mutating > 0) return 'final'
  // ② 明确在等用户输入：这一轮停在问题上，不是交付。
  if (list.some(call => isWaitingForUserCall(call?.name))) return 'interim'
  // ③ 挂起动作 + 等待措辞 → 中途汇报；只有挂起动作 → 按交付处理。
  if (summary.async > 0) return isPendingReport(reply) ? 'interim' : 'final'
  // ④ 零写入却声称改了产物 → 谎报，按交付口径严审（未知工具也挡不住这条）。
  if (hasArtifactClaim(reply)) return 'final'
  // ⑤ 其余（含未知工具，如大多数 MCP 调用）→ 按「回答」口径审，不按交付口径。
  return 'answer'
}
