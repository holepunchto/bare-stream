module.exports = class StreamError extends Error {
  constructor(msg, fn = StreamError, opts = {}) {
    const { code = fn.name } = opts

    super(`${code}: ${msg}`, opts)

    this.code = code

    if (Error.captureStackTrace) Error.captureStackTrace(this, fn)
  }

  get name() {
    return 'StreamError'
  }

  static STREAM_DESTROYED(msg = 'Stream was destroyed') {
    return new StreamError(msg, StreamError.STREAM_DESTROYED)
  }

  static WRITE_AFTER_END(msg = 'Write after end') {
    return new StreamError(msg, StreamError.WRITE_AFTER_END)
  }

  static PUSH_AFTER_END(msg = 'Push after end') {
    return new StreamError(msg, StreamError.PUSH_AFTER_END)
  }

  static UNSHIFT_AFTER_END(msg = 'Unshift after end') {
    return new StreamError(msg, StreamError.UNSHIFT_AFTER_END)
  }

  static UNABLE_TO_PIPE(msg = 'Cannot pipe to a closed or destroyed stream') {
    return new StreamError(msg, StreamError.UNABLE_TO_PIPE)
  }

  static PREMATURE_CLOSE(msg = 'Premature close') {
    return new StreamError(msg, StreamError.PREMATURE_CLOSE)
  }

  static OPERATION_ABORTED(cause, msg = 'Operation aborted') {
    return new StreamError(msg, StreamError.OPERATION_ABORTED, { cause })
  }

  static UNKNOWN_ENCODING(msg) {
    return new StreamError(msg, StreamError.UNKNOWN_ENCODING)
  }

  static INVALID_ARGUMENT(msg) {
    return new StreamError(msg, StreamError.INVALID_ARGUMENT)
  }
}
