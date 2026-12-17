/**
 * 客户端测试用的假宿主与假 React（`tests/client.test.js` 与冒烟验证脚本共用）。
 *
 * 这里刻意**不**依赖真实 React：客户端 bundle 只 `require('react')`，所以只要
 * 提供 createElement / useState / useEffect / useSyncExternalStore 四个钩子，
 * 就能把整棵组件树以纯对象的形态渲染出来，断言也更好写。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = path.resolve(HERE, '../client.js')

/**
 * 加载 client.js 并注入假 React 与假 window.__ModuleLoader__。
 * @param {object} react 假 React 实现。
 * @param {object} extraGlobals 额外注入的全局变量。
 * @returns {object} client 模块导出。
 */
export function loadClientModule(react, extraGlobals = {}) {
  let loaded
  const sandbox = {
    console,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    JSON,
    setTimeout,
    clearTimeout,
    window: {
      __ModuleLoader__: {
        load(entry) { loaded = entry },
      },
      location: { origin: 'http://127.0.0.1:3000' },
    },
    ...extraGlobals,
  }
  const source = fs.readFileSync(CLIENT_PATH, 'utf8')
  vm.runInNewContext(source, sandbox, { filename: CLIENT_PATH })
  assert.ok(loaded && typeof loaded.factory === 'function', 'client.js should call __ModuleLoader__.load')
  return loaded.factory(specifier => {
    if (specifier === 'react') return react
    throw new Error(`unexpected require: ${specifier}`)
  })
}

/**
 * 忠实模拟 Cordis 的 inject + effect 语义：
 * `effect(fn)` 会立即执行 `fn`，仅把返回值注册为清理闭包。
 * @returns {object} 假 Cordis 上下文与服务注入工具。
 */
export function createCordisLikeCtx() {
  const services = new Map()
  const waiters = []
  const disposers = []

  const trySatisfy = waiter => {
    if (waiter.active) return
    if (!waiter.deps.every(dep => services.has(dep))) return
    waiter.active = true
    const scope = {
      effect(fn) {
        const cleanup = fn()
        if (typeof cleanup === 'function') disposers.push(cleanup)
        return cleanup ?? (() => {})
      },
    }
    for (const dep of waiter.deps) {
      const rootKey = dep.split('.')[0]
      if (!(rootKey in scope)) scope[rootKey] = services.get(dep) ?? services.get(rootKey)
    }
    waiter.cb(scope)
  }

  return {
    provide(name, value) {
      services.set(name, value)
      for (const waiter of waiters) trySatisfy(waiter)
    },
    inject(deps, cb) {
      const waiter = { deps, cb, active: false }
      waiters.push(waiter)
      trySatisfy(waiter)
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') disposers.push(cleanup)
      return cleanup ?? (() => {})
    },
    dispose() {
      for (const cleanup of disposers.splice(0)) cleanup()
    },
  }
}

/**
 * 极简 React hook 驱动器，支持多次 render、useState、useEffect、useSyncExternalStore。
 * @returns {object} React API + 渲染辅助。
 */
export function createReactHarness() {
  let currentStates = []
  let currentEffects = []
  let stateCursor = 0
  let effectCursor = 0
  let pendingEffects = []
  let activeSubs = []
  let activeComponent = null
  let activeProps = null

  const createElement = (type, props, ...children) => ({ type, props, children })

  const useState = initial => {
    const idx = stateCursor++
    if (!(idx in currentStates)) currentStates[idx] = initial
    const setState = updater => {
      const prev = currentStates[idx]
      const next = typeof updater === 'function' ? updater(prev) : updater
      if (!Object.is(prev, next)) {
        currentStates[idx] = next
      }
    }
    return [currentStates[idx], setState]
  }

  const useEffect = (fn, deps) => {
    const idx = effectCursor++
    const prev = currentEffects[idx]
    const changed = prev === undefined
      || deps === undefined
      || deps.length !== prev.deps.length
      || deps.some((d, i) => !Object.is(d, prev.deps[i]))
    if (changed) {
      pendingEffects.push(() => {
        prev?.cleanup?.()
        const cleanup = fn()
        currentEffects[idx] = { deps: deps ? [...deps] : undefined, cleanup }
      })
    }
  }

  const useSyncExternalStore = (subscribe, getSnapshot) => {
    const unsub = subscribe(() => {})
    if (typeof unsub === 'function') activeSubs.push(unsub)
    return getSnapshot()
  }

  const render = (Component, props = {}) => {
    activeComponent = Component
    activeProps = props
    for (const unsub of activeSubs.splice(0)) unsub()
    stateCursor = 0
    effectCursor = 0
    pendingEffects = []
    const tree = activeComponent(activeProps)
    for (const run of pendingEffects.splice(0)) run()
    return tree
  }

  return {
    react: { createElement, useState, useEffect, useSyncExternalStore },
    render,
    rerender: () => render(activeComponent, activeProps),
    unmount() {
      for (const unsub of activeSubs.splice(0)) unsub()
      for (const eff of currentEffects) eff?.cleanup?.()
      currentStates = []
      currentEffects = []
      stateCursor = 0
      effectCursor = 0
      activeComponent = null
      activeProps = null
    },
  }
}

/**
 * 收集节点树里的所有文本片段。
 * @param {object} node 节点。
 * @returns {string[]} 文本片段。
 */
export function collectText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(collectText)
  return collectText(node.children)
}

/**
 * 在节点树里找出所有满足条件的节点。
 * @param {object} node 节点。
 * @param {(node: object) => boolean} predicate 条件。
 * @param {object[]} out 收集结果。
 * @returns {object[]} 命中的节点。
 */
export function findNodes(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  findNodes(node.children, predicate, out)
  return out
}

/** 让出一个事件循环，好让 Promise 回调跑完。 */
export const flush = () => new Promise(resolve => setTimeout(resolve, 0))
