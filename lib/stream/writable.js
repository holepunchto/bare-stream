const WritableState = require('../writable-state')
const StreamError = require('../errors')
const { toChunk, assertUtf8 } = require('../utils')
const { writableKind, hasInstance } = require('./kind')
const {
  DESTROY_STATUS,
  WRITE_BACKPRESSURE_STATUS,
  WRITE_CLOSED,
  WRITE_CORKED,
  WRITE_DONE,
  WRITE_FINISHING,
  WRITE_UNDRAINED
} = require('../constants')

module.exports = function Writable(Base) {
  return class Writable extends Base {
    static get [writableKind]() {
      return 0 // Compatibility version
    }

    static [Symbol.hasInstance](value) {
      return hasInstance(this, value, writableKind)
    }

    get [writableKind]() {
      return Writable[writableKind]
    }

    _createWritableState(opts) {
      return new WritableState(this, opts)
    }

    get writable() {
      return (this._state & WRITE_CLOSED) === 0
    }

    get writableEnded() {
      return (this._state & (WRITE_FINISHING | WRITE_DONE)) !== 0
    }

    get writableFinished() {
      return (this._state & WRITE_DONE) !== 0
    }

    get writableAborted() {
      return (this._state & DESTROY_STATUS) !== 0 && (this._state & WRITE_DONE) === 0
    }

    get writableLength() {
      return this._writableState.buffered
    }

    get writableHighWaterMark() {
      return this._writableState.highWaterMark
    }

    get writableObjectMode() {
      return this._writableState.objectMode
    }

    get writableNeedDrain() {
      return (this._state & (WRITE_UNDRAINED | WRITE_CLOSED)) === WRITE_UNDRAINED
    }

    get writableCorked() {
      return this._writableState.corked
    }

    cork() {
      this._writableState.corked++
      this._state |= WRITE_CORKED
    }

    uncork() {
      const state = this._writableState

      if (state.corked === 0 || --state.corked > 0) return

      this._state &= ~WRITE_CORKED
      state.kick()
    }

    _write(chunk, encoding, cb) {
      if (this._writev) this._writev([{ chunk, encoding }], cb)
      else cb(null)
    }

    _final(cb) {
      cb(null)
    }

    _prefinish(cb) {
      cb(null)
    }

    // Called on destroy, so that a write that waits for something the destroy
    // stops can fail rather than hold up the destroy.
    _cancelWrite() {}

    // Strings are always written as UTF-8.
    setDefaultEncoding(encoding) {
      assertUtf8(encoding)
      return this
    }

    write(chunk, encoding, cb) {
      const state = this._writableState

      if (typeof encoding === 'function') {
        cb = encoding
        encoding = null
      }

      if (chunk === null) throw StreamError.INVALID_ARGUMENT('May not write null values to stream')

      if ((this._state & WRITE_CLOSED) !== 0) {
        failClosed(this, cb)
        return false
      }

      chunk = toChunk(state, chunk, encoding)

      const result = state.push(chunk)

      if (cb) state.wait(cb, true)

      state.kick()

      return result
    }

    end(chunk, encoding, cb) {
      const state = this._writableState

      if (typeof chunk === 'function') {
        cb = chunk
        chunk = null
      } else if (typeof encoding === 'function') {
        cb = encoding
        encoding = null
      }

      // Ending a stream that is still finishing only waits for it.
      const finishing =
        (chunk === null || chunk === undefined) && (this._state & WRITE_CLOSED) === WRITE_FINISHING

      if ((this._state & WRITE_CLOSED) !== 0 && !finishing) {
        if (chunk !== null && chunk !== undefined) failClosed(this, cb)
        else if (cb) queueMicrotask(() => cb(closedError(this)))
        return this
      }

      if (!finishing) {
        chunk = toChunk(state, chunk, encoding)

        state.corked = 0
        this._state &= ~WRITE_CORKED
        state.end(chunk)
      }

      // The callback runs just before the stream finishes, or after the write
      // callbacks when it fails.
      if (cb) {
        const onend = (err) => (err ? queueMicrotask(() => cb(err)) : cb(null))
        state.wait(onend, false, Infinity)
      }

      if (!finishing) state.kick()

      return this
    }

    static isBackpressured(ws) {
      return (ws._state & WRITE_BACKPRESSURE_STATUS) !== 0
    }

    // Resolves with true once everything written so far has been flushed, or
    // false if the stream is destroyed first.
    static drained(ws) {
      if (ws.destroyed) return Promise.resolve(false)

      return new Promise((resolve) =>
        ws._writableState.wait((err) => resolve(err === null && !ws.destroyed))
      )
    }
  }
}

function failClosed(stream, cb) {
  const err = closedError(stream)

  if (cb) queueMicrotask(() => cb(err))
  stream.destroy(err)
}

function closedError(stream) {
  if (stream.errored) return stream.errored

  return stream.writableEnded ? StreamError.WRITE_AFTER_END() : StreamError.STREAM_DESTROYED()
}
