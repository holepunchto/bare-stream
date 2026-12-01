const initialCapacity = 16

// Keep a grown buffer across fill and drain cycles unless it is large.
const maxIdleCapacity = 1024

// Most queues stay empty, so they share an empty buffer until the first push.
const empty = []

module.exports = class Queue {
  constructor() {
    this._buffer = empty
    this._mask = 0
    this._head = 0
    this.length = 0
  }

  push(value) {
    if (this.length === this._buffer.length) this._grow()

    this._buffer[(this._head + this.length) & this._mask] = value
    this.length++
  }

  unshift(value) {
    if (this.length === this._buffer.length) this._grow()

    this._head = (this._head - 1) & this._mask
    this._buffer[this._head] = value
    this.length++
  }

  peek() {
    return this.length === 0 ? undefined : this._buffer[this._head]
  }

  shift() {
    if (this.length === 0) return undefined

    const value = this._buffer[this._head]

    this._buffer[this._head] = undefined
    this._head = (this._head + 1) & this._mask
    this.length--

    if (this.length === 0 && this._buffer.length > maxIdleCapacity) {
      this._buffer = empty
      this._mask = 0
      this._head = 0
    }

    return value
  }

  _grow() {
    const buffer = new Array(Math.max(this._buffer.length * 2, initialCapacity))

    for (let i = 0; i < this.length; i++) {
      buffer[i] = this._buffer[(this._head + i) & this._mask]
    }

    this._buffer = buffer
    this._mask = buffer.length - 1
    this._head = 0
  }
}
