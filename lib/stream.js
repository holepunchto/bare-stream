const EventEmitter = require('bare-events')
const addAbortSignal = require('./abort')
const updateLifecycle = require('./lifecycle')
const { updateStream } = updateLifecycle
const { destroyAndWait, noop } = require('./utils')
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

class Stream extends EventEmitter {
  constructor(opts = {}) {
    super()

    this._error = null
    this._readableState = this._createReadableState ? this._createReadableState(opts) : null
    this._writableState = this._createWritableState ? this._createWritableState(opts) : null

    // A missing or disabled side counts as done, so the stream ends with the
    // other one. A stream with neither side only ends when destroyed.
    const duplex = this._readableState !== null && this._writableState !== null
    const sideless = this._readableState === null && this._writableState === null

    const done =
      (this._readableState === null || (duplex && opts.readable === false) ? READ_DONE : 0) |
      (this._writableState === null || (duplex && opts.writable === false) ? WRITE_DONE : 0)

    this._state = OPENING | (sideless ? 0 : done)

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
      this._state &= ~OPENING
      if ((this._state & READ_DONE) === 0) this._state |= READ_PRIMARY
      if ((this._state & WRITE_DONE) === 0) this._state |= WRITE_PRIMARY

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
        this._state |= READ_EMIT_DATA
        if (this._readableState.paused) this._readableState.updateNextTick()
        else this.resume()
      }
      if (name === 'readable' && (this._state & READ_EMIT_READABLE) === 0) {
        this._readableState.resuming = false
        this._state =
          (this._state | READ_EMIT_READABLE | READ_DEMAND) & ~(READ_RESUMED | READ_EMITTED_READABLE)
        this._readableState.updateNextTick()
      }
    }
  }

  _removeListener(name) {
    if (this._readableState === null || this.listenerCount(name) > 0) return

    if (name === 'data') this._state &= ~READ_EMIT_DATA

    if (name === 'readable') {
      this._state &= ~READ_EMIT_READABLE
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
    return (this._state & DESTROY_STATUS) !== 0
  }

  get destroying() {
    return this.destroyed
  }

  get closed() {
    return (this._state & DESTROYED) !== 0
  }

  // An error that ends the stream is only reported once it destroys the stream.
  get errored() {
    return (this._state & DESTROY_STATUS) !== 0 ? this._error : null
  }

  destroy(err) {
    if ((this._state & DESTROY_STATUS) === 0) {
      if (err) this._error = err

      this._state = (this._state | DESTROYING) & ~(READ_PRIMARY | WRITE_PRIMARY)

      // A throwing predestroy hook becomes the destroy error rather than keep
      // the stream from closing.
      this._state |= PREDESTROYING

      try {
        this._predestroy()
      } catch (err) {
        if (!this._error) this._error = err
      }

      if ((this._state & WRITE_WRITING) !== 0) this._cancelWrite()

      this._state &= ~PREDESTROYING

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
    if (this.closed && this._error !== null) this.once('error', noop)

    await destroyAndWait(this)
    if (this._error !== null) throw this._error
  }
}
