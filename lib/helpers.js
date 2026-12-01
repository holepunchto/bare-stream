const Stream = require('./stream')
const { READ_ENDING } = require('./constants')
const { kState } = require('./symbols')

exports.getStreamError = function getStreamError(stream) {
  return stream.errored || null
}

exports.isStream = function isStream(stream) {
  return (
    typeof stream === 'object' &&
    stream !== null &&
    (!!stream._readableState || !!stream._writableState)
  )
}

exports.isEnding = function isEnding(stream) {
  return stream instanceof Stream && (stream[kState] & READ_ENDING) !== 0
}

exports.isEnded = function isEnded(stream) {
  return stream.readableEnded === true
}

exports.isFinishing = function isFinishing(stream) {
  return stream.writableEnded === true && stream.writableFinished !== true
}

exports.isFinished = function isFinished(stream) {
  return stream.writableFinished === true
}

exports.isDisturbed = function isDisturbed(stream) {
  if (!(stream instanceof Stream)) return stream.readableDidRead === true

  const rs = stream._readableState
  const ws = stream._writableState

  return stream.destroyed || (rs !== null && rs.didRead) || (ws !== null && ws.pushed > 0)
}

exports.isErrored = function isErrored(stream) {
  return exports.getStreamError(stream) !== null
}

exports.isReadable = function isReadable(stream) {
  return stream.readable === true
}

exports.isWritable = function isWritable(stream) {
  return stream.writable === true
}
