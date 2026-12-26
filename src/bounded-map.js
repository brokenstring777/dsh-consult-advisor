/**
 * 有界 Map / Set 写入小工具：新增键（值）前若已达上限，先淘汰最早插入的键。
 * 用于进程级索引容器，避免长驻进程缓慢泄漏；已存在键的更新不触发淘汰。
 */

/**
 * 有界写入 Map。
 * @param {Map} map 目标 Map。
 * @param {*} key 键。
 * @param {*} value 值。
 * @param {number} maxSize 最大条数（>=1）。
 */
export function setBounded(map, key, value, maxSize) {
  if (!map.has(key) && map.size >= maxSize) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, value)
}

/**
 * 有界写入 Set（满员时先淘汰最旧值；重复值不重复占位）。
 * @param {Set} set 目标 Set。
 * @param {*} value 要加入的值。
 * @param {number} maxSize 最大条数（>=1）。
 */
export function addBounded(set, value, maxSize) {
  if (set.has(value)) {
    // 刷新插入顺序，使最近使用的项不被优先淘汰。
    set.delete(value)
    set.add(value)
    return
  }
  while (set.size >= maxSize && set.size > 0) {
    const oldest = set.values().next().value
    if (oldest === undefined) break
    set.delete(oldest)
  }
  set.add(value)
}
