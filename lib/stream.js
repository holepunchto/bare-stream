const EventEmitter = require('bare-events')
const addAbortSignal = require('./abort')
const { updateLifecycle, updateStream } = require('./lifecycle')
const { destroyAndWait, noop } = require('./async')
const {
  DESTROYED,
  DESTROYING,
  DESTROY_STATUS,
  OPENING,
  PREDESTROYING,
  READ_DEMAND,
  READ_DONE,
  READ_EMIT_DATA,
  READ_EMIT_READABLE,
  READ_EMITTED_READABLE,
  READ_PRIMARY,
  READ_RESUMED,
  WRITE_DONE,
  WRITE_PRIMARY,
  WRITE_WRITING
} = require('./constants')
const { kState, kError } = require('./symbols')

class Stream extends EventEmitter {
  constructor(opts = {}) {
    super()

    this[kError] = null
    this._readableState = this._createReadableState ? this._createReadableState(opts) : null
    this._writableState = this._createWritableState ? this._createWritableState(opts) : null

    // A missing or disabled side counts as done, so the stream ends with the
    // other one. A stream with neither side only ends when destroyed.
    const duplex = this._readableState !== null && this._writableState !== null
    const sideless = this._readableState === null && this._writableState === null

    const done =
      (this._readableState === null || (duplex && opts.readable === false) ? READ_DONE : 0) |
      (this._writableState === null || (duplex && opts.writable === false) ? WRITE_DONE : 0)

    this[kState] = OPENING | (sideless ? 0 : done)

    if (this._construct) this._open = this._construct

    if (opts.open) this._open = opts.open
    if (opts.construct) this._open = opts.construct
    if (opts.destroy) this._destroy = opts.destroy
    if (opts.predestroy) this._predestroy = opts.predestroy
    if (opts.read) this._read = opts.read
    if (opts.write) this._write = opts.write
    if (opts.writev) this._writev = opts.writev
    if (opts.final) this._final = opts.final
    if (opts.transform) this._transform = opts.transform
    if (opts.flush) this._flush = opts.flush

    if (this._open === Stream.prototype._open) {
      this[kState] &= ~OPENING
      if ((this[kState] & READ_DONE) === 0) this[kState] |= READ_PRIMARY
      if ((this[kState] & WRITE_DONE) === 0) this[kState] |= WRITE_PRIMARY

      // A stream with both sides turned off has nothing to do, so it closes.
      if (!sideless && done === (READ_DONE | WRITE_DONE)) {
        queueMicrotask(() => updateLifecycle(this))
      }
    }

    if (opts.encoding && this._readableState !== null) this.setEncoding(opts.encoding)
    if (opts.eagerOpen) {
      const state = this._readableState || this._writableState
      if (state !== null) state.updateNextTick()
      else queueMicrotask(() => updateLifecycle(this))
    }
    if (opts.signal) addAbortSignal(opts.signal, this)
  }

  _newListener(name) {
    if (this._readableState !== null) {
      if (name === 'data') {
        this[kState] |= READ_EMIT_DATA
        if (this._readableState.paused) this._readableState.updateNextTick()
        else this.resume()
      }
      if (name === 'readable' && (this[kState] & READ_EMIT_READABLE) === 0) {
        this._readableState.resuming = false
        this[kState] =
          (this[kState] | READ_EMIT_READABLE | READ_DEMAND) &
          ~(READ_RESUMED | READ_EMITTED_READABLE)
        this._readableState.updateNextTick()
      }
    }
  }

  _removeListener(name) {
    if (this._readableState === null || this.listenerCount(name) > 0) return

    if (name === 'data') this[kState] &= ~READ_EMIT_DATA

    if (name === 'readable') {
      this[kState] &= ~READ_EMIT_READABLE
      if (this.listenerCount('data') > 0) this.resume()
    }
  }

  _open(cb) {
    cb(null)
  }

  _destroy(err, cb) {
    cb(null)
  }

  _predestroy() {}

  _emitError(err) {
    this.emit('error', err)
  }

  get destroyed() {
    return (this[kState] & DESTROY_STATUS) !== 0
  }

  get destroying() {
    return this.destroyed
  }

  get closed() {
    return (this[kState] & DESTROYED) !== 0
  }

  // An error that ends the stream is only reported once it destroys the stream.
  get errored() {
    return (this[kState] & DESTROY_STATUS) !== 0 ? this[kError] : null
  }

  destroy(err) {
    if ((this[kState] & DESTROY_STATUS) === 0) {
      if (err) this[kError] = err

      this[kState] = (this[kState] | DESTROYING) & ~(READ_PRIMARY | WRITE_PRIMARY)

      // A throwing predestroy hook becomes the destroy error rather than keep
      // the stream from closing.
      this[kState] |= PREDESTROYING

      try {
        this._predestroy()
      } catch (err) {
        if (!this[kError]) this[kError] = err
      }

      if ((this[kState] & WRITE_WRITING) !== 0) this._cancelWrite()

      this[kState] &= ~PREDESTROYING

      updateStream(this)
    }

    return this
  }
}

module.exports = Stream

if (Symbol.asyncDispose) {
  Stream.prototype[Symbol.asyncDispose] = async function asyncDispose() {
    // A stream that closed with an error may still have it to emit, which the
    // rejection reports instead.
    if (this.closed && this[kError] !== null) this.once('error', noop)

    await destroyAndWait(this)
    if (this[kError] !== null) throw this[kError]
  }
}
