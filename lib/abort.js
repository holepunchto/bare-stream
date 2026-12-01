const StreamError = require('./errors')
const { isClosed } = require('./compat')

module.exports = function addAbortSignal(signal, stream) {
  const onabort = () => stream.destroy(StreamError.OPERATION_ABORTED(signal.reason))

  if (signal.aborted) {
    onabort()
  } else if (!isClosed(stream)) {
    signal.addEventListener('abort', onabort)
    stream.once('close', () => signal.removeEventListener('abort', onabort))
  }

  return stream
}
