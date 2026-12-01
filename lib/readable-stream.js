const Readable = require('./readable')
const Writable = require('./writable')
const Quiet = require('./stream/quiet')
const Queue = require('./queue')
const { extractHighWaterMark, extractSizeAlgorithm } = require('./queuing')
const { isDisturbed } = require('./helpers')
const { isWritableStream } = require('./writable-stream')
const { kFromStream } = require('./symbols')
const { closeError, closedPromise, assertCallbacks } = require('./web-stream')
const { settle, unbox, toError, destroyAndWait, noop } = require('./async')
const { isKind } = require('./stream/kind')

const readableKind = Symbol.for('bare.stream.readable.kind')

const QuietReadable = Quiet(Readable)

// https://streams.spec.whatwg.org/#readablestreamdefaultreader
class ReadableStreamDefaultReader {
  get [Symbol.toStringTag]() {
    return 'ReadableStreamDefaultReader'
  }

  constructor(stream) {
    if (stream.locked) throw new TypeError('Stream is locked')

    stream._reader = this

    this._stream = stream
    this._requests = new Queue()
    this._waiting = false
    this._closed = closedPromise(stream, true)

    this._onreadable = this._onreadable.bind(this)
    this._onclose = this._onclose.bind(this)

    stream._stream.on('end', this._onclose).on('error', this._onclose).on('close', this._onclose)
  }

  get closed() {
    return this._closed.promise
  }

  read() {
    if (this._stream === null) return Promise.reject(released())

    const readableStream = this._stream
    const stream = readableStream._stream

    readableStream._disturbed = true

    // A pull that this read starts already answers it.
    const pulling = readableStream._pulling

    return new Promise((resolve, reject) => {
      if (readableStream._isErrored()) return reject(readableStream._error())

      // A read waits behind the reads already waiting, so that they settle in
      // order.
      if (this._requests.length === 0) {
        if (readableStream._cancelled || readableStream._isClosed()) {
          return resolve({ value: undefined, done: true })
        }

        if (stream._readableState.queue.length > 0) {
          const value = stream.read()

          if (value !== null) return resolve({ value, done: false })
        }
      }

      // The read waits before asking for more data, so that a chunk the pull
      // enqueues answers it even if the pull then errors the stream, as in the
      // spec.
      this._requests.push({ resolve, reject })

      stream.read(0)

      if (this._requests.length > 0 && stream._readableState.queue.length > 0) this._onreadable()
      if (this._requests.length === 0) return

      // A read that has to wait while a pull is in progress pulls again once
      // that pull settles, as in the spec.
      if (pulling) readableStream._pullAgain = true

      // Listening for readable starts the stream, so only do so once a read
      // has to wait.
      if (this._waiting === false) {
        this._waiting = true
        stream.on('readable', this._onreadable)
      }
    })
  }

  releaseLock() {
    if (this._stream === null) return

    const err = released()

    this._stream._stream
      .off('readable', this._onreadable)
      .off('end', this._onclose)
      .off('error', this._onclose)
      .off('close', this._onclose)

    this._closed.release(err)

    while (this._requests.length > 0) this._requests.shift().reject(err)

    this._stream._reader = null
    this._stream = null
  }

  cancel(reason) {
    if (this._stream === null) return Promise.reject(released())

    return this._stream._cancel(reason)
  }

  _onreadable() {
    const stream = this._stream._stream

    while (this._requests.length > 0) {
      const value = stream.read()

      if (value === null) break

      this._requests.shift().resolve({ value, done: false })
    }
  }

  _onclose() {
    const readableStream = this._stream

    if (readableStream._isErrored()) {
      const err = readableStream._error()
      const state = readableStream._stream._readableState

      // A waiting read only waits for a chunk that came after it, so the chunks
      // queued before the error still answer the reads, as in the spec.
      while (this._requests.length > 0 && state.queue.length > 0) {
        this._requests.shift().resolve({ value: state.shift(), done: false })
      }

      while (this._requests.length > 0) this._requests.shift().reject(err)
    } else {
      while (this._requests.length > 0) {
        this._requests.shift().resolve({ value: undefined, done: true })
      }
    }
  }
}

// https://streams.spec.whatwg.org/#readablestreamdefaultcontroller
class ReadableStreamDefaultController {
  get [Symbol.toStringTag]() {
    return 'ReadableStreamDefaultController'
  }

  constructor(stream) {
    this._stream = stream
  }

  get desiredSize() {
    return this._stream._desiredSize()
  }

  enqueue(data) {
    this._stream._enqueue(data)
  }

  close() {
    this._stream._close()
  }

  error(err) {
    this._stream._fail(err)
  }
}

// https://streams.spec.whatwg.org/#readablestream
class ReadableStream {
  static get [readableKind]() {
    return 1 // Compatibility version
  }

  // The source is the stream passed to toWeb(), so that reading it beforehand
  // counts towards disturbed.
  static [kFromStream](stream, source = null) {
    const readableStream = Object.create(this.prototype)

    readableStream._init(stream, source)

    return readableStream
  }

  // Unlike Readable.from(), any iterable is iterated, strings and bytes too.
  // https://streams.spec.whatwg.org/#readable-stream-from-iterable
  static from(iterable) {
    if (iterable === null || iterable === undefined) throw new TypeError('Value is not iterable')

    const isAsync = typeof iterable[Symbol.asyncIterator] === 'function'
    const method = isAsync ? iterable[Symbol.asyncIterator] : iterable[Symbol.iterator]

    if (typeof method !== 'function') throw new TypeError('Value is not iterable')

    const iterator = method.call(iterable)

    if (typeof iterator !== 'object' || iterator === null) {
      throw new TypeError('Iterator is not an object')
    }

    const next = iterator.next

    return new ReadableStream(
      {
        async pull(controller) {
          const result = await next.call(iterator)

          if (typeof result !== 'object' || result === null) {
            throw new TypeError('Iterator result is not an object')
          }

          if (result.done) controller.close()
          else controller.enqueue(isAsync ? result.value : await result.value)
        },
        async cancel(reason) {
          const ret = iterator.return

          if (ret === undefined || ret === null) return

          const result = await ret.call(iterator, reason)

          if (typeof result !== 'object' || result === null) {
            throw new TypeError('Iterator result is not an object')
          }
        }
      },
      { highWaterMark: 0 }
    )
  }

  constructor(underlyingSource = {}, queuingStrategy = {}) {
    const { type, start, pull, cancel } = underlyingSource

    assertCallbacks({ start, pull, cancel })

    if (type === 'bytes') throw new TypeError('Byte streams are not supported')
    if (type !== undefined) throw new TypeError('Invalid source type')
    const highWaterMark = extractHighWaterMark(queuingStrategy, 1)
    const size = extractSizeAlgorithm(queuingStrategy)

    const controller = new ReadableStreamDefaultController(this)
    const pullSource = pull ? () => pull.call(underlyingSource, controller) : null

    // The start promise exists before start is called, which may already push.
    const startup = Promise.withResolvers()
    let starting = startup.promise

    const stream = new QuietReadable({
      objectMode: true,
      eagerOpen: true,
      highWaterMark,
      byteLength: size,
      read: pull ? () => this._pull(starting, pullSource) : null,
      destroy: cancel
        ? (err, cb) => {
            if (!this._cancelled || stream.readableEnded) return cb(null)

            this._cancelling = new Promise((resolve) =>
              resolve(cancel.call(underlyingSource, this._reason))
            )

            settle(() => this._cancelling, cb)
          }
        : null
    })

    this._init(stream, null)

    startup.resolve(start && start.call(underlyingSource, controller))

    starting.then(
      () => {
        starting = null
      },
      (err) => this._fail(err)
    )
  }

  _init(stream, source) {
    stream._readableState.endWhenEmpty()

    this._stream = stream
    this._source = source
    this._reader = null
    this._disturbed = false
    this._reason = undefined
    this._cancelled = false
    this._cancelling = null
    this._errored = false
    this._storedError = undefined
    this._pulling = false
    this._pullAgain = false
  }

  get [readableKind]() {
    return ReadableStream[readableKind]
  }

  get [Symbol.toStringTag]() {
    return 'ReadableStream'
  }

  get locked() {
    return this._reader !== null
  }

  getReader(opts) {
    // Byte streams are not supported, so neither is a byob reader.
    if (opts?.mode !== undefined) throw new TypeError('Invalid reader mode')

    return new ReadableStreamDefaultReader(this)
  }

  cancel(reason) {
    if (this.locked) return Promise.reject(new TypeError('Stream is locked'))

    return this._cancel(reason)
  }

  // https://streams.spec.whatwg.org/#readable-stream-tee
  tee() {
    if (this.locked) throw new TypeError('Stream is locked')

    // Teeing reads the source to completion, so it stays locked for good.
    this._reader = this
    this._disturbed = true

    return tee(this)
  }

  // https://streams.spec.whatwg.org/#rs-pipe-through
  pipeThrough(transform, opts) {
    const { writable, readable } = transform ?? {}

    if (!isWritableStream(writable)) throw new TypeError('Writable side must be a writable stream')
    if (!isKind(readable, ReadableStream, readableKind)) {
      throw new TypeError('Readable side must be a readable stream')
    }

    const options = pipeOptions(opts)

    if (this.locked) throw new TypeError('Stream is locked')
    if (writable.locked) throw new TypeError('Writable side is locked')

    this._pipeTo(writable, options).catch(noop)

    return readable
  }

  pipeTo(destination, opts) {
    if (!isWritableStream(destination)) {
      return Promise.reject(new TypeError('Destination must be a writable stream'))
    }

    let options

    try {
      options = pipeOptions(opts)
    } catch (err) {
      return Promise.reject(err)
    }

    if (this.locked || destination.locked) {
      return Promise.reject(new TypeError('Stream is locked'))
    }

    return this._pipeTo(destination, options)
  }

  // https://streams.spec.whatwg.org/#readable-stream-pipe-to
  _pipeTo(destination, opts) {
    const { preventClose, preventAbort, preventCancel, signal } = opts

    const source = this._stream
    const sink = destination._stream

    this._reader = destination
    this._disturbed = true
    destination._writer = this

    return new Promise((resolve, reject) => {
      let shuttingDown = false

      const shutdown = (action, errored, err) => {
        if (shuttingDown) return
        shuttingDown = true

        // Leave the source to whoever reads it next, rather than flowing.
        source.pause()

        source
          .off('data', ondata)
          .off('end', onsourceend)
          .off('error', onsourceerror)
          .off('close', onsourceclose)

        sink.off('drain', ondrain).off('error', onsinkerror).off('close', onsinkclose)

        if (signal !== undefined) signal.removeEventListener('abort', onabort)

        // https://streams.spec.whatwg.org/#rs-pipeTo-shutdown-with-action
        const written = sink.writable ? Writable.drained(sink) : null

        Promise.resolve(written)
          .then(() => action && action())
          .then(
            () => finalize(errored, err),
            (actionError) => finalize(true, actionError)
          )
      }

      const finalize = (failed, error) => {
        this._reader = null
        destination._writer = null

        if (failed) reject(error)
        else resolve()
      }

      const ondata = (data) => {
        if (sink.write(data) === false) source.pause()
      }

      const ondrain = () => source.resume()

      const onsourceend = () => {
        shutdown(preventClose ? null : closeDestination, false)
      }

      // https://streams.spec.whatwg.org/#writable-stream-default-writer-close-with-error-propagation
      const closeDestination = () => {
        if (destination._isErrored()) return Promise.reject(destination._error())
        if (sink.writableEnded || sink.destroyed) return null

        return destination._close()
      }

      const onsourceerror = (rejection) => {
        const err = unbox(rejection)
        shutdown(preventAbort ? null : () => destination._abort(err), true, err)
      }

      const onsourceclose = () => {
        if (this._isErrored()) onsourceerror(this._error())
        else onsourceend()
      }

      // The source is cancelled with the error the destination is left with,
      // which may differ from the one its underlying stream was destroyed with.
      const onsinkerror = (rejection) => {
        const err = destination._isErrored() ? destination._error() : unbox(rejection)
        shutdown(preventCancel ? null : () => this._cancel(err), true, err)
      }

      const onsinkclose = () => {
        if (destination._isErrored()) onsinkerror(destination._error())
        else onsinkerror(new TypeError('Destination was closed'))
      }

      const onabort = () => {
        const reason = signal.reason

        shutdown(
          () =>
            Promise.all([
              preventAbort ? null : destination._abort(reason),
              preventCancel ? null : this._cancel(reason)
            ]),
          true,
          reason
        )
      }

      if (signal !== undefined) {
        if (signal.aborted) return onabort()

        signal.addEventListener('abort', onabort)
      }

      source
        .on('data', ondata)
        .on('end', onsourceend)
        .on('error', onsourceerror)
        .on('close', onsourceclose)

      // An earlier pipe may have paused the source when it shut down.
      source.resume()

      sink.on('drain', ondrain).on('error', onsinkerror).on('close', onsinkclose)

      if (this._isErrored()) onsourceerror(this._error())
      else if (destination._isErrored()) onsinkerror(destination._error())
      else if (source.readableEnded || source.destroyed) onsourceend()
      else if (sink.writableEnded || sink.destroyed) onsinkclose()
    })
  }

  // https://streams.spec.whatwg.org/#rs-asynciterator
  values(opts) {
    const { preventCancel = false } = opts ?? {}

    const reader = new ReadableStreamDefaultReader(this)

    let ongoing = null
    let pending = 0

    const onresult = (result) => {
      pending--
      if (result.done) reader.releaseLock()
      return result
    }

    const onerror = (err) => {
      pending--
      reader.releaseLock()
      throw err
    }

    const next = () => {
      if (reader._stream === null) return onresult({ value: undefined, done: true })

      return reader.read().then(onresult, onerror)
    }

    const done = (value) => {
      const result = { value, done: true }

      if (reader._stream === null) return onresult(result)

      const cancelling = preventCancel ? null : reader.cancel(value)

      reader.releaseLock()

      return Promise.resolve(cancelling).then(() => onresult(result), onerror)
    }

    // As in the spec, each call waits for the one before it.
    const queue = (fn) => {
      ongoing = pending++ === 0 ? Promise.resolve(fn()) : ongoing.then(fn, fn)
      return ongoing
    }

    return {
      [Symbol.asyncIterator]() {
        return this
      },
      next: () => queue(next),
      return: (value) => queue(() => done(value))
    }
  }

  [Symbol.asyncIterator](opts) {
    return this.values(opts)
  }

  // A cancel destroys the wrapped stream with the reason as its error, while the
  // web stream counts as closed rather than errored.
  _cancel(reason) {
    // https://streams.spec.whatwg.org/#readable-stream-cancel
    this._disturbed = true

    if (this._isErrored()) return Promise.reject(this._error())
    if (this._cancelled || this._isClosed()) return Promise.resolve()

    this._cancelled = true
    this._reason = reason

    // https://streams.spec.whatwg.org/#readable-stream-close
    const reader = this._reader

    if (reader instanceof ReadableStreamDefaultReader) {
      reader._onclose()
      reader._closed.update()
    }

    return this._cancelSteps(reason).then(noop)
  }

  _cancelSteps(reason) {
    return destroyAndWait(this._stream, reason).then(() => this._cancelling)
  }

  // https://streams.spec.whatwg.org/#readable-stream-default-controller-error
  _fail(err) {
    if (this._errored || this._cancelled || this._isClosed()) return

    this._errored = true
    this._storedError = err
    this._stream.destroy(toError(err))
    this._updateReader()
  }

  _updateReader() {
    const reader = this._reader

    if (reader instanceof ReadableStreamDefaultReader) reader._closed.update()
  }

  _isDone() {
    return this._isErrored() || this._cancelled || this._isClosed()
  }

  // The stream counts as closed once it has no more chunks to give, even if
  // the end has yet to be emitted.
  _isClosed() {
    const stream = this._stream

    return stream.readableEnded || (this._isClosing() && stream.readableLength === 0)
  }

  _isClosing() {
    const state = this._stream._readableState

    return state.ending || state.ended
  }

  // The engine only records truthy errors, so the web stream keeps its own
  // stored error, which may be any value. A cancel does not count as an error,
  // while a close before the end does.
  _isErrored() {
    if (this._errored) return true
    if (this._cancelled) return false

    const stream = this._stream

    return !!stream.errored || (stream.closed && !stream.readableEnded)
  }

  _error() {
    if (!this._errored) {
      this._errored = true
      this._storedError = closeError(this._stream)
    }

    return this._storedError
  }

  // https://streams.spec.whatwg.org/#readable-stream-default-controller-get-desired-size
  _desiredSize() {
    if (this._isErrored()) return null
    if (this._cancelled || this._isClosed()) return 0

    return this._stream._readableState.highWaterMark - this._stream.readableLength
  }

  // The underlying stream takes null as the end, so null is not a chunk.
  // https://streams.spec.whatwg.org/#readable-stream-default-controller-enqueue
  _enqueue(data) {
    if (data === null) throw new TypeError('Chunk must not be null')

    this._assertCanCloseOrEnqueue()

    // As in the spec, a waiting read gets the chunk right away, without it
    // being queued.
    const reader = this._reader

    if (
      reader instanceof ReadableStreamDefaultReader &&
      reader._requests.length > 0 &&
      this._stream.readableLength === 0
    ) {
      reader._requests.shift().resolve({ value: data, done: false })

      // The chunk answers the read that the engine is waiting on, and only a
      // read still waiting asks for more.
      if (reader._requests.length > 0) this._stream._readableState.unblock()
      else this._stream._readableState.answerReads()

      if (this._pulling) this._pullAgain = true

      return
    }

    try {
      this._stream.push(data)
    } catch (err) {
      this._fail(err)
      throw err
    }
  }

  _close() {
    this._assertCanCloseOrEnqueue()
    this._stream.push(null)
    this._updateReader()
  }

  // https://streams.spec.whatwg.org/#readable-stream-default-controller-can-close-or-enqueue
  _assertCanCloseOrEnqueue() {
    if (this._cancelled || this._stream.destroyed || this._isClosing()) {
      throw new TypeError('Stream is closed')
    }
  }

  // https://streams.spec.whatwg.org/#readable-stream-default-controller-call-pull-if-needed
  async _pull(starting, pull) {
    if (this._pulling) {
      this._pullAgain = true
      return
    }

    this._pulling = true

    try {
      if (starting !== null) await starting

      // The stream may have closed while it started.
      let again = starting === null || (!this._stream.destroyed && !this._isClosing())

      while (again) {
        this._pullAgain = false
        await pull()

        again = this._pullAgain && this._shouldCallPull()
      }
    } catch (err) {
      this._fail(err)
    }

    this._pulling = false

    this._stream._readableState.answerReads()
  }

  // https://streams.spec.whatwg.org/#readable-stream-default-controller-should-call-pull
  // A flowing consumer with nothing buffered counts as a waiting read.
  _shouldCallPull() {
    const stream = this._stream

    if (stream.destroyed || this._isClosing()) return false

    return (
      this._desiredSize() > 0 ||
      this._unansweredReads() > 0 ||
      (stream.readableFlowing === true && stream.readableLength === 0)
    )
  }

  // The reads that the chunks already enqueued do not answer.
  _unansweredReads() {
    const reader = this._reader

    if (!(reader instanceof ReadableStreamDefaultReader)) return 0

    return reader._requests.length - this._stream._readableState.queue.length
  }
}

// https://streams.spec.whatwg.org/#dictdef-streampipeoptions
function pipeOptions(opts) {
  const { preventClose = false, preventAbort = false, preventCancel = false, signal } = opts ?? {}

  if (signal !== undefined && typeof signal?.addEventListener !== 'function') {
    throw new TypeError('Signal must be an abort signal')
  }

  return { preventClose, preventAbort, preventCancel, signal }
}

// https://streams.spec.whatwg.org/#abstract-opdef-readablestreamdefaulttee
function tee(readableStream) {
  const stream = readableStream._stream
  const branches = [
    new QuietReadable({
      objectMode: true,
      highWaterMark: 1,
      read: resume,
      destroy: (err, cb) => destroy(0, cb)
    }),
    new QuietReadable({
      objectMode: true,
      highWaterMark: 1,
      read: resume,
      destroy: (err, cb) => destroy(1, cb)
    })
  ]
  const wrappers = branches.map((branch) => ReadableStream[kFromStream](branch))
  const cancelling = Promise.withResolvers()

  // As in the spec, the source is read while either branch wants data.
  stream.on('data', (data) => {
    for (let i = 0; i < branches.length; i++) {
      if (!branches[i].destroyed) branches[i].push(data)
    }

    if (!anyWantsData()) stream.pause()
  })
  // An earlier pipe may have paused the source when it shut down.
  stream.resume()

  stream.on('end', onend).on('error', onclose).on('close', onclose)

  if (stream.readableEnded) onend()
  else if (stream.destroyed) onclose()

  return wrappers

  function onend() {
    cancelling.resolve()

    for (const branch of branches) branch.push(null)
  }

  function onclose() {
    cancelling.resolve()

    if (stream.readableEnded) return

    if (readableStream._isErrored()) {
      const err = readableStream._error()

      for (const wrapper of wrappers) wrapper._fail(err)
    } else {
      for (const branch of branches) branch.destroy()
    }
  }

  function resume() {
    if (anyWantsData()) stream.resume()
  }

  function anyWantsData() {
    return branches.some((branch) => !Readable.isBackpressured(branch))
  }

  // As in the spec, a branch cancel settles once both branches are cancelled,
  // with the result of cancelling the source.
  function destroy(i, cb) {
    const wrapper = wrappers[i]

    if (wrapper._cancelled) {
      wrapper._cancelling = cancelling.promise

      if (stream.destroyed || stream.readableEnded) return cb(null)

      if (wrappers.every((wrapper) => wrapper._cancelled)) {
        cancelling.resolve(readableStream._cancel(wrappers.map((wrapper) => wrapper._reason)))
      } else {
        resume()
      }
    }

    cb(null)
  }
}

exports.ReadableStream = ReadableStream
exports.ReadableStreamDefaultReader = ReadableStreamDefaultReader
exports.ReadableStreamDefaultController = ReadableStreamDefaultController

exports.isReadableStream = function isReadableStream(value) {
  return isKind(value, ReadableStream, readableKind)
}

// https://streams.spec.whatwg.org/#readablestream-errored
exports.isReadableStreamErrored = function isReadableStreamErrored(stream) {
  return stream._isErrored()
}

// A stream from another version of the module is not recognized, so it does
// not count as disturbed.
// https://streams.spec.whatwg.org/#is-readable-stream-disturbed
exports.isReadableStreamDisturbed = function isReadableStreamDisturbed(stream) {
  if (!exports.isReadableStream(stream)) return false

  return stream._disturbed || (stream._source !== null && isDisturbed(stream._source))
}

function released() {
  return new TypeError('Reader was released')
}
