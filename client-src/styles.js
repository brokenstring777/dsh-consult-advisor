// consult-advisor 前端样式与横向滚动辅助（由 scripts/build-client.mjs 拼入 client.js）。

var CSS = [
  // 仅做位移/缩放，不淡入：弹窗从第一帧起就完全不透明，不会在动画期间透出下层文字。
  '@keyframes ca-pop-in{from{transform:translateY(4px) scale(.985)}to{transform:translateY(0) scale(1)}}',
  '@keyframes ca-effort-in{from{opacity:0;transform:translateY(-2px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}',
  // ---- 设置页基础排版与控件（对齐 DSH 原生设置设计令牌） ----
  '.ca-card{display:flex;flex-direction:column;gap:16px;padding:4px 0 12px}',
  '.ca-row{display:flex;justify-content:space-between;align-items:center;gap:24px}',
  '.ca-heroCard{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 14px;border-radius:var(--dsw-radius-md,12px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,rgba(127,127,127,.04)))}',
  '.ca-heroCard[data-state="on"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1)) 48%,var(--dsw-alias-settings-card-fill,transparent))}',
  '.ca-heroCard[data-state="warn"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 35%,transparent)}',
  '.ca-heroLeft{display:flex;align-items:flex-start;gap:10px;min-width:0;flex:1}',
  '.ca-statusDot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px;background:var(--dsw-alias-state-idle-primary,#888)}',
  '.ca-statusDot[data-state="on"]{background:var(--dsw-alias-state-success-primary,#10b981);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary,#10b981) 20%,transparent)}',
  '.ca-statusDot[data-state="warn"]{background:var(--dsw-alias-state-warn-primary,#f59e0b);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 20%,transparent)}',
  '.ca-section{display:flex;flex-direction:column;gap:10px;padding-top:14px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
  '.ca-title{font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-advanced>summary{cursor:pointer;list-style-position:inside}',
  '.ca-advanced[open]>summary{margin-bottom:4px}',
  '.ca-sessionScope{padding:8px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}',
  '.ca-capsuleOverrideDot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-hint{color:var(--dsw-alias-label-secondary,#777);margin-top:3px;font-size:12px;line-height:18px;max-width:600px}',
  '.ca-enableNotice{margin-top:6px;padding:6px 8px;border-radius:var(--dsw-radius-sm,8px);font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary,#555);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.06))}',
  '.ca-enableNoticeWarn{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:rgba(245,158,11,.1);border:.5px solid rgba(245,158,11,.28)}',
  '.ca-warnBanner{padding:7px 10px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:rgba(245,158,11,.1);border:.5px solid rgba(245,158,11,.28)}',
  '.ca-settingBlock{display:flex;flex-direction:column;gap:8px}',
  '.ca-settingSubgroup{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;padding:10px 12px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.03))}',
  '.ca-inlineSwitch{display:inline-flex;align-items:center;gap:8px;flex:none}',
  '.ca-switchState{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-state-business-primary,#4c78ff);white-space:nowrap}',
  '.ca-switchState[data-on="false"]{color:var(--dsw-alias-label-tertiary,#777)}',
  '.ca-presetRows{display:flex;flex-direction:column;gap:10px}',
  '.ca-presetRow{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px}',
  '.ca-presetLabel{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#555);font-weight:500}',
  '.ca-catalogHelp{padding:0 10px 4px;max-width:none}',
  '.ca-catalogRetry{margin:4px 10px 8px;align-self:flex-start}',
  '.ca-capsuleNotice{margin:4px 2px 2px;padding:6px 8px;font-size:11.5px;line-height:17px}',
  '.ca-capsuleSendMode{margin:4px 2px 2px;font-size:11.5px;line-height:17px}',
  '.ca-notice{color:var(--dsw-alias-label-tertiary,#888);font-size:12px;line-height:18px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));padding-top:12px}',
  '.ca-switch{position:relative;display:inline-flex;flex:none;width:36px;height:20px;border-radius:999px;border:0;padding:0;cursor:pointer;background:var(--dsw-alias-border-l3,rgba(127,127,127,.35));transition:background .15s}',
  '.ca-switch[data-on="true"]{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:2px}',
  '.ca-switch:disabled{opacity:.5;cursor:default}',
  '.ca-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .15s}',
  '.ca-switch[data-on="true"] .ca-knob{transform:translateX(16px)}',
  '.ca-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:16px;font-weight:500;padding:5px 11px;border-radius:var(--dsw-radius-sm,8px);cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s}',
  '.ca-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
  '.ca-btn:disabled{opacity:.45;cursor:default}',
  '.ca-btnPrimary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 45%,transparent);background:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1));color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-btnPrimary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.12)),var(--dsw-alias-state-business-primary,#4c78ff) 8%)}',
  '.ca-btnRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
  '.ca-modelSummary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-radius:var(--dsw-radius-md,10px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.26));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.04))}',
  '.ca-modelSummaryMain{min-width:0;flex:1 1 200px;display:flex;flex-direction:column;gap:2px}',
  '.ca-modelSummaryName{font-size:13px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-modelSummarySub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#777);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-modeGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
  '@media (max-width:640px){.ca-modeGrid{grid-template-columns:1fr}}',
  '.ca-modeCard{display:flex;flex-direction:column;align-items:flex-start;gap:3px;padding:9px 11px;border-radius:var(--dsw-radius-md,10px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;text-align:left;cursor:pointer;transition:background .12s,border-color .12s}',
  '.ca-modeCard:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}',
  '.ca-modeCard[data-active="true"]{background:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1));border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 55%,transparent)}',
  '.ca-modeCard:disabled{opacity:.45;cursor:default}',
  '.ca-modeTitle{font-size:13px;line-height:18px;font-weight:600;color:inherit}',
  '.ca-modeCard[data-active="true"] .ca-modeTitle{color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-modeDesc{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#777)}',
  '.ca-segGroup{display:inline-flex;flex-wrap:wrap;gap:4px;padding:3px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
  '.ca-segBtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#777);font:inherit;font-size:12px;line-height:18px;padding:4px 11px;border-radius:var(--dsw-radius-xs,6px);cursor:pointer;white-space:nowrap;transition:background .12s,color .12s}',
  '.ca-segBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
  '.ca-segBtn[data-active="true"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
  '.ca-segBtn:disabled{opacity:.45;cursor:default}',
  '.ca-stepsRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.03))}',
  '.ca-stepsInputWrap{display:inline-flex;align-items:center;gap:6px}',
  '.ca-stepsInput{width:56px;font:inherit;font-size:12px;line-height:18px;padding:3px 6px;border-radius:var(--dsw-radius-xs,5px);border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.4));background:transparent;color:inherit;text-align:center;font-variant-numeric:tabular-nums}',
  '.ca-probeResult{font-size:12px;line-height:18px;padding:7px 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid transparent;word-break:break-word}',
  '.ca-probeOk{color:var(--dsw-alias-state-success-primary,#0a7);background:rgba(16,185,129,.09);border-color:rgba(16,185,129,.25)}',
  '.ca-probeFail{color:var(--dsw-alias-state-error-primary,#c33);background:rgba(239,68,68,.09);border-color:rgba(239,68,68,.25)}',
  '.ca-probePending{color:var(--dsw-alias-label-secondary,#777);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.07))}',
  '.ca-statsGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}',
  '.ca-statTile{display:flex;flex-direction:column;gap:2px;padding:9px 11px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.03))}',
  '.ca-statLabel{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#777)}',
  '.ca-statValue{font-size:13px;line-height:18px;font-weight:600;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-statSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#888);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}',
  '.ca-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;font-size:12px;line-height:16px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.12));border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24))}',
  '.ca-chipRemove{border:0;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 2px;opacity:.7}',
  '.ca-chipRemove:hover{opacity:1}',
  '.ca-inlinePicker{display:flex;flex-direction:column;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:var(--dsw-radius-md,10px);overflow:hidden;max-height:300px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.02))}',
  '.ca-error{color:var(--dsw-alias-state-error-primary,#c33);font-size:12px}',

  // ---- 对话框底部工具栏胶囊（对齐 DSH 原生模型触发器 ._9r0rkG_trigger） ----
  '.ca-capsuleWrap{position:relative;display:inline-flex;align-items:center;height:28px;min-width:0;max-width:100%}',
  '.ca-capsule{display:inline-flex;align-items:center;justify-content:center;flex:none;gap:3px;height:28px;min-width:28px;padding:0 6px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary,#3D3D3A);font:inherit;font-size:13px;font-weight:400;line-height:20px;cursor:pointer;transition:background-color .12s,color .12s;-webkit-user-select:none;user-select:none}',
  '.ca-capsule:hover:not(:disabled),.ca-capsule[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045));color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-capsule:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:1px}',
  '.ca-capsule:disabled{opacity:.5;cursor:not-allowed}',
  '.ca-capsule[data-state="on"]{color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-capsule[data-state="warn"]{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e))}',
  '.ca-capsuleIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;color:var(--dsw-alias-label-tertiary,#6D6B64);transition:color .12s}',
  '.ca-capsule[data-state="on"] .ca-capsuleIcon,.ca-capsule[aria-expanded="true"] .ca-capsuleIcon{color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-capsule[data-state="warn"] .ca-capsuleIcon{color:var(--dsw-alias-state-warn-primary,#f59e0b)}',
  '.ca-capsuleProvider{display:inline-flex;align-items:center;gap:4px;max-width:150px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-capsuleLabel{flex:none;white-space:nowrap}',
  '.ca-capsuleModel{flex:0 1 auto;min-width:0;max-width:128px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit;font-size:13px;font-weight:400}',
  '.ca-capsuleDot{flex:none;width:6px;height:6px;border-radius:50%;background-color:var(--dsw-static-neutral-400,#9ca3af)}',
  '.ca-capsuleDot[data-enabled-dot="true"],.ca-capsuleDot[data-dot-state="on"]{background-color:var(--dsw-alias-state-success-primary,#10b981)}',
  '.ca-capsuleDot[data-dot-state="off"]{background-color:var(--dsw-static-neutral-400,#9ca3af)}',
  '.ca-capsuleDot[data-dot-state="pending"],.ca-capsuleDot[data-dot-state="warn"]{background-color:var(--dsw-alias-state-warn-primary,#f59e0b)}',
  '.ca-capsuleCaret{flex:none;display:inline-flex;align-items:center;justify-content:center;transition:transform .15s}',
  '.ca-capsuleCaretOpen{transform:rotate(180deg)}',
  '@container (max-width:700px){.ca-capsuleCaret{display:none}.ca-capsuleModel{max-width:96px}}',
  '@container (max-width:520px){.ca-capsuleModel,.ca-capsuleLabel{display:none}.ca-capsule{padding:0 6px}}',

  // ---- 胶囊弹出菜单（对齐 DSH 原生模型选择器 ._9r0rkG_menu / settingsMenu） ----
  '.ca-pop{position:fixed;z-index:2147483000;box-sizing:border-box;width:min(248px,calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:min(380px,calc(100vh - 24px));max-height:min(380px,calc(100dvh - 24px));display:flex;flex-direction:column;padding:4px;border:0;border-radius:var(--dsw-radius-lg,10px);background-color:var(--dsw-menu-surface-fill,rgba(255,255,255,.96));background-image:none;backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));color:var(--dsw-alias-label-primary,#141413);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,#E8E6DC);box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px #E8E6DC,0 3px 8px 0 rgba(0,0,0,.04),0 0 20px 0 rgba(0,0,0,.05));overflow:hidden;animation:ca-pop-in .12s ease-out;transform-origin:left bottom;isolation:isolate;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2,rgba(127,127,127,.3));--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2,rgba(127,127,127,.5))}',
  'body[data-ds-dark-theme] .ca-pop{background-color:var(--dsw-menu-surface-fill,rgba(48,48,46,.96));color:var(--dsw-alias-label-primary,#FAF9F5);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,rgba(255,255,255,.12));box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px rgba(255,255,255,.14),0 3px 8px 0 rgba(0,0,0,.3),0 0 20px 0 rgba(0,0,0,.35))}',
  '.ca-popHeader{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb)}',
  '.ca-popHeaderLeft{display:flex;align-items:center;gap:6px;min-width:0;flex:1}',
  '.ca-popBackBtn{display:inline-flex;align-items:center;gap:4px;border:0;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;font-weight:600;padding:3px 6px 3px 2px;border-radius:8px;cursor:pointer}',
  '.ca-popBackBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}',
  '.ca-popTitle{font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-tertiary,#6b7280);white-space:nowrap}',
  '.ca-popBadge{font-size:11px;line-height:16px;padding:1px 7px;border-radius:999px;font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,#6b7280)}',
  '.ca-popBadge[data-state="on"]{background:rgba(76,120,255,.1);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-popBadge[data-state="warn"]{background:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.14));color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706))}',
  '.ca-popHeaderRight{flex:none;display:inline-flex;align-items:center;gap:6px}',
  '.ca-popTabs{flex:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin:6px 4px 2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.09))}',
  '.ca-popTab{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:18px;font-weight:500;padding:4px 8px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background .12s,color .12s}',
  '.ca-popTab:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
  '.ca-popTab[data-active="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
  '.ca-popTabCount{display:inline-flex;align-items:center;justify-content:center;min-width:15px;height:15px;padding:0 4px;border-radius:999px;font-size:10.5px;line-height:15px;font-weight:600;background:rgba(76,120,255,.14);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-summaryCard{display:flex;flex-direction:column;gap:4px;margin:2px 2px 0;padding:8px 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.22));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.05))}',
  '.ca-summaryCard[data-paused="true"]{border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.26));opacity:.92}',
  '.ca-summaryHead{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280);font-weight:600}',
  '.ca-summaryBody{display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary,inherit);font-weight:500}',
  '.ca-summarySep{color:var(--dsw-alias-label-tertiary,#9ca3af)}',
  '.ca-inlineTag{display:inline-flex;align-items:center;padding:0 5px;border-radius:999px;font-size:10.5px;line-height:15px;font-weight:500;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.12));color:var(--dsw-alias-label-secondary,#6b7280);white-space:nowrap}',
  '.ca-inlineTag[data-local="true"]{background:rgba(76,120,255,.12);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-toggleRow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 6px 4px}',
  '.ca-toggleRowMain{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
  '.ca-toggleRowTitle{font-size:12.5px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-toggleRowSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280)}',
  '.ca-foldBtn{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:6px 6px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:17px;font-weight:500;text-align:left;cursor:pointer;transition:background .12s}',
  '.ca-foldBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
  '.ca-foldBtnLeft{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
  '.ca-foldSub{font-size:11px;line-height:15px;font-weight:400;color:var(--dsw-alias-label-tertiary,#6b7280)}',
  '.ca-foldArrow{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);transition:transform .12s}',
  '.ca-foldArrow[data-open="true"]{transform:rotate(90deg)}',
  '.ca-foldBody{display:flex;flex-direction:column;gap:8px;padding:4px 6px 4px}',
  '.ca-brakeCard{display:flex;flex-direction:column;gap:6px;margin:2px;padding:10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid rgba(245,158,11,.32);background:rgba(245,158,11,.08)}',
  '.ca-brakeTitle{font-size:12.5px;line-height:18px;font-weight:600;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e))}',
  '.ca-brakeBody{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary,#4b5563)}',
  '.ca-crossScopeHint{margin-top:3px;padding:5px 8px;border-radius:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-business-primary,#4c78ff);background:rgba(76,120,255,.08)}',
  '.ca-fullWidthBtn{width:100%;justify-content:center;padding:5px 10px}',
  '.ca-popBody{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px 0 2px;display:flex;flex-direction:column;gap:4px}',
  '.ca-pillOptionRow{display:flex;align-items:center;gap:4px;border-radius:8px}',
  '.ca-pillOption{display:flex;flex:1;min-width:0;align-items:center;gap:9px;padding:7px 8px;border:0;border-radius:8px;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;transition:background .12s}',
  '.ca-pillOption:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}',
  '.ca-pillOption:disabled{opacity:.6;cursor:default}',
  '.ca-pillOption:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:-2px}',
  '.ca-pillOptionActive{background:rgba(76,120,255,.1)}',
  '.ca-pillDot{flex:none;width:7px;height:7px;border-radius:50%}',
  '.ca-pillDotOk{background:#22c55e}',
  '.ca-pillDotMissing{background:#9ca3af}',
  '.ca-pillDotWarn{background:#f59e0b}',
  '.ca-pillDotNeutral{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-pillOptionText{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
  '.ca-pillOptionName{font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-primary,#111827);line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-pillOptionSub{font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-popModelActions{flex:none;display:inline-flex;align-items:center;gap:4px;padding-right:4px}',
  '.ca-popMiniBtn{border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11px;line-height:16px;font-weight:500;padding:2px 8px;border-radius:999px;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,color .12s}',
  '.ca-popMiniBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827)}',
  '.ca-popMiniBtn:disabled{opacity:.45;cursor:default}',
  '.ca-popMiniBtnPrimary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 45%,transparent);background:rgba(76,120,255,.1);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-popSection{display:flex;flex-direction:column;gap:5px;padding:6px 6px 4px;border-top:.5px solid var(--dsw-alias-border-l2,#e5e7eb)}',
  '.ca-popSectionHead{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280);font-weight:600}',
  '.ca-popSeg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
  '.ca-popSeg.ca-popSegFour{grid-template-columns:repeat(4,minmax(0,1fr))}',
  '.ca-popSegTwo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
  '.ca-popSegBtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:18px;font-weight:500;padding:4px 6px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;transition:background .12s,color .12s}',
  '.ca-popSegBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
  '.ca-popSegBtn[data-active="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
  '.ca-popSegBtn:disabled{opacity:.45;cursor:default}',
  '.ca-popFooter{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 2px;border-top:.5px solid var(--dsw-alias-border-l2,#e5e7eb);font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280);font-variant-numeric:tabular-nums}',
  '.ca-popPickerWrap{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}',

  // ---- 共用模型浏览器列表样式（对齐 DSH 原生模型菜单） ----
  '.ca-menuSticky{flex:0 0 auto;display:flex;flex-direction:column;gap:4px;padding:4px 4px 3px;border-bottom:.5px solid var(--dsw-alias-border-l1,#E8E6DC)}',
  '.ca-menuList{flex:1 1 auto;min-height:48px;overflow-y:auto;padding:2px 0}',
  '.ca-menuSearchWrap{position:relative;display:flex;align-items:center}',
  '.ca-menuSearch{width:100%;box-sizing:border-box;font:inherit;font-size:13px;line-height:18px;padding:5px 28px 5px 8px;border-radius:var(--dsw-radius-md,8px);border:.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.04));color:inherit;outline:none}',
  '.ca-menuSearch:focus{border-color:var(--dsw-alias-border-l4,#B0AEA5);background:transparent}',
  '.ca-menuSearchClear{position:absolute;right:4px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary,#6D6B64);cursor:pointer;font-size:13px;line-height:1}',
  '.ca-menuSearchClear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.06))}',
  '.ca-menuEffortBar{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
  '.ca-menuEffortLabel{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);margin-right:2px;white-space:nowrap;font-weight:600}',
  '.ca-menuEffortPill{flex:none;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;color:inherit;font:inherit;font-size:11px;line-height:16px;padding:2px 8px;border-radius:999px;cursor:pointer}',
  '.ca-menuEffortPill:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
  '.ca-menuEffortPill[data-selected="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(20,20,19,.08));color:var(--dsw-alias-label-primary,#141413);font-weight:500;border-color:var(--dsw-alias-border-l3,#CCCBC8)}',
  '.ca-menuEffortPill:disabled{opacity:.45;cursor:default}',
  '.ca-hStrip{display:flex;align-items:center;gap:2px;min-width:0}',
  '.ca-scrollBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:22px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary,#6D6B64);cursor:pointer;font-size:13px;line-height:1;padding:0}',
  '.ca-scrollBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.06));color:inherit}',
  '.ca-menuTabs{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:3px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
  '.ca-menuTab{flex:none;white-space:nowrap;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#6D6B64);font:inherit;font-size:11.5px;line-height:16px;padding:3px 7px;border-radius:var(--dsw-radius-sm,6px);cursor:pointer}',
  '.ca-menuTab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045));color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-menuTab[data-active="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(20,20,19,.08));color:var(--dsw-alias-label-primary,#141413);font-weight:500}',
  '.ca-menuGroupLabel{font-size:11px;line-height:16px;font-weight:500;color:var(--dsw-alias-label-tertiary,#6D6B64);padding:6px 8px 2px}',
  '.ca-menuItem{box-sizing:border-box;display:flex;width:100%;min-height:34px;align-items:center;gap:6px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:18px;font-weight:400;padding:5px 8px;cursor:pointer;text-align:left;outline:none;transition:background-color .1s}',
  '.ca-menuItem:hover,.ca-menuItem:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
  '.ca-menuItem[data-selected="true"]{background:transparent;color:var(--dsw-alias-label-primary,inherit);font-weight:400}',
  '.ca-menuItem[data-selected="true"]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
  '.ca-menuItemProvider{flex:none;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:12px}',
  '.ca-menuItemName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-menuWarnTag{flex:none;font-size:10.5px;line-height:16px;padding:1px 6px;border-radius:999px;white-space:nowrap;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.12))}',
  '.ca-menuCheck{flex:0 0 14px;display:grid;place-items:center;color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-menuCheck svg{width:14px;height:14px;display:block}',
  '.ca-menuNotice{flex:none;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:11px;line-height:15px;padding:4px 6px}',
  '.ca-reviewRow{min-width:0;margin:2px 0}',
  '.ca-reviewRowFailed .ca-reviewTitle{color:var(--dsw-alias-state-danger,#b42318)}',
  '.ca-reviewRowFailed .ca-reviewIcon{color:var(--dsw-alias-state-danger,#b42318)}',
  '.ca-reviewRowPartial .ca-reviewTitle{color:var(--dsw-alias-state-warning,#9a6700)}',
  '.ca-reviewFailureKind{flex:none;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px}',
  '.ca-reviewRowBtn{display:flex;align-items:center;width:100%;min-width:0;gap:6px;padding:0;border:0;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px));text-align:left;cursor:pointer}',
  '.ca-reviewRowBtn:hover{color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-reviewIcon{flex:none;color:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-reviewTitle{flex:none;font-weight:500}',
  '.ca-reviewSep{flex:none;width:2px;height:2px;margin:0 2px;border-radius:1px;background:var(--dsw-alias-label-caption,#9ca3af)}',
  '.ca-reviewRoute{flex:none;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px}',
  '.ca-reviewPreview{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12.5px}',
  '.ca-reviewChevron{flex:none;color:var(--dsw-alias-label-secondary,#6b7280);transition:transform .12s ease}',
  '.ca-reviewBody{box-sizing:border-box;width:calc(100% - 20px);max-height:200px;margin:4px 0 6px 20px;padding:10px 12px;overflow:auto;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-markdown-code-block,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#374151);font-size:12.5px;line-height:18px;white-space:pre-wrap;word-break:break-word}',
  '.ca-reviewActions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:0 0 2px 20px}',
  '.ca-reviewActionBtn{padding:1px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.24));border-radius:999px;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11.5px;line-height:18px;cursor:pointer}',
  '.ca-reviewActionBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-reviewActionNotice{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;line-height:18px}',
  '.ca-revisionTail{display:flex;flex-direction:column;gap:6px;padding:7px 10px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-secondary,rgba(127,127,127,.04));font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#4b5563)}',
  '.ca-revisionHeader{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
  '.ca-revisionLabel{font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-revisionTailFailed .ca-revisionLabel{color:var(--dsw-alias-state-danger,#b42318)}',
  '.ca-revisionResponded{color:var(--dsw-alias-label-tertiary,#6b7280)}',
  '.ca-revisionFailures{color:var(--dsw-alias-state-warning,#9a6700);font-variant-numeric:tabular-nums}',
  '.ca-revisionRoute{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280)}',
  '.ca-revisionCount{color:var(--dsw-alias-label-tertiary,#6b7280);font-variant-numeric:tabular-nums}',
  '.ca-revisionToggle{margin-left:auto;padding:1px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.24));border-radius:999px;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11.5px;line-height:18px;cursor:pointer}',
  '.ca-revisionToggle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-revisionBody{padding:8px 10px;border-radius:8px;background:var(--dsw-alias-markdown-code-block,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#374151);font-size:12.5px;line-height:18px;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto}',
  '.ca-activityPanel,.ca-activitySection{display:flex;flex-direction:column;gap:4px;padding:6px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-secondary,rgba(127,127,127,.04));font-size:11.5px;line-height:16px}',
  '.ca-activityRow{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
  '.ca-activityPhase,.ca-activityState{display:inline-flex;align-items:center;padding:0 6px;border-radius:999px;font-size:11px;font-weight:500;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-activityRow[data-activity="quiet"] .ca-activityState{color:var(--dsw-alias-state-warning,#9a6700)}',
  '.ca-activityMeta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary,#4b5563);font-variant-numeric:tabular-nums}',
  '.ca-activityTimeout{color:var(--dsw-alias-state-danger,#b42318);font-size:11px}',
].join('') + [
  // ---- 胶囊单页弹窗（.ca-pop / .ca-popSingle）内部样式：1:1 对齐 DSH 原生模型菜单 ._9r0rkG_* ----
  '.ca-pop *{box-sizing:border-box}',
  '.ca-pop.ca-popSingle{width:min(248px,calc(100vw - 24px));max-width:calc(100vw - 24px);min-width:0;padding:4px;border-radius:var(--dsw-radius-lg,10px)}',
  '.ca-pop.ca-popSingle.ca-popModel{width:min(300px,calc(100vw - 24px))}',
  '.ca-popMenuList{display:flex;flex-direction:column;gap:0;min-width:0}',
  '.ca-popCell{box-sizing:border-box;width:100%;min-width:0;height:34px;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary,#141413);font:inherit;font-size:13px;line-height:20px;font-weight:400;text-align:left;cursor:pointer;outline:none;transition:background-color .1s}',
  '.ca-popCellStatic{cursor:default}',
  '.ca-popCell:not(.ca-popCellStatic):hover:not(:disabled),.ca-popCell:not(.ca-popCellStatic):focus-visible{background-color:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
  '.ca-popCell:disabled{opacity:.48;cursor:not-allowed}',
  '.ca-popCellLabel{flex:none;white-space:nowrap;color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-popCellValue{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:13px;line-height:20px;font-weight:400}',
  '.ca-popCellChevron{flex:none;width:12px;height:12px;color:var(--dsw-alias-label-tertiary,#6D6B64)}',
  '.ca-menuHeader{flex:none;display:flex;align-items:center;padding:2px 2px 4px;margin-bottom:2px;border-bottom:.5px solid var(--dsw-alias-border-l1,#E8E6DC)}',
  '.ca-menuBackBtn{display:inline-flex;align-items:center;gap:4px;width:100%;min-width:0;height:30px;padding:0 6px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary,#141413);font:inherit;font-size:13px;line-height:18px;font-weight:400;text-align:left;cursor:pointer;outline:none;transition:background-color .1s}',
  '.ca-menuBackBtn:hover,.ca-menuBackBtn:focus-visible{background-color:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
  '.ca-menuBackText{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.ca-subList{display:flex;flex-direction:column;gap:0;min-width:0;max-height:min(320px,calc(100vh - 96px));max-height:min(320px,calc(100dvh - 96px));overflow-y:auto;overflow-x:hidden}',
  '.ca-menuOption{box-sizing:border-box;width:100%;min-width:0;min-height:34px;display:flex;align-items:center;gap:6px;padding:5px 8px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary,#141413);font:inherit;text-align:left;cursor:pointer;outline:none;transition:background-color .1s}',
  '.ca-menuOption:hover:not(:disabled),.ca-menuOption:focus-visible{background-color:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
  '.ca-menuOption:disabled{color:var(--dsw-alias-label-dimmed,#9ca3af);cursor:default}',
  '.ca-menuOptionCopy{display:flex;flex-direction:column;gap:2px;flex:1 1 0%;min-width:0}',
  '.ca-subList[data-menu="strategy"] .ca-menuOption{padding:7px 8px}',
  '.ca-menuOptionName{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:400;color:inherit}',
  '.ca-menuOptionDesc{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;line-height:15px;font-weight:400;color:var(--dsw-alias-label-tertiary,#6D6B64)}',
  '.ca-menuOptionCheck{flex:0 0 14px;display:grid;place-items:center;color:var(--dsw-alias-label-primary,#141413)}',
  '.ca-menuOptionCheck svg{width:14px;height:14px;display:block}',
  '.ca-popSingle .ca-capsuleNotice{margin:2px 4px 4px;padding:6px 8px;border-radius:var(--dsw-radius-md,8px);font-size:11.5px;line-height:16px}',
  '.ca-popSingle .ca-capsuleNotice.ca-hint{color:var(--dsw-alias-label-secondary,#3D3D3A);background-color:var(--dsw-alias-bg-module-platform,rgba(20,20,19,.045));border:0}',
  '.ca-popSingle .ca-capsuleNotice.ca-hint[data-hint="need-model"],.ca-popSingle .ca-capsuleNotice.ca-hint[data-hint="need-model-before-enable"]{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ca-pop .ca-warnBanner{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background-color:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.12));border:0}',
  '.ca-pop .ca-hint{color:var(--dsw-alias-label-tertiary,#6D6B64);margin-top:0}',
  '.ca-popCell:focus-visible,.ca-menuBackBtn:focus-visible,.ca-menuOption:focus-visible,.ca-menuItem:focus-visible,.ca-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:-1px}',
  '.ca-catalogStatus{padding:6px 8px;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:12px;line-height:18px;white-space:normal}',
  // 开关：对齐 DSH 原生 .PoE2lq_switch（36×20，2px 内边距，16×16 滑块）。
  '.ca-switch{box-sizing:border-box;width:36px;height:20px;padding:2px;background:var(--dsw-alias-border-l3,#CCCBC8)}',
  'body[data-ds-dark-theme] .ca-switch{background:var(--dsw-alias-border-l3,#4A4843)}',
  '.ca-switch[aria-checked="true"],.ca-switch[data-on="true"]{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4c78ff))}',
  'body[data-ds-dark-theme] .ca-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4c78ff))}',
  '.ca-switchKnob{position:absolute;top:2px;left:2px;display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb,#fff);box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .12s}',
  '.ca-switch[aria-checked="true"] .ca-switchKnob,.ca-switch[data-on="true"] .ca-switchKnob{transform:translateX(16px)}',
  '.ca-pop .ca-switch:disabled{opacity:.42;cursor:not-allowed}',
  // 深色主题对比度覆盖
  'body[data-ds-dark-theme] .ca-pop .ca-warnBanner{color:#fcd34d;background-color:rgba(245,158,11,.16)}',
  'body[data-ds-dark-theme] .ca-pop .ca-hint{color:var(--dsw-alias-label-tertiary,#9C9A92)}',
  'body[data-ds-dark-theme] .ca-popSingle .ca-capsuleNotice.ca-hint{color:var(--dsw-alias-label-secondary,#C2C0B6);background-color:rgba(255,255,255,.06)}',
  '@media (prefers-reduced-motion:reduce){.ca-pop{animation:none}.ca-switch,.ca-switchKnob,.ca-popCell,.ca-menuBackBtn,.ca-menuOption,.ca-menuItem{transition:none}}',
  '@media (max-width:300px){.ca-pop.ca-popSingle{padding:3px;border-radius:var(--dsw-radius-md,8px)}}',
  // ---- 设置页「顾问」小节（对齐 DSH 原生设置页卡片与开关风格，仅 4 项全局高级配置） ----
  '.ca-settingsPage{display:flex;flex-direction:column;gap:16px;padding:4px 0 16px;color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-settingsIntro{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary,#6b7280)}',
  '.ca-settingsGroup{display:flex;flex-direction:column;gap:8px}',
  '.ca-settingsGroupLabel{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary,#6b7280);padding:0 2px}',
  '.ca-settingsCard{display:flex;flex-direction:column;border-radius:var(--dsw-radius-md,12px);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,transparent));overflow:hidden}',
  'body[data-ds-dark-theme] .ca-settingsCard{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.12));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,rgba(255,255,255,.03)))}',
  '.ca-settingsRow{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:14px 16px;min-width:0}',
  '.ca-settingsRow+.ca-settingsRow{border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}',
  'body[data-ds-dark-theme] .ca-settingsRow+.ca-settingsRow{border-top-color:var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
  '@media (max-width:520px){.ca-settingsRow{flex-wrap:wrap;gap:12px}}',
  '.ca-settingsRowCopy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 200px}',
  '.ca-settingsRowTitle{font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
  '.ca-settingsRowHint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#6b7280)}',
  '.ca-settingsSwitch{position:relative;display:inline-flex;flex:none;box-sizing:border-box;width:36px;height:20px;padding:2px;border:0;border-radius:999px;cursor:pointer;background:var(--dsw-alias-border-l3,#CCCBC8);transition:background-color .15s}',
  'body[data-ds-dark-theme] .ca-settingsSwitch{background:var(--dsw-alias-border-l3,#4A4843)}',
  '.ca-settingsSwitch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4c78ff))}',
  'body[data-ds-dark-theme] .ca-settingsSwitch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
  '.ca-settingsSwitch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:2px}',
  '.ca-settingsSwitch:disabled{opacity:.45;cursor:not-allowed}',
  '.ca-settingsSwitchKnob{position:absolute;top:2px;left:2px;display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb,#fff);box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .15s}',
  'body[data-ds-dark-theme] .ca-settingsSwitchKnob{background:#fff}',
  '.ca-settingsSwitch[aria-checked="true"] .ca-settingsSwitchKnob{transform:translateX(16px)}',
  '.ca-settingsSeg{display:inline-flex;flex:none;flex-wrap:wrap;gap:2px;padding:3px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
  'body[data-ds-dark-theme] .ca-settingsSeg{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.12));background:var(--dsw-alias-bg-module-platform,rgba(255,255,255,.06))}',
  '.ca-settingsSegBtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:18px;font-weight:400;padding:4px 11px;border-radius:var(--dsw-radius-xs,6px);cursor:pointer;white-space:nowrap;transition:background-color .12s,color .12s,box-shadow .12s}',
  '.ca-settingsSegBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
  '.ca-settingsSegBtn[data-active="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,inherit);font-weight:500;box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(0,0,0,.08)),0 1px 2px rgba(0,0,0,.08)}',
  'body[data-ds-dark-theme] .ca-settingsSegBtn[data-active="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(255,255,255,.14));color:var(--dsw-alias-label-primary,#faf9f5);box-shadow:0 0 0 .5px var(--dsw-alias-border-l3,rgba(255,255,255,.2)),0 1px 2px rgba(0,0,0,.28)}',
  '.ca-settingsSegBtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:-1px}',
  '.ca-settingsSegBtn:disabled{opacity:.45;cursor:not-allowed}',
  '.ca-settingsNotice{padding:8px 12px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#6b7280);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.06));border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
  'body[data-ds-dark-theme] .ca-settingsNotice{color:var(--dsw-alias-label-secondary,#c2c0b6);background:var(--dsw-alias-bg-module-platform,rgba(255,255,255,.06));border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.12))}',
  '.ca-settingsError{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#c33)}',
  'body[data-ds-dark-theme] .ca-settingsError{color:var(--dsw-alias-state-error-primary,#f87171)}',
  '@media (prefers-reduced-motion:reduce){.ca-settingsSwitch,.ca-settingsSwitchKnob,.ca-settingsSegBtn{transition:none}}',
].join('')

function ensureCss() {
  if (typeof document === 'undefined') return
  var id = 'dsh-consult-advisor/ui.css'
  if (document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') !== null) return
  var tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-consult-advisor'
  tag.dataset.pluginCss = id
  tag.textContent = CSS
  document.head.appendChild(tag)
}

function attachHScroll(el) {
  if (el === null || el === undefined || typeof el.addEventListener !== 'function') return
  if (el.__caHScrollAttached) return
  el.__caHScrollAttached = true

  el.addEventListener('wheel', function (event) {
    if (el.scrollWidth <= el.clientWidth) return
    var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
    if (delta === 0) return
    el.scrollLeft += delta
    event.preventDefault()
    event.stopPropagation()
  }, { passive: false })

  var moved = false
  el.addEventListener('mousedown', function (event) {
    if (event.button !== 0 || el.scrollWidth <= el.clientWidth) return
    var startX = event.clientX
    var startLeft = el.scrollLeft
    moved = false
    var onMove = function (moveEvent) {
      var dx = moveEvent.clientX - startX
      if (Math.abs(dx) > 4) moved = true
      if (moved) el.scrollLeft = startLeft - dx
    }
    var onUp = function () {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      setTimeout(function () { moved = false }, 0)
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }
  })

  el.addEventListener('click', function (event) {
    if (!moved) return
    moved = false
    event.preventDefault()
    event.stopPropagation()
  }, true)
}

function stepScroll(event, delta) {
  var btn = event.currentTarget
  var strip = btn && btn.parentElement ? btn.parentElement.querySelector('.ca-menuEffortBar, .ca-menuTabs') : null
  if (strip) strip.scrollLeft += delta
}
