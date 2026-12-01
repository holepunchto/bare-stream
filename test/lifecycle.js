const { test } = require('brittle')
const AbortController = require('bare-abort-controller')
const uncaughts = require('uncaughts')
const { Stream, Readable, Writable, Duplex } = require('..')
const { WritableStream } = require('bare-stream/web')
const { record, tick, closed, noop, assertAborted } = require('./fixtures')

test('open is called once, before the first read', async (t) => {
  const calls = []

  const stream = new Readable({
    open(cb) {
      calls.push('open')
      setTimeout(() => cb(null), 10)
    },
    read() {
      calls.push('read')
      this.push(calls.length === 2 ? new Uint8Array(1) : null)
    }
  })

  stream.resume()

  await closed(stream)

  t.alike(calls, ['open', 'read', 'read'])
})

test('open is called once, before the first write', async (t) => {
  const calls = []

  const stream = new Writable({
    open(cb) {
      calls.push('open')
      setTimeout(() => cb(null), 10)
    },
    write(data, encoding, cb) {
      calls.push('write')
      cb(null)
    }
  })

  stream.write('a')
  stream.write('b')
  stream.end()

  await closed(stream)

  t.alike(calls, ['open', 'write', 'write'])
})

test('open is lazy by default', async (t) => {
  let opened = false

  const stream = new Readable({
    open(cb) {
      opened = true
      cb(null)
    }
  })

  await tick()

  t.absent(opened)

  stream.read()

  await tick()

  t.ok(opened)
})

test('eagerOpen opens without a read', async (t) => {
  let opened = false

  new Readable({
    eagerOpen: true,
    open(cb) {
      opened = true
      cb(null)
    }
  })

  await tick()

  t.ok(opened)
})

test('open error destroys the stream without reading', async (t) => {
  let read = false

  const stream = new Readable({
    open(cb) {
      cb(new Error('boom'))
    },
    read() {
      read = true
    }
  })

  const events = record(stream, ['error', 'close'])

  stream.on('error', (err) => t.is(err.message, 'boom'))
  stream.resume()

  await closed(stream)

  t.absent(read)
  t.alike(events, ['error', 'close'])
})

test('destroy is called even if the stream never opened', async (t) => {
  let opened = false
  let destroyed = false

  const stream = new Readable({
    open(cb) {
      opened = true
      cb(null)
    },
    destroy(err, cb) {
      destroyed = true
      cb(null)
    }
  })

  stream.destroy()

  await closed(stream)

  t.absent(opened)
  t.ok(destroyed)
})

test('destroy waits for a pending write', async (t) => {
  const calls = []

  const stream = new Writable({
    write(data, encoding, cb) {
      calls.push('write')
      setTimeout(() => {
        calls.push('write done')
        cb(null)
      }, 10)
    },
    destroy(err, cb) {
      calls.push('destroy')
      cb(null)
    }
  })

  const written = new Promise((resolve) => stream.write('a', resolve))

  await tick()

  stream.destroy()

  t.is(await written, null)
  await closed(stream)
  t.alike(calls, ['write', 'write done', 'destroy'])
})

test('readable destroy is called with the stream as this and a null error', (t) => {
  t.plan(2)

  const stream = new Readable({
    destroy(err, cb) {
      t.is(this, stream)
      t.is(err, null)

      cb(null)
    }
  })

  stream.destroy()
})

test('readable destroy is called with the error it was destroyed with', (t) => {
  t.plan(3)

  const stream = new Readable({
    destroy(err, cb) {
      t.is(this, stream)
      t.is(err.message, 'boom')

      cb(null)
    }
  })

  stream.on('error', (err) => t.is(err.message, 'boom')).destroy(new Error('boom'))
})

test('writable destroy is called with the stream as this and a null error', (t) => {
  t.plan(2)

  const stream = new Writable({
    destroy(err, cb) {
      t.is(this, stream)
      t.is(err, null)

      cb(null)
    }
  })

  stream.destroy()
})

test('writable destroy is called with the error it was destroyed with', (t) => {
  t.plan(3)

  const stream = new Writable({
    destroy(err, cb) {
      t.is(this, stream)
      t.is(err.message, 'boom')

      cb(null)
    }
  })

  stream.on('error', (err) => t.is(err.message, 'boom')).destroy(new Error('boom'))
})

test('duplex destroy is called with the stream as this and a null error', (t) => {
  t.plan(2)

  const stream = new Duplex({
    destroy(err, cb) {
      t.is(this, stream)
      t.is(err, null)

      cb(null)
    }
  })

  stream.destroy()
})

test('duplex destroy is called with the error it was destroyed with', (t) => {
  t.plan(3)

  const stream = new Duplex({
    destroy(err, cb) {
      t.is(this, stream)
      t.is(err.message, 'boom')

      cb(null)
    }
  })

  stream.on('error', (err) => t.is(err.message, 'boom')).destroy(new Error('boom'))
})

test('predestroy is called synchronously and only once', (t) => {
  let calls = 0

  const stream = new Readable({
    predestroy() {
      calls++
    }
  })

  stream.destroy()

  t.is(calls, 1)

  stream.destroy()

  t.is(calls, 1)
})

test('close is emitted exactly once, as the last event', async (t) => {
  const stream = new Readable()
  const events = record(stream, ['error', 'close'])

  stream.on('error', () => {})
  stream.destroy(new Error('first'))
  stream.destroy(new Error('second'))
  stream.destroy()

  await closed(stream)
  await tick()

  t.alike(events, ['error', 'close'])
})

test('the first destroy error wins', async (t) => {
  const stream = new Readable()

  stream.on('error', (err) => t.is(err.message, 'first'))
  stream.destroy(new Error('first'))
  stream.destroy(new Error('second'))

  await closed(stream)

  t.is(stream.errored.message, 'first')
})

test('readable closes after end', async (t) => {
  const stream = new Readable({
    read() {
      this.push(new Uint8Array(1))
      this.push(null)
    }
  })

  const events = record(stream, ['data', 'end', 'close'])

  stream.resume()

  await closed(stream)

  t.alike(events, ['data', 'end', 'close'])
})

test('writable closes after finish', async (t) => {
  const stream = new Writable()
  const events = record(stream, ['finish', 'close'])

  stream.end('a')

  await closed(stream)

  t.alike(events, ['finish', 'close'])
})

test('duplex closes only once both sides are done', async (t) => {
  const stream = new Duplex({
    read() {
      this.push(null)
    }
  })

  stream.resume()

  await new Promise((resolve) => stream.once('end', resolve))
  await tick()

  t.absent(stream.destroyed)

  stream.end()

  await closed(stream)

  t.pass('closed')
})

test('destroyed is true as soon as destroy is called', (t) => {
  const stream = new Readable()

  t.absent(stream.destroyed)

  stream.destroy()

  t.ok(stream.destroyed)
})

test('closed is true only once close has been emitted', async (t) => {
  const stream = Readable.from([1])
  const states = []

  stream.on('end', () => states.push(stream.closed))
  stream.on('close', () => states.push(stream.closed))
  stream.resume()

  await closed(stream)

  t.alike(states, [false, true])
})

test('closed and errored getters reflect a destroy with an error', async (t) => {
  for (const stream of [new Readable(), new Writable()]) {
    stream.once('error', noop)

    t.is(stream.errored, null)
    t.is(stream.closed, false)

    stream.destroy(new Error('boom'))

    t.is(stream.errored.message, 'boom')

    await closed(stream)

    t.is(stream.closed, true)
  }
})

test('await using destroys the stream', async (t) => {
  t.plan(4)

  const readable = new Readable()
  const writable = new Writable()

  {
    await using disposableReadable = readable
    await using disposableWritable = writable

    t.ok(disposableReadable)
    t.ok(disposableWritable)
  }

  t.ok(readable.destroyed)
  t.ok(writable.destroyed)
})

test('signal option destroys the stream with an OPERATION_ABORTED error caused by the reason', async (t) => {
  const controller = new AbortController()
  const stream = new Readable({ signal: controller.signal })
  const reason = new Error('reason')
  const error = new Promise((resolve) => stream.once('error', resolve))

  controller.abort(reason)

  assertAborted(t, await error, reason)
})

test('signal option destroys the stream if the signal is already aborted', async (t) => {
  const controller = new AbortController()
  const reason = new Error('reason')

  controller.abort(reason)

  const stream = new Readable({ signal: controller.signal })

  assertAborted(t, await new Promise((resolve) => stream.once('error', resolve)), reason)
})

test('signal option destroys the stream with an error', async (t) => {
  const controller = new AbortController()
  const stream = new Readable({ signal: controller.signal })
  const events = record(stream, ['error', 'close'])

  stream.on('error', () => {})

  controller.abort()

  await closed(stream)

  t.alike(events, ['error', 'close'])
})

test('a duplex destroyed during an async final destroys and closes once', async (t) => {
  const calls = []

  let finish = null
  let destroyed = null

  const stream = new Duplex({
    read() {},
    final(cb) {
      finish = cb
    },
    destroy(err, cb) {
      calls.push('destroy')
      destroyed = cb
    }
  })

  stream.on('close', () => calls.push('close'))

  stream.end()
  stream.destroy()
  stream.push('late')

  finish(null)
  destroyed(null)

  await closed(stream)

  t.alike(calls, ['destroy', 'close'])
})

test('a throwing open hook destroys the stream with its error', async (t) => {
  const stream = new Readable({
    open() {
      throw new Error('boom')
    },
    read() {}
  })

  stream.on('error', () => {})
  stream.resume()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('a throwing read hook destroys the stream with its error', async (t) => {
  const stream = new Readable({
    read() {
      throw new Error('boom')
    }
  })

  stream.on('error', () => {})
  stream.resume()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('a throwing write hook fails the write and destroys the stream', async (t) => {
  const stream = new Writable({
    write() {
      throw new Error('boom')
    }
  })

  stream.on('error', () => {})

  const err = await new Promise((resolve) => stream.write('a', resolve))

  await closed(stream)

  t.is(err.message, 'boom')
  t.is(stream.errored.message, 'boom')
})

test('a throwing final hook destroys the stream with its error', async (t) => {
  const stream = new Writable({
    final() {
      throw new Error('boom')
    }
  })

  stream.on('error', () => {})
  stream.end()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('a throwing destroy hook keeps the error the stream was destroyed with', async (t) => {
  const stream = new Readable({
    read() {},
    destroy() {
      throw new Error('hook')
    }
  })

  stream.on('error', () => {})
  stream.destroy(new Error('original'))

  await closed(stream)

  t.is(stream.errored.message, 'original')
})

test('a throwing data listener is reported and does not stall the stream', async (t) => {
  t.plan(2)

  const err = new Error('boom')

  uncaughts.once((e) => t.is(e, err))

  const stream = new Readable({ objectMode: true })

  stream.push(1)
  stream.push(2)
  stream.push(3)
  stream.push(null)

  const read = []

  stream.on('data', (data) => {
    read.push(data)
    if (data === 1) throw err
  })

  await new Promise((resolve) => stream.on('end', resolve))

  t.alike(read, [1, 2, 3])
})

test('a throwing error listener is reported and the stream still closes', async (t) => {
  t.plan(2)

  const err = new Error('boom')

  uncaughts.once((e) => t.is(e, err))

  const stream = new Readable()

  stream.on('error', (e) => {
    throw e
  })

  stream.destroy(err)

  await closed(stream)

  t.pass()
})

test('a throwing open listener is reported and does not destroy the stream', async (t) => {
  t.plan(3)

  const err = new Error('boom')

  uncaughts.once((e) => t.is(e, err))

  const stream = new Readable({
    read() {},
    open(cb) {
      cb(null)
    },
    eagerOpen: true
  })

  stream.on('open', () => {
    throw err
  })

  await new Promise((resolve) => setTimeout(resolve, 5))

  t.absent(stream.destroyed)

  stream.destroy()

  await closed(stream)

  t.pass()
})

test('a destroy hook that throws after calling back throws from destroy and the stream closes', async (t) => {
  const err = new Error('boom')

  const stream = new Readable({
    destroy(e, cb) {
      cb(null)
      throw err
    }
  })

  t.exception(() => stream.destroy(), /boom/)

  await closed(stream)
})

test('a throwing finish listener of a web-backed writable is reported', async (t) => {
  t.plan(2)

  const err = new Error('boom')

  uncaughts.once((e) => t.is(e, err))

  const stream = Writable.fromWeb(new WritableStream())

  stream.on('finish', () => {
    throw err
  })

  stream.end()

  await closed(stream)

  t.pass()
})

test('a throwing end listener is reported and the stream still closes', async (t) => {
  t.plan(2)

  const err = new Error('boom')

  uncaughts.once((e) => t.is(e, err))

  const stream = Readable.from([1])

  stream.on('end', () => {
    throw err
  })

  stream.resume()

  await closed(stream)

  t.pass()
})

test('a throwing finish listener is reported and the stream still closes', async (t) => {
  t.plan(2)

  const err = new Error('boom')

  uncaughts.once((e) => t.is(e, err))

  const stream = new Writable({
    write(data, encoding, cb) {
      setTimeout(cb, 1)
    }
  })

  stream.on('finish', () => {
    throw err
  })

  stream.end('a')

  await closed(stream)

  t.pass()
})

test('a throwing drain listener is reported and later writes still finish', async (t) => {
  t.plan(2)

  const err = new Error('boom')

  const reported = new Promise((resolve) => uncaughts.once(resolve))

  const written = []

  const stream = new Writable({
    highWaterMark: 1,
    write(data, encoding, cb) {
      written.push(String(data))
      setTimeout(cb, 1)
    }
  })

  stream.once('drain', () => {
    throw err
  })

  stream.write('a')
  stream.write('b')

  t.is(await reported, err)

  stream.end('c')

  await closed(stream)

  t.alike(written, ['a', 'b', 'c'])
})

test('a subclass can use fields of its own named _state and _error', async (t) => {
  class Socket extends Duplex {
    constructor() {
      super()

      this._state = 0
      this._error = 'x'
    }

    _write(data, encoding, cb) {
      this._state |= 1
      cb(null)
    }

    _final(cb) {
      this._state |= 2
      cb(null)
    }

    _read() {
      this.push('a')
      this.push(null)
    }
  }

  const socket = new Socket()
  const read = []

  socket.on('data', (data) => read.push(data.toString()))
  socket.end('hello')

  await closed(socket)

  t.is(socket._state, 3)
  t.is(socket._error, 'x')
  t.alike(read, ['a'])
  t.is(socket.errored, null)
})

test('a stream with neither side opens eagerly', (t) => {
  t.plan(1)

  const stream = new Stream({
    eagerOpen: true,
    open(cb) {
      cb(null)
    }
  })

  stream.on('open', () => t.pass())
})

test('a stream with neither side stays open until destroyed', async (t) => {
  t.plan(2)

  const stream = new Stream({
    eagerOpen: true,
    destroy(err, cb) {
      t.is(err, null)
      cb(null)
    }
  })

  await tick()

  t.absent(stream.destroyed)

  stream.destroy()

  await closed(stream)
})

test('a stream with neither side closes when its eager open fails or it is destroyed while opening', async (t) => {
  t.plan(2)

  const failing = new Stream({
    eagerOpen: true,
    open(cb) {
      cb(new Error('boom'))
    }
  })

  failing.on('error', (err) => t.is(err.message, 'boom'))

  let opened = null

  const destroyed = new Stream({
    eagerOpen: true,
    open(cb) {
      opened = cb
    },
    destroy(err, cb) {
      t.pass('destroy is called')
      cb(null)
    }
  })

  await tick()

  destroyed.destroy()
  opened(null)

  await Promise.all([closed(failing), closed(destroyed)])
})

test('async dispose rejects with the error of a failing destroy hook', async (t) => {
  const failing = new Readable({
    read() {},
    destroy(err, cb) {
      cb(new Error('hook'))
    }
  })

  failing.on('error', noop)

  await t.exception(failing[Symbol.asyncDispose](), /hook/)
})

test('async dispose rejects with the error of a destroy in the same tick', async (t) => {
  const stream = new Readable({ read() {} })

  stream.destroy(new Error('boom'))

  await t.exception(stream[Symbol.asyncDispose](), /boom/)
})

test('async dispose resolves for a clean destroy', async (t) => {
  const stream = new Readable({ read() {} })

  await t.execution(stream[Symbol.asyncDispose]())
})
