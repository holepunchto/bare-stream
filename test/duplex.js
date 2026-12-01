const { test } = require('brittle')
const streamx = require('streamx')
const AbortController = require('bare-abort-controller')
const { Readable, Writable, Duplex, Transform, PassThrough, duplexPair, finished } = require('..')
const LeanReadable = require('bare-stream/readable')
const LeanWritable = require('bare-stream/writable')
const LeanDuplex = require('bare-stream/duplex')
const { ReadableStream, WritableStream, TransformStream } = require('bare-stream/web')
const { closed, tick } = require('./fixtures')

test('duplex reads and writes with the stream as this', (t) => {
  t.plan(6)

  const stream = new Duplex({
    read(size) {
      t.is(this, stream)
      t.is(typeof size, 'number')

      this.push('hello')
      this.push(null)
    },

    write(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      cb(null)
    }
  })

  stream.on('data', (data) => t.alike(data, Buffer.from('hello'))).write('hello')
})

test('duplex writev is called with the stream as this and a batch of chunks', (t) => {
  t.plan(2)

  const stream = new Duplex({
    writev(chunks, cb) {
      t.is(this, stream)
      t.alike(chunks, [{ chunk: Buffer.from('hello'), encoding: 'buffer' }])

      cb(null)
    }
  })

  stream.write('hello')
})

test('duplex passes written buffers through as is', (t) => {
  t.plan(3)

  const stream = new Duplex({
    write(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      cb(null)
    }
  })

  stream.write(Buffer.from('hello'))
})

test('duplex end calls final and the end callback', (t) => {
  t.plan(2)

  const stream = new Duplex({
    write(data, encoding, cb) {
      cb(null)
    },

    final(cb) {
      t.pass()

      cb(null)
    }
  })

  stream.end(() => t.pass())
})

test('fromWeb pairs a web readable and writable stream', (t) => {
  t.plan(2)

  const readable = new ReadableStream({
    start(controller) {
      controller.enqueue('from readable')
    }
  })

  const writable = new WritableStream({
    write(chunk) {
      t.alike(chunk, Buffer.from('from writable'), 'write')
    }
  })

  const duplex = Duplex.fromWeb({ readable, writable })

  duplex.write('from writable')

  duplex.once('readable', () => t.alike(duplex.read(), Buffer.from('from readable'), 'read'))
})

test('fromWeb closes the web writable stream on end', (t) => {
  t.plan(1)

  const readable = new ReadableStream()

  const writable = new WritableStream({
    close() {
      t.pass('closed')
    }
  })

  Duplex.fromWeb({ readable, writable }).end()
})

test('fromWeb cancels and aborts the web streams when destroyed', (t) => {
  t.plan(2)

  const err = new Error('boom')

  const readable = new ReadableStream({
    cancel(reason) {
      t.is(reason, err, 'cancelled')
    }
  })

  const writable = new WritableStream({
    abort(reason) {
      t.is(reason, err, 'aborted')
    }
  })

  Duplex.fromWeb({ readable, writable })
    .on('error', () => {})
    .destroy(err)
})

test('fromWeb ignores options that turn a side off', (t) => {
  t.plan(2)

  const err = new Error('boom')

  const readable = new ReadableStream({
    cancel(reason) {
      t.is(reason, err, 'cancelled')
    }
  })

  const writable = new WritableStream({
    abort(reason) {
      t.is(reason, err, 'aborted')
    }
  })

  Duplex.fromWeb({ readable, writable }, { readable: false, writable: false })
    .on('error', () => {})
    .destroy(err)
})

test('toWeb splits a duplex into a web readable and writable stream', async (t) => {
  t.plan(2)

  const duplex = new Duplex({
    read() {
      this.push('from readable')
      this.push(null)
    },
    write(chunk, encoding, cb) {
      t.alike(chunk, Buffer.from('from writable'))
      cb()
    }
  })

  const { readable, writable } = Duplex.toWeb(duplex)

  await writable.getWriter().write('from writable')

  const { value } = await readable.getReader().read()

  t.alike(value, Buffer.from('from readable'))
})

test('duplexPair connects two duplex streams', (t) => {
  t.plan(5)

  const [pairA, pairB] = duplexPair()

  t.ok(pairA instanceof Duplex)
  t.ok(pairB instanceof Duplex)

  pairA.on('data', (data) => t.alike(data, Buffer.from('Hello from PairB')))
  pairB.on('data', (data) => t.alike(data, Buffer.from('Hello from PairA')))

  pairA.write('Hello from PairA')
  pairB.write('Hello from PairB')

  pairB.on('end', () => t.pass('pairB ended'))
  pairA.end()
})

test('destroying a duplex pair side with a pending write closes it', async (t) => {
  const [a] = duplexPair()

  a.write('a')

  await new Promise((resolve) => setTimeout(resolve, 10))

  a.destroy()

  await closed(a)

  t.pass()
})

test('from creates a duplex that closes once read to the end', async (t) => {
  const duplex = Duplex.from([1, 2])

  const read = []
  duplex.on('data', (data) => read.push(data))

  await closed(duplex)

  t.alike(read, [1, 2])
  t.absent(duplex.writable)
})

test('async iteration ends with the readable side of a half-open duplex', async (t) => {
  let pushed = false

  const duplex = new Duplex({
    read() {
      if (pushed) return setTimeout(() => this.push(null), 1)

      pushed = true
      this.push('x')
    }
  })

  const read = []
  for await (const value of duplex) read.push(value.toString())

  t.alike(read, ['x'])
})

test('toWeb closes the writable side of a half-open duplex', async (t) => {
  t.plan(1)

  const duplex = new Duplex({ read() {} })

  duplex.on('finish', () => t.pass('finished'))

  await Duplex.toWeb(duplex).writable.getWriter().close()
})

test('duplexPair with an aborted signal creates destroyed sides', async (t) => {
  const controller = new AbortController()

  controller.abort()

  const [a, b] = duplexPair({ signal: controller.signal })

  a.on('error', () => {})
  b.on('error', () => {})

  await Promise.all([closed(a), closed(b)])

  t.ok(a.closed && b.closed)
})

test('duplexPair calls back an empty write right away', (t) => {
  t.plan(1)

  const [a, b] = duplexPair()

  b.resume()

  a.write(Buffer.alloc(0), (err) => t.is(err, null))
})

test('duplexPair closes a side that is destroyed while ending', async (t) => {
  const [a] = duplexPair()

  a.on('error', () => {})
  a.end()

  await new Promise((resolve) => setTimeout(resolve, 5))

  a.destroy()

  await closed(a)
})

test('duplexPair fails writes and ends on a side whose peer has closed', async (t) => {
  const [a, b] = duplexPair()

  a.on('error', () => {})

  b.destroy()

  await closed(b)

  const err = await new Promise((resolve) => a.write('x', resolve))

  t.ok(err)

  await closed(a)
})

test('duplexPair fails ending a side whose peer has closed', async (t) => {
  const [a, b] = duplexPair()

  a.on('error', () => {})
  b.destroy()

  await closed(b)

  const err = await new Promise((resolve) => a.end(resolve))

  t.ok(err)
})

test('duplexPair fails a waiting write when the other side is destroyed', async (t) => {
  const [a, b] = duplexPair({ highWaterMark: 1 })

  a.on('error', () => {})

  a.write('x')

  const err = new Promise((resolve) => a.write('y', resolve))

  await new Promise((resolve) => setTimeout(resolve, 5))

  b.destroy()

  t.ok(await err)
})

test('fromWeb of a transform stream closes without an error when destroyed', async (t) => {
  const duplex = Duplex.fromWeb(new TransformStream())

  duplex.on('error', () => t.fail('errored'))
  duplex.destroy()

  await closed(duplex)

  t.is(duplex.errored, null)
})

test('finished calls back once the writable side finishes if the readable side is not waited for', async (t) => {
  const duplex = new Duplex({ read() {} })

  const done = new Promise((resolve) => finished(duplex, { readable: false }, resolve))

  duplex.end('a')

  t.is(await done, null)
  t.absent(duplex.closed)
})

test('ending a duplex whose writable side has finished calls back with an error', async (t) => {
  const stream = new Duplex()

  stream.on('error', () => t.fail('should not error'))

  await new Promise((resolve) => stream.end(resolve))

  const err = await new Promise((resolve) => stream.end(resolve))

  t.is(err.code, 'WRITE_AFTER_END')
  t.is(stream.destroyed, false)
})

test('duplexPair closes a side whose write the other side destroys on receipt', async (t) => {
  const [a, b] = duplexPair()

  a.on('error', () => {})
  b.on('error', () => {})
  b.on('data', () => b.destroy(new Error('bad request')))

  await tick()

  a.write('a')

  await closed(a)
  await closed(b)

  t.pass()
})

test('duplexPair closes a side destroyed right after it was ended', async (t) => {
  const [a] = duplexPair()

  a.end()
  queueMicrotask(() => a.destroy())

  await closed(a)

  t.pass('closed')
})

test('allowHalfOpen false ends the writable side once the readable side ends', async (t) => {
  const written = []

  const stream = new Duplex({
    allowHalfOpen: false,
    write(data, encoding, cb) {
      written.push(data.toString())
      cb(null)
    }
  })

  t.is(stream.allowHalfOpen, false)

  stream.on('end', () => stream.write('late'))
  stream.resume()
  stream.push(null)

  await closed(stream)

  t.ok(stream.writableFinished)
  t.alike(written, ['late'])
})

test('allowHalfOpen can be turned off after construction', async (t) => {
  const stream = new Duplex()

  t.is(stream.allowHalfOpen, true)

  stream.allowHalfOpen = false
  stream.resume()
  stream.push(null)

  await closed(stream)

  t.ok(stream.writableFinished)
})

test('a half open duplex keeps its writable side open once the readable side ends', async (t) => {
  const stream = new Duplex()

  stream.resume()
  stream.push(null)

  await new Promise((resolve) => stream.once('end', resolve))
  await new Promise((resolve) => setTimeout(resolve, 10))

  t.is(stream.writableEnded, false)
  t.is(stream.destroyed, false)

  stream.destroy()
})

test('fromWeb with allowHalfOpen false closes the web writable once the readable side ends', async (t) => {
  let closedSink = false

  const readable = new ReadableStream({
    start(controller) {
      controller.close()
    }
  })

  const writable = new WritableStream({
    close() {
      closedSink = true
    }
  })

  const stream = Duplex.fromWeb({ readable, writable }, { allowHalfOpen: false })

  stream.resume()
  await closed(stream)

  t.ok(closedSink)
})

test('high water marks and object modes are reported per side', (t) => {
  const stream = new Duplex({
    readableObjectMode: true,
    writableHighWaterMark: 5
  })

  t.is(stream.readableObjectMode, true)
  t.is(stream.readableHighWaterMark, 16)
  t.is(stream.writableObjectMode, false)
  t.is(stream.writableHighWaterMark, 5)
})

test('allowHalfOpen false keeps the writable side open while the readable side is unread', async (t) => {
  const stream = new Duplex({ allowHalfOpen: false })

  stream.push(null)

  await new Promise((resolve) => setTimeout(resolve, 5))

  t.ok(stream.writable)

  stream.resume()

  await closed(stream)

  t.ok(stream.writableFinished)
})

test('destroying a duplexPair side ends the other side, or destroys it on error', async (t) => {
  const [a, b] = duplexPair()

  b.resume()
  a.destroy()

  await new Promise((resolve) => b.once('end', resolve))

  t.ok(b.readableEnded)

  const [c, d] = duplexPair()

  c.on('error', () => {})
  c.destroy(new Error('boom'))

  await closed(d)

  t.ok(d.destroyed)
})

test('fromWeb ends the writable side once the readable side ends by default', async (t) => {
  let sinkClosed = false

  const stream = Duplex.fromWeb({
    readable: new ReadableStream({
      start(controller) {
        controller.close()
      }
    }),
    writable: new WritableStream({
      close() {
        sinkClosed = true
      }
    })
  })

  t.is(stream.allowHalfOpen, false)

  stream.resume()

  await closed(stream)

  t.ok(sinkClosed)
})

test('from wraps a readable stream in a duplex', async (t) => {
  const readable = Readable.from(['a', 'b'])

  const duplex = Duplex.from(readable)

  t.not(duplex, readable)
  t.ok(duplex instanceof Duplex)

  const chunks = []
  for await (const chunk of duplex) chunks.push(chunk.toString())

  t.alike(chunks, ['a', 'b'])
})

test('from returns a duplex stream as is', (t) => {
  const duplex = new PassThrough()
  const foreign = new streamx.Duplex()

  t.is(Duplex.from(duplex), duplex)
  t.is(Duplex.from(foreign), foreign)
  t.is(Transform.from(foreign), foreign)
})

test('from does not make a duplex from a function or a writable stream', (t) => {
  t.exception(() => Duplex.from(async function* () {}), /INVALID_ARGUMENT/)
  t.exception(() => Duplex.from(new Writable()), /INVALID_ARGUMENT/)
  t.exception(() => Duplex.from(new streamx.Writable()), /INVALID_ARGUMENT/)
  t.exception(
    () => Duplex.from({ readable: new Readable(), writable: new Writable() }),
    /INVALID_ARGUMENT/
  )
})

test('from reads an iterable that also has a readable or writable key', async (t) => {
  const data = {
    readable: true,
    async *[Symbol.asyncIterator]() {
      yield 'a'
      yield 'b'
    }
  }

  const chunks = []

  for await (const chunk of Duplex.from(data)) chunks.push(chunk)

  t.alike(chunks, ['a', 'b'])
})

test('a duplex with its writable side turned off closes once its readable side ends', async (t) => {
  const stream = new Duplex({
    writable: false,
    read() {
      this.push('a')
      this.push(null)
    }
  })

  t.is(stream.writable, false)
  t.is(stream.writableFinished, true)

  stream.resume()

  await closed(stream)

  t.is(stream.errored, null)
})

test('a duplex with its readable side turned off closes once its writable side finishes', async (t) => {
  const written = []

  const stream = new Duplex({
    readable: false,
    write(data, encoding, cb) {
      written.push(data.toString())
      cb()
    }
  })

  t.is(stream.readable, false)
  t.is(stream.readableEnded, true)

  stream.end('a')

  await closed(stream)

  t.alike(written, ['a'])
  t.is(stream.errored, null)
})

test('a duplex with both sides turned off closes right away', async (t) => {
  const stream = new Duplex({ readable: false, writable: false })

  stream.on('error', () => {})

  t.is(stream.readable, false)
  t.is(stream.writable, false)

  await closed(stream)
})

test('writing to a duplex with its writable side turned off fails', async (t) => {
  const stream = new Duplex({ writable: false, read() {} })

  stream.on('error', () => {})

  await t.exception(
    new Promise((resolve, reject) => stream.write('a', (err) => (err ? reject(err) : resolve()))),
    /WRITE_AFTER_END/
  )
})

test('a high water mark must be a non-negative number', (t) => {
  for (const highWaterMark of [NaN, -1, '5']) {
    t.exception(() => new Readable({ highWaterMark }), /INVALID_ARGUMENT/)
    t.exception(() => new Writable({ highWaterMark }), /INVALID_ARGUMENT/)
    t.exception(() => new Duplex({ readableHighWaterMark: highWaterMark }), /INVALID_ARGUMENT/)
    t.exception(() => new Duplex({ writableHighWaterMark: highWaterMark }), /INVALID_ARGUMENT/)
  }
})

test('shared options win over the options of one side', (t) => {
  const stream = new Duplex({
    highWaterMark: 100,
    readableHighWaterMark: 5,
    writableHighWaterMark: 5,
    objectMode: true,
    readableObjectMode: false,
    writableObjectMode: false
  })

  t.is(stream.readableHighWaterMark, 100)
  t.is(stream.writableHighWaterMark, 100)
  t.ok(stream.readableObjectMode)
  t.ok(stream.writableObjectMode)

  const sides = new Duplex({ readableObjectMode: true, writableHighWaterMark: 5 })

  t.ok(sides.readableObjectMode)
  t.absent(sides.writableObjectMode)
  t.is(sides.readableHighWaterMark, 16)
  t.is(sides.writableHighWaterMark, 5)
})

test('instanceof follows the kind of stream across subpaths', (t) => {
  const duplex = new LeanDuplex()

  t.ok(duplex instanceof LeanReadable)
  t.ok(duplex instanceof LeanWritable)
  t.ok(new Transform() instanceof LeanDuplex)
  t.ok(new Writable() instanceof LeanWritable)
  t.absent(new LeanReadable() instanceof LeanWritable)
  t.absent(new LeanWritable() instanceof LeanReadable)
  t.absent(new LeanReadable() instanceof LeanDuplex)
})

test('instanceof of a subclass checks the prototype chain', (t) => {
  class Source extends LeanReadable {}

  t.ok(new Source() instanceof Source)
  t.ok(new Source() instanceof LeanReadable)
  t.absent(new LeanReadable() instanceof Source)
  t.absent(new LeanDuplex() instanceof Source)
})
