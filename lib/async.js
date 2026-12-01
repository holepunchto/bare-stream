const StreamError = require('./errors')

exports.noop = function noop() {}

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

exports.destroyAndWait = function destroyAndWait(stream, reason) {
  if (stream.closed) return Promise.resolve()

  return new Promise((resolve) =>
    stream.once('close', resolve).once('error', exports.noop).destroy(reason)
  )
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
