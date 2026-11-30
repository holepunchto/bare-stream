const readable = require('./lib/readable-stream')
const writable = require('./lib/writable-stream')
const transform = require('./lib/transform-stream')
const { CountQueuingStrategy, ByteLengthQueuingStrategy } = require('./lib/queuing-strategy')

exports.ReadableStream = readable.ReadableStream
exports.ReadableStreamDefaultReader = readable.ReadableStreamDefaultReader
exports.ReadableStreamDefaultController = readable.ReadableStreamDefaultController
exports.isReadableStream = readable.isReadableStream
exports.isReadableStreamErrored = readable.isReadableStreamErrored
exports.isReadableStreamDisturbed = readable.isReadableStreamDisturbed

exports.WritableStream = writable.WritableStream
exports.WritableStreamDefaultWriter = writable.WritableStreamDefaultWriter
exports.WritableStreamDefaultController = writable.WritableStreamDefaultController
exports.isWritableStream = writable.isWritableStream

exports.TransformStream = transform.TransformStream
exports.TransformStreamDefaultController = transform.TransformStreamDefaultController
exports.isTransformStream = transform.isTransformStream

exports.CountQueuingStrategy = CountQueuingStrategy
exports.ByteLengthQueuingStrategy = ByteLengthQueuingStrategy
