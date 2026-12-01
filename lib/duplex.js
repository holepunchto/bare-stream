const Readable = require('./stream/readable')
const Writable = require('./writable')
const { duplexKind, hasInstance } = require('./stream/kind')

// The readable mixin is applied last so that its static methods take
// precedence, as a duplex is first and foremost a readable stream.
module.exports = class Duplex extends Readable(Writable) {
  static get [duplexKind]() {
    return 0 // Compatibility version
  }

  static [Symbol.hasInstance](value) {
    return hasInstance(this, value, duplexKind)
  }

  get [duplexKind]() {
    return Duplex[duplexKind]
  }

  get allowHalfOpen() {
    return this._readableState.allowHalfOpen
  }

  set allowHalfOpen(allowHalfOpen) {
    this._readableState.allowHalfOpen = allowHalfOpen
  }
}
