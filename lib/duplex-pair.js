const Duplex = require('./web/duplex')
const StreamError = require('./errors')

class DuplexSide extends Duplex {
  constructor(opts) {
    super(opts)

    this._otherSide = null
    this._cb = null
    this._finalCb = null

    this._onotherend = this._onotherend.bind(this)
    this._onotherclose = this._onotherclose.bind(this)
  }

  _read() {
    this._release(null)
  }

  _write(chunk, encoding, cb) {
    if (this._otherSide.destroyed) return cb(StreamError.STREAM_DESTROYED())

    // The other side may be destroyed while the chunk is pushed, which has to
    // release this write.
    this._otherSide._cb = cb
    this._otherSide.push(chunk)
  }

  _cancelWrite() {
    this._otherSide._release(StreamError.STREAM_DESTROYED())
  }

  _final(cb) {
    if (this._otherSide.closed) return cb(StreamError.PREMATURE_CLOSE())

    this._finalCb = cb
    this._otherSide.on('end', this._onotherend).on('close', this._onotherclose)
    this._otherSide.push(null)
  }

  _destroy(err, cb) {
    const other = this._otherSide

    if (!other.destroyed) {
      if (err) other.destroy()
      else other.push(null)
    }

    cb(null)
  }

  // Destroying waits for a final in progress, which waits for the other side
  // to end, so a destroy has to finish it.
  _predestroy() {
    this._finishFinal(StreamError.STREAM_DESTROYED())
    this._release(StreamError.STREAM_DESTROYED())
  }

  // Calls back the write of the other side that waits for this side to read.
  _release(err) {
    const cb = this._cb
    if (cb === null) return

    this._cb = null
    cb(err)
  }

  _onotherend() {
    this._finishFinal(null)
  }

  _onotherclose() {
    this._finishFinal(StreamError.PREMATURE_CLOSE())
  }

  _finishFinal(err) {
    const cb = this._finalCb
    if (!cb) return

    this._finalCb = null
    this._otherSide.off('end', this._onotherend).off('close', this._onotherclose)
    cb(err)
  }
}

module.exports = function duplexPair(opts) {
  const a = new DuplexSide(opts)
  const b = new DuplexSide(opts)

  a._otherSide = b
  b._otherSide = a

  return [a, b]
}
