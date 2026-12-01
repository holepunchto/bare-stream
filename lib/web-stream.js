const StreamError = require('./errors')
const { unbox, noop } = require('./async')

// A web stream calls its sink or transformer right away once it has started,
// which leaves no start promise, and otherwise once starting settles.
exports.afterStart = function afterStart(starting, fn) {
  return starting === null ? fn() : starting.then(fn)
}

// The error of a web stream whose underlying stream closed early.
exports.closeError = function closeError(stream) {
  return stream.errored ? unbox(stream.errored) : StreamError.PREMATURE_CLOSE()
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

// The closed promise of a reader or writer. It settles once the web stream has
// closed or errored, which may happen before the wrapped stream emits anything.
// A rejection is reported to whoever awaits the promise, so it is never
// unhandled.
class ClosedPromise {
  constructor(webStream, readable) {
    const { promise, resolve, reject } = Promise.withResolvers()

    promise.catch(noop)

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
      this.promise.catch(noop)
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
