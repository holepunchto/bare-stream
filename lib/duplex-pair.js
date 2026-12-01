const Duplex = require('./web/duplex')
const StreamError = require('./errors')
const {
  kOtherSide,
  kPendingWrite,
  kPendingFinal,
  kOnOtherEnd,
  kOnOtherClose
} = require('./symbols')

class DuplexSide extends Duplex {
  constructor(opts) {
    super(opts)

    this[kOtherSide] = null
    this[kPendingWrite] = null
    this[kPendingFinal] = null

    this[kOnOtherEnd] = this._onotherend.bind(this)
    this[kOnOtherClose] = this._onotherclose.bind(this)
  }

  _read() {
    this._release(null)
  }

  _write(chunk, encoding, cb) {
    if (this[kOtherSide].destroyed) return cb(StreamError.STREAM_DESTROYED())

    // The other side may be destroyed while the chunk is pushed, which has to
    // release this write.
    this[kOtherSide][kPendingWrite] = cb
    this[kOtherSide].push(chunk)
  }

  _cancelWrite() {
    this[kOtherSide]._release(StreamError.STREAM_DESTROYED())
  }

  _final(cb) {
    if (this[kOtherSide].closed) return cb(StreamError.PREMATURE_CLOSE())

    this[kPendingFinal] = cb
    this[kOtherSide].on('end', this[kOnOtherEnd]).on('close', this[kOnOtherClose])
    this[kOtherSide].push(null)
  }

  _destroy(err, cb) {
    const other = this[kOtherSide]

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
    const cb = this[kPendingWrite]
    if (cb === null) return

    this[kPendingWrite] = null
    cb(err)
  }

  _onotherend() {
    this._finishFinal(null)
  }

  _onotherclose() {
    this._finishFinal(StreamError.PREMATURE_CLOSE())
  }

  _finishFinal(err) {
    const cb = this[kPendingFinal]
    if (!cb) return

    this[kPendingFinal] = null
    this[kOtherSide].off('end', this[kOnOtherEnd]).off('close', this[kOnOtherClose])
    cb(err)
  }
}

module.exports = function duplexPair(opts) {
  const a = new DuplexSide(opts)
  const b = new DuplexSide(opts)

  a[kOtherSide] = b
  b[kOtherSide] = a

  return [a, b]
}
