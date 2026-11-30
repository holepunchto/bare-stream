const buffer = require('#buffer')

// Holds back a character that is split across chunks. The cut always falls
// right before the first byte of a character, so the joined output equals
// decoding all of the input at once.
module.exports = class Utf8Decoder {
  constructor() {
    this._pending = null
  }

  write(bytes) {
    let result = ''

    if (this._pending !== null) {
      const pending = this._pending
      const missing = sequenceLength(pending[0]) - pending.length

      let i = 0
      while (i < missing && i < bytes.length && isContinuation(bytes[i])) i++

      if (i === bytes.length && i < missing) {
        this._pending = concat(pending, bytes)
        return ''
      }

      this._pending = null

      result = buffer.toString(concat(pending, bytes.subarray(0, i)))
      bytes = bytes.subarray(i)
    }

    const end = completeLength(bytes)

    if (end < bytes.length) this._pending = new Uint8Array(bytes.subarray(end))

    return result + buffer.toString(end === bytes.length ? bytes : bytes.subarray(0, end))
  }

  end() {
    const pending = this._pending

    this._pending = null

    return pending === null ? '' : buffer.toString(pending)
  }
}

function completeLength(bytes) {
  for (let i = bytes.length - 1; i >= 0 && i >= bytes.length - 3; i--) {
    if (isContinuation(bytes[i])) continue

    return bytes.length - i < sequenceLength(bytes[i]) ? i : bytes.length
  }

  return bytes.length
}

function sequenceLength(byte) {
  return byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1
}

function isContinuation(byte) {
  return (byte & 0xc0) === 0x80
}

function concat(a, b) {
  const result = new Uint8Array(a.length + b.length)

  result.set(a)
  result.set(b, a.length)

  return result
}
