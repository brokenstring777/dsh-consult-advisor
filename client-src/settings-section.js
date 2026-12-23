// consult-advisor 设置页「顾问」小节（由 scripts/build-client.mjs 拼入 client.js）。
// 只提供四项全局高级配置：外发前确认、脱敏、隐私档位、决策日志。
// 日常开关、模型、思考深度、协作模式与收尾复核均在输入框旁的顾问胶囊里按对话设置。

function createAdvisorSection(deps) {
  var h = deps.h
  var useState = deps.useState
  var useLang = deps.useLang
  var useForm = deps.useForm
  var getForm = deps.getForm
  var valueOf = deps.valueOf
  var mutateOps = deps.mutateOps

  return function AdvisorSection() {
    var t = useLang()
    var snapshot = useForm()
    var value = valueOf(snapshot)
    var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
    var form = getForm()

    var busyState = useState(false)
    var busy = busyState[0]
    var setBusy = busyState[1]
    var failedState = useState(false)
    var failed = failedState[0]
    var setFailed = failedState[1]

    var confirmBeforeSend = value.confirmBeforeSend !== false
    var redactBeforeSend = value.redactBeforeSend !== false
    var privacyTier = (value.privacyTier === undefined || value.privacyTier === '' || value.privacyTier === 'full')
      ? 'full'
      : 'summary'
    var decisionLogEnabled = value.decisionLogEnabled !== false

    var loading = snapshot === undefined || snapshot === null || snapshot.status === 'loading'
    var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
    var disabled = !writable || unavailable || loading || busy || form === undefined || form === null

    var runOps = function (ops) {
      if (disabled) return Promise.resolve(false)
      setFailed(false)
      setBusy(true)
      return mutateOps(form, ops).then(function (ok) {
        setBusy(false)
        if (!ok) setFailed(true)
        return ok
      })
    }

    var onToggleConfirmBeforeSend = function () {
      return runOps([{ op: 'set', path: ['confirmBeforeSend'], value: !confirmBeforeSend }])
    }

    var onToggleRedactBeforeSend = function () {
      return runOps([{ op: 'set', path: ['redactBeforeSend'], value: !redactBeforeSend }])
    }

    var onPickPrivacyTier = function (nextTier) {
      if (nextTier !== 'full' && nextTier !== 'summary') return Promise.resolve(false)
      if (nextTier === privacyTier) return Promise.resolve(false)
      return runOps([{ op: 'set', path: ['privacyTier'], value: nextTier }])
    }

    var onToggleDecisionLog = function () {
      return runOps([{ op: 'set', path: ['decisionLogEnabled'], value: !decisionLogEnabled }])
    }

    function renderSwitchRow(key, title, hint, checked, action, onClick) {
      return h('div', { className: 'ca-settingsRow', 'data-setting': key },
        h('div', { className: 'ca-settingsRowCopy' },
          h('div', { className: 'ca-settingsRowTitle' }, title),
          h('div', { className: 'ca-settingsRowHint' }, hint)),
        h('button', {
          type: 'button',
          className: 'ca-settingsSwitch',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': title,
          'data-action': action,
          'data-on': checked ? 'true' : 'false',
          disabled: disabled,
          onClick: onClick,
        }, h('span', { className: 'ca-settingsSwitchKnob', 'aria-hidden': 'true' })))
    }

    return h('div', { className: 'ca-settingsPage', 'data-settings-page': 'consult-advisor' },
      h('p', { className: 'ca-settingsIntro', 'data-settings-intro': 'true' }, t.settingsIntro),
      unavailable
        ? h('div', { className: 'ca-settingsNotice', role: 'status', 'data-settings-status': 'unavailable' }, t.unavailable)
        : null,
      h('div', { className: 'ca-settingsGroup' },
        h('div', { className: 'ca-settingsGroupLabel' }, t.settingsAdvancedGroup),
        h('div', { className: 'ca-settingsCard', 'data-settings-card': 'advanced' },
          renderSwitchRow(
            'confirmBeforeSend',
            t.confirmBeforeSend,
            t.settingsConfirmHint,
            confirmBeforeSend,
            'toggle-confirm-before-send',
            onToggleConfirmBeforeSend,
          ),
          renderSwitchRow(
            'redactBeforeSend',
            t.settingsRedactLabel,
            t.redactBeforeSendHint,
            redactBeforeSend,
            'toggle-redact-before-send',
            onToggleRedactBeforeSend,
          ),
          h('div', { className: 'ca-settingsRow', 'data-setting': 'privacyTier' },
            h('div', { className: 'ca-settingsRowCopy' },
              h('div', { className: 'ca-settingsRowTitle' }, t.privacyTier),
              h('div', { className: 'ca-settingsRowHint' }, t.settingsPrivacyHint)),
            h('div', {
              className: 'ca-settingsSeg',
              role: 'group',
              'aria-label': t.privacyTier,
              'data-privacy-tier-group': 'true',
            },
              h('button', {
                type: 'button',
                className: 'ca-settingsSegBtn',
                'data-privacy-tier': 'full',
                'data-active': privacyTier === 'full' ? 'true' : 'false',
                'aria-pressed': privacyTier === 'full',
                disabled: disabled,
                onClick: function () { return onPickPrivacyTier('full') },
              }, t.settingsPrivacyFull),
              h('button', {
                type: 'button',
                className: 'ca-settingsSegBtn',
                'data-privacy-tier': 'summary',
                'data-active': privacyTier === 'summary' ? 'true' : 'false',
                'aria-pressed': privacyTier === 'summary',
                disabled: disabled,
                onClick: function () { return onPickPrivacyTier('summary') },
              }, t.settingsPrivacySummary))),
          renderSwitchRow(
            'decisionLogEnabled',
            t.decisionLog,
            t.decisionLogHint,
            decisionLogEnabled,
            'toggle-decision-log',
            onToggleDecisionLog,
          ))),
      failed
        ? h('div', { className: 'ca-settingsError', role: 'alert', 'data-settings-error': 'true' }, t.failed)
        : null)
  }
}
