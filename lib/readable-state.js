const buffer = require('#buffer')
const Queue = require('./queue')
const StreamError = require('./errors')
const updateLifecycle = require('./lifecycle')
const { countSize } = require('./queuing-strategy')
const {
  isTypedArray,
  defaultByteLength,
  highWaterMarkOf,
  isClosed,
  willEmitClose,
  noop
} = require('./utils')
const {
  DESTROY_STATUS,
  OPENING,
  READ_ACTIVE,
  READ_DONE,
  READ_EMITTED_READABLE,
  READ_EMIT_DATA,
  READ_EMIT_READABLE,
  READ_ENDING,
  READ_ENDING_STATUS,
  READ_FLOWING,
  READ_NEEDS_PUSH,
  READ_NEXT_TICK,
  READ_PIPE_DRAINED,
  READ_PRIMARY,
  READ_QUEUED,
  READ_READABLE_STATUS,
  READ_RESUMED,
  READ_DEMAND,
  READ_SHOULD_NOT_READ,
  READ_STATUS,
  READ_UPDATING
} = require('./constants')

// These bits are local to the readable side, so they live apart from the stream
// state, which has no room left for them.
const OBJECT_MODE = 1 << 0
const DID_READ = 1 << 1
const PAUSED = 1 << 2
const PIPE_END = 1 << 3
const RETRYING = 1 << 4
const READABLE_AT_END = 1 << 5
const NO_HALF_OPEN = 1 << 6
const RESUMING = 1 << 7
const END_WHEN_EMPTY = 1 << 8
const DISABLED = 1 << 9

module.exports = class ReadableState {
  constructor(
    stream,
    {
      objectMode,
      readableObjectMode,
      highWaterMark,
      readableHighWaterMark,
      map = null,
      mapReadable,
      byteLength,
      byteLengthReadable,
      allowHalfOpen = true,
      readable = true
    } = {}
  ) {
    // The options shared by both sides win over those of one side.
    const isObjectMode = !!(objectMode || readableObjectMode)

    this.stream = stream
    this.queue = new Queue()
    this.highWaterMark = highWaterMarkOf(highWaterMark, readableHighWaterMark, isObjectMode)
    this.buffered = 0
    this.flags =
      (isObjectMode ? OBJECT_MODE : 0) |
      (allowHalfOpen ? 0 : NO_HALF_OPEN) |
      (readable === false ? DISABLED : 0)
    this.byteLength =
      byteLengthReadable || byteLength || (isObjectMode ? countSize : defaultByteLength)
    this.map = mapReadable || map
    this.decoder = null
    this.pipeTo = null
    this.afterUpdateNextTick = updateReadNextTick.bind(this)
  }

  get objectMode() {
    return (this.flags & OBJECT_MODE) !== 0
  }

  get didRead() {
    return (this.flags & DID_READ) !== 0
  }

  get resuming() {
    return (this.flags & RESUMING) !== 0
  }

  set resuming(resuming) {
    if (resuming) this.flags |= RESUMING
    else this.flags &= ~RESUMING
  }

  get paused() {
    return (this.flags & PAUSED) !== 0
  }

  set paused(paused) {
    if (paused) this.flags |= PAUSED
    else this.flags &= ~PAUSED
  }

  get allowHalfOpen() {
    return (this.flags & NO_HALF_OPEN) === 0
  }

  set allowHalfOpen(allowHalfOpen) {
    if (allowHalfOpen) this.flags &= ~NO_HALF_OPEN
    else this.flags |= NO_HALF_OPEN
  }

  // A disabled side never emits end, so it never ends the writable side.
  get endsWritable() {
    return (this.flags & (NO_HALF_OPEN | DISABLED)) === NO_HALF_OPEN
  }

  get autoDestroy() {
    return true
  }

  get emitClose() {
    return true
  }

  get closed() {
    return this.stream.closed
  }

  get ending() {
    return (this.stream._state & READ_ENDING) !== 0
  }

  get ended() {
    return (this.stream._state & READ_DONE) !== 0
  }

  get endEmitted() {
    return this.ended
  }

  get errored() {
    return this.stream.errored
  }

  pipe(pipeTo, opts, cb) {
    if (this.pipeTo !== null) throw StreamError.INVALID_ARGUMENT('Can only pipe to one destination')

    if (typeof opts === 'function') {
      cb = opts
      opts = {}
    }

    if (!opts) opts = {}
    if (typeof cb !== 'function') cb = null

    const { end = true } = opts

    const src = this.stream

    let srcClosed = false
    let destClosed = false
    let error = null

    src._state |= READ_PIPE_DRAINED
    this.flags &= ~PAUSED
    this.pipeTo = pipeTo
    if (end) this.flags |= PIPE_END

    const onsrcclose = () => {
      if (srcClosed) return
      srcClosed = true

      if (src.errored) error = src.errored

      // A destination that is not ended by the pipe outlives it.
      if (destClosed || !end) return finish()

      if (src.readableEnded) return

      const err = error || StreamError.PREMATURE_CLOSE('Readable stream closed')

      // A destination that cannot be destroyed never closes, so the pipe ends
      // without it.
      if (typeof pipeTo.destroy === 'function') return pipeTo.destroy(err)

      error = err
      finish()
    }

    const ondestclose = () => {
      if (destClosed) return
      destClosed = true

      if (srcClosed) return finish()

      if (src.readableEnded) finish()
      else src.destroy(error || StreamError.PREMATURE_CLOSE('Writable stream closed'))
    }

    const ondesterror = (err) => {
      if (err) error = err
      ondestclose()
    }

    const ondestdrain = afterDrain.bind(this)

    // The error is passed to the callback, so it must not also crash.
    if (cb) src.on('error', noop)

    src.on('close', onsrcclose)

    pipeTo.on('error', ondesterror).on('close', ondestclose).on('drain', ondestdrain)

    // A destination that never closes is done once it has finished.
    if (end && !canClose(pipeTo)) pipeTo.on('finish', ondestclose)

    src.emit('piping', pipeTo)
    pipeTo.emit('pipe', src)

    if (src.readableEnded && end) pipeTo.end()
    if (src.closed) onsrcclose()
    if (isClosed(pipeTo)) ondestclose()

    function finish() {
      src.off('error', noop).off('close', onsrcclose)

      pipeTo.off('error', ondesterror).off('close', ondestclose).off('drain', ondestdrain)
      pipeTo.off('finish', ondestclose)

      if (cb !== null) cb(error)
    }
  }

  push(data) {
    const stream = this.stream

    if ((stream._state & DESTROY_STATUS) !== 0) return false

    if (data === null) {
      if ((stream._state & (READ_ENDING | READ_DONE)) !== 0) return false

      if (this.decoder !== null) {
        const remaining = this.decoder.end()
        if (remaining !== '') this.add(remaining, false)
      }

      this.flags |= READABLE_AT_END

      stream._state =
        (stream._state | READ_ENDING) & ~(READ_PRIMARY | READ_NEEDS_PUSH | READ_EMITTED_READABLE)
      return false
    }

    if ((stream._state & (READ_ENDING | READ_DONE)) !== 0) {
      stream.destroy(StreamError.PUSH_AFTER_END())
      return false
    }

    // An empty chunk is dropped but still lets the stream read again. From
    // within _read, that happens on the next tick and only once until data is
    // pushed, as it could otherwise loop forever.
    if ((this.flags & OBJECT_MODE) === 0 && isTypedArray(data) && data.byteLength === 0) {
      if ((stream._state & READ_UPDATING) === 0) {
        this.unblock()
      } else if ((this.flags & RETRYING) === 0) {
        this.flags |= RETRYING
        queueMicrotask(afterEmptyPush.bind(this))
      }

      return this.buffered < this.highWaterMark
    }

    if (this.decoder !== null && isTypedArray(data)) {
      data = this.decoder.write(data)

      if (data === '') {
        stream._state &= ~READ_NEEDS_PUSH
        return this.buffered < this.highWaterMark
      }
    }

    return this.add(data, false)
  }

  decodeBuffered() {
    const queue = this.queue

    if (queue.length === 0) return

    this.queue = new Queue()
    this.buffered = 0

    while (queue.length > 0) {
      let data = queue.shift()

      if (isTypedArray(data)) data = this.decoder.write(data)
      if (data === '') continue

      this.queue.push(data)
      this.buffered += this.byteLength(data)
    }

    if ((this.stream._state & READ_ENDING) !== 0) {
      const remaining = this.decoder.end()

      if (remaining !== '') {
        this.queue.push(remaining)
        this.buffered += this.byteLength(remaining)
      }
    }

    if (this.queue.length === 0) this.stream._state &= ~READ_QUEUED
  }

  // Ends the stream with an error, which destroys it once the data before the
  // error has been read.
  endWithError(err) {
    const stream = this.stream

    if ((stream._state & DESTROY_STATUS) !== 0) return

    if (this.queue.length === 0) {
      stream.destroy(err)
      return
    }

    if (stream._error === null) stream._error = err

    this.push(null)
    this.afterPush()
  }

  unshift(data) {
    if (data === null) return this.push(null)
    if ((this.stream._state & DESTROY_STATUS) !== 0) return false

    if ((this.stream._state & READ_DONE) !== 0) {
      this.stream.destroy(StreamError.UNSHIFT_AFTER_END())
      return false
    }

    if (this.decoder !== null && isTypedArray(data)) data = buffer.toString(data)

    return this.add(data, true) && (this.stream._state & (READ_ENDING | READ_DONE)) === 0
  }

  add(data, front) {
    const stream = this.stream

    if (this.map !== null) data = this.map(data)

    if (data !== null) {
      this.buffered += this.byteLength(data)

      if (front) this.queue.unshift(data)
      else this.queue.push(data)

      stream._state = (stream._state | READ_QUEUED) & ~READ_EMITTED_READABLE
    }

    stream._state &= ~READ_NEEDS_PUSH
    this.flags &= ~RETRYING

    return this.buffered < this.highWaterMark
  }

  shift() {
    const data = this.queue.shift()

    this.buffered -= this.byteLength(data)
    if (this.queue.length === 0) {
      this.stream._state &= ~(READ_QUEUED | READ_EMITTED_READABLE)
    }

    this.flags |= DID_READ

    return data
  }

  // Taking the last chunk after the end also asks for the end.
  deliver() {
    const stream = this.stream
    const data = this.shift()

    if ((stream._state & (READ_ENDING | READ_QUEUED)) === READ_ENDING) {
      stream._state |= READ_DEMAND
    }

    if (this.pipeTo !== null && this.pipeTo.write(data) === false) {
      stream._state &= ~READ_FLOWING
    }

    if ((stream._state & READ_EMIT_DATA) !== 0) {
      stream.emit('data', data)
    }

    return data
  }

  read() {
    const stream = this.stream

    if ((stream._state & READ_STATUS) === READ_QUEUED) return this.deliver()

    stream._state |= READ_DEMAND

    return null
  }

  drain() {
    const stream = this.stream

    while ((stream._state & READ_STATUS) === READ_QUEUED && (stream._state & READ_FLOWING) !== 0) {
      this.deliver()
    }
  }

  update() {
    const stream = this.stream

    stream._state |= READ_UPDATING

    // An error that propagates from a listener must not stall the stream, so
    // the update carries on in the next tick.
    try {
      for (;;) {
        this.drain()

        while ((stream._state & READ_SHOULD_NOT_READ) === 0 && this.wantsData()) {
          stream._state = (stream._state | READ_NEEDS_PUSH) & ~READ_DEMAND

          try {
            stream._read(this.highWaterMark)
          } catch (err) {
            stream.destroy(err)
          }

          this.drain()
        }

        if (this.wantsReadable()) {
          stream._state |= READ_EMITTED_READABLE
          this.flags &= ~READABLE_AT_END
          queueMicrotask(() => emitReadable(stream))
        }

        if ((stream._state & (READ_PRIMARY | READ_ACTIVE)) === 0) this.updateNonPrimary()

        if ((stream._state & READ_NEXT_TICK) === 0) break

        stream._state &= ~READ_NEXT_TICK
      }
    } catch (err) {
      stream._state &= ~(READ_UPDATING | READ_NEXT_TICK)
      this.updateNextTick()
      throw err
    }

    stream._state &= ~READ_UPDATING
  }

  // Lets the next update read again although nothing was pushed since the
  // last read.
  unblock() {
    this.stream._state &= ~READ_NEEDS_PUSH
  }

  // Treats the reads so far as answered, even if nothing was pushed, so only a
  // later read asks for data again.
  answerReads() {
    this.stream._state &= ~(READ_NEEDS_PUSH | READ_DEMAND)
  }

  // Ends once everything has been read, without waiting for a consumer to read
  // the end, as a web stream closes once its queue is empty.
  endWhenEmpty() {
    this.flags |= END_WHEN_EMPTY
  }

  // Reads ahead up to the high water mark, and beyond it only while the buffer
  // is empty and someone is waiting for data.
  wantsData() {
    if (this.buffered < this.highWaterMark) return true

    return this.buffered === 0 && (this.stream._state & (READ_DEMAND | READ_FLOWING)) !== 0
  }

  wantsReadable() {
    const status = this.stream._state & READ_READABLE_STATUS

    if (status === (READ_EMIT_READABLE | READ_QUEUED)) return true

    return status === READ_EMIT_READABLE && (this.flags & READABLE_AT_END) !== 0
  }

  updateNonPrimary() {
    const stream = this.stream

    // The end waits for the consumer to read it, either while flowing or by a
    // read once everything else has been read.
    if ((stream._state & READ_ENDING_STATUS) === READ_ENDING) {
      if (
        (stream._state & (READ_FLOWING | READ_DEMAND)) === 0 &&
        (this.flags & END_WHEN_EMPTY) === 0
      ) {
        return updateLifecycle(stream)
      }

      stream._state |= READ_ACTIVE
      queueMicrotask(() => end(this))
      return
    }

    updateLifecycle(stream)
  }

  // Updates right away unless an update is already running, which then runs
  // again, or the stream has yet to start opening.
  kick() {
    if ((this.stream._state & (READ_UPDATING | OPENING)) === 0) {
      this.update()
    } else {
      this.updateNextTick()
    }
  }

  // Pushed data reaches a flowing consumer right away, while the next read
  // waits for the next tick, as a source may push more before it expects to be
  // read again.
  afterPush() {
    const stream = this.stream

    if ((stream._state & OPENING) !== 0) return

    if ((stream._state & READ_UPDATING) !== 0 || !this.hasConsumer()) {
      this.updateNextTick()
      return
    }

    stream._state |= READ_UPDATING

    try {
      this.drain()
    } finally {
      // A listener may have asked for an update, which no running update loop
      // will now pick up.
      stream._state &= ~(READ_UPDATING | READ_NEXT_TICK)
      this.updateNextTick()
    }
  }

  // A flowing stream that has lost its last data listener keeps pushed data
  // for a listener added in the same tick.
  hasConsumer() {
    const state = this.stream._state

    if ((state & READ_FLOWING) === 0) return false

    return (state & READ_EMIT_DATA) !== 0 || this.pipeTo !== null
  }

  updateNextTick() {
    if ((this.stream._state & READ_NEXT_TICK) !== 0) return
    this.stream._state |= READ_NEXT_TICK
    if ((this.stream._state & READ_UPDATING) === 0) queueMicrotask(this.afterUpdateNextTick)
  }
}

function afterDrain() {
  if ((this.flags & PAUSED) !== 0) return

  this.stream._state |= READ_PIPE_DRAINED
  this.kick()
}

function endWritable(stream) {
  if (stream.writable) stream.end()
}

function emitReadable(stream) {
  if ((stream._state & DESTROY_STATUS) === 0) stream.emit('readable')
}

// A destroy with an error cancels the end, while a clean one lets it through. An
// error that ended the stream destroys it in place of the end.
function end(state) {
  const stream = state.stream

  try {
    // Data put back with unshift() after the last read must be read before the
    // end.
    if ((stream._state & READ_QUEUED) !== 0) return

    if (stream._error === null) {
      stream._state = (stream._state | READ_DONE) & ~READ_ENDING
      state.flags &= ~READABLE_AT_END

      if ((state.flags & PIPE_END) !== 0) state.pipeTo.end()
      if ((state.flags & NO_HALF_OPEN) !== 0) queueMicrotask(() => endWritable(stream))

      stream.emit('end')
    } else if ((stream._state & DESTROY_STATUS) === 0) {
      stream.destroy(stream._error)
    }
  } finally {
    stream._state &= ~READ_ACTIVE
    state.kick()
  }
}

function afterEmptyPush() {
  this.unblock()
  this.updateNextTick()
}

function updateReadNextTick() {
  if ((this.flags & RESUMING) !== 0) {
    this.flags &= ~RESUMING
    this.stream._state |= READ_RESUMED
  }

  if ((this.stream._state & READ_UPDATING) === 0) {
    this.stream._state &= ~READ_NEXT_TICK
    this.update()
  }
}

function canClose(stream) {
  return typeof stream.destroy === 'function' && willEmitClose(stream)
}
