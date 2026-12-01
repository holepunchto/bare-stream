const Transform = require('./transform')
const Quiet = require('./stream/quiet')
const { ReadableStream } = require('./readable-stream')
const { WritableStream } = require('./writable-stream')
const { extractHighWaterMark, extractSizeAlgorithm } = require('./queuing')
const { WRITER_READY, WRITER_PENDING } = require('./constants')
const { kFromStream } = require('./symbols')
const { settle, unbox, noop } = require('./async')
const { isKind } = require('./stream/kind')
const { assertCallbacks, afterStart } = require('./web-stream')

const transformKind = Symbol.for('bare.stream.transform.kind')

const QuietTransform = Quiet(Transform)

// https://streams.spec.whatwg.org/#transformstreamdefaultcontroller
class TransformStreamDefaultController {
  get [Symbol.toStringTag]() {
    return 'TransformStreamDefaultController'
  }

  constructor(stream) {
    this._stream = stream
  }

  get desiredSize() {
    return this._stream._readable._desiredSize()
  }

  enqueue(data) {
    this._stream._readable._enqueue(data)
  }

  error(err) {
    this._stream._fail(err)
  }

  // https://streams.spec.whatwg.org/#transform-stream-default-controller-terminate
  terminate() {
    const stream = this._stream._stream

    // A writable side that is already closing, as from flush(), closes cleanly,
    // while a write that waits for the readable side to drain fails, as do the
    // writes and close queued behind it.
    if (this._stream._writable._closing === null) {
      const waiting = stream._isTransformWaiting() ? 1 : 0
      this._stream._writable._failQueued(new TypeError('Stream was terminated'), waiting)
    }

    stream.push(null)
    stream.end()

    this._stream._readable._updateReader()
  }
}

class TransformStreamCore extends QuietTransform {
  constructor(transformStream, opts) {
    super(opts)

    this._transformStream = transformStream
  }

  _destroy(err, cb) {
    this._transformStream._cancelTransformer(cb)
  }
}

// While the transformer is cancelled, each side is errored only by the outcome
// of that, rather than by the shared stream being destroyed.
// https://streams.spec.whatwg.org/#transform-stream-default-source-cancel-algorithm
class TransformReadableStream extends ReadableStream {
  // A cancel waits for a flush in progress rather than stopping it, and
  // otherwise settles with the transformer cancel, without waiting for a write
  // in progress that the shared stream waits for.
  _cancelSteps(reason) {
    const transformStream = this._stream._transformStream
    const closing = transformStream._writable._closing

    if (closing !== null) return closing.then(() => super._cancelSteps(reason))

    this._cancelling = transformStream._finish(reason, true)

    // A chunk waiting for the readable side is dropped from the shared stream
    // right away, while the writable side still counts it until the cancel
    // settles.
    const stream = this._stream
    const state = stream._writableState
    const length = stream.writableLength

    // A write that is dropped keeps a requested close from succeeding.
    transformStream._finishing.droppedWrites =
      stream._isTransformWaiting() || state.pushed > state.started

    super._cancelSteps(reason).catch(noop)

    transformStream._finishing.dropped += length - stream.writableLength

    return this._cancelling
  }

  _isErrored() {
    if (this._stream._transformStream._finishing !== null) return this._errored

    return super._isErrored()
  }
}

// https://streams.spec.whatwg.org/#transform-stream-default-sink-abort-algorithm
class TransformWritableStream extends WritableStream {
  // The abort waits for a transform in progress, which may still enqueue, then
  // cancels the transformer, and only then stops the shared stream, so the
  // readable side stays usable until the cancel settles. A chunk still waiting
  // for the readable side fails right away.
  _abortSteps(reason) {
    const stream = this._stream
    const state = stream._writableState
    const transformStream = stream._transformStream

    this._aborting = transformStream._finish(reason, false)

    if (stream._isTransformWaiting()) return super._abortSteps(reason)

    // The writes queued behind the abort fail without reaching the transformer.
    this._failQueued(reason, transformStream._started ? 0 : state.writing)

    const waiting =
      state.writing === 0
        ? transformStream._abortTransformer()
        : new Promise((resolve) => state.wait(resolve, false, state.started)).then(() =>
            transformStream._abortTransformer()
          )

    return waiting.then(() => super._abortSteps(reason))
  }

  // The writable side has errored once the transformer cancel of an abort runs.
  _abort(reason) {
    const finishing = this._stream._transformStream._finishing

    if (finishing !== null && finishing.running && this._abortRequest !== null) {
      return Promise.resolve()
    }

    return super._abort(reason)
  }

  _isErrored() {
    if (this._stream._transformStream._finishing !== null) return this._errored

    return super._isErrored()
  }

  // The writable side stays as it was while the transformer cancel runs, rather
  // than looking stopped because the shared stream is.
  _desiredSize() {
    if (!this._cancelling()) return super._desiredSize()

    const stream = this._stream
    const finishing = stream._transformStream._finishing

    return stream.writableHighWaterMark - stream.writableLength - finishing.dropped
  }

  _readiness() {
    if (!this._cancelling()) return super._readiness()

    const finishing = this._stream._transformStream._finishing

    return this._desiredSize() > 0 || finishing.closeRequested ? WRITER_READY : WRITER_PENDING
  }

  _cancelling() {
    const finishing = this._stream._transformStream._finishing

    return (
      finishing !== null &&
      !finishing.settled &&
      !this._errored &&
      finishing.transformError === undefined
    )
  }

  // A close requested during the transformer cancel counts as queued, which
  // fails a write as for a closed stream unless the stream has errored.
  _rejectIfClosed() {
    const finishing = this._stream._transformStream._finishing

    if (finishing !== null && finishing.closeRequested && (!this._errored || this._hasInFlight())) {
      return Promise.reject(new TypeError('Stream is closed'))
    }

    return super._rejectIfClosed()
  }

  // A write that fails while the transformer is cancelled fails with the error
  // that the cancel leaves the writable side with.
  _write(chunk) {
    const finishing = this._stream._transformStream._finishing

    // A write after a requested close fails right away, as for a closed stream.
    if (finishing !== null && finishing.closeRequested) return super._write(chunk)

    if (finishing !== null) {
      finishing.writing = true

      // A write waits behind the transformer cancel, taking up room as it would
      // in the queue.
      if (this._cancelling()) {
        try {
          finishing.dropped += this._stream._writableState.byteLength(chunk)
        } catch {}
      }
    }

    return super._write(chunk).catch((err) => this._failAfterCancel(err))
  }

  // The close that terminate() starts is not one the writable side asked for.
  _closeInFlight() {
    return this._failedAfter === Infinity && super._closeInFlight()
  }

  // A sink call that fails while the transformer is cancelled leaves the error
  // of the writable side to the cancel.
  _settle(fn, cb) {
    return settle(fn, (err) => {
      if (err && !this._errored && this._stream._transformStream._finishing === null) {
        this._failed = true
        this._setError(unbox(err))
      }

      cb(err)
    })
  }

  // A write that the transformer failed keeps its own error, and the others
  // fail with the error of the writable side once it has one.
  _failAfterCancel(err) {
    const finishing = this._stream._transformStream._finishing

    if (finishing === null) throw err
    if (finishing.transformError !== undefined && finishing.transformError.err === err) throw err
    if (this._errored) throw this._storedError

    const fail = () => {
      throw this._errored ? this._storedError : err
    }

    return finishing.promise.then(fail, fail)
  }

  // https://streams.spec.whatwg.org/#transform-stream-default-sink-close-algorithm
  _close() {
    const finishing = this._stream._transformStream._finishing

    if (this._errored) return super._close()

    // A close fails once the writable side has errored in the meantime, as from
    // terminate(), a cancel or an error raised during the flush.
    if (finishing === null) {
      return super._close().then(
        () => {
          if (this._errored) throw this._storedError
        },
        (err) => this._failAfterCancel(err)
      )
    }

    finishing.closeRequested = true

    return finishing.promise.then(() => {
      if (!finishing.closeWins && this._errored) throw this._storedError
    })
  }

  // A requested close settles as the cancel does once no write is left ahead of
  // it, and otherwise fails with the error the cancel leaves.
  _closeWins(finishing) {
    const state = this._stream._writableState

    return (
      finishing.closeRequested === true &&
      !finishing.writing &&
      !finishing.droppedWrites &&
      state.pushed === state.written
    )
  }
}

// https://streams.spec.whatwg.org/#transformstream
class TransformStream {
  static get [transformKind]() {
    return 1 // Compatibility version
  }

  constructor(transformer = {}, writableStrategy = {}, readableStrategy = {}) {
    const { readableType, writableType, start, transform, flush, cancel } = transformer

    assertCallbacks({ start, transform, flush, cancel })

    if (readableType !== undefined) throw new RangeError('Invalid readable type')
    if (writableType !== undefined) throw new RangeError('Invalid writable type')

    const controller = new TransformStreamDefaultController(this)

    // The start promise exists before start is called, which may already use
    // the stream.
    const startup = Promise.withResolvers()
    const starting = startup.promise

    this._stream = new TransformStreamCore(this, {
      objectMode: true,
      writableHighWaterMark: extractHighWaterMark(writableStrategy, 1),
      byteLengthWritable: extractSizeAlgorithm(writableStrategy),
      readableHighWaterMark: extractHighWaterMark(readableStrategy, 0),
      byteLengthReadable: extractSizeAlgorithm(readableStrategy),
      transform: (data, encoding, cb) =>
        settle(
          () =>
            afterStart(this._started ? null : starting, () => {
              if (this._isAborting() || this._readable._isClosing()) return
              if (this._writable._failed) throw this._writable._storedError
              if (transform) return transform.call(transformer, data, controller)
              controller.enqueue(data)
            }),
          (err) => {
            if (err !== null && this._finishing !== null) {
              this._finishing.transformError = { err: unbox(err) }
            }

            cb(err)
          }
        ),
      flush: (cb) => {
        this._writable._settleClose(
          this._started ? null : starting,
          () => this._flush(flush && (() => flush.call(transformer, controller))),
          cb
        )
      }
    })

    this._cancelAlgorithm = cancel ? cancel.bind(transformer) : null
    this._started = false
    this._finishing = null
    this._writable = TransformWritableStream[kFromStream](this._stream)
    this._readable = TransformReadableStream[kFromStream](this._stream)

    startup.resolve(start && start.call(transformer, controller))

    starting.then(
      () => this._start(),
      (err) => {
        this._start()
        this._fail(err)
      }
    )
  }

  get [transformKind]() {
    return TransformStream[transformKind]
  }

  get [Symbol.toStringTag]() {
    return 'TransformStream'
  }

  get writable() {
    return this._writable
  }

  get readable() {
    return this._readable
  }

  _fail(err) {
    this._writable._fail(err)
    this._readable._fail(err)
  }

  _start() {
    this._started = true
    this._cancelIfReady()
  }

  _isAborting() {
    return this._finishing !== null && !this._finishing.cancelled
  }

  // A cancel requested before the flush started keeps it from running.
  // https://streams.spec.whatwg.org/#transform-stream-default-sink-close-algorithm
  _flush(flush) {
    if (this._finishing !== null) throw this._finishing.reason
    if (!this._readable._isClosing() && flush) return flush()
  }

  // The first cancel of the readable side or abort of the writable side
  // cancels the transformer, and the others settle as it does. An abort waits
  // for the start and any write in progress, so a cancel in the meantime goes
  // first.
  _finish(reason, cancelled) {
    let finishing = this._finishing

    if (finishing === null) {
      finishing = this._finishing = Promise.withResolvers()
      finishing.dropped = 0
      finishing.droppedWrites = false
      finishing.promise.catch(noop)
      finishing.cb = null
      finishing.ready = false
      finishing.running = false
      finishing.settled = false
      finishing.rejection = null
      finishing.writing = false
      finishing.closeRequested = false
      finishing.closeWins = false
    } else if (!cancelled || finishing.cancelled || finishing.running) {
      return finishing.promise
    }

    // An abort that waits for start or a write in progress leaves the
    // writable side erroring rather than errored while the cancel runs.
    finishing.reason = reason
    finishing.cancelled = cancelled
    finishing.abortWaits = cancelled && this._abortWaits()

    // A cancel of the readable side cancels the transformer right away.
    if (cancelled) this._cancelIfReady()

    return finishing.promise
  }

  _abortTransformer() {
    const finishing = this._finishing

    finishing.ready = true
    this._cancelIfReady()

    return finishing.promise.then(noop, noop)
  }

  _abortWaits() {
    return !this._started || this._stream._writableState.writing > 0
  }

  _cancelTransformer(cb) {
    const finishing = this._finishing

    if (finishing === null) return cb(null)
    if (finishing.settled) return cb(finishing.rejection)

    finishing.cb = cb
    finishing.ready = true
    this._cancelIfReady()
  }

  // A cancel of the readable side errors the writable side with the reason, and
  // an abort of the writable side errors the readable side, unless the other
  // side was errored in the meantime.
  // https://streams.spec.whatwg.org/#transform-stream-default-source-cancel-algorithm
  // https://streams.spec.whatwg.org/#transform-stream-default-sink-abort-algorithm
  _cancelIfReady() {
    const finishing = this._finishing

    if (finishing === null || finishing.running) return
    if (!finishing.cancelled && !(finishing.ready && this._started)) return

    const { reason, cancelled } = finishing
    const other = cancelled ? this._writable : this._readable
    const cancel = this._cancelAlgorithm

    finishing.running = true

    settle(
      () => cancel && cancel(reason),
      (rejection) => {
        const err = unbox(rejection)

        const errored = other._errored && !(finishing.abortWaits && other._abortRequest !== null)

        if (rejection === null && errored) {
          finishing.reject(other._storedError)
        } else {
          const error = rejection === null ? reason : err

          if (cancelled) finishing.closeWins = other._closeWins(finishing)

          if (!cancelled) other._fail(error)
          else if (rejection !== null || !finishing.closeWins) other._setError(error)

          if (rejection === null) finishing.resolve()
          else finishing.reject(err)
        }

        finishing.settled = true
        finishing.rejection = rejection

        if (finishing.cb !== null) finishing.cb(rejection)
      }
    )
  }
}

exports.TransformStream = TransformStream
exports.TransformStreamDefaultController = TransformStreamDefaultController

exports.isTransformStream = function isTransformStream(value) {
  return isKind(value, TransformStream, transformKind)
}
