const StreamError = require('./errors')
const { isClosed, isEnded, isFinished, willEmitClose } = require('./compat')

module.exports = function finished(stream, opts, cb) {
  if (typeof opts === 'function') {
    cb = opts
    opts = {}
  }

  if (!opts) opts = {}

  const {
    cleanup = false,
    readable = !!stream._readableState,
    writable = !!stream._writableState
  } = opts

  const waitForClose =
    willEmitClose(stream) &&
    readable === !!stream._readableState &&
    writable === !!stream._writableState

  let error = null
  let ended = !readable || isEnded(stream) === true
  let finished = !writable || isFinished(stream) === true
  let called = false
  let onend = null
  let onfinish = null

  const onerror = (err) => {
    error = err
    if (!waitForClose) settle(err)
  }

  // A stream may report that it neither ended nor finished once it closes,
  // although it emitted one of those before.
  const onclose = () => {
    const premature =
      (readable && !ended && isEnded(stream) === false) ||
      (writable && !finished && isFinished(stream) === false)

    settle(error || errorOf(stream) || (premature ? StreamError.PREMATURE_CLOSE() : null))
  }

  const detach = () => {
    stream.off('close', onclose)
    stream.off('error', onerror)
    if (onend !== null) stream.off('end', onend)
    if (onfinish !== null) stream.off('finish', onfinish)
  }

  function settle(err) {
    if (called) return
    called = true

    if (cleanup) detach()

    cb(err)
  }

  // The callback never runs before finished() returns.
  if (isClosed(stream)) {
    queueMicrotask(onclose)
  } else if (!waitForClose && (errorOf(stream) || (ended && finished))) {
    queueMicrotask(() => settle(errorOf(stream)))
  } else {
    stream.on('close', onclose)
    stream.on('error', onerror)

    if (!ended) {
      onend = () => {
        ended = true
        if (finished && !waitForClose) settle(null)
      }

      stream.on('end', onend)
    }

    if (!finished) {
      onfinish = () => {
        finished = true
        if (ended && !waitForClose) settle(null)
      }

      stream.on('finish', onfinish)
    }
  }

  return detach
}

// Streams without the Node.js errored getter, like streamx streams, keep the
// error in their state, where a destroy without one is recorded as an error.
function errorOf(stream) {
  if (stream.errored !== undefined) return stream.errored

  const state = stream._readableState || stream._writableState
  const err = state ? state.error : null

  return err && err.code !== 'STREAM_DESTROYED' ? err : null
}

module.exports.errorOf = errorOf
