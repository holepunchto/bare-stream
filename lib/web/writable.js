const Stream = require('../stream')
const WritableBase = require('../writable')
const StreamError = require('../errors')
const Quiet = require('../stream/quiet')
const { WritableStream } = require('../writable-stream')
const { writerHooks, watch, destroyAfter } = require('./from-web')
const { errorOf } = require('../finished')
const { writableKind } = require('../stream/kind')
const { noop } = require('../async')
const { isClosed, isFinished } = require('../compat')
const { kFromStream } = require('../symbols')

const QuietWritable = Quiet(WritableBase)

module.exports = class Writable extends WritableBase {
  static get [writableKind]() {
    return super[writableKind]
  }

  static fromWeb(writableStream, opts) {
    const writer = writableStream.getWriter()
    const { aborting, ...hooks } = writerHooks(writer)

    const stream = new this({
      ...opts,
      ...hooks,
      destroy(err, cb) {
        destroyAfter(aborting, cb)
      }
    })

    watch(stream, writer)

    return stream
  }

  static toWeb(writable) {
    // The writes of a foreign stream settle once the foreign stream takes them.
    if (!(writable instanceof Stream)) return WritableStream[kFromStream](adapt(writable))

    // The web stream reports the errors of a wrapped stream through promises.
    writable.on('error', noop)

    return WrappedWritableStream[kFromStream](writable)
  }
}

// Writing to a wrapped stream settles once the stream takes the chunk, rather
// than once the chunk is written.
class WrappedWritableStream extends WritableStream {
  _write(chunk) {
    const rejected = this._rejectIfClosed()
    if (rejected !== null) return rejected

    if (chunk === null) return Promise.reject(new TypeError('Chunk must not be null'))

    const stream = this._stream

    return new Promise((resolve, reject) => {
      const ondrain = () => resolve()

      const taken = stream.write(chunk, (err) => {
        stream.off('drain', ondrain)

        if (err) reject(this._errorOr(err))
        else resolve()
      })

      if (taken) resolve()
      else stream.once('drain', ondrain)
    })
  }

  // The close is in progress once the chunks before it have been written. An
  // error raised meanwhile is dropped as soon as the close succeeds, before the
  // stream emits finish.
  _end() {
    const closing = Promise.withResolvers()
    closing.promise.catch(noop)

    this._closing = closing.promise

    this._stream.end((err) => {
      if (err) return closing.reject(err)

      if (this._errored && !this._failed) {
        this._errored = false
        this._storedError = undefined
      }

      closing.resolve()
    })

    return closing.promise
  }

  _closeInFlight() {
    return this._stream.writableLength === 0 && super._closeInFlight()
  }
}

function adapt(foreign) {
  if (isClosed(foreign) || foreign.writableEnded === true) {
    return new QuietWritable().end()
  }

  const adapter = new QuietWritable({
    objectMode: true,
    write(chunk, encoding, cb) {
      if (foreign.write(chunk) !== false) return cb(null)
      settleOn(foreign, 'drain', cb)
    },
    final(cb) {
      foreign.end()
      settleOn(foreign, 'finish', cb)
    },
    // Destroying the foreign stream ends a write that waits for it to drain.
    predestroy() {
      foreign.destroy(this.errored)
    }
  })

  foreign.on('error', (err) => adapter.destroy(err))
  foreign.on('close', () => {
    if (isFinished(foreign) !== true) adapter.destroy(StreamError.PREMATURE_CLOSE())
  })

  return adapter
}

function settleOn(foreign, name, cb) {
  const onevent = () => done(null)
  const onerror = (err) => done(err)
  const onclose = () => done(errorOf(foreign) || StreamError.PREMATURE_CLOSE())

  foreign.on(name, onevent).on('error', onerror).on('close', onclose)

  function done(err) {
    foreign.off(name, onevent).off('error', onerror).off('close', onclose)
    cb(err)
  }
}
