const DuplexBase = require('../duplex')
const Readable = require('./readable')
const Writable = require('./writable')
const { read, cancel, writerHooks, watch, destroyAfter } = require('./from-web')
const { duplexKind } = require('../stream/kind')

module.exports = class Duplex extends DuplexBase {
  static get [duplexKind]() {
    return super[duplexKind]
  }

  static fromWeb({ readable, writable }, opts) {
    const reader = readable.getReader()
    const writer = writable.getWriter()
    const { aborting, ...hooks } = writerHooks(writer)

    const duplex = new this({
      allowHalfOpen: false,
      ...opts,
      // Both sides are backed by the web streams, so neither can be turned off.
      readable: true,
      writable: true,
      ...hooks,
      read() {
        read(this, reader)
      },
      destroy(err, cb) {
        destroyAfter(() => Promise.all([cancel(this, reader, err), aborting()]), cb)
      }
    })

    watch(duplex, reader)
    watch(duplex, writer)

    return duplex
  }

  static toWeb(duplex) {
    return { readable: Readable.toWeb(duplex), writable: Writable.toWeb(duplex) }
  }
}
