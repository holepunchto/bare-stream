const Queue = require('./queue')
const { updateLifecycle, callHook } = require('./lifecycle')
const { countSize, highWaterMarkOf } = require('./queuing')
const { encodingIndex, encodingAt, EncodedString, defaultByteLength } = require('./encoding')
const {
  DESTROY_STATUS,
  OPENING,
  WRITE_ACTIVE,
  WRITE_DONE,
  WRITE_DRAIN_STATUS,
  WRITE_FINISHING,
  WRITE_FINISHING_STATUS,
  WRITE_NEXT_TICK,
  WRITE_PRIMARY,
  WRITE_QUEUED,
  WRITE_STATUS,
  WRITE_UNDRAINED,
  WRITE_UPDATING,
  WRITE_WRITING
} = require('./constants')
const { kState } = require('./symbols')

// These bits are local to the writable side. The default encoding is stored as
// an index into the encodings that bare-encoding accepts.
const OBJECT_MODE = 1 << 0
const KEEP_STRINGS = 1 << 1
const ENCODING_SHIFT = 2
const ENCODING_MASK = 0b111 << ENCODING_SHIFT

module.exports = class WritableState {
  constructor(
    stream,
    {
      objectMode,
      writableObjectMode,
      highWaterMark,
      writableHighWaterMark,
      map = null,
      mapWritable,
      byteLength,
      byteLengthWritable,
      decodeStrings = true,
      defaultEncoding = 'utf8'
    } = {}
  ) {
    // The options shared by both sides win over those of one side.
    const isObjectMode = !!(objectMode || writableObjectMode)

    this.stream = stream
    this.queue = new Queue()
    this.highWaterMark = highWaterMarkOf(highWaterMark, writableHighWaterMark, isObjectMode)
    this.flags =
      (isObjectMode ? OBJECT_MODE : 0) |
      (decodeStrings === false ? KEEP_STRINGS : 0) |
      (encodingIndex(defaultEncoding) << ENCODING_SHIFT)
    this.buffered = 0
    this.pushed = 0
    this.written = 0
    this.writing = 0
    this.writingBytes = 0
    this.corked = 0
    this.callbacks = new Queue()
    this.byteLength =
      byteLengthWritable || byteLength || (isObjectMode ? countSize : defaultByteLength)
    this.map = mapWritable || map
    this.afterWrite = afterWrite.bind(this)
    this.afterUpdateNextTick = updateWriteNextTick.bind(this)
  }

  get objectMode() {
    return (this.flags & OBJECT_MODE) !== 0
  }

  get decodeStrings() {
    return (this.flags & KEEP_STRINGS) === 0
  }

  get defaultEncoding() {
    return encodingAt((this.flags & ENCODING_MASK) >> ENCODING_SHIFT)
  }

  set defaultEncoding(encoding) {
    this.flags = (this.flags & ~ENCODING_MASK) | (encodingIndex(encoding) << ENCODING_SHIFT)
  }

  get autoDestroy() {
    return true
  }

  get emitClose() {
    return true
  }

  get ended() {
    return (this.stream[kState] & WRITE_DONE) !== 0
  }

  get closed() {
    return this.stream.closed
  }

  get errored() {
    return this.stream.errored
  }

  push(data) {
    if (this.map !== null) data = this.map(data)

    this.buffered += this.byteLength(data)
    this.queue.push(data)
    this.pushed++

    if (this.buffered < this.highWaterMark) {
      this.stream[kState] |= WRITE_QUEUED
      return true
    }

    this.stream[kState] |= WRITE_QUEUED | WRITE_UNDRAINED
    return false
  }

  shift() {
    const data = this.queue.shift()

    this.writingBytes += this.byteLength(data)
    if (this.queue.length === 0) this.stream[kState] &= ~WRITE_QUEUED

    return data
  }

  // The number of writes that have finished or are in progress.
  get started() {
    return this.written + this.writing
  }

  // Calls back with an error, or null, once the writes up to the target have
  // been written. A write callback survives a destroy if its write has started.
  wait(cb, write = false, target = this.pushed) {
    if (this.written >= target) cb(null)
    else this.callbacks.push({ target, cb, write })
  }

  // End callbacks wait for the stream to finish, so they move behind the
  // callbacks that were queued after them.
  flush(err) {
    const callbacks = this.callbacks
    const deferred = (this.stream[kState] & (WRITE_UPDATING | DESTROY_STATUS)) !== 0 ? [] : null

    // A callback may write, end or destroy, which can empty the queue.
    for (let n = callbacks.length; n > 0 && callbacks.length > 0; n--) {
      const target = callbacks.peek().target

      if (target <= this.written) callBack(callbacks.shift(), err, deferred)
      else if (target === Infinity) callbacks.push(callbacks.shift())
      else break
    }
  }

  discard(err) {
    if (this.callbacks.length === 0) return

    const started = this.started
    const callbacks = this.callbacks
    const deferred = []

    this.callbacks = new Queue()

    while (callbacks.length > 0) {
      const entry = callbacks.shift()

      if (entry.write && entry.target <= started) this.callbacks.push(entry)
      else callBack(entry, err, deferred)
    }
  }

  end(data) {
    if (data !== undefined && data !== null) this.push(data)

    this.stream[kState] = (this.stream[kState] | WRITE_FINISHING) & ~WRITE_PRIMARY
  }

  update() {
    const stream = this.stream

    stream[kState] |= WRITE_UPDATING

    // An error that propagates from a listener must not stall the stream, so
    // the update carries on in the next tick.
    try {
      for (;;) {
        while ((stream[kState] & WRITE_STATUS) === WRITE_QUEUED) this.write()

        if ((stream[kState] & (WRITE_PRIMARY | WRITE_ACTIVE)) === 0) this.updateNonPrimary()

        if ((stream[kState] & WRITE_NEXT_TICK) === 0) break

        stream[kState] &= ~WRITE_NEXT_TICK
      }
    } catch (err) {
      stream[kState] &= ~(WRITE_UPDATING | WRITE_NEXT_TICK)
      this.updateNextTick()
      throw err
    }

    stream[kState] &= ~WRITE_UPDATING
  }

  // A write that throws before calling back fails with the error, while a
  // throw after the callback ran, such as from a listener, propagates.
  write() {
    const stream = this.stream

    stream[kState] |= WRITE_WRITING

    try {
      if (stream._writev && this.queue.length > 1) {
        const batch = []

        while (this.queue.length > 0) {
          const data = this.shift()

          if (data instanceof EncodedString) {
            batch.push({ chunk: data.string, encoding: data.encoding })
          } else {
            batch.push({ chunk: data, encoding: 'buffer' })
          }
        }

        this.writing = batch.length
        stream._writev(batch, this.afterWrite)
      } else {
        const data = this.shift()

        this.writing = 1

        if (data instanceof EncodedString) {
          stream._write(data.string, data.encoding, this.afterWrite)
        } else {
          stream._write(data, 'buffer', this.afterWrite)
        }
      }
    } catch (err) {
      if ((stream[kState] & WRITE_WRITING) === 0) throw err
      this.afterWrite(err)
    }
  }

  updateNonPrimary() {
    const stream = this.stream

    if ((stream[kState] & WRITE_FINISHING_STATUS) === WRITE_FINISHING) {
      stream[kState] |= WRITE_ACTIVE
      callHook((cb) => stream._final(cb), afterUserFinal.bind(this))
      return
    }

    updateLifecycle(stream)
  }

  // Updates right away unless an update is already running, which then runs
  // again, or the stream has yet to start opening.
  kick() {
    if ((this.stream[kState] & (WRITE_UPDATING | OPENING)) === 0) {
      this.update()
    } else {
      this.updateNextTick()
    }
  }

  updateNextTick() {
    if ((this.stream[kState] & WRITE_NEXT_TICK) !== 0) return
    this.stream[kState] |= WRITE_NEXT_TICK
    if ((this.stream[kState] & WRITE_UPDATING) === 0) queueMicrotask(this.afterUpdateNextTick)
  }
}

// A write callback runs right away only for a write that completes later, so
// that it never runs before write() or destroy() returns. The deferred ones
// run together, before anything queued after the first of them.
function callBack(entry, err, deferred) {
  if (!entry.write || deferred === null) return entry.cb(err)

  if (deferred.length === 0) {
    queueMicrotask(() => {
      for (const cb of deferred) cb(err)
    })
  }

  deferred.push(entry.cb)
}

function afterWrite(err) {
  const stream = this.stream

  stream[kState] &= ~WRITE_WRITING

  this.written += this.writing
  this.writing = 0
  this.buffered -= this.writingBytes
  this.writingBytes = 0

  try {
    this.flush(err || null)
  } finally {
    if (err) {
      // A write that fails right away holds off the destroy hook, so that the
      // writes of the same tick fail before the error is emitted.
      if ((stream[kState] & WRITE_UPDATING) !== 0) {
        stream[kState] |= WRITE_ACTIVE
        queueMicrotask(() => {
          stream[kState] &= ~WRITE_ACTIVE
          this.kick()
        })
      }

      stream.destroy(err)
    } else if ((stream[kState] & WRITE_DRAIN_STATUS) === WRITE_UNDRAINED) {
      stream[kState] &= ~WRITE_UNDRAINED

      queueMicrotask(() => emitDrain(stream))
    }

    this.kick()
  }
}

function emitDrain(stream) {
  if ((stream[kState] & DESTROY_STATUS) === 0) stream.emit('drain')
}

// The prefinish step runs after _final, so that a final option given by the
// user cannot replace the flush of a transform.
function afterUserFinal(err) {
  if (err || (this.stream[kState] & DESTROY_STATUS) !== 0) afterFinal.call(this, err)
  else callHook((cb) => this.stream._prefinish(cb), afterFinal.bind(this))
}

function afterFinal(err) {
  const stream = this.stream

  if (err) stream.destroy(err)

  if ((stream[kState] & DESTROY_STATUS) === 0) {
    queueMicrotask(() => finish(this))
  } else {
    stream[kState] &= ~WRITE_ACTIVE
    this.kick()
  }
}

// A stream that fails to finish has still been ended.
function finish(state) {
  const stream = state.stream

  try {
    if ((stream[kState] & DESTROY_STATUS) === 0) {
      stream[kState] = (stream[kState] | WRITE_DONE) & ~WRITE_FINISHING
      state.discard(null)
      stream.emit('finish')
    }
  } finally {
    stream[kState] &= ~WRITE_ACTIVE
    state.kick()
  }
}

function updateWriteNextTick() {
  if ((this.stream[kState] & WRITE_UPDATING) === 0) {
    this.stream[kState] &= ~WRITE_NEXT_TICK
    this.update()
  }
}
