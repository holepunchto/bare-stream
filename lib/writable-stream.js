const { AbortController } = require('bare-abort-controller')
const Writable = require('./writable')
const Quiet = require('./stream/quiet')
const { extractHighWaterMark, extractSizeAlgorithm } = require('./queuing-strategy')
const {
  getStreamError,
  closeError,
  settle,
  isKind,
  closedPromise,
  destroyAndWait,
  endAndWait,
  assertCallbacks,
  afterStart,
  unbox,
  toError,
  noop
} = require('./utils')

const writableKind = Symbol.for('bare.stream.writable.kind')

const READY = 0
const PENDING = 1
const ERRORED = 2

const QuietWritable = Quiet(Writable)

// https://streams.spec.whatwg.org/#writablestreamdefaultwriter
class WritableStreamDefaultWriter {
  get [Symbol.toStringTag]() {
    return 'WritableStreamDefaultWriter'
  }

  constructor(stream) {
    if (stream.locked) throw new TypeError('Stream is locked')

    stream._writer = this

    this._stream = stream
    this._closed = closedPromise(stream, false)
    this._ready = null
    this._readyState = READY
    this._readyPending = null
    this._onready = this._updateReady.bind(this)
  }

  // https://streams.spec.whatwg.org/#writable-stream-default-writer-get-desired-size
  get desiredSize() {
    if (this._stream === null) throw released()

    return this._stream._desiredSize()
  }

  get closed() {
    return this._closed.promise
  }

  // The same promise is returned until the backpressure changes, as in the
  // spec.
  get ready() {
    this._updateReady()

    return this._ready
  }

  write(chunk) {
    if (this._stream === null) return Promise.reject(released())

    return this._stream._write(chunk)
  }

  releaseLock() {
    if (this._stream === null) return

    const err = released()
    const pending = this._readyPending

    this._closed.release(err)

    if (pending === null) {
      this._ready = Promise.reject(err)
      this._ready.catch(noop)
    } else {
      this._stopWaiting()
      pending.reject(err)
    }

    this._stream._writer = null
    this._stream = null
  }

  close() {
    if (this._stream === null) return Promise.reject(released())

    return this._stream._close()
  }

  abort(reason) {
    if (this._stream === null) return Promise.reject(released())

    return this._stream._abort(reason)
  }

  // https://streams.spec.whatwg.org/#writable-stream-update-backpressure
  _updateReady() {
    const stream = this._stream

    if (stream === null) return

    const state = stream._readiness()
    const pending = this._readyPending

    if (pending !== null) {
      if (state === PENDING) return

      this._stopWaiting()
      this._readyState = state

      if (state === READY) pending.resolve()
      else pending.reject(stream._error())

      return
    }

    // Once closing, only an error changes the ready promise.
    if (
      this._ready !== null &&
      (state === this._readyState || (stream._stream.writableEnded && state !== ERRORED))
    ) {
      return
    }

    this._readyState = state

    if (state === READY) {
      this._ready = Promise.resolve()
    } else if (state === ERRORED) {
      this._ready = Promise.reject(stream._error())
    } else {
      this._readyPending = Promise.withResolvers()
      this._ready = this._readyPending.promise
      stream._stream.on('drain', this._onready).on('close', this._onready)
    }

    this._ready.catch(noop)
  }

  _stopWaiting() {
    this._stream._stream.off('drain', this._onready).off('close', this._onready)
    this._readyPending = null
  }
}

// https://streams.spec.whatwg.org/#writablestreamdefaultcontroller
class WritableStreamDefaultController {
  get [Symbol.toStringTag]() {
    return 'WritableStreamDefaultController'
  }

  constructor(stream) {
    this._stream = stream
    this._abortController = null
  }

  // The signal is only made once someone asks for it or the stream is aborted.
  get signal() {
    return this._signal().signal
  }

  error(err) {
    this._stream._fail(err)
  }

  _signal() {
    if (this._abortController === null) this._abortController = new AbortController()
    return this._abortController
  }
}

// https://streams.spec.whatwg.org/#writablestream
class WritableStream {
  static get [writableKind]() {
    return 1 // Compatibility version
  }

  constructor(underlyingSink = {}, queuingStrategy = {}) {
    const { type, start, write, close, abort } = underlyingSink

    assertCallbacks({ start, write, close, abort })

    if (type !== undefined) throw new RangeError('Invalid sink type')

    const highWaterMark = extractHighWaterMark(queuingStrategy, 1)
    const size = extractSizeAlgorithm(queuingStrategy)

    const controller = new WritableStreamDefaultController(this)

    // The start promise exists before start is called, which may already use
    // the stream.
    const startup = Promise.withResolvers()
    let starting = startup.promise

    const stream = new QuietWritable({
      objectMode: true,
      highWaterMark,
      byteLength: size,
      write: (data, encoding, cb) => {
        this._settle(
          () =>
            this._callSink(starting, () => write && write.call(underlyingSink, data, controller)),
          cb
        )
      },
      final: (cb) => {
        this._settleClose(starting, () => close && close.call(underlyingSink), cb)
      },
      // As in the spec, the stream errors once the sink has started, even if
      // starting failed, and only an abort calls the sink.
      destroy: (err, cb) => {
        const aborts = abort && !this._failed && !stream.writableFinished

        if (starting === null && !aborts) return cb(null)

        const aborting = () => {
          if (aborts) return abort.call(underlyingSink, this._storedError)
        }

        this._aborting = new Promise((resolve) =>
          resolve(starting === null ? aborting() : starting.then(aborting, aborting))
        )

        settle(() => this._aborting, cb)
      }
    })

    this._init(stream)
    this._controller = controller

    startup.resolve(start && start.call(underlyingSink, controller))

    starting
      .finally(() => {
        starting = null
      })
      .catch((err) => this._fail(err))
  }

  _init(stream) {
    this._stream = stream
    this._controller = null
    this._writer = null
    this._failed = false
    this._errored = false
    this._storedError = undefined
    this._failedAfter = Infinity
    this._aborting = null
    this._abortRequest = null
    this._closing = null
  }

  get [writableKind]() {
    return WritableStream[writableKind]
  }

  get [Symbol.toStringTag]() {
    return 'WritableStream'
  }

  get locked() {
    return this._writer !== null
  }

  getWriter() {
    return new WritableStreamDefaultWriter(this)
  }

  abort(reason) {
    if (this.locked) return Promise.reject(new TypeError('Stream is locked'))

    return this._abort(reason)
  }

  close() {
    if (this.locked) return Promise.reject(new TypeError('Stream is locked'))

    return this._close()
  }

  // https://streams.spec.whatwg.org/#writable-stream-default-writer-get-desired-size
  _desiredSize() {
    const stream = this._stream

    if (this._isErrored()) return null
    if (stream.writableFinished || stream.destroyed) return 0

    return stream.writableHighWaterMark - stream.writableLength
  }

  _readiness() {
    const stream = this._stream
    const desiredSize = this._desiredSize()

    if (desiredSize === null) return ERRORED
    if (desiredSize > 0 || stream.writableEnded || stream.destroyed) return READY

    return PENDING
  }

  _updateWriter() {
    const writer = this._writer

    if (writer instanceof WritableStreamDefaultWriter) {
      writer._updateReady()
      writer._closed.update()
    }
  }

  _isDone() {
    return this._stream.writableFinished || this._stream.closed
  }

  _write(chunk) {
    const rejected = this._rejectIfClosed()
    if (rejected !== null) return rejected

    // The underlying stream does not take null as a chunk.
    if (chunk === null) return Promise.reject(new TypeError('Chunk must not be null'))

    const state = this._stream._writableState
    const index = state.pushed + 1

    return new Promise((resolve, reject) => {
      // A chunk size that is not valid throws before the chunk is queued.
      try {
        this._stream.write(chunk, (err) => {
          // A write that was started fails with its own error, and the ones
          // still queued with the error of the stream.
          if (err) reject(index <= state.written ? unbox(err) : this._errorOr(unbox(err)))
          else if (index > this._failedAfter) reject(this._error())
          else resolve()

          // The backpressure may have cleared before the queue drained.
          this._updateWriter()
        })
      } catch (err) {
        this._fail(err)
        reject(this._error())
      }
    })
  }

  // Errors the web stream while the underlying stream carries on, failing the
  // writes that have yet to be processed. A transform stream uses this to error
  // its writable side only.
  _failQueued(err, unprocessed) {
    const state = this._stream._writableState

    this._setError(err)
    this._failedAfter = state.started - unprocessed
  }

  // https://streams.spec.whatwg.org/#writable-stream-close
  _close() {
    // As in the spec, closing a stream that has errored fails as for a closed
    // one, while writing to it fails with its error.
    if (this._isErrored() && this._stream.closed) {
      return Promise.reject(new TypeError('Stream is closed'))
    }

    const rejected = this._rejectIfClosed()
    if (rejected !== null) return rejected

    // A close that reached the sink fails with the error of the sink, even if
    // the stream was aborted meanwhile.
    const closing = this._end().catch((err) => {
      if (this._closing !== null) return this._closing
      throw this._errorOr(err)
    })

    this._updateWriter()

    return closing
  }

  _end() {
    return endAndWait(this._stream)
  }

  // https://streams.spec.whatwg.org/#writable-stream-abort
  _abort(reason) {
    const stream = this._stream

    if (this._isDone()) return Promise.resolve()
    if (this._abortRequest !== null) return this._abortRequest

    // As in the spec, the sink learns of the abort before a write in progress
    // has settled.
    if (this._controller !== null) this._controller._signal().abort(reason)

    // As in the spec, a close in progress is not aborted, but the stream starts
    // erroring, and the abort settles as the close does.
    if (this._closeInFlight()) {
      this._setError(reason)
      return this._closing
    }

    // A stream that is still erroring fails the abort with its error once it
    // has errored.
    if (this._failed) {
      this._abortRequest = destroyAndWait(stream).then(() => {
        throw this._error()
      })

      return this._abortRequest
    }

    if (this._isErrored()) return Promise.resolve()

    this._setError(reason)

    this._abortRequest = this._abortSteps(reason).then(noop)

    return this._abortRequest
  }

  _abortSteps(reason) {
    return destroyAndWait(this._stream, reason).then(() => this._aborting)
  }

  // An error during a close in progress only lasts until the close succeeds.
  // https://streams.spec.whatwg.org/#writable-stream-default-controller-error-if-needed
  _fail(err) {
    if (this._isErrored() || this._stream.writableFinished) return

    this._setError(err)

    if (this._closing !== null) return

    this._failed = true
    this._stream.destroy(toError(err))
    this._updateWriter()
  }

  // The engine only records truthy errors, so the web stream keeps its own
  // stored error, which may be any value.
  _setError(err) {
    if (this._errored) return

    this._errored = true
    this._storedError = err
    this._updateWriter()
  }

  // A close before the stream finished counts as an error, while a stream that
  // finished stays closed.
  _isErrored() {
    if (this._errored) return true

    const stream = this._stream

    if (stream.writableFinished) return false

    return getStreamError(stream) !== null || stream.closed
  }

  _error() {
    if (!this._errored) {
      this._errored = true
      this._storedError = closeError(this._stream)
    }

    return this._storedError
  }

  _errorOr(err) {
    return this._isErrored() ? this._error() : err
  }

  // As in the spec, a stream that is still erroring behind a close in progress
  // counts as closed.
  _rejectIfClosed() {
    const stream = this._stream

    if (this._isErrored() && !(stream.writableEnded && this._hasInFlight())) {
      return Promise.reject(this._error())
    }

    if (stream.writableEnded || stream.destroyed) {
      return Promise.reject(new TypeError('Stream is closed'))
    }

    return null
  }

  _hasInFlight() {
    return this._stream._writableState.writing > 0 || this._closeInFlight()
  }

  _closeInFlight() {
    const stream = this._stream

    return this._closing !== null && !stream.destroyed && !stream.writableFinished
  }

  // The close counts as in progress once the sink is called, which waits for
  // start.
  // An error raised while the close is in progress lasts only until the close
  // succeeds, while one from before the close, as from terminate(), stays.
  // The close in progress settles with the outcome of the sink, and a sink
  // that fails to close is never aborted.
  _settleClose(starting, fn, cb) {
    const closing = Promise.withResolvers()
    closing.promise.catch(noop)

    let erroredBefore = false

    const close = () => {
      erroredBefore = this._errored
      this._closing = closing.promise
      return fn()
    }

    this._settle(
      () => this._callSink(starting, close),
      (err) => {
        if (err === null && this._errored && !this._failed && !erroredBefore) {
          this._errored = false
          this._storedError = undefined
        }

        if (err !== null && this._closing !== null) this._failed = true

        cb(err)

        if (err === null) closing.resolve()
        else closing.reject(unbox(err))
      }
    )
  }

  // A sink call that waited for start is dropped once the stream has failed or
  // is being aborted.
  _callSink(starting, fn) {
    return afterStart(starting, () => {
      if (this._failed || this._abortRequest !== null) throw this._storedError
      return fn()
    })
  }

  _settle(fn, cb) {
    return settle(fn, (err) => {
      // A write that fails while the stream is being aborted leaves the abort
      // to carry on.
      if (err && !this._errored) {
        this._failed = true
        this._setError(unbox(err))
      }

      cb(err)
    })
  }
}

function released() {
  return new TypeError('Writer was released')
}

// Writing to a wrapped stream settles once the stream takes the chunk, rather
// than once the chunk is written.
class WrappedWritableStream extends WritableStream {
  _write(chunk) {
    const rejected = this._rejectIfClosed()
    if (rejected !== null) return rejected

    if (chunk === null) return Promise.reject(new TypeError('Chunk must not be null'))

    const stream = this._stream

    return new Promise((resolve, reject) => {
      const ondrain = () => resolve()

      const taken = stream.write(chunk, (err) => {
        stream.off('drain', ondrain)

        if (err) reject(this._errorOr(err))
        else resolve()
      })

      if (taken) resolve()
      else stream.once('drain', ondrain)
    })
  }

  // The close is in progress once the chunks before it have been written. An
  // error raised meanwhile is dropped as soon as the close succeeds, before the
  // stream emits finish.
  _end() {
    const closing = Promise.withResolvers()
    closing.promise.catch(noop)

    this._closing = closing.promise

    this._stream.end((err) => {
      if (err) return closing.reject(err)

      if (this._errored && !this._failed) {
        this._errored = false
        this._storedError = undefined
      }

      closing.resolve()
    })

    return closing.promise
  }

  _closeInFlight() {
    return this._stream.writableLength === 0 && super._closeInFlight()
  }
}

function toWritableStream(stream, Class = WrappedWritableStream) {
  const writableStream = Object.create(Class.prototype)

  writableStream._init(stream)

  return writableStream
}

exports.QuietWritable = QuietWritable
exports.READY = READY
exports.PENDING = PENDING
exports.WritableStream = WritableStream
exports.toWritableStream = toWritableStream
exports.WritableStreamDefaultWriter = WritableStreamDefaultWriter
exports.WritableStreamDefaultController = WritableStreamDefaultController

exports.isWritableStream = function isWritableStream(value) {
  return isKind(value, WritableStream, writableKind)
}
