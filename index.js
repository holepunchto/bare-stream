const Stream = require('./lib/stream')
const Readable = require('./lib/web/readable')
const Writable = require('./lib/web/writable')
const Duplex = require('./lib/web/duplex')
const Transform = require('./lib/transform')
const PassThrough = require('./lib/passthrough')
const { pipeline } = require('./lib/pipeline')
const finished = require('./lib/finished')
const duplexPair = require('./lib/duplex-pair')
const addAbortSignal = require('./lib/abort')
const errors = require('./lib/errors')
const helpers = require('./lib/helpers')

module.exports = exports = Stream

exports.Stream = Stream
exports.Readable = Readable
exports.Writable = Writable
exports.Duplex = Duplex
exports.Transform = Transform
exports.PassThrough = PassThrough

exports.pipeline = pipeline
exports.finished = finished
exports.duplexPair = duplexPair
exports.addAbortSignal = addAbortSignal

exports.errors = errors

exports.getStreamError = helpers.getStreamError
exports.isStream = helpers.isStream
exports.isEnding = helpers.isEnding
exports.isEnded = helpers.isEnded
exports.isFinishing = helpers.isFinishing
exports.isFinished = helpers.isFinished
exports.isDisturbed = helpers.isDisturbed
exports.isErrored = helpers.isErrored
exports.isReadable = helpers.isReadable
exports.isWritable = helpers.isWritable
