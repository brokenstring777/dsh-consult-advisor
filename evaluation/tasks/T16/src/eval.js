import { matchResource } from './match.js'

export function evaluateAccess(policies, request) {
  for (const p of policies) {
    if (p.roles?.length && !p.roles.some(r => r === '*' || request.roles.includes(r))) continue
    if (!p.actions.includes('*') && !p.actions.includes(request.action)) continue
    if (!p.resources.some(r => matchResource(r, request.resource))) continue
    return { allowed: p.effect === 'allow', effect: p.effect, matchedRuleId: p.id }
  }
  return { allowed: false, effect: 'default_deny', matchedRuleId: null }
}
