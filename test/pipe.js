const { test } = require('brittle')
const EventEmitter = require('bare-events')
const AbortController = require('bare-abort-controller')
const uncaughts = require('uncaughts')
const {
  Readable,
  Writable,
  Duplex,
  Transform,
  PassThrough,
  pipeline,
  finished,
  addAbortSignal
} = require('..')
const promises = require('bare-stream/promises')
const { WritableStream, TransformStream } = require('bare-stream/web')
const { closed } = require('./fixtures')

test('pipe delivers all data in order to a slow destination', async (t) => {
  const expected = Array.from({ length: 100 }, (_, i) => i)
  const written = []

  const dest = new Writable({
    highWaterMark: 1024,
    write(data, encoding, cb) {
      written.push(data)
      setTimeout(() => cb(null), 0)
    }
  })

  t.is(Readable.from(expected).pipe(dest), dest)

  await closed(dest)

  t.alike(written, expected)
})

test('pipe callback is called once the destination finishes', async (t) => {
  const dest = new Writable()

  let finished = false
  dest.on('finish', () => (finished = true))

  const err = await new Promise((resolve) => Readable.from([1]).pipe(dest, resolve))

  t.is(err, null)
  t.ok(finished)
})

test('pipe destroys both streams if the source fails', async (t) => {
  const src = new Readable({
    read() {
      this.destroy(new Error('boom'))
    }
  })
  const dest = new Writable()

  const err = await new Promise((resolve) => src.pipe(dest, resolve))

  t.is(err.message, 'boom')

  await closed(dest)

  t.ok(dest.destroyed)
})

test('pipe destroys both streams if the destination fails', async (t) => {
  const src = new Readable({
    read() {
      this.push(1)
    }
  })
  const dest = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  const err = await new Promise((resolve) => src.pipe(dest, resolve))

  t.is(err.message, 'boom')

  await closed(src)

  t.ok(src.destroyed)
})

test('pipe emits piping on the source and pipe on the destination', (t) => {
  t.plan(2)

  const src = new Readable()
  const dest = new Writable()

  src.on('piping', (stream) => t.is(stream, dest))
  dest.on('pipe', (stream) => t.is(stream, src))

  src.pipe(dest)
})

test('pipeline passes data through every stream and returns the last', async (t) => {
  const written = []

  const dest = new Writable({
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  let result
  const err = await new Promise((resolve) => {
    result = pipeline(Readable.from([1, 2]), double(), dest, resolve)
  })

  t.is(err, null)
  t.is(result, dest)
  t.alike(written, [2, 4])
})

test('pipeline accepts an array of streams', async (t) => {
  const err = await new Promise((resolve) => {
    pipeline([Readable.from([1]), double(), new Writable()], resolve)
  })

  t.is(err, null)
})

test('pipeline destroys every stream if one fails', async (t) => {
  const src = new Readable({
    read() {
      this.push(1)
    }
  })
  const middle = new Transform({
    transform(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })
  const dest = new Writable()

  const err = await new Promise((resolve) => pipeline(src, middle, dest, resolve))

  t.is(err.message, 'boom')

  await Promise.all([closed(src), closed(dest)])

  t.ok(src.destroyed)
  t.ok(dest.destroyed)
})

test('pipeline fails if a stream closes early without an error', async (t) => {
  const src = new Readable()
  const dest = new Writable()

  const done = new Promise((resolve) => pipeline(src, dest, resolve))

  src.destroy()

  t.ok(await done)
})

test('promises.pipeline resolves on success', async (t) => {
  await t.execution(promises.pipeline(Readable.from([1]), double(), new Writable()))
})

test('promises.pipeline rejects on failure', async (t) => {
  const src = new Readable({
    read() {
      this.destroy(new Error('boom'))
    }
  })

  await t.exception(promises.pipeline(src, new Writable()), /boom/)
})

test('finished reports a premature close for a stream destroyed before it ended', async (t) => {
  const stream = new Readable()

  stream.destroy()

  t.ok(await new Promise((resolve) => finished(stream, resolve)))
})

test('finished reports no error for a stream that ended', async (t) => {
  const stream = Readable.from([1])

  stream.resume()

  t.absent(await new Promise((resolve) => finished(stream, resolve)))
})

test('finished called right after destroy waits for close', async (t) => {
  const stream = new Readable()

  let closed = false
  stream.on('close', () => (closed = true))
  stream.on('error', () => {})

  stream.destroy(new Error('boom'))

  const err = await new Promise((resolve) => finished(stream, resolve))

  t.is(err.message, 'boom')
  t.ok(closed)
})

test('finished reports no error for a writable that finished', (t) => {
  t.plan(1)

  const stream = new Writable({
    write(data, encoding, cb) {
      cb(null)
    }
  })

  finished(stream, (err) => {
    t.absent(err)
  })

  stream.end('message')
})

test('finished reports no error for a duplex that ended and finished', (t) => {
  t.plan(1)

  const stream = new Duplex({
    read(size) {
      this.push('hello')
    },
    write(data, encoding, cb) {
      cb(null)
    }
  })

  finished(stream, (err) => {
    t.absent(err)
  })

  stream.on('data', () => stream.push(null))
  stream.end('hello')
})

test('finished waits for a duplex to finish writing', (t) => {
  const stream = new Duplex()

  finished(stream, () => {
    t.fail('not finished writing')
  })

  stream.on('data', () => stream.push(null))
})

test('finished waits for a duplex to finish reading', (t) => {
  const stream = new Duplex()

  finished(stream, () => {
    t.fail('not finished reading')
  })

  stream.end('hello')
})

function double() {
  return new Transform({
    transform(data, encoding, cb) {
      cb(null, data * 2)
    }
  })
}

test('a resumed stream is flowing again once a pipe destination drains', async (t) => {
  const readable = new Readable({ read() {} })

  const writable = new Writable({
    highWaterMark: 1,
    write(chunk, encoding, cb) {
      setTimeout(cb, 1)
    }
  })

  readable.on('data', () => {})
  readable.pipe(writable)

  readable.push('a')
  readable.push('b')

  await new Promise((resolve) => writable.once('drain', resolve))
  await new Promise((resolve) => setTimeout(resolve, 5))

  t.is(readable.readableFlowing, true)
  t.absent(Readable.isPaused(readable))
})

test('finished calls back after returning for a closed stream', async (t) => {
  const readable = new Readable()

  readable.destroy()

  await closed(readable)

  await new Promise((resolve) => {
    const detach = finished(readable, () => {
      detach()
      resolve()
    })
  })

  t.pass('called back')
})

test('the pipe callback waits for the source to close after the destination fails', (t) => {
  t.plan(1)

  const source = new Readable({
    read() {
      this.push('x')
    },
    destroy(err, cb) {
      setTimeout(cb, 20)
    }
  })

  const destination = new Writable({
    write(chunk, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  destination.on('error', () => {})

  source.pipe(destination, () => t.ok(source.closed))
})

test('pause stops a piped readable until it is resumed', async (t) => {
  const written = []

  const readable = new Readable({ read() {} })

  const writable = new Writable({
    write(chunk, encoding, cb) {
      written.push(chunk.toString())
      cb(null)
    }
  })

  readable.pipe(writable)
  readable.pause()

  readable.push('a')

  await new Promise((resolve) => setTimeout(resolve, 5))

  t.alike(written, [])

  readable.resume()

  await new Promise((resolve) => setTimeout(resolve, 5))

  t.alike(written, ['a'])
})

test('a drain does not resume a paused readable that was not backpressured', async (t) => {
  const written = []

  const readable = new Readable({ read() {} })

  const writable = new Writable({
    highWaterMark: 1,
    write(chunk, encoding, cb) {
      written.push(chunk.toString())
      setTimeout(cb, 1)
    }
  })

  readable.pipe(writable)
  readable.pause()

  writable.write('x')
  readable.push('a')

  await new Promise((resolve) => writable.once('drain', resolve))
  await new Promise((resolve) => setTimeout(resolve, 5))

  t.alike(written, ['x'])
})

test('a finished pipe leaves no listeners on the destination', async (t) => {
  const readable = new Readable({ read() {} })

  const writable = new Writable({
    write(chunk, encoding, cb) {
      cb(null)
    }
  })

  readable.pipe(writable)
  readable.push('a')
  readable.push(null)

  await Promise.all([closed(readable), closed(writable)])

  const counts = ['error', 'close', 'finish', 'drain'].map((name) => writable.listenerCount(name))

  t.alike(counts, [0, 0, 0, 0])
})

test('pipe from a source that already closed ends the destination', async (t) => {
  const source = Readable.from([1])

  source.resume()
  await closed(source)

  const destination = new Writable()

  const err = await new Promise((resolve) => source.pipe(destination, resolve))

  t.is(err, null)
  t.ok(destination.writableFinished)
})

test('pipeline from a source that already ended calls back', async (t) => {
  const source = Readable.from([1])

  source.resume()
  await closed(source)

  const err = await new Promise((resolve) => pipeline(source, new Writable(), resolve))

  t.is(err, null)
})

test('pipe with end false leaves the destination open for another source', async (t) => {
  const written = []

  const destination = new Writable({
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  const first = Readable.from(['a'])

  await new Promise((resolve) => first.pipe(destination, { end: false }, resolve))

  t.absent(destination.writableEnded)

  Readable.from(['b']).pipe(destination)

  await new Promise((resolve) => destination.on('finish', resolve))

  t.alike(written.map(String), ['a', 'b'])
})

test('pipe with end false leaves the destination alone when the source fails', async (t) => {
  const source = new Readable({ read() {} })
  const destination = new Writable()

  source.on('error', () => {})
  source.pipe(destination, { end: false })
  source.destroy(new Error('boom'))

  await closed(source)
  await new Promise((resolve) => setTimeout(resolve, 10))

  t.absent(destination.destroyed)
})

test('pipe with end false leaves an ended source alone when the destination closes', async (t) => {
  const source = new Duplex()
  const destination = new Writable()

  source.pipe(destination, { end: false })
  source.push('a')
  source.push(null)

  await new Promise((resolve) => source.on('end', resolve))

  destination.destroy()

  await closed(destination)
  await new Promise((resolve) => setTimeout(resolve, 10))

  t.absent(source.destroyed)
})

test('pipeline calls back once a transform that nobody reads finishes', async (t) => {
  const err = await new Promise((resolve) =>
    pipeline(Readable.from([1, 2]), new Transform({ objectMode: true }), resolve)
  )

  t.is(err, null)
})

test('a drain does not resume a pipe paused after backpressure', async (t) => {
  const written = []

  let release = null

  const dest = new Writable({
    highWaterMark: 1,
    write(data, encoding, cb) {
      written.push(data)
      release = cb
    }
  })

  const src = new Readable({ objectMode: true, read() {} })

  src.pipe(dest)
  src.push('a')
  src.push('b')
  src.push('c')

  await new Promise((resolve) => setTimeout(resolve, 5))

  const drained = new Promise((resolve) => dest.once('drain', resolve))

  src.pause()
  release(null)

  await drained
  await new Promise((resolve) => setTimeout(resolve, 5))

  t.is(src.readableFlowing, false)
  t.is(written.length, 1)
})

test('pipe leaves a duplex source open for writing when the destination closes after its end', async (t) => {
  const written = []

  const src = new Duplex({
    read() {
      this.push('a')
      this.push(null)
    },
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  const dest = new Writable({
    write(data, encoding, cb) {
      cb(null)
    },
    final(cb) {
      cb(new Error('final failed'))
    }
  })

  dest.on('error', () => {})
  src.pipe(dest)

  await closed(dest)

  t.is(src.destroyed, false)

  await new Promise((resolve) => src.write('reply', resolve))

  t.is(written.length, 1)

  src.destroy()
})

test('pipe resumes a paused source', async (t) => {
  const written = []

  const dest = new Writable({
    highWaterMark: 1,
    write(data, encoding, cb) {
      written.push(String(data))
      setTimeout(cb, 1)
    }
  })

  const src = new Readable({ read() {} })

  src.pause()
  src.pipe(dest)
  src.push('a')
  src.push('b')
  src.push('c')
  src.push(null)

  await closed(dest)

  t.alike(written, ['a', 'b', 'c'])
})

test('pipeline fails on an error from a stream that has already completed its side', async (t) => {
  // The writable side keeps the source open after its readable side ends.
  const source = new Duplex({
    read() {},
    write(data, encoding, cb) {
      cb(null)
    }
  })
  const destination = new Writable({
    write(data, encoding, cb) {
      setTimeout(cb, 20)
    }
  })

  source.push('a')
  source.push(null)
  source.on('end', () => setTimeout(() => source.destroy(new Error('late')), 5))

  const err = await new Promise((resolve) => pipeline(source, destination, resolve))

  t.is(err.message, 'late')
})

test('promises.pipeline rejects and destroys the streams when its signal aborts', async (t) => {
  const controller = new AbortController()
  const source = new Readable({ read() {} })
  const destination = new Writable()

  const piping = promises.pipeline(source, destination, { signal: controller.signal })

  controller.abort(new Error('stop'))

  const err = await piping.catch((err) => err)

  t.is(err.code, 'OPERATION_ABORTED')
  t.is(err.cause.message, 'stop')
  t.ok(source.destroyed)
  t.ok(destination.destroyed)
})

test('promises.pipeline with end false leaves the destination open', async (t) => {
  const destination = new Writable()

  await promises.pipeline(Readable.from(['a']), destination, { end: false })

  t.absent(destination.writableEnded)
})

test('promises.finished resolves once the stream finishes and rejects with its error', async (t) => {
  const finishing = new Writable()
  const failing = new Writable()

  failing.on('error', () => {})

  const done = promises.finished(finishing)

  finishing.end()
  failing.destroy(new Error('boom'))

  await done
  await t.exception(promises.finished(failing), /boom/)
})

test('pipeline takes generator functions as stages', async (t) => {
  const read = []

  const value = await promises.pipeline(
    Readable.from(['a', 'b']),
    async function* (source) {
      for await (const chunk of source) yield chunk.toUpperCase()
    },
    async function (source) {
      for await (const chunk of source) read.push(chunk)
      return 'done'
    }
  )

  t.alike(read, ['A', 'B'])
  t.is(value, 'done')

  const written = []

  await promises.pipeline(
    function* () {
      yield 'c'
    },
    new Writable({
      objectMode: true,
      write(data, encoding, cb) {
        written.push(data)
        cb(null)
      }
    })
  )

  t.alike(written, ['c'])
})

test('pipeline fails when a generator function stage throws', async (t) => {
  const source = Readable.from(['a'])

  const err = await promises
    .pipeline(
      source,
      async function* () {
        yield 'x'
        throw new Error('boom')
      },
      new Writable({ objectMode: true })
    )
    .catch((err) => err)

  t.is(err.message, 'boom')
})

test('pipeline finishes when a function stage stops reading its source early', async (t) => {
  const source = Readable.from(['a', 'b', 'c'])
  const written = []

  await promises.pipeline(
    source,
    async function* (source) {
      for await (const chunk of source) {
        yield chunk
        break
      }
    },
    new Writable({
      objectMode: true,
      write(data, encoding, cb) {
        written.push(data)
        cb(null)
      }
    })
  )

  t.alike(written, ['a'])
  t.ok(source.destroyed)

  const endless = new Readable({ read() {} })

  t.is(await promises.pipeline(endless, () => Promise.resolve('done')), 'done')
  t.ok(endless.destroyed)
})

test('pipeline fails with the error of a function stage that throws while reading a transform', async (t) => {
  const source = new Readable({ read() {} })

  source.push('a')

  const err = await promises
    .pipeline(
      source,
      new PassThrough(),
      async function* (source) {
        for await (const chunk of source) throw new Error('boom')
      },
      new Writable({ objectMode: true })
    )
    .catch((err) => err)

  t.is(err.message, 'boom')
})

test('pipeline fails with the error of a last function that throws while reading a transform', async (t) => {
  const source = new Readable({ read() {} })

  source.push('a')

  const err = await promises
    .pipeline(source, new PassThrough(), async function (source) {
      for await (const chunk of source) throw new Error('boom')
    })
    .catch((err) => err)

  t.is(err.message, 'boom')
})

test('pipeline fails when a function stage before the last returns no iterable', async (t) => {
  await t.exception(
    promises.pipeline(Readable.from(['a']), () => 42, new Writable()),
    /INVALID_ARGUMENT/
  )
})

test('promises.pipeline does not take a web writable stream as the options', async (t) => {
  await t.exception(
    promises.pipeline(Readable.from(['a']), new PassThrough(), new WritableStream()),
    /INVALID_ARGUMENT/
  )
})

test('pipeline aborts the signal of its function stages once it succeeds', async (t) => {
  let signal = null

  await promises.pipeline(
    (opts) => {
      signal = opts.signal
      return ['a']
    },
    new Writable({ objectMode: true })
  )

  t.ok(signal.aborted)
})

test('pipeline writes to a last stage that is a writable but not a stream', async (t) => {
  const written = []

  await new Promise((resolve, reject) => {
    pipeline(Readable.from(['a', 'b']), writableLike(written), (err) =>
      err ? reject(err) : resolve()
    )
  })

  await promises.pipeline(Readable.from(['c']), writableLike(written))

  t.alike(written.map(String), ['a', 'b', 'c'])

  function writableLike(written) {
    const sink = new EventEmitter()

    sink.write = (chunk) => {
      written.push(chunk)
      return true
    }

    sink.end = () => {
      sink.emit('finish')
      sink.emit('close')
    }

    sink.destroy = () => {}

    return sink
  }
})

test('pipeline fails with the error of a last stage that cannot be destroyed', async (t) => {
  const sink = new EventEmitter()

  sink.write = () => true
  sink.end = () => sink.emit('error', new Error('boom'))

  await t.exception(
    new Promise((resolve, reject) => {
      pipeline(Readable.from(['a']), sink, (err) => (err ? reject(err) : resolve()))
    }),
    /boom/
  )
})

test('pipeline fails with the error of an earlier stage when the last stage cannot be destroyed', async (t) => {
  const sink = new EventEmitter()

  sink.write = () => true
  sink.end = () => {}

  const transform = new Transform({
    transform(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  await t.exception(
    new Promise((resolve, reject) => {
      pipeline(Readable.from(['a']), transform, sink, (err) => (err ? reject(err) : resolve()))
    }),
    /boom/
  )
})

test('pipeline reads an array among other stages as the source', async (t) => {
  const written = []
  const sink = () =>
    new Writable({
      objectMode: true,
      write(data, encoding, cb) {
        written.push(data)
        cb()
      }
    })

  await new Promise((resolve, reject) => {
    pipeline(['a', 'b'], sink(), (err) => (err ? reject(err) : resolve()))
  })

  await promises.pipeline(['c', 'd'], sink())

  t.alike(written, ['a', 'b', 'c', 'd'])
})

test('pipeline leaves no error uncaught when its signal destroys a kept destination', async (t) => {
  const dest = new PassThrough()

  await promises.pipeline(
    Readable.from(['a']),
    async function* (source, { signal }) {
      addAbortSignal(signal, dest)
      for await (const chunk of source) yield chunk
    },
    dest,
    { end: false }
  )

  await closed(dest)

  t.is(dest.errored.code, 'OPERATION_ABORTED')
})

test('pipeline rejects a stream that cannot be read or written where it is placed', (t) => {
  t.exception(
    () => pipeline(Readable.from(['a']), new Readable({ read() {} }), () => {}),
    /INVALID_ARGUMENT/
  )

  t.exception(
    () => pipeline(Readable.from(['a']), new Writable(), new Writable(), () => {}),
    /INVALID_ARGUMENT/
  )
})

test('a throwing pipeline callback is uncaught when the last stage is a function', (t) => {
  t.plan(2)

  const err = new Error('boom')

  uncaughts.once((e, promise) => {
    t.is(e, err)
    t.absent(promise instanceof Promise, 'not a rejection')
  })

  pipeline(
    Readable.from(['a']),
    () => Promise.resolve(),
    () => {
      throw err
    }
  )
})

test('promises.pipeline does not take a web transform stream as the options', async (t) => {
  await t.exception(
    promises.pipeline(Readable.from(['a']), new Writable(), new TransformStream()),
    /INVALID_ARGUMENT/
  )
})

test('pipeline ignores a trailing undefined', async (t) => {
  t.execution(() => pipeline([Readable.from(['a']), new PassThrough().resume()], undefined))

  await t.execution(
    promises.pipeline([Readable.from(['a']), new PassThrough().resume()], undefined)
  )
})

test('pipeline rejects a stage that is not a stream before piping anything', (t) => {
  const source = new Readable({ read() {} })
  const destination = new Writable()

  t.exception(() => pipeline(source, {}, destination, () => {}), /INVALID_ARGUMENT/)
  t.absent(source.readableFlowing)
})

test('finished does not report a premature close for a stream that finished before closing', (t) => {
  t.plan(1)

  // Some streams, like a synchronous stdout, close with writableFinished still
  // false after emitting finish.
  const stream = new EventEmitter()

  stream._writableState = {}
  stream.writableFinished = false

  finished(stream, (err) => t.is(err, null))

  stream.emit('finish')
  stream.emit('close')
})

test('pipeline lets a function stage recover from the error of the function stage before it', async (t) => {
  const written = []

  await promises.pipeline(
    ['a', 'b'],
    async function* (source) {
      for await (const chunk of source) {
        if (chunk === 'b') throw new Error('boom')
        yield chunk
      }
    },
    async function* (source) {
      try {
        yield* source
      } catch {
        yield 'fallback'
      }
    },
    new Writable({
      objectMode: true,
      write(data, encoding, cb) {
        written.push(data)
        cb()
      }
    })
  )

  t.alike(written, ['a', 'fallback'])
})
