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
