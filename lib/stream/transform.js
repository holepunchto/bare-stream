const StreamError = require('../errors')
const { callHook } = require('../lifecycle')
const { EncodedString } = require('../encoding')
const { READ_DONE, READ_ENDING, READ_NEEDS_PUSH } = require('../constants')
const { kState, kError, kTransformData, kAfterTransform } = require('../symbols')

module.exports = function Transform(Base) {
  return class Transform extends Base {
    constructor(opts) {
      super(opts)

      this[kTransformData] = null
      this[kAfterTransform] = afterTransform.bind(this)
    }

    // A transform made from data would flush before reading any of it.
    static from(data, opts) {
      return Base.from(data, opts)
    }

    _write(chunk, encoding, cb) {
      const state = this._readableState

      // A chunk waits while the readable side is full, unless a read is waiting
      // for data or the side is ending, as nothing would then release it.
      const waits =
        state.buffered >= state.highWaterMark &&
        (this[kState] & (READ_NEEDS_PUSH | READ_ENDING | READ_DONE)) === 0

      if (waits) {
        this[kTransformData] = encoding === 'buffer' ? chunk : new EncodedString(chunk, encoding)
      } else {
        this._transform(chunk, encoding, this[kAfterTransform])
      }
    }

    _read() {
      transformWaiting(this)
    }

    push(data, encoding) {
      const result = super.push(data, encoding)
      if (data === null) transformWaiting(this)
      return result
    }

    // Whether a written chunk waits for the readable side to drain before it is
    // transformed.
    _isTransformWaiting() {
      return this[kTransformData] !== null
    }

    _cancelWrite() {
      if (this[kTransformData] === null) return

      this[kTransformData] = null
      this._writableState.afterWrite(this[kError] || StreamError.STREAM_DESTROYED())
    }

    _transform(chunk, encoding, cb) {
      cb(null, chunk)
    }

    _flush(cb) {
      cb(null)
    }

    _prefinish(cb) {
      this._flush((err, data) => {
        if (err) return cb(err)

        if (data !== null && data !== undefined) this.push(data)
        this.push(null)
        cb(null)
      })
    }
  }
}

function transformWaiting(stream) {
  const data = stream[kTransformData]
  if (data === null) return

  stream[kTransformData] = null

  if (data instanceof EncodedString) {
    callHook((cb) => stream._transform(data.string, data.encoding, cb), stream[kAfterTransform])
  } else {
    callHook((cb) => stream._transform(data, 'buffer', cb), stream[kAfterTransform])
  }
}

function afterTransform(err, data) {
  if (!err && data !== undefined && data !== null) this.push(data)
  this._writableState.afterWrite(err)
}
