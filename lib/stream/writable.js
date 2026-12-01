const WritableState = require('../writable-state')
const StreamError = require('../errors')
const { encodingIndex, EncodedString, toChunk } = require('../encoding')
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
const { kState } = require('../symbols')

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
      return (this[kState] & WRITE_CLOSED) === 0
    }

    get writableEnded() {
      return (this[kState] & (WRITE_FINISHING | WRITE_DONE)) !== 0
    }

    get writableFinished() {
      return (this[kState] & WRITE_DONE) !== 0
    }

    get writableAborted() {
      return (this[kState] & DESTROY_STATUS) !== 0 && (this[kState] & WRITE_DONE) === 0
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
      return (this[kState] & (WRITE_UNDRAINED | WRITE_CLOSED)) === WRITE_UNDRAINED
    }

    get writableCorked() {
      return this._writableState.corked
    }

    cork() {
      this._writableState.corked++
      this[kState] |= WRITE_CORKED
    }

    uncork() {
      const state = this._writableState

      if (state.corked === 0 || --state.corked > 0) return

      this[kState] &= ~WRITE_CORKED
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

    setDefaultEncoding(encoding) {
      this._writableState.defaultEncoding = encoding
      return this
    }

    write(chunk, encoding, cb) {
      const state = this._writableState

      if (typeof encoding === 'function') {
        cb = encoding
        encoding = null
      }

      if (chunk === null) throw StreamError.INVALID_ARGUMENT('May not write null values to stream')

      if ((this[kState] & WRITE_CLOSED) !== 0) {
        failClosed(this, cb)
        return false
      }

      chunk = toWriteChunk(state, chunk, encoding)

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
        (chunk === null || chunk === undefined) && (this[kState] & WRITE_CLOSED) === WRITE_FINISHING

      if ((this[kState] & WRITE_CLOSED) !== 0 && !finishing) {
        if (chunk !== null && chunk !== undefined) failClosed(this, cb)
        else if (cb) queueMicrotask(() => cb(closedError(this)))
        return this
      }

      if (!finishing) {
        chunk = toWriteChunk(state, chunk, encoding)

        state.corked = 0
        this[kState] &= ~WRITE_CORKED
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
      return (ws[kState] & WRITE_BACKPRESSURE_STATUS) !== 0
    }

    // Resolves with true once everything written so far has been flushed, or
    // false if the stream is destroyed first.
    static drained(ws) {
      if (ws.destroyed) return Promise.resolve(false)

      if (ws[writableKind] !== Writable[writableKind]) return drainedForeign(ws)

      return new Promise((resolve) =>
        ws._writableState.wait((err) => resolve(err === null && !ws.destroyed))
      )
    }
  }
}

// Streams from elsewhere, such as streamx and Node.js streams, have their own
// drained() or the Node.js stream shape, where only a stream that needs to
// drain waits for it.
function drainedForeign(ws) {
  if (typeof ws.constructor.drained === 'function') return ws.constructor.drained(ws)

  if (!ws.writableNeedDrain) return Promise.resolve(true)

  return new Promise((resolve) => {
    const done = (drained) => {
      ws.off('drain', ondrain).off('finish', ondrain).off('close', onclose).off('error', onclose)
      resolve(drained)
    }

    const ondrain = () => done(true)
    const onclose = () => done(false)

    ws.on('drain', ondrain).on('finish', ondrain).on('close', onclose).on('error', onclose)
  })
}

// A string is kept as is, with its encoding, when the stream does not decode
// strings.
function toWriteChunk(state, chunk, encoding) {
  if (typeof chunk !== 'string' || state.decodeStrings || state.objectMode) {
    return toChunk(state, chunk, encoding)
  }

  if (!encoding) return new EncodedString(chunk, state.defaultEncoding)

  encodingIndex(encoding)

  return new EncodedString(chunk, encoding)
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
