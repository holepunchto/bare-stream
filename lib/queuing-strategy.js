const { countSize, byteLengthSize } = require('./queuing')

const kHighWaterMark = Symbol('highWaterMark')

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
    return countSize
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

function requireHighWaterMark(init) {
  const value = typeof init === 'object' && init !== null ? init.highWaterMark : undefined

  if (value === undefined) throw new TypeError('High water mark is required')

  return Number(value)
}
