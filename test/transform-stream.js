const { test } = require('brittle')
const {
  ReadableStream,
  WritableStream,
  TransformStream,
  TransformStreamDefaultController
} = require('bare-stream/web')
const { tick, outcome } = require('./fixtures')

test('transform stream transforms written chunks', async (t) => {
  t.plan(8)

  const stream = new TransformStream({
    start(controller) {
      t.ok(controller instanceof TransformStreamDefaultController)
    },
    transform(chunk, controller) {
      t.is(chunk, 'hello')
      t.ok(controller instanceof TransformStreamDefaultController)

      const transformed = chunk.toUpperCase()
      controller.enqueue(transformed)
    },
    flush(controller) {
      t.ok(controller instanceof TransformStreamDefaultController)
    }
  })

  const { readable, writable } = stream

  t.ok(readable instanceof ReadableStream)
  t.ok(writable instanceof WritableStream)

  const writer = writable.getWriter()

  writer.write('hello')
  writer.close()

  const reader = readable.getReader()

  t.alike(await reader.read(), { done: false, value: 'HELLO' })
  t.alike(await reader.read(), { done: true, value: undefined })
})

test('transform is only called after start finishes', async (t) => {
  t.plan(1)

  let foo

  const stream = new TransformStream({
    async start(controller) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      foo = 42
    },
    transform(chunk, controller) {
      t.is(foo, 42)
      controller.enqueue(chunk)
    }
  })

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  writer.write('hello')

  await reader.read()
})

test('terminate closes the readable side and errors the writable side', async (t) => {
  t.plan(2)

  const stream = new TransformStream({
    start(controller) {
      controller.terminate()
    }
  })

  const { readable, writable } = stream

  t.alike(await readable.getReader().read(), { value: undefined, done: true })

  await t.exception.all(writable.getWriter().write('foo'), TypeError)
})

test('controller error errors both sides', async (t) => {
  t.plan(2)

  const stream = new TransformStream({
    start(controller) {
      controller.error(new Error('boom!'))
    }
  })

  const { readable, writable } = stream

  await t.exception(readable.getReader().read(), /boom!/)

  await t.exception(writable.getWriter().write('foo'), /boom!/)
})

test('the constructor throws if start throws', (t) => {
  t.exception(
    () =>
      new TransformStream({
        start() {
          throw new Error('boom!')
        }
      }),
    /boom!/
  )
})

test('transform stream errors if an async start rejects', async (t) => {
  t.plan(2)

  const stream = new TransformStream({
    async start() {
      throw new Error('boom!')
    }
  })

  const { readable, writable } = stream

  await t.exception(readable.getReader().read(), /boom!/)

  await t.exception(writable.getWriter().write('foo'), /boom!/)
})

test('terminate keeps the chunks that were already enqueued', async (t) => {
  const stream = new TransformStream({
    start(controller) {
      controller.enqueue('a')
      controller.terminate()
    }
  })

  const reader = stream.readable.getReader()

  t.alike(await reader.read(), { value: 'a', done: false })
  t.alike(await reader.read(), { value: undefined, done: true })
})

test('each queuing strategy applies to its own side', (t) => {
  t.plan(2)

  const stream = new TransformStream(
    {
      start(controller) {
        t.is(controller.desiredSize, 6)
      }
    },
    { highWaterMark: 4, size: () => 2 },
    { highWaterMark: 6 }
  )

  const writer = stream.writable.getWriter()

  writer.write('a')

  t.is(writer.desiredSize, 2)
})

test('controller error without a reason errors both sides', async (t) => {
  const stream = new TransformStream({
    start(controller) {
      controller.error()
    }
  })

  const errors = await Promise.all([
    stream.readable
      .getReader()
      .read()
      .catch((err) => ({ err })),
    stream.writable
      .getWriter()
      .write(1)
      .catch((err) => ({ err }))
  ])

  t.alike(errors, [{ err: undefined }, { err: undefined }])
})

test('transformer methods are called with the transformer as this', async (t) => {
  class Doubler {
    constructor() {
      this.factor = 2
    }

    transform(chunk, controller) {
      controller.enqueue(chunk * this.factor)
    }
  }

  const stream = new TransformStream(new Doubler())

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  writer.write(2)

  t.alike(await reader.read(), { value: 4, done: false })
})

test('terminate rejects the writes queued behind it, but not the one in progress', async (t) => {
  const stream = new TransformStream(
    {
      transform(chunk, controller) {
        controller.enqueue(chunk)
        if (chunk === 1) controller.terminate()
      }
    },
    { highWaterMark: 4 }
  )

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  const writes = Promise.allSettled([writer.write(1), writer.write(2)])

  t.alike(await reader.read(), { value: 1, done: false })

  const [first, second] = await writes

  t.is(first.status, 'fulfilled')
  t.is(second.status, 'rejected')
  t.ok(second.reason instanceof TypeError)
  t.alike(await reader.read(), { value: undefined, done: true })
})

test('enqueue rejects null chunks', (t) => {
  t.plan(1)

  new TransformStream({
    start(controller) {
      t.exception.all(() => controller.enqueue(null), TypeError)
    }
  })
})

test('terminate from flush closes the writable side cleanly', async (t) => {
  const stream = new TransformStream({
    flush(controller) {
      controller.terminate()
    }
  })

  const writer = stream.writable.getWriter()

  stream.readable.getReader().read()

  await t.execution(writer.close())
  await t.execution(writer.closed)
})

test('terminate rejects a write that waits for the readable side to drain', async (t) => {
  let controller

  const stream = new TransformStream({
    start(c) {
      controller = c
    }
  })

  const writer = stream.writable.getWriter()

  const written = writer.write('a')

  await new Promise((resolve) => setTimeout(resolve, 5))

  controller.terminate()

  await t.exception.all(written, TypeError)
})

test('a writable abort during flush lets the close finish', async (t) => {
  const stream = new TransformStream(
    {
      flush(controller) {
        return new Promise((resolve) => setTimeout(resolve, 10)).then(() => {
          controller.enqueue('flushed')
        })
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()

  const closing = writer.close()

  await tick()

  await writer.abort('reason')
  await closing
  await writer.closed

  t.alike(await stream.readable.getReader().read(), { value: 'flushed', done: false })
})

test('a readable cancel during flush lets the close finish', async (t) => {
  let flushed = false

  const stream = new TransformStream({
    flush() {
      return new Promise((resolve) => setTimeout(resolve, 10)).then(() => {
        flushed = true
      })
    }
  })

  const writer = stream.writable.getWriter()

  const closing = writer.close()

  await tick()

  await stream.readable.cancel('reason')
  await closing

  t.ok(flushed)
})

test('a readable cancel cancels the transformer and errors the writable side', async (t) => {
  t.plan(3)

  const stream = new TransformStream({
    cancel(reason) {
      t.is(reason, 'reason')
    }
  })

  const writer = stream.writable.getWriter()

  await stream.readable.cancel('reason')

  await writer.write(1).then(
    () => t.fail('write resolved'),
    (err) => t.is(err, 'reason')
  )

  await writer.closed.then(
    () => t.fail('closed resolved'),
    (err) => t.is(err, 'reason')
  )
})

test('a writable abort cancels the transformer and errors the readable side', async (t) => {
  t.plan(2)

  const stream = new TransformStream({
    cancel(reason) {
      t.is(reason, undefined)
    }
  })

  const reader = stream.readable.getReader()

  await stream.writable.abort()

  await reader.read().then(
    () => t.fail('read resolved'),
    (err) => t.is(err, undefined)
  )
})

test('a readable cancel rejects when the transformer fails to cancel', async (t) => {
  const stream = new TransformStream({
    cancel() {
      throw new Error('boom')
    }
  })

  await t.exception(stream.readable.cancel('reason'), /boom/)
  await t.exception(stream.writable.getWriter().closed, /boom/)
})

test('the readable side stays readable while an abort cancels the transformer', async (t) => {
  let cancelled

  const stream = new TransformStream({
    cancel() {
      return new Promise((resolve) => {
        cancelled = resolve
      })
    }
  })

  await tick()

  const reader = stream.readable.getReader()
  const aborting = stream.writable.abort('reason')
  const reading = reader.read()

  await tick()

  let settled = false
  reading.catch(() => {
    settled = true
  })

  await tick()

  t.is(settled, false)

  cancelled()

  await aborting
  await t.exception.all(reading, /reason/)
})

test('an abort that fails to cancel the transformer errors the readable side with that', async (t) => {
  const stream = new TransformStream({
    cancel() {
      throw new Error('cancel failed')
    }
  })

  await tick()

  const reader = stream.readable.getReader()

  await t.exception(stream.writable.abort('reason'), /cancel failed/)
  await t.exception(reader.read(), /cancel failed/)
})

test('a close after a cancel settles as the cancel does', async (t) => {
  const stream = new TransformStream({
    cancel() {
      return tick()
    }
  })

  await tick()

  const writer = stream.writable.getWriter()
  const cancelling = stream.readable.cancel('reason')

  await writer.close()
  await cancelling
  await writer.closed

  t.pass('closed')
})

test('an abort after a cancel fails both with the abort reason', async (t) => {
  const stream = new TransformStream({
    cancel() {
      return tick()
    }
  })

  await tick()

  const writer = stream.writable.getWriter()
  const cancelling = stream.readable.cancel('cancel reason')
  const aborting = writer.abort('abort reason')

  await t.exception.all(cancelling, /abort reason/)
  await t.exception.all(aborting, /abort reason/)
})

test('a cancel before start goes before an abort', async (t) => {
  const reasons = []

  const stream = new TransformStream({
    cancel(reason) {
      reasons.push(reason)
    }
  })

  const aborting = stream.writable.abort('abort reason')
  const cancelling = stream.readable.cancel('cancel reason')

  await t.execution(aborting)
  await t.execution(cancelling)
  t.alike(reasons, ['cancel reason'])
})

test('an abort after a cancel before start settles as the cancel does', async (t) => {
  const reasons = []

  const stream = new TransformStream({
    cancel(reason) {
      reasons.push(reason)
    }
  })

  const cancelling = stream.readable.cancel('cancel reason')
  const aborting = stream.writable.abort('abort reason')

  await t.execution(cancelling)
  await t.execution(aborting)
  t.alike(reasons, ['cancel reason'])
})

test('a transformer that rejects without a reason errors both sides', async (t) => {
  const stream = new TransformStream({
    transform() {
      return Promise.reject()
    }
  })

  const writing = stream.writable.getWriter().write(1)
  const reading = stream.readable.getReader().read()

  t.is(await outcome(writing), undefined)
  t.is(await outcome(reading), undefined)
})

test('a transformer cancel that rejects with a falsy reason fails the cancel', async (t) => {
  const stream = new TransformStream({
    cancel() {
      return Promise.reject(0)
    }
  })

  t.is(await outcome(stream.readable.cancel('reason')), 0)
})

test('a transformer method that is not a function throws', (t) => {
  t.exception.all(() => new TransformStream({ transform: 5 }), TypeError)
  t.exception.all(() => new TransformStream({ flush: 'x' }), TypeError)
})

test('null strategies count as empty ones', (t) => {
  t.execution(() => new TransformStream({}, null, null))
})

test('a transformer with a readable or writable type throws', (t) => {
  t.exception.all(() => new TransformStream({ readableType: 'bytes' }), RangeError)
  t.exception.all(() => new TransformStream({ writableType: 'bytes' }), RangeError)
})

test('writes rejected by a readable cancel fail with the reason', async (t) => {
  const stream = new TransformStream({
    transform() {
      return new Promise(() => {})
    }
  })

  const writer = stream.writable.getWriter()
  const first = writer.write('a')

  await tick()

  const cancelling = stream.readable.cancel('reason')
  const second = writer.write('b')

  await t.exception(first, /reason/)
  await t.exception(second, /reason/)
  await t.execution(cancelling)
})

test('a write waiting for a read fails with the abort reason', async (t) => {
  const stream = new TransformStream()

  const writer = stream.writable.getWriter()
  const writing = writer.write('a')

  await tick()

  const aborting = writer.abort('reason')

  await t.exception(writing, /reason/)
  await t.execution(aborting)
})

test('a write queued before start is not transformed once aborted', async (t) => {
  let transformed = false

  const stream = new TransformStream({
    start() {
      return new Promise((resolve) => setTimeout(resolve, 5))
    },
    transform() {
      transformed = true
    }
  })

  const writer = stream.writable.getWriter()
  const writing = writer.write(1).catch((err) => err)

  await writer.abort('reason')

  t.is(await writing, 'reason')
  t.absent(transformed)
})

test('terminate errors the writable side for good', async (t) => {
  const stream = new TransformStream({
    start(controller) {
      controller.terminate()
    }
  })

  const writer = stream.writable.getWriter()

  await t.exception.all(writer.closed, TypeError)
  t.is(writer.desiredSize, null)
})

test('an abort waits for the transform in progress, which can still enqueue', async (t) => {
  let finish

  const stream = new TransformStream(
    {
      transform(chunk, controller) {
        return new Promise((resolve) => {
          finish = () => {
            controller.enqueue(chunk)
            resolve()
          }
        })
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  writer.write(0).catch(() => {})

  await tick()

  const aborting = writer.abort('reason')

  finish()

  t.alike(await reader.read(), { value: 0, done: false })
  await aborting
  await t.exception(reader.read(), /reason/)
})

test('enqueue in flush throws once the readable side is cancelled', async (t) => {
  let finish

  const stream = new TransformStream({
    flush(controller) {
      return new Promise((resolve) => {
        finish = () => {
          t.exception.all(() => controller.enqueue(1), TypeError)
          resolve()
        }
      })
    }
  })

  const writer = stream.writable.getWriter()

  writer.close().catch(() => {})

  await tick()

  const cancelling = stream.readable.cancel('reason')

  await tick()

  finish()

  await cancelling
})

test('a write waiting for the readable side fails with the error of the stream', async (t) => {
  let controller

  const stream = new TransformStream({
    start(c) {
      controller = c
    }
  })

  const writer = stream.writable.getWriter()
  const writing = outcome(writer.write('a'))

  await tick()

  controller.error(0)

  t.is(await writing, 0)
})

test('a write waiting for a start that fails fails with the start error', async (t) => {
  const err = new Error('start')

  let fail

  const stream = new TransformStream({
    start() {
      return new Promise((resolve, reject) => {
        fail = reject
      })
    }
  })

  const writing = outcome(stream.writable.getWriter().write('a'))

  await tick()

  fail(err)

  t.is(await writing, err)
})

test('the readable side closes once the writable side closes, without a read', async (t) => {
  const stream = new TransformStream()
  const reader = stream.readable.getReader()

  await stream.writable.getWriter().close()
  await reader.closed

  t.pass()
})

test('the readable side closes on terminate, without a read', async (t) => {
  let controller

  const stream = new TransformStream({
    start(c) {
      controller = c
    }
  })

  const reader = stream.readable.getReader()

  await tick()

  controller.terminate()

  await reader.closed

  t.pass()
})

test('a readable size that throws a falsy value errors both sides with it', async (t) => {
  const stream = new TransformStream({}, undefined, {
    highWaterMark: 1,
    size() {
      throw 0
    }
  })

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  t.is(await outcome(writer.write(1)), 0)
  t.is(await outcome(writer.closed), 0)
  t.is(await outcome(reader.closed), 0)
})

test('terminate fails the writes and the close queued behind a transform in progress', async (t) => {
  const transforming = Promise.withResolvers()
  const transformed = Promise.withResolvers()

  let controller

  const stream = new TransformStream(
    {
      start(c) {
        controller = c
      },
      transform(chunk, c) {
        c.enqueue(chunk)
        transforming.resolve()
        return transformed.promise
      }
    },
    undefined,
    { highWaterMark: 10 }
  )

  const writer = stream.writable.getWriter()
  const first = outcome(writer.write(1))
  const second = outcome(writer.write(2))
  const closing = outcome(writer.close())

  await transforming.promise

  controller.terminate()
  transformed.resolve()

  t.is(await first, 'resolved')
  t.ok((await second) instanceof TypeError)
  t.ok((await closing) instanceof TypeError)
  t.ok((await outcome(writer.closed)) instanceof TypeError)

  const reader = stream.readable.getReader()

  t.alike(await reader.read(), { value: 1, done: false })
  t.alike(await reader.read(), { value: undefined, done: true })
})

test('a cancel before the flush starts keeps the flush from running and fails the close', async (t) => {
  let flushed = false

  const stream = new TransformStream({
    flush() {
      flushed = true
    }
  })

  const writer = stream.writable.getWriter()
  const closing = outcome(writer.close())
  const cancelling = outcome(stream.readable.cancel('reason'))

  t.is(await closing, 'reason')
  t.is(await cancelling, 'resolved')
  t.is(await outcome(writer.closed), 'reason')
  t.absent(flushed)
})

test('an error raised during the flush fails the close with that error', async (t) => {
  const flushing = Promise.withResolvers()
  const flushed = Promise.withResolvers()

  let controller

  const stream = new TransformStream({
    start(c) {
      controller = c
    },
    flush() {
      flushing.resolve()
      return flushed.promise
    }
  })

  const writer = stream.writable.getWriter()
  const closing = outcome(writer.close())

  await flushing.promise

  controller.error(0)
  flushed.resolve()

  t.is(await closing, 0)
  t.is(await outcome(writer.closed), 0)
})

test('a close queued before a cancel fails with the error of a failing transformer cancel', async (t) => {
  const stream = new TransformStream({
    cancel() {
      return Promise.reject(new Error('cancel failed'))
    }
  })

  const writer = stream.writable.getWriter()
  const closing = outcome(writer.close())
  const cancelling = outcome(stream.readable.cancel('reason'))

  t.is((await closing).message, 'cancel failed')
  t.is((await cancelling).message, 'cancel failed')
})

test('a write after terminate fails with the error the writable side has', async (t) => {
  const stream = new TransformStream({
    start(controller) {
      controller.terminate()
    }
  })

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  t.alike(await reader.read(), { value: undefined, done: true })

  const writing = outcome(writer.write(1))
  const err = await outcome(writer.closed)

  t.ok(err instanceof TypeError)
  t.is(await writing, err)
})

test('a readable cancel during a transform in progress cancels the transformer right away', async (t) => {
  let stop

  const stream = new TransformStream(
    {
      transform() {
        return new Promise((resolve, reject) => {
          stop = reject
        })
      },
      cancel(reason) {
        stop(reason)
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()
  const writing = outcome(writer.write(1))

  await tick()

  await t.execution(stream.readable.cancel(new Error('stop')))

  t.is((await writing).message, 'stop')
})

test('a write in progress during a readable cancel fails with its own error', async (t) => {
  let fail

  const stream = new TransformStream(
    {
      transform() {
        return new Promise((resolve, reject) => {
          fail = reject
        })
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()
  const writing = outcome(writer.write(1))

  await tick()

  const cancelling = outcome(stream.readable.cancel(new Error('reason')))

  await tick()

  fail(new Error('transform failed'))

  t.is((await writing).message, 'transform failed')
  t.is(await cancelling, 'resolved')
})

test('an abort waiting on the transformer cancel leaves the readable side usable', async (t) => {
  let controller

  const stream = new TransformStream(
    {
      start(c) {
        controller = c
      },
      cancel() {
        return new Promise(() => {})
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()

  await writer.write('a')

  writer.abort(new Error('reason'))

  t.is((await outcome(writer.write('b'))).message, 'reason')
  t.is(await outcome(writer.abort(new Error('again'))), 'resolved')
  t.alike(await reader.read(), { value: 'a', done: false })

  controller.terminate()

  t.alike(await reader.read(), { value: undefined, done: true })
  await t.execution(reader.closed)
})

test('an abort cancels the transformer before a readable cancel that follows it', async (t) => {
  const reasons = []

  const stream = new TransformStream({
    cancel(reason) {
      reasons.push(reason)
    }
  })

  await tick()

  const aborting = outcome(stream.writable.abort('abort'))
  const cancelling = outcome(stream.readable.cancel('cancel'))

  t.is(await aborting, 'resolved')
  t.is(await cancelling, 'resolved')
  t.alike(reasons, ['abort'])
})

test('a close during a transformer cancel that fails errors the writable side', async (t) => {
  let fail

  const stream = new TransformStream({
    cancel() {
      return new Promise((resolve, reject) => {
        fail = reject
      })
    }
  })

  const writer = stream.writable.getWriter()
  const cancelling = outcome(stream.readable.cancel('reason'))

  await tick()

  const closing = outcome(writer.close())

  await tick()

  fail(new Error('cancel failed'))

  t.is((await cancelling).message, 'cancel failed')
  t.is((await closing).message, 'cancel failed')
  t.is((await outcome(writer.closed)).message, 'cancel failed')
})

test('a writable side that closed stays closed after a readable cancel', async (t) => {
  const stream = new TransformStream({
    flush(controller) {
      controller.enqueue('tail')
    }
  })

  const writer = stream.writable.getWriter()

  await writer.close()
  await stream.readable.cancel('reason')

  t.is(writer.desiredSize, 0)
  t.is(await outcome(writer.closed), 'resolved')
  t.ok((await outcome(writer.write(1))) instanceof TypeError)
})

test('a readable cancel settles without waiting for a transform in progress', async (t) => {
  const stream = new TransformStream(
    {
      transform() {
        return new Promise(() => {})
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()

  writer.write(1).catch(() => {})

  await tick()

  await t.execution(stream.readable.cancel('reason'))
})

test('the writes queued behind an abort fail without reaching the transformer', async (t) => {
  let transforms = 0
  let finish

  const stream = new TransformStream(
    {
      transform() {
        transforms++

        return new Promise((resolve) => {
          finish = resolve
        })
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writer = stream.writable.getWriter()
  const first = outcome(writer.write(1))
  const second = outcome(writer.write(2))

  await tick()

  const aborting = outcome(writer.abort('reason'))

  finish()

  t.is(await first, 'resolved')
  t.is(await second, 'reason')
  t.is(await aborting, 'resolved')
  t.is(transforms, 1)
})

test('a read with no room on the readable side transforms one write', async (t) => {
  // The second write comes either before the first one waits for the readable
  // side, or after the read.
  for (const before of [true, false]) {
    let transforms = 0

    const stream = new TransformStream({
      transform(chunk, controller) {
        transforms++
        controller.enqueue(chunk)
      }
    })

    const writer = stream.writable.getWriter()
    const reader = stream.readable.getReader()

    writer.write(1)

    if (before) writer.write(2).catch(() => {})
    else await tick()

    t.alike(await reader.read(), { value: 1, done: false })

    if (!before) writer.write(2).catch(() => {})

    await tick()

    t.is(transforms, 1)
  }
})

test('a write queued while start is pending fails without being transformed once the stream errors', async (t) => {
  const started = Promise.withResolvers()
  const transformed = []

  let controller

  const stream = new TransformStream(
    {
      start(c) {
        controller = c
        return started.promise
      },
      transform(chunk) {
        transformed.push(chunk)
      }
    },
    undefined,
    { highWaterMark: 1 }
  )

  const writing = outcome(stream.writable.getWriter().write(1))

  controller.error(new Error('boom'))
  started.resolve()

  t.is((await writing).message, 'boom')
  t.alike(transformed, [])
})

test('a write and a close behind a pending transformer cancel fail with the cancel reason', async (t) => {
  const reason = new Error('reason')

  let finishCancel

  const ts = new TransformStream({
    cancel() {
      return new Promise((resolve) => {
        finishCancel = resolve
      })
    }
  })

  const writer = ts.writable.getWriter()

  const cancelling = ts.readable.cancel(reason)
  const writing = outcome(writer.write('a'))
  const closing = outcome(writer.close())
  const closed = outcome(writer.closed)

  await tick()
  finishCancel()

  t.is(await writing, reason)
  t.is(await closing, reason)
  t.is(await closed, reason)
  await cancelling
})

test('a close after a readable cancel drops a waiting write fails with the cancel reason', async (t) => {
  const reason = new Error('reason')

  let finishCancel

  const ts = new TransformStream({
    cancel() {
      return new Promise((resolve) => {
        finishCancel = resolve
      })
    }
  })

  await tick()

  const writer = ts.writable.getWriter()

  const writing = outcome(writer.write('a'))
  const cancelling = ts.readable.cancel(reason)
  const closing = outcome(writer.close())
  const closed = outcome(writer.closed)

  await tick()
  finishCancel()

  t.is(await writing, reason)
  t.is(await closing, reason)
  t.is(await closed, reason)
  await cancelling
})

test('the ready promise of a writer under backpressure rejects with the reason of a readable cancel', async (t) => {
  const ts = new TransformStream({ cancel() {} })
  const writer = ts.writable.getWriter()

  writer.write('a').catch(() => {})
  writer.write('b').catch(() => {})

  await tick()

  const before = writer.ready

  ts.readable.cancel('reason')

  t.is(writer.ready, before, 'ready stays pending while the transformer cancel runs')
  t.is(writer.desiredSize, -1, 'the queued writes still count while the transformer cancel runs')
  t.is(await outcome(before), 'reason')
})

test('a write after a close queued during a pending transformer cancel fails as for a closed stream', async (t) => {
  let finishCancel

  const ts = new TransformStream({
    cancel() {
      return new Promise((resolve) => {
        finishCancel = resolve
      })
    }
  })

  const writer = ts.writable.getWriter()

  ts.readable.cancel('reason').catch(() => {})

  const writing = outcome(writer.write('a'))
  const closing = outcome(writer.close())
  const late = outcome(writer.write('b'))

  await tick()
  finishCancel()

  t.is(await writing, 'reason')
  t.is(await closing, 'reason')
  t.ok((await late) instanceof TypeError)
})
