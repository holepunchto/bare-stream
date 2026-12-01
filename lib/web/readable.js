const Stream = require('../stream')
const ReadableBase = require('../readable')
const StreamError = require('../errors')
const Quiet = require('../stream/quiet')
const { ReadableStream } = require('../readable-stream')
const { extractHighWaterMark, extractSizeAlgorithm } = require('../queuing')
const { read, cancel, watch, destroyAfter } = require('./from-web')
const { errorOf } = require('../finished')
const { readableKind } = require('../stream/kind')
const { noop } = require('../async')
const { isEnded } = require('../compat')
const { kFromStream } = require('../symbols')

const QuietReadable = Quiet(ReadableBase)

module.exports = class Readable extends ReadableBase {
  static get [readableKind]() {
    return super[readableKind]
  }

  static fromWeb(readableStream, opts) {
    const reader = readableStream.getReader()

    const stream = new this({
      ...opts,
      read() {
        read(this, reader)
      },
      destroy(err, cb) {
        destroyAfter(() => cancel(this, reader, err), cb)
      }
    })

    watch(stream, reader)

    return stream
  }

  static toWeb(readable, opts = {}) {
    const { strategy } = opts

    if (readable instanceof Stream && !strategy) {
      // The web stream reports the errors of a wrapped stream through promises.
      readable.on('error', noop)

      return ReadableStream[kFromStream](readable, readable)
    }

    const queue = strategy
      ? {
          highWaterMark: extractHighWaterMark(strategy, 1),
          byteLength: extractSizeAlgorithm(strategy)
        }
      : {}

    const stream =
      typeof readable.on === 'function'
        ? adapt(readable, queue)
        : QuietReadable.from(readable, queue)

    return ReadableStream[kFromStream](stream, readable)
  }
}

// Unlike its async iterator, the events of a stream leave the stream open once
// its readable side ends, and let a cancel destroy it with the reason.
function adapt(readable, opts) {
  let ended = false
  let listening = false

  const adapter = new QuietReadable({
    objectMode: true,
    ...opts,
    read() {
      if (!listening) {
        listening = true
        readable.on('data', ondata)
      }

      readable.resume()
    },
    predestroy() {
      if (!ended) readable.destroy(this.errored)
    }
  })

  if (isEnded(readable) === true) {
    onend()
  } else if (readable.destroyed) {
    adapter.destroy(errorOf(readable) || StreamError.PREMATURE_CLOSE())
  } else {
    readable
      .on('end', onend)
      .on('error', (err) => adapter.destroy(err))
      .on('close', () => {
        if (!ended) adapter.destroy(StreamError.PREMATURE_CLOSE())
      })
  }

  return adapter

  function ondata(data) {
    if (!adapter.push(data)) readable.pause()
  }

  function onend() {
    ended = true
    adapter.push(null)
  }
}
