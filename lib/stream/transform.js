const StreamError = require('../errors')
const { callHook } = require('../utils')
const { READ_DONE, READ_ENDING, READ_NEEDS_PUSH } = require('../constants')

module.exports = function Transform(Base) {
  return class Transform extends Base {
    constructor(opts) {
      super(opts)

      this._transformData = null
      this._afterTransform = afterTransform.bind(this)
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
        (this._state & (READ_NEEDS_PUSH | READ_ENDING | READ_DONE)) === 0

      if (waits) {
        this._transformData = chunk
      } else {
        this._transform(chunk, 'buffer', this._afterTransform)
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
      return this._transformData !== null
    }

    _cancelWrite() {
      if (this._transformData === null) return

      this._transformData = null
      this._writableState.afterWrite(this._error || StreamError.STREAM_DESTROYED())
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
  const data = stream._transformData
  if (data === null) return

  stream._transformData = null

  callHook((cb) => stream._transform(data, 'buffer', cb), stream._afterTransform)
}

function afterTransform(err, data) {
  if (!err && data !== undefined && data !== null) this.push(data)
  this._writableState.afterWrite(err)
}
