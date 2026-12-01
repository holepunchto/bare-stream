const StreamError = require('./errors')

exports.countSize = function size() {
  return 1
}

exports.byteLengthSize = function size(chunk) {
  return chunk.byteLength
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

// The options shared by both sides win over those of one side.
exports.highWaterMarkOf = function highWaterMarkOf(shared, side, objectMode) {
  const highWaterMark = shared ?? side ?? (objectMode ? 16 : 65536)

  if (typeof highWaterMark !== 'number' || !(highWaterMark >= 0)) {
    throw StreamError.INVALID_ARGUMENT('The high water mark must be a non-negative number')
  }

  return highWaterMark
}
