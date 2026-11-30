const Stream = require('../stream')
const WritableBase = require('../writable')
const StreamError = require('../errors')
const { QuietWritable, WritableStream, toWritableStream } = require('../writable-stream')
const { writerHooks, watch, destroyAfter } = require('./from-web')
const { errorOf } = require('../finished')
const { writableKind } = require('../stream/kind')
const { noop, isClosed, isFinished } = require('../utils')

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
    if (!(writable instanceof Stream)) return toWritableStream(adapt(writable), WritableStream)

    // The web stream reports the errors of a wrapped stream through promises.
    writable.on('error', noop)

    return toWritableStream(writable)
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
