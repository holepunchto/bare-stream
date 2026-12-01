const ReadableState = require('../readable-state')
const Queue = require('../queue')
const {
  decoder,
  encodingIndex,
  encodingAt,
  toChunk,
  defaultByteLength,
  isTypedArray
} = require('../encoding')
const StreamError = require('../errors')
const Stream = require('../stream')
const { readableKind, hasInstance } = require('./kind')
const { destroyAndWait, noop } = require('../async')
const {
  DESTROY_STATUS,
  READ_BACKPRESSURE_STATUS,
  READ_DEMAND,
  READ_DONE,
  READ_EMIT_READABLE,
  READ_ENDING,
  READ_FLOWING,
  READ_PIPE_DRAINED,
  READ_RESUMED
} = require('../constants')
const { kState } = require('../symbols')

module.exports = function Readable(Base) {
  return class Readable extends Base {
    static get [readableKind]() {
      return 0 // Compatibility version
    }

    static [Symbol.hasInstance](value) {
      return hasInstance(this, value, readableKind)
    }

    get [readableKind]() {
      return Readable[readableKind]
    }

    _createReadableState(opts) {
      return new ReadableState(this, opts)
    }

    get readable() {
      return (this[kState] & (DESTROY_STATUS | READ_DONE)) === 0
    }

    get readableEnded() {
      return (this[kState] & READ_DONE) !== 0
    }

    get readableAborted() {
      return (this[kState] & DESTROY_STATUS) !== 0 && (this[kState] & READ_DONE) === 0
    }

    get readableFlowing() {
      return (this[kState] & READ_FLOWING) !== 0 || this._readableState.resuming
    }

    // Setting null leaves the stream without a consumer, so that the next data
    // listener or pipe starts it again.
    set readableFlowing(flowing) {
      if (flowing === true) {
        this.resume()
      } else if (flowing === false) {
        this.pause()
      } else {
        this.pause()
        this._readableState.paused = false
      }
    }

    get readableLength() {
      return this._readableState.buffered
    }

    get readableHighWaterMark() {
      return this._readableState.highWaterMark
    }

    get readableObjectMode() {
      return this._readableState.objectMode
    }

    get readableDidRead() {
      return this._readableState.didRead
    }

    get readableEncoding() {
      const decoder = this._readableState.decoder

      return decoder === null ? null : encodingAt(encodingIndex(decoder.encoding))
    }

    setEncoding(encoding) {
      const state = this._readableState

      state.decoder = decoder(encoding)

      if (state.byteLength === defaultByteLength) state.byteLength = decodedByteLength

      state.decodeBuffered()

      return this
    }

    _read(size) {}

    pipe(dest, opts, cb) {
      this._readableState.updateNextTick()
      this._readableState.pipe(dest, opts, cb)
      return dest
    }

    // A chunk that _read pushes right away is returned by the same read.
    read(size) {
      const state = this._readableState

      // Reading nothing still asks for data, or for the end once it is reached.
      if (size === 0) {
        this[kState] |= READ_DEMAND
        state.kick()
        return null
      }

      let data = state.read()
      state.kick()

      if (data !== null) return data

      // A _read that pushed the end right away leaves the end to be emitted.
      data = state.read()
      if ((this[kState] & READ_ENDING) !== 0) state.updateNextTick()

      return data
    }

    push(chunk, encoding) {
      const state = this._readableState

      chunk = toChunk(state, chunk, encoding)

      const result = state.push(chunk)
      state.afterPush()
      return result
    }

    unshift(chunk, encoding) {
      const state = this._readableState

      chunk = toChunk(state, chunk, encoding)

      const result = state.unshift(chunk)
      state.afterPush()
      return result
    }

    // The stream starts flowing on the next tick, so a read() in the meantime
    // does not hand the buffered data to listeners that have yet to be added.
    resume() {
      const state = this._readableState

      state.paused = false
      if ((this[kState] & READ_EMIT_READABLE) === 0) state.resuming = true
      state.updateNextTick()
      return this
    }

    pause() {
      const state = this._readableState

      state.paused = true
      state.resuming = false
      this[kState] &= ~(READ_RESUMED | READ_PIPE_DRAINED)
      return this
    }

    static from(data, opts) {
      if (this.prototype._createWritableState) {
        if (typeof data === 'function') {
          throw StreamError.INVALID_ARGUMENT('A duplex cannot be made from a function')
        }

        // Any stream with both sides is a duplex already, while a readable
        // stream is wrapped as it has no writable side.
        if (typeof data === 'object' && data !== null && data._writableState) {
          if (data._readableState) return data

          throw StreamError.INVALID_ARGUMENT('A duplex cannot be made from a writable stream')
        }

        if (isPair(data)) {
          throw StreamError.INVALID_ARGUMENT('A duplex cannot be made from a pair of streams')
        }
      } else if (data instanceof Stream && data._readableState !== null) {
        return data
      }

      const stream =
        data !== undefined && data !== null && data[Symbol.asyncIterator]
          ? fromAsyncIterator(this, data[Symbol.asyncIterator](), opts)
          : fromIterator(this, toIterator(data), opts)

      // A duplex made from data has nothing to write to.
      if (stream._writableState !== null) stream.end()

      return stream
    }

    static isBackpressured(rs) {
      return (
        (rs[kState] & READ_BACKPRESSURE_STATUS) !== 0 ||
        rs._readableState.buffered >= rs._readableState.highWaterMark
      )
    }

    static isPaused(rs) {
      return !rs.readableFlowing
    }

    [Symbol.asyncIterator]() {
      return this.iterator()
    }

    iterator(opts = {}) {
      const { destroyOnReturn = true } = opts

      const stream = this
      const requests = new Queue()

      let returned = false

      this.on('error', noop)
        .on('readable', flush)
        .on('end', flush)
        .on('close', flush)
        .once('close', cleanup)

      return {
        [Symbol.asyncIterator]() {
          return this
        },
        next() {
          if (returned) return Promise.resolve({ value: undefined, done: true })

          return new Promise((resolve, reject) => {
            requests.push({ resolve, reject })
            flush()
          })
        },
        return() {
          if (destroyOnReturn) return destroy(null)

          // The rest of the stream is left for the caller to read.
          returned = true
          release()

          while (requests.length > 0) requests.shift().resolve({ value: undefined, done: true })

          return Promise.resolve({ value: undefined, done: true })
        },
        throw(err) {
          return destroy(err)
        }
      }

      function flush() {
        while (requests.length > 0) {
          const data = stream.read()

          if (data !== null) {
            requests.shift().resolve({ value: data, done: false })
            continue
          }

          if (!stream.closed && !stream.readableEnded) return

          const request = requests.shift()

          if (returned) request.resolve({ value: undefined, done: true })
          else if (stream.errored) request.reject(stream.errored)
          else if (!stream.readableEnded) request.reject(StreamError.PREMATURE_CLOSE())
          else request.resolve({ value: undefined, done: true })

          if (destroyOnReturn) done()
          else release()
        }
      }

      // A destroyed stream may still have an error to emit, so its listeners
      // are left until it closes.
      function release() {
        if (!stream.destroyed) cleanup()
      }

      // The stream is done once its iteration is, even if its writable side is
      // still open, but a writable side that is finishing is left to finish.
      function done() {
        if (stream._writableState !== null && !stream.writableFinished) {
          if (stream.writableEnded || stream._readableState.endsWritable) return
        }

        stream.destroy()
      }

      function cleanup() {
        stream
          .off('error', noop)
          .off('readable', flush)
          .off('end', flush)
          .off('close', flush)
          .off('close', cleanup)
      }

      function destroy(err) {
        returned = true

        return destroyAndWait(stream, err).then(() => {
          if (err) throw err
          return { value: undefined, done: true }
        })
      }
    }
  }
}

// An iterable is read even if it also has a readable or writable key.
function isPair(data) {
  return (
    typeof data === 'object' &&
    data !== null &&
    !data._readableState &&
    ('readable' in data || 'writable' in data) &&
    typeof data[Symbol.asyncIterator] !== 'function' &&
    typeof data[Symbol.iterator] !== 'function'
  )
}

function toIterator(data) {
  if (data === undefined) return [][Symbol.iterator]()

  if (typeof data === 'string' || isTypedArray(data) || !data[Symbol.iterator]) {
    return [data][Symbol.iterator]()
  }

  return data[Symbol.iterator]()
}

// As the iterator protocol requires, an iterator that is done or has thrown is
// not returned.
function fromIterator(Class, iterator, opts) {
  let finished = false

  const stream = new Class({
    objectMode: true,
    ...opts,
    read() {
      let done
      let value

      try {
        const result = iterator.next()

        if (typeof result !== 'object' || result === null) {
          throw new TypeError('Iterator result is not an object')
        }

        done = result.done
        value = result.value
      } catch (err) {
        finished = true
        return this._readableState.endWithError(err)
      }

      if (done) {
        finished = true
        this.push(null)
      } else if (typeof value === 'object' && value !== null && typeof value.then === 'function') {
        new Promise((resolve) => resolve(value))
          .then((value) => pushValue(stream, value))
          .catch((err) => stream._readableState.endWithError(err))
      } else {
        pushValue(stream, value)
      }
    },
    destroy(err, cb) {
      if (!finished && iterator.return) iterator.return()
      cb(null)
    }
  })

  return stream
}

function fromAsyncIterator(Class, iterator, opts) {
  let finished = false
  let returning = null

  const stream = new Class({
    objectMode: true,
    ...opts,
    read() {
      new Promise((resolve) => resolve(iterator.next()))
        .then(onnext, onerror)
        .catch((err) => stream.destroy(err))
    },
    predestroy() {
      if (!finished && iterator.return) {
        returning = new Promise((resolve) => resolve(iterator.return()))
      }
    },
    destroy(err, cb) {
      if (returning === null) return cb(null)
      returning.then(() => cb(null), cb)
    }
  })

  return stream

  function onnext(result) {
    if (typeof result !== 'object' || result === null) {
      return onerror(new TypeError('Iterator result is not an object'))
    }

    if (result.done) {
      finished = true
      stream.push(null)
    } else {
      pushValue(stream, result.value)
    }
  }

  function onerror(err) {
    finished = true
    stream._readableState.endWithError(err)
  }
}

function pushValue(stream, value) {
  if (value !== null) return stream.push(value)

  stream.destroy(StreamError.INVALID_ARGUMENT('Iterable may not contain null values'))
}

function decodedByteLength(data) {
  return typeof data === 'string' ? data.length : defaultByteLength(data)
}
