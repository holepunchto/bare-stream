const { test } = require('brittle')
const {
  WritableStream,
  WritableStreamDefaultWriter,
  WritableStreamDefaultController
} = require('bare-stream/web')
const { Writable } = require('..')
const { tick, outcome } = require('./fixtures')

test('a writer locks the stream and writes chunks to the sink', async (t) => {
  t.plan(11)

  const stream = new WritableStream({
    start(controller) {
      t.ok(controller instanceof WritableStreamDefaultController)
    },
    write(chunk, controller) {
      t.is(chunk, 'foo')
      t.ok(controller instanceof WritableStreamDefaultController)
    },
    close() {
      t.pass('closed callback')
    }
  })

  const writer = stream.getWriter()

  t.exception.all(() => stream.getWriter())
  await t.exception.all(stream.abort())
  await t.exception.all(stream.close())

  t.is(writer.desiredSize, 1)

  await writer.write('foo')

  await t.execution(writer.close(), 'writer closed')

  t.ok(writer.closed)
  await t.execution(writer.closed, 'writer closed getter')
})

test('writable stream errors if the controller errors', async (t) => {
  t.plan(1)

  const stream = new WritableStream({
    start(controller) {
      controller.error('boom!')
    },
    abort(reason) {
      // t.fail()
    }
  })

  const writer = stream.getWriter()

  await t.exception(writer.write('foo'), /boom!/)
})

test('the constructor throws if start throws', (t) => {
  t.exception(
    () =>
      new WritableStream({
        start() {
          throw new Error('boom!')
        }
      }),
    /boom!/
  )
})

test('writable stream errors if an async start rejects', async (t) => {
  t.plan(1)

  const stream = new WritableStream({
    async start() {
      throw new Error('boom!')
    }
  })

  const writer = stream.getWriter()

  await t.exception(writer.write('foo'), /boom!/)
})

test('abort is not called when the sink errors', async (t) => {
  const calls = []

  const stream = new WritableStream({
    write() {
      throw new Error('boom')
    },
    abort(reason) {
      calls.push(reason)
    }
  })

  await t.exception(stream.getWriter().write(1), /boom/)

  t.alike(calls, [])
})

test('abort is not called once the stream has closed', async (t) => {
  const calls = []

  const stream = new WritableStream({
    abort(reason) {
      calls.push(reason)
    }
  })

  await stream.close()
  await stream.abort('reason')

  t.alike(calls, [])
})

test('close resolves for an unlocked stream', async (t) => {
  t.plan(1)

  const stream = new WritableStream()

  await t.execution(stream.close())
})

test('abort passes the reason to the sink', async (t) => {
  t.plan(2)

  const stream = new WritableStream({
    abort(reason) {
      t.is(reason, 'reason')
    }
  })

  await t.execution(stream.abort('reason'))
})

test('abort passes a falsy reason to the sink as is', async (t) => {
  t.plan(1)

  const stream = new WritableStream({
    abort(reason) {
      t.is(reason, 0)
    }
  })

  await stream.abort(0)
})

test('abort waits for a write in progress to settle', async (t) => {
  const calls = []

  let release = null

  const stream = new WritableStream({
    async write() {
      calls.push('write')
      await new Promise((resolve) => {
        release = resolve
      })
      calls.push('written')
    },
    abort() {
      calls.push('abort')
    }
  })

  const writer = stream.getWriter()

  writer.write(1).catch(() => {})

  await tick()

  const aborted = writer.abort('reason')

  await tick()

  release()

  await aborted

  t.alike(calls, ['write', 'written', 'abort'])
})

test('writer abort passes the reason to the sink', async (t) => {
  t.plan(2)

  const stream = new WritableStream({
    abort(reason) {
      t.is(reason, 'reason')
    }
  })

  const writer = stream.getWriter()

  await t.execution(writer.abort('reason'))
})

test('releaseLock unlocks the stream and rejects the writer closed promise', async (t) => {
  t.plan(3)

  const stream = new WritableStream()

  const writer = stream.getWriter()

  t.is(stream.locked, true)

  writer.releaseLock()

  await t.exception.all(writer.closed)

  t.is(stream.locked, false)
})

test('write is only called after start finishes', async (t) => {
  t.plan(1)

  let foo

  const stream = new WritableStream({
    async start(controller) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      foo = 42
    },
    write(chunk, controller) {
      t.is(foo, 42)
    }
  })

  const writer = stream.getWriter()

  await writer.write('hello')
})

test('writer ready resolves and rejects once the stream is aborted', async (t) => {
  t.plan(3)

  const stream = new WritableStream()

  const writer = stream.getWriter()

  t.ok(writer.ready)
  await t.execution(writer.ready)

  const reason = new Error('reason')

  writer.abort(reason)

  await t.exception(writer.ready, /reason/)
})

test('close rejects if the sink fails to close', async (t) => {
  const stream = new WritableStream({
    close() {
      throw new Error('boom')
    }
  })

  await t.exception(stream.close(), /boom/)
})

test('close rejects once the stream is closed', async (t) => {
  const stream = new WritableStream()

  await stream.close()

  await t.exception.all(stream.close(), TypeError)
})

test('a writer write rejects once the stream is closing', async (t) => {
  const written = []

  const stream = new WritableStream({
    write(chunk) {
      written.push(chunk)
    }
  })

  const writer = stream.getWriter()

  const closing = writer.close()

  await t.exception.all(writer.write('late'), TypeError)
  await closing

  t.alike(written, [])
})

test('a writer write resolves once its chunk is written', async (t) => {
  const written = []

  const stream = new WritableStream(
    {
      write(chunk) {
        written.push(chunk)
      }
    },
    { highWaterMark: 4 }
  )

  const writer = stream.getWriter()

  writer.write(1)
  await writer.write(2)

  t.alike(written, [1, 2])
})

test('desiredSize counts a chunk while it is written, and ready does not wait for it', async (t) => {
  let release = null

  const stream = new WritableStream(
    {
      write() {
        return new Promise((resolve) => {
          release = resolve
        })
      }
    },
    { highWaterMark: 10 }
  )

  const writer = stream.getWriter()

  const written = writer.write('a')

  await tick()

  t.is(writer.desiredSize, 9)
  await writer.ready

  release()
  await written

  t.is(writer.desiredSize, 10)
})

test('a released writer rejects instead of throwing', async (t) => {
  const writer = new WritableStream().getWriter()

  writer.releaseLock()
  writer.releaseLock()

  await t.exception.all(writer.write(1), TypeError)
  await t.exception.all(writer.close(), TypeError)
  await t.exception.all(writer.abort(), TypeError)
  await t.exception.all(writer.ready, TypeError)
  t.exception.all(() => writer.desiredSize, TypeError)
})

test('controller error without a reason errors the stream', async (t) => {
  const stream = new WritableStream({
    start(controller) {
      controller.error()
    }
  })

  const writer = stream.getWriter()

  await t.exception.all(writer.closed)
  await t.exception.all(writer.write(1))
})

test('sink methods are called with the sink as this', async (t) => {
  class Sink {
    constructor() {
      this.written = []
    }

    write(chunk) {
      this.written.push(chunk)
    }

    close() {
      this.written.push('close')
    }
  }

  const sink = new Sink()
  const writer = new WritableStream(sink).getWriter()

  writer.write(1)
  await writer.close()

  t.alike(sink.written, [1, 'close'])
})

test('a writer write rejects null chunks', async (t) => {
  const writer = new WritableStream().getWriter()

  await t.exception.all(writer.write(null), TypeError)
})

test('abort rejects when the sink fails to abort', async (t) => {
  const stream = new WritableStream({
    abort() {
      throw new Error('boom')
    }
  })

  await t.exception(stream.abort(), /boom/)
})

test('an abort during a close errors the stream with its reason once the close fails', async (t) => {
  const closing = Promise.withResolvers()
  const calls = []

  const stream = new WritableStream({
    close() {
      calls.push('close')
      return closing.promise
    },
    abort() {
      calls.push('abort')
    }
  })

  const writer = stream.getWriter()
  const closed = writer.close().catch((err) => err)

  while (calls.length === 0) await tick()

  const aborted = writer.abort('reason').catch((err) => err)

  t.is(writer.desiredSize, null)
  t.is(await writer.ready.catch((err) => err), 'reason')

  closing.reject('close failed')

  t.is(await closed, 'close failed')
  t.is(await aborted, 'close failed')
  t.is(await writer.closed.catch((err) => err), 'reason')
  t.alike(calls, ['close'])
})

test('abort resolves once an abort that failed has errored the stream', async (t) => {
  const stream = new WritableStream({
    abort() {
      throw new Error('boom')
    }
  })

  await t.exception(stream.abort(), /boom/)
  await t.execution(stream.abort())
})

test('a sink that rejects without a reason errors the stream', async (t) => {
  const stream = new WritableStream({
    write() {
      return Promise.reject()
    }
  })

  const writer = stream.getWriter()

  t.is(await outcome(writer.write(1)), undefined)
  t.is(await outcome(writer.closed), undefined)
})

test('a sink that fails to start with a falsy reason fails a queued write', async (t) => {
  const stream = new WritableStream({
    start() {
      return Promise.reject(0)
    }
  })

  t.is(await outcome(stream.getWriter().write(1)), 0)
})

test('abort after close leaves the stream closed', async (t) => {
  const writer = new WritableStream().getWriter()

  await writer.close()
  await writer.abort(new Error('late'))

  await t.exception.all(writer.write('a'), TypeError)
})

test('abort during close lets the close finish without aborting the sink', async (t) => {
  let finishClose

  const stream = new WritableStream({
    close() {
      return new Promise((resolve) => {
        finishClose = resolve
      })
    },
    abort() {
      t.fail('aborted the sink')
    }
  })

  const writer = stream.getWriter()

  const closing = writer.close()

  await tick()

  const aborting = writer.abort(new Error('stop'))

  finishClose()

  await t.execution(closing)
  await t.execution(aborting)
})

test('abort without a reason passes undefined to the sink and rejects writes with it', async (t) => {
  t.plan(3)

  const stream = new WritableStream({
    abort(reason) {
      t.is(reason, undefined)
    }
  })

  const writer = stream.getWriter()

  await writer.abort()

  await writer.write(1).then(
    () => t.fail('write resolved'),
    (err) => t.is(err, undefined)
  )

  await writer.closed.then(
    () => t.fail('closed resolved'),
    (err) => t.is(err, undefined)
  )
})

test('controller error is ignored once the stream is closed', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    }
  })

  const writer = stream.getWriter()

  await writer.close()

  controller.error(new Error('late'))

  await t.exception.all(writer.write(1), TypeError)

  writer.releaseLock()

  await stream.getWriter().closed
  t.pass('closed resolves')
})

test('a size that throws errors the stream', async (t) => {
  const stream = new WritableStream(
    {},
    {
      size() {
        throw new Error('boom')
      }
    }
  )

  const writer = stream.getWriter()

  await t.exception(writer.write(1), /boom/)
  await t.exception(writer.closed, /boom/)
})

test('a size that is not a finite, non-negative number errors the stream', async (t) => {
  for (const size of [NaN, -1, Infinity]) {
    const writer = new WritableStream({}, { size: () => size }).getWriter()

    await t.exception.all(writer.write(1), RangeError)
    await t.exception.all(writer.closed, RangeError)
  }
})

test('a high water mark that is negative or not a number throws', (t) => {
  for (const highWaterMark of [-1, NaN, 'x']) {
    t.exception.all(() => new WritableStream({}, { highWaterMark }), RangeError)
  }
})

test('a writer created with the constructor locks the stream', (t) => {
  const stream = new WritableStream()

  new WritableStreamDefaultWriter(stream)

  t.ok(stream.locked)
  t.exception.all(() => stream.getWriter(), TypeError)
  t.exception.all(() => new WritableStreamDefaultWriter(stream), TypeError)
})

test('abort before start settles waits for start before aborting the sink', async (t) => {
  const calls = []

  let started

  const stream = new WritableStream({
    start() {
      return new Promise((resolve) => {
        started = resolve
      })
    },
    abort(reason) {
      calls.push(['abort', reason])
    }
  })

  const aborting = stream.abort('reason')

  await tick()

  calls.push(['started'])
  started()

  await aborting

  t.alike(calls, [['started'], ['abort', 'reason']])
})

test('ready waits while the desired size is not positive', async (t) => {
  const stream = new WritableStream({}, { highWaterMark: 0 })
  const writer = stream.getWriter()

  let ready = false

  writer.ready.then(() => {
    ready = true
  })

  await tick()

  t.absent(ready)
})

test('ready returns the same promise until the backpressure changes', async (t) => {
  const stream = new WritableStream({
    write() {
      return new Promise((resolve) => setTimeout(resolve, 5))
    }
  })

  const writer = stream.getWriter()

  t.is(writer.ready, writer.ready)

  const resolved = writer.ready

  writer.write(1)

  const pending = writer.ready

  t.not(pending, resolved)
  t.is(writer.ready, pending)

  await pending

  t.is(writer.ready, pending)
})

test('releasing a writer rejects closed even once the stream has closed', async (t) => {
  const stream = new WritableStream()
  const writer = stream.getWriter()

  await writer.close()

  writer.releaseLock()

  await t.exception.all(writer.closed, /released/)
})

test('ready rejects at once when the controller errors during a write', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    },
    write() {
      return new Promise(() => {})
    }
  })

  const writer = stream.getWriter()

  writer.write(1).catch(() => {})
  writer.write(2).catch(() => {})

  await tick()

  const ready = writer.ready

  controller.error('boom')

  await t.exception.all(ready, /boom/)
})

test('a pending ready rejects when the writer is released', async (t) => {
  const stream = new WritableStream({
    write() {
      return new Promise(() => {})
    }
  })

  const writer = stream.getWriter()

  writer.write(1).catch(() => {})

  const ready = writer.ready

  writer.releaseLock()

  await t.exception.all(ready, /released/)
})

test('a pending ready resolves on close', async (t) => {
  const stream = new WritableStream(
    {
      close() {
        return new Promise(() => {})
      }
    },
    { highWaterMark: 0 }
  )

  const writer = stream.getWriter()

  const ready = writer.ready

  writer.close().catch(() => {})

  await ready

  t.pass('ready resolved')
})

test('a write that fails while being written rejects with its own error', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    },
    async write() {
      await tick()
      throw new Error('write failed')
    }
  })

  const writer = stream.getWriter()
  const writing = writer.write(1)
  const queued = writer.write(2)

  await new Promise((resolve) => setImmediate(resolve))

  controller.error(new Error('stream failed'))

  await t.exception(writing, /write failed/)
  await t.exception(queued, /stream failed/)
  await t.exception(writer.closed, /stream failed/)
})

test('an error during a close that succeeds leaves the stream closed', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    },
    close() {
      return tick()
    }
  })

  const writer = stream.getWriter()
  const closing = writer.close()

  await new Promise((resolve) => setImmediate(resolve))

  controller.error(new Error('boom'))

  await closing
  await writer.closed

  t.pass('closed')
})

test('a null strategy counts as an empty one', (t) => {
  const stream = new WritableStream({}, null)

  t.is(stream.getWriter().desiredSize, 1)
})

test('a sink method that is not a function throws', (t) => {
  t.exception.all(() => new WritableStream({ write: 5 }), TypeError)
  t.exception.all(() => new WritableStream({ abort: {} }), TypeError)
})

test('abort still aborts the sink when the write in progress fails', async (t) => {
  const aborted = []
  let fail

  const stream = new WritableStream({
    write() {
      return new Promise((resolve, reject) => {
        fail = reject
      })
    },
    abort(reason) {
      aborted.push(reason)
    }
  })

  const writer = stream.getWriter()
  const writing = writer.write('a')

  await tick()

  const aborting = writer.abort('reason')

  fail(new Error('write failed'))

  await t.exception(writing, /write failed/)
  await t.execution(aborting)
  t.alike(aborted, ['reason'])
})

test('a second abort settles as the first one does', async (t) => {
  let finish

  const stream = new WritableStream({
    write() {
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    abort() {
      throw new Error('abort failed')
    }
  })

  const writer = stream.getWriter()

  writer.write('a').catch(() => {})

  await tick()

  const first = writer.abort('first')
  const second = writer.abort('second')

  finish()

  await t.exception(first, /abort failed/)
  await t.exception(second, /abort failed/)
})

test('a sink with a type throws', (t) => {
  t.exception.all(() => new WritableStream({ type: 'foo' }), RangeError)
})

test('abort and close reject while locked, even once closed', async (t) => {
  const stream = new WritableStream()
  const writer = stream.getWriter()

  await writer.close()

  await t.exception.all(stream.abort(), TypeError)
  await t.exception.all(stream.close(), TypeError)
})

test('ready resolves once the queue drops below the high water mark', async (t) => {
  const writes = []

  const stream = new WritableStream(
    {
      write() {
        return new Promise((resolve) => writes.push(resolve))
      }
    },
    { highWaterMark: 3 }
  )

  const writer = stream.getWriter()

  await writer.ready

  for (let i = 0; i < 4; i++) writer.write(i)

  let ready = false

  writer.ready.then(() => (ready = true))

  await tick()
  writes.shift()()
  await tick()
  writes.shift()()
  await tick()

  t.ok(ready)
})

test('writer closed rejects at once when the controller errors an idle stream', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    }
  })

  await tick()

  const writer = stream.getWriter()
  const closed = writer.closed

  controller.error(new Error('boom'))
  writer.releaseLock()

  await t.exception(closed, /boom/)
})

test('an error during a close in progress errors the stream until the close succeeds', async (t) => {
  let controller
  let finishClose

  const stream = new WritableStream({
    start(c) {
      controller = c
    },
    close() {
      return new Promise((resolve) => (finishClose = resolve))
    }
  })

  const writer = stream.getWriter()

  await tick()

  const closing = writer.close()

  await tick()

  controller.error(new Error('boom'))

  t.is(writer.desiredSize, null)
  await t.exception(writer.ready, /boom/)

  finishClose()

  await closing
  await writer.closed

  t.is(writer.desiredSize, 0)
  await t.exception(writer.ready, /boom/)
})

test('abort rejects with the error of a stream that is still erroring', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    },
    write() {
      return new Promise((resolve) => setTimeout(resolve, 5))
    }
  })

  const writer = stream.getWriter()

  await tick()

  writer.write(1).catch(() => {})

  controller.error(new Error('boom'))

  await t.exception(writer.abort('reason'), /boom/)
})

test('abort rejects with the error of a stream errored before it started', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
      return new Promise((resolve) => setTimeout(resolve, 5))
    }
  })

  controller.error(new Error('boom'))

  await t.exception(stream.abort('reason'), /boom/)
})

test('close rejects with a type error once the stream has errored', async (t) => {
  let controller

  const stream = new WritableStream({
    start(c) {
      controller = c
    }
  })

  await tick()

  controller.error(new Error('boom'))

  const writer = stream.getWriter()

  await t.exception.all(writer.close(), TypeError)
  await t.exception(writer.write(1), /boom/)
})

test('an abort before start drops the queued write and aborts the sink', async (t) => {
  const calls = []

  const stream = new WritableStream({
    start() {
      return new Promise((resolve) => setTimeout(resolve, 5))
    },
    write() {
      calls.push('write')
    },
    abort(reason) {
      calls.push('abort ' + reason)
    }
  })

  const writer = stream.getWriter()
  const writing = writer.write(1).catch((err) => err)

  await writer.abort('reason')

  t.is(await writing, 'reason')
  t.alike(calls, ['abort reason'])
})

test('a close queued before start is aborted rather than run', async (t) => {
  const calls = []

  const stream = new WritableStream({
    start() {
      return new Promise((resolve) => setTimeout(resolve, 5))
    },
    close() {
      calls.push('close')
    },
    abort(reason) {
      calls.push('abort ' + reason)
    }
  })

  const writer = stream.getWriter()
  const closing = writer.close().catch((err) => err)

  await writer.abort('reason')

  t.is(await closing, 'reason')
  t.alike(calls, ['abort reason'])
})

test('a write queued before start fails when the controller errors during start', async (t) => {
  let written = false

  const stream = new WritableStream({
    start(controller) {
      setTimeout(() => controller.error(new Error('boom')), 1)
      return new Promise((resolve) => setTimeout(resolve, 5))
    },
    write() {
      written = true
    }
  })

  await t.exception(stream.getWriter().write(1), /boom/)
  t.absent(written)
})

test('the controller signal aborts with the reason while a write is in progress', async (t) => {
  let signal

  const stream = new WritableStream({
    start(controller) {
      signal = controller.signal
    },
    write() {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
      })
    }
  })

  const writer = stream.getWriter()

  await tick()

  const writing = writer.write(1).catch((err) => err)

  await tick()
  await writer.abort('reason')

  t.ok(signal.aborted)
  t.is(signal.reason, 'reason')
  t.is(await writing, 'reason')
})

test('a write during an abort of a close in progress fails as for a closed stream', async (t) => {
  const closing = Promise.withResolvers()
  const closed = Promise.withResolvers()

  const stream = new WritableStream({
    close() {
      closing.resolve()
      return closed.promise
    }
  })

  const writer = stream.getWriter()
  const close = outcome(writer.close())

  await closing.promise

  const abort = outcome(writer.abort('reason'))
  const write = outcome(writer.write('chunk'))

  closed.resolve()

  t.ok((await write) instanceof TypeError)
  t.is(await close, 'resolved')
  t.is(await abort, 'resolved')
  t.is(await outcome(writer.closed), 'resolved')
})

test('an abort during a close of a stream from toWeb lets the close finish', async (t) => {
  const finishing = Promise.withResolvers()

  let finish

  const writable = new Writable({
    final(cb) {
      finish = cb
      finishing.resolve()
    }
  })

  const writer = Writable.toWeb(writable).getWriter()
  const close = outcome(writer.close())

  await finishing.promise

  const abort = outcome(writer.abort('reason'))

  finish()

  t.is(await close, 'resolved')
  t.is(await abort, 'resolved')
  t.is(await outcome(writer.closed), 'resolved')
  t.ok(writable.writableFinished)
})
