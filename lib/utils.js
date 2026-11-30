const buffer = require('#buffer')
const StreamError = require('./errors')

exports.getStreamError = getStreamError

function getStreamError(stream) {
  return stream.errored || null
}

exports.toChunk = function toChunk(state, chunk, encoding) {
  if (typeof chunk !== 'string' || state.objectMode) return chunk

  exports.assertUtf8(encoding)

  return buffer.from(chunk)
}

exports.assertUtf8 = function assertUtf8(encoding) {
  if (encoding === undefined || encoding === null || encoding === 'utf8') return

  const normalized = `${encoding}`.toLowerCase()

  if (normalized !== 'utf8' && normalized !== 'utf-8') {
    throw StreamError.UNKNOWN_ENCODING(`Unsupported encoding '${encoding}'`)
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

exports.isObject = function isObject(value) {
  return typeof value === 'object' && value !== null
}

exports.isTypedArray = function isTypedArray(data) {
  return exports.isObject(data) && typeof data.byteLength === 'number'
}

exports.defaultByteLength = function defaultByteLength(data) {
  return exports.isTypedArray(data) ? data.byteLength : 1024
}

exports.noop = function noop() {}

// A web stream calls its sink or transformer right away once it has started,
// which leaves no start promise, and otherwise once starting settles.
exports.afterStart = function afterStart(starting, fn) {
  return starting === null ? fn() : starting.then(fn)
}

// Streams without the Node.js closed getter, like older streamx streams, only
// report destroyed once closed.
exports.isClosed = function isClosed(stream) {
  return stream.closed === undefined ? stream.destroyed === true : stream.closed
}

// Streams without the Node.js readableEnded and writableFinished getters, like
// streamx streams, keep the same in the ended getters of their state.
exports.isEnded = function isEnded(stream) {
  const state = stream._readableState
  return stream.readableEnded ?? (state ? state.ended : undefined)
}

exports.isFinished = function isFinished(stream) {
  const state = stream._writableState
  return stream.writableFinished ?? (state ? state.ended : undefined)
}

// Node.js streams can opt out of destroying themselves or of emitting close.
exports.willEmitClose = function willEmitClose(stream) {
  const state = stream._writableState || stream._readableState

  return !state || (state.autoDestroy !== false && state.emitClose !== false)
}

// A throw before the callback runs fails the hook, while a throw from what the
// callback runs, such as a listener, propagates.
exports.callHook = function callHook(hook, cb) {
  let called = false

  const done = (err, data) => {
    if (called) return
    called = true
    cb(err, data)
  }

  try {
    hook(done)
  } catch (err) {
    if (called) throw err
    done(err)
  }
}

// A throw from the callback is reported as uncaught, rather than becoming a
// rejection that nobody handles.
exports.settle = function settle(fn, cb) {
  return new Promise((resolve) => resolve(fn())).then(
    () => callReporting(cb, null),
    (err) => callReporting(cb, exports.toError(err))
  )
}

// A stream takes a falsy error as no error, so a web stream that fails with a
// falsy reason fails the stream with this error instead.
class Rejection extends StreamError {
  constructor(reason) {
    super('Operation aborted', StreamError.OPERATION_ABORTED, { cause: reason })
  }
}

exports.toError = function toError(reason) {
  return reason || new Rejection(reason)
}

exports.unbox = function unbox(err) {
  return err instanceof Rejection ? err.cause : err
}

// The error of a web stream whose underlying stream closed early.
exports.closeError = function closeError(stream) {
  const err = getStreamError(stream)
  return err === null ? StreamError.PREMATURE_CLOSE() : exports.unbox(err)
}

function callReporting(cb, err) {
  try {
    cb(err)
  } catch (err) {
    queueMicrotask(() => {
      throw err
    })
  }
}

// https://webidl.spec.whatwg.org/#es-callback-function
exports.assertCallbacks = function assertCallbacks(callbacks) {
  for (const name in callbacks) {
    const fn = callbacks[name]

    if (fn !== undefined && fn !== null && typeof fn !== 'function') {
      throw new TypeError(`${name} must be a function`)
    }
  }
}

exports.isKind = function isKind(value, Class, kind) {
  if (value instanceof Class) return true

  return exports.isObject(value) && value[kind] === Class[kind]
}

// The closed promise of a reader or writer. It settles once the web stream has
// closed or errored, which may happen before the wrapped stream emits anything.
// A rejection is reported to whoever awaits the promise, so it is never
// unhandled.
class ClosedPromise {
  constructor(webStream, readable) {
    const { promise, resolve, reject } = Promise.withResolvers()

    promise.catch(exports.noop)

    this.promise = promise
    this.settled = false
    this._resolve = resolve
    this._reject = reject
    this._webStream = webStream
    this._event = readable ? 'end' : 'finish'
    this._onsettle = this.update.bind(this)

    if (webStream._isDone()) this._settle()
    else webStream._stream.once(this._event, this._onsettle).once('close', this._onsettle)
  }

  update() {
    if (!this.settled && this._webStream._isDone()) this._settle()
  }

  // A pending closed promise is rejected, while one that has already settled
  // is replaced, as in the spec.
  release(err) {
    this._detach()

    if (this.settled) {
      this.promise = Promise.reject(err)
      this.promise.catch(exports.noop)
    } else {
      this.settled = true
      this._reject(err)
    }
  }

  _settle() {
    const webStream = this._webStream

    this._detach()
    this.settled = true

    if (webStream._isErrored()) this._reject(webStream._error())
    else this._resolve()
  }

  _detach() {
    this._webStream._stream.off(this._event, this._onsettle).off('close', this._onsettle)
  }
}

exports.closedPromise = function closedPromise(webStream, readable) {
  return new ClosedPromise(webStream, readable)
}

exports.destroyAndWait = function destroyAndWait(stream, reason) {
  if (stream.closed) return Promise.resolve()

  return new Promise((resolve) =>
    stream.once('close', resolve).once('error', exports.noop).destroy(reason)
  )
}

exports.endAndWait = function endAndWait(stream) {
  return new Promise((resolve, reject) => stream.end((err) => (err ? reject(err) : resolve())))
}
