import { validateDag } from './dag.js'
import { initNodeStates } from './state.js'

export async function runWorkflow(spec) {
  validateDag(spec.nodes)
  const states = initNodeStates(spec.nodes)
  for (const node of spec.nodes) {
    const st = states.get(node.id)
    st.attempts = 1
    st.value = await node.run({ attempt: 1 })
    st.status = 'succeeded'
  }
  return { status: 'succeeded', nodes: Object.fromEntries(states), maxObservedConcurrency: 1 }
}
