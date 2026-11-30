const kHighWaterMark = Symbol('highWaterMark')

exports.countSize = function size() {
  return 1
}

const byteLengthSize = function size(chunk) {
  return chunk.byteLength
}

// https://streams.spec.whatwg.org/#countqueuingstrategy
exports.CountQueuingStrategy = class CountQueuingStrategy {
  constructor(init) {
    this[kHighWaterMark] = requireHighWaterMark(init)
  }

  get [Symbol.toStringTag]() {
    return 'CountQueuingStrategy'
  }

  get highWaterMark() {
    return this[kHighWaterMark]
  }

  get size() {
    return exports.countSize
  }
}

// https://streams.spec.whatwg.org/#bytelengthqueuingstrategy
exports.ByteLengthQueuingStrategy = class ByteLengthQueuingStrategy {
  constructor(init) {
    this[kHighWaterMark] = requireHighWaterMark(init)
  }

  get [Symbol.toStringTag]() {
    return 'ByteLengthQueuingStrategy'
  }

  get highWaterMark() {
    return this[kHighWaterMark]
  }

  get size() {
    return byteLengthSize
  }
}

// https://streams.spec.whatwg.org/#validate-and-normalize-high-water-mark
exports.extractHighWaterMark = function extractHighWaterMark(strategy, defaultHighWaterMark) {
  const value = strategy === null ? undefined : strategy.highWaterMark

  if (value === undefined) return defaultHighWaterMark

  const highWaterMark = Number(value)

  if (Number.isNaN(highWaterMark) || highWaterMark < 0) {
    throw new RangeError('High water mark must be a non-negative number')
  }

  return highWaterMark
}

// https://streams.spec.whatwg.org/#make-size-algorithm-from-size-function
exports.extractSizeAlgorithm = function extractSizeAlgorithm(strategy) {
  const size = strategy === null ? undefined : strategy.size

  if (size === undefined || size === exports.countSize) return exports.countSize

  if (typeof size !== 'function') throw new TypeError('Size must be a function')

  return (chunk) => {
    const result = Number(size(chunk))

    if (!(result >= 0) || result === Infinity) {
      throw new RangeError('Chunk size must be a finite, non-negative number')
    }

    return result
  }
}

function requireHighWaterMark(init) {
  const value = typeof init === 'object' && init !== null ? init.highWaterMark : undefined

  if (value === undefined) throw new TypeError('High water mark is required')

  return Number(value)
}
