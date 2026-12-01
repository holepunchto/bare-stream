const { test } = require('brittle')
const AbortController = require('bare-abort-controller')
const { tick, collect } = require('./fixtures')
const { Readable } = require('..')
const {
  ReadableStream,
  ReadableStreamDefaultReader,
  WritableStream,
  TransformStream,
  CountQueuingStrategy,
  ByteLengthQueuingStrategy,
  isReadableStreamDisturbed,
  isReadableStreamErrored
} = require('bare-stream/web')

test('readable stream reads chunks enqueued in start', async (t) => {
  t.plan(2)

  const read = []

  const stream = new ReadableStream({
    start(controller) {
      t.is(controller.desiredSize, 1)

      controller.enqueue(1)
      controller.enqueue(2)
      controller.enqueue(3)
      controller.close()
    }
  })

  for await (const value of stream) {
    read.push(value)
  }

  t.alike(read, [1, 2, 3])
})

test('the constructor throws if start throws', (t) => {
  t.exception(
    () =>
      new ReadableStream({
        start() {
          throw new Error('boom!')
        }
      }),
    /boom!/
  )
})

test('readable stream errors if an async start rejects', async (t) => {
  t.plan(1)

  const stream = new ReadableStream({
    async start() {
      throw new Error('boom!')
    }
  })

  await t.exception(stream.getReader().read(), /boom!/)
})

test('cancel is not called when the source errors', async (t) => {
  const calls = []

  const stream = new ReadableStream({
    start(controller) {
      controller.error(new Error('boom'))
    },
    cancel(reason) {
      calls.push(reason)
    }
  })

  await t.exception(stream.getReader().read(), /boom/)

  t.alike(calls, [])
})

test('cancel is not called when a pull fails', async (t) => {
  const calls = []

  const stream = new ReadableStream({
    pull() {
      throw new Error('boom')
    },
    cancel(reason) {
      calls.push(reason)
    }
  })

  await t.exception(stream.getReader().read(), /boom/)

  t.alike(calls, [])
})

test('cancel is not called once the stream has ended', async (t) => {
  const calls = []

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.close()
    },
    cancel(reason) {
      calls.push(reason)
    }
  })

  for await (const chunk of stream) t.is(chunk, 1)

  await stream.cancel()

  t.alike(calls, [])
})

test('cancel passes the reason to the source', async (t) => {
  t.plan(2)

  const stream = new ReadableStream({
    cancel(reason) {
      t.is(reason, 'reason')
    }
  })

  await t.execution(stream.cancel('reason'))
})

test('cancel passes a falsy reason to the source as is', async (t) => {
  t.plan(1)

  const stream = new ReadableStream({
    cancel(reason) {
      t.is(reason, null)
    }
  })

  await stream.cancel(null)
})

test('reader cancel passes the reason to the source', async (t) => {
  t.plan(2)

  const stream = new ReadableStream({
    cancel(reason) {
      t.is(reason, 'reason')
    }
  })

  const reader = stream.getReader()

  await t.execution(reader.cancel('reason'))
})

test('from creates a readable stream from an async iterator', async (t) => {
  t.plan(2)

  async function* asyncIterator() {
    yield 1
    yield 2
    yield 3
  }

  const stream = ReadableStream.from(asyncIterator())

  t.ok(stream instanceof ReadableStream)

  const read = []

  for await (const value of stream) {
    read.push(value)
  }

  t.alike(read, [1, 2, 3])
})

test('a reader locks the stream and reads every chunk', async (t) => {
  t.plan(7)

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.enqueue(2)
      controller.close()
    }
  })

  const reader = stream.getReader()

  t.exception.all(() => stream.getReader())
  await t.exception.all(stream.cancel())

  t.alike(await reader.read(), { value: 1, done: false })
  t.alike(await reader.read(), { value: 2, done: false })
  t.alike(await reader.read(), { value: undefined, done: true })

  t.ok(reader.closed)
  await t.execution(reader.closed, 'reader closed')
})

test('pull is called until the stream is closed', async (t) => {
  t.plan(1)

  let count = 0

  const stream = new ReadableStream({
    pull(controller) {
      count !== 3 ? controller.enqueue(++count) : controller.close()
    }
  })

  t.alike(await collect(stream), [1, 2, 3])
})

test('releaseLock unlocks the stream and rejects the reader closed promise', async (t) => {
  t.plan(3)

  const stream = new ReadableStream()

  const reader = stream.getReader()

  t.is(stream.locked, true)

  reader.releaseLock()

  await t.exception.all(reader.closed)

  t.is(stream.locked, false)
})

test('chunks enqueued in start can be read before start finishes', async (t) => {
  t.plan(2)
  let awaited = false

  const asyncIterator = async function* () {
    await new Promise((resolve) => setTimeout(resolve, 200))
    awaited = true

    yield 2
    yield 3
  }

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(1)

      for await (const chunk of asyncIterator()) controller.enqueue(chunk)

      controller.close()
    }
  })

  const read = []
  for await (const value of stream) {
    if (read.length === 0) t.is(awaited, false)

    read.push(value)
  }

  t.alike(read, [1, 2, 3])
})

test('a stream closed by start closes before anyone reads', async (t) => {
  const reader = new ReadableStream({
    start(controller) {
      controller.close()
    }
  }).getReader()

  await t.execution(reader.closed)
})

test('pull fills the queue up to the high water mark before anyone reads', async (t) => {
  let pulls = 0

  const stream = new ReadableStream(
    {
      pull(controller) {
        controller.enqueue(++pulls)
      }
    },
    { highWaterMark: 2 }
  )

  await tick()

  t.is(pulls, 2)
  t.is(isReadableStreamDisturbed(stream), false)
})

test('pull is only called after start finishes', async (t) => {
  t.plan(1)

  let foo

  const stream = new ReadableStream({
    async start(controller) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      foo = 42
    },
    pull(controller) {
      t.is(foo, 42)
      controller.close()
    }
  })

  await stream.getReader().read()
})

test('desiredSize is 0 once closed and null once errored', async (t) => {
  let controller

  const closed = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  t.is(controller.desiredSize, 1)

  controller.close()

  t.is(controller.desiredSize, 0)

  const errored = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  errored.getReader().closed.catch(() => {})
  controller.error(new Error('boom'))

  t.is(controller.desiredSize, null)

  await closed.cancel()
})

test('count queuing strategy sets the desired size', async (t) => {
  t.plan(8)

  let loop = 0
  let reader

  const stream = new ReadableStream(
    {
      start(controller) {
        t.is(controller.desiredSize, 4)
      },
      async pull(controller) {
        if (loop === 0) t.is(controller.desiredSize, 4)
        if (loop === 1) t.is(controller.desiredSize, 4)

        if (loop === 2) {
          t.is(controller.desiredSize, 3)
          await reader.read()
          t.is(controller.desiredSize, 4)
        }

        if (loop === 3) t.is(controller.desiredSize, 3)
        if (loop === 4) t.is(controller.desiredSize, 2)
        if (loop === 5) t.is(controller.desiredSize, 1)
        if (loop === 6) t.fail()

        controller.enqueue(loop++)
      }
    },
    new CountQueuingStrategy({ highWaterMark: 4 })
  )

  reader = stream.getReader()
  reader.read()
})

test('byte length queuing strategy sets the desired size', async (t) => {
  t.plan(8)

  let loop = 0
  let reader

  const stream = new ReadableStream(
    {
      start(controller) {
        t.is(controller.desiredSize, 20)
      },
      async pull(controller) {
        if (loop === 0) t.is(controller.desiredSize, 20)
        if (loop === 1) t.is(controller.desiredSize, 20)

        if (loop === 2) {
          t.is(controller.desiredSize, 15)
          await reader.read()
          t.is(controller.desiredSize, 20)
        }

        if (loop === 3) t.is(controller.desiredSize, 15)
        if (loop === 4) t.is(controller.desiredSize, 10)
        if (loop === 5) t.is(controller.desiredSize, 5)
        if (loop === 6) t.fail()

        loop++

        controller.enqueue(Buffer.from('hello'))
      }
    },
    new ByteLengthQueuingStrategy({ highWaterMark: 20 })
  )

  reader = stream.getReader()
  reader.read()
})

test('a custom high water mark sets the desired size', async (t) => {
  t.plan(8)

  let loop = 0
  let reader

  const stream = new ReadableStream(
    {
      start(controller) {
        t.is(controller.desiredSize, 4)
      },
      async pull(controller) {
        if (loop === 0) t.is(controller.desiredSize, 4)
        if (loop === 1) t.is(controller.desiredSize, 4)

        if (loop === 2) {
          t.is(controller.desiredSize, 3)
          await reader.read()
          t.is(controller.desiredSize, 4)
        }

        if (loop === 3) t.is(controller.desiredSize, 3)
        if (loop === 4) t.is(controller.desiredSize, 2)
        if (loop === 5) t.is(controller.desiredSize, 1)
        if (loop === 6) t.fail()

        controller.enqueue(loop++)
      }
    },
    { highWaterMark: 4 }
  )

  reader = stream.getReader()
  reader.read()
})

test('a custom size function sets the desired size', async (t) => {
  t.plan(8)

  let loop = 0
  let reader

  const stream = new ReadableStream(
    {
      start(controller) {
        t.is(controller.desiredSize, 20)
      },
      async pull(controller) {
        if (loop === 0) t.is(controller.desiredSize, 20)
        if (loop === 1) t.is(controller.desiredSize, 20)

        if (loop === 2) {
          t.is(controller.desiredSize, 15)
          await reader.read()
          t.is(controller.desiredSize, 20)
        }

        if (loop === 3) t.is(controller.desiredSize, 15)
        if (loop === 4) t.is(controller.desiredSize, 10)
        if (loop === 5) t.is(controller.desiredSize, 5)
        if (loop === 6) t.fail()

        loop++

        controller.enqueue(Buffer.from('hello'))
      }
    },
    { highWaterMark: 20, size: (e) => Buffer.from(e).byteLength }
  )

  reader = stream.getReader()
  reader.read()
})

test('tee reads every chunk into both branches', async (t) => {
  t.plan(4)

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue('foo')
      controller.close()
    }
  })

  const [branchA, branchB] = stream.tee()

  const aReader = branchA.getReader()
  const bReader = branchB.getReader()

  t.alike(await aReader.read(), { value: 'foo', done: false })
  t.alike(await bReader.read(), { value: 'foo', done: false })

  t.alike(await aReader.read(), { value: undefined, done: true })
  t.alike(await bReader.read(), { value: undefined, done: true })
})

test('tee locks the source', (t) => {
  const source = new ReadableStream()

  source.tee()

  t.ok(source.locked)
  t.exception.all(() => source.tee(), TypeError)
})

test('async iteration locks the stream until the loop ends', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.close()
    }
  })

  const read = []

  for await (const value of stream) {
    t.ok(stream.locked)
    read.push(value)
  }

  t.alike(read, [1])
  t.absent(stream.locked)
})

test('breaking out of async iteration cancels the stream and releases the lock', async (t) => {
  const calls = []

  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(1)
    },
    cancel(reason) {
      calls.push(reason)
    }
  })

  for await (const value of stream) {
    t.is(value, 1)
    break
  }

  t.is(calls.length, 1)
  t.is(calls[0], undefined)
  t.absent(stream.locked)
})

test('async iteration throws if the stream is locked', (t) => {
  const stream = new ReadableStream()

  stream.getReader()

  t.exception.all(() => stream[Symbol.asyncIterator](), TypeError)
})

test('isReadableStreamDisturbed is false for a stream it does not recognize', (t) => {
  const foreign = {
    _disturbed: true,
    getReader() {}
  }

  t.is(isReadableStreamDisturbed(foreign), false)
  t.is(isReadableStreamDisturbed(null), false)
})

test('isReadableStreamDisturbed is true once a chunk has been read', async (t) => {
  t.plan(3)

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.enqueue(2)
      controller.close()
    }
  })

  t.is(isReadableStreamDisturbed(stream), false)

  const reader = stream.getReader()

  t.is(isReadableStreamDisturbed(stream), false)

  await reader.read()

  t.is(isReadableStreamDisturbed(stream), true)

  reader.cancel()
})

test('isReadableStreamDisturbed is true once the stream is read before any chunk arrives', async (t) => {
  const empty = () => new ReadableStream({ pull() {} })

  const piped = empty()
  piped.pipeTo(new WritableStream())
  t.ok(isReadableStreamDisturbed(piped), 'pipeTo')

  const iterated = empty()
  iterated[Symbol.asyncIterator]().next()
  t.ok(isReadableStreamDisturbed(iterated), 'async iteration')

  const teed = empty()
  teed.tee()
  t.ok(isReadableStreamDisturbed(teed), 'tee')

  const closed = new ReadableStream({
    start(controller) {
      controller.close()
    }
  })
  for await (const value of closed) t.fail(value)
  t.ok(isReadableStreamDisturbed(closed), 'async iteration of a closed stream')
})

test('isReadableStreamDisturbed is true once the stream is cancelled', async (t) => {
  t.plan(2)

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.enqueue(2)
      controller.close()
    }
  })

  t.is(isReadableStreamDisturbed(stream), false)

  await stream.cancel()

  t.is(isReadableStreamDisturbed(stream), true)
})

test('isReadableStreamErrored is true once the stream errors, but not once cancelled', async (t) => {
  let controller = null

  const errored = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  t.is(isReadableStreamErrored(errored), false)

  controller.error(new Error('boom'))

  t.is(isReadableStreamErrored(errored), true)

  const cancelled = new ReadableStream()

  await cancelled.cancel()

  t.is(isReadableStreamErrored(cancelled), false)
})

test('pipeTo closes the destination once the source ends', async (t) => {
  const calls = []

  await source([1, 2]).pipeTo(sink(calls))

  t.alike(calls, ['write 1', 'write 2', 'close'])
})

test('pipeTo aborts the destination if the source errors', async (t) => {
  const calls = []
  const err = new Error('boom')

  await t.exception(failingSource(err).pipeTo(sink(calls)), /boom/)

  t.alike(calls, [['abort', err]])
})

test('pipeTo cancels the source if the destination errors', async (t) => {
  const calls = []
  const err = new Error('boom')

  await t.exception(endlessSource(calls).pipeTo(failingSink(err)), /boom/)

  t.alike(calls, [['cancel', err]])
})

test('pipeTo with preventClose leaves the destination open', async (t) => {
  const calls = []

  await source([1]).pipeTo(sink(calls), { preventClose: true })

  t.alike(calls, ['write 1'])
})

test('pipeTo with preventAbort leaves the destination unaborted', async (t) => {
  const calls = []
  const err = new Error('boom')

  await t.exception(failingSource(err).pipeTo(sink(calls), { preventAbort: true }), /boom/)

  t.alike(calls, [])
})

test('pipeTo with preventCancel leaves the source uncancelled', async (t) => {
  const calls = []
  const err = new Error('boom')

  await t.exception(endlessSource(calls).pipeTo(failingSink(err), { preventCancel: true }), /boom/)

  t.alike(calls, [])
})

test('pipeTo with a signal rejects with the abort reason and passes it on', async (t) => {
  const calls = []
  const controller = new AbortController()
  const reason = new Error('reason')

  const destination = new WritableStream({
    write() {
      controller.abort(reason)
    },
    abort(r) {
      calls.push(['abort', r])
    }
  })

  const err = await endlessSource(calls)
    .pipeTo(destination, { signal: controller.signal })
    .catch((err) => err)

  t.is(err, reason)
  t.alike(calls, [
    ['abort', reason],
    ['cancel', reason]
  ])
})

test('pipeTo with an already aborted signal does not pipe', async (t) => {
  const calls = []
  const controller = new AbortController()
  const reason = new Error('reason')

  controller.abort(reason)

  const err = await endlessSource(calls)
    .pipeTo(sink(calls), { signal: controller.signal })
    .catch((err) => err)

  t.is(err, reason)
  t.alike(calls, [
    ['abort', reason],
    ['cancel', reason]
  ])
})

test('pipeTo with a signal that is not an abort signal rejects without locking', async (t) => {
  for (const signal of [5, {}, { aborted: false }]) {
    const source = new ReadableStream()
    const destination = new WritableStream()

    await t.exception.all(source.pipeTo(destination, { signal }), TypeError)

    t.absent(source.locked)
    t.absent(destination.locked)
  }
})

test('pipeThrough with a signal that is not an abort signal throws without locking', (t) => {
  for (const signal of [null, 5, {}]) {
    const source = new ReadableStream()
    const transform = new TransformStream()

    t.exception.all(() => source.pipeThrough(transform, { signal }), TypeError)

    t.absent(source.locked)
    t.absent(transform.writable.locked)
  }
})

test('pipeTo rejects when reading an option throws', async (t) => {
  const opts = {
    get preventClose() {
      throw new Error('boom')
    }
  }

  await t.exception(new ReadableStream().pipeTo(new WritableStream(), opts), /boom/)
})

test('tee branches close once the source closes, without a read', async (t) => {
  const [a, b] = new ReadableStream({
    start(controller) {
      controller.close()
    }
  }).tee()

  await a.getReader().closed
  await b.getReader().closed

  t.pass()
})

test('reading the end of a web stream from toWeb ends the readable', async (t) => {
  const readable = new Readable({ read() {} })
  const reader = Readable.toWeb(readable).getReader()
  const ended = new Promise((resolve) => readable.once('end', resolve))

  readable.push(null)

  t.alike(await reader.read(), { value: undefined, done: true })

  await ended

  t.ok(readable.readableEnded)
})

test('a web stream from toWeb closes once its source ends, without a read', async (t) => {
  const readable = new Readable({ read() {} })
  const reader = Readable.toWeb(readable).getReader()
  const ended = new Promise((resolve) => readable.once('end', resolve))

  readable.push(null)

  await reader.closed
  await ended

  t.pass()
})

test('pipeTo delivers every chunk in order to a slow destination', async (t) => {
  const expected = Array.from({ length: 100 }, (_, i) => i)
  const written = []

  let i = 0

  const source = new ReadableStream({
    pull(controller) {
      if (i === expected.length) controller.close()
      else controller.enqueue(expected[i++])
    }
  })

  const destination = new WritableStream({
    async write(chunk) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      written.push(chunk)
    }
  })

  await source.pipeTo(destination)

  t.alike(written, expected)
})

test('pipeTo locks both streams while piping', async (t) => {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.close()
    }
  })
  const destination = new WritableStream()

  const piping = source.pipeTo(destination)

  t.ok(source.locked)
  t.ok(destination.locked)

  await piping

  t.absent(source.locked)
  t.absent(destination.locked)
})

test('pipeTo rejects if either stream is locked', async (t) => {
  const locked = new ReadableStream()
  const destination = new WritableStream()

  locked.getReader()

  await t.exception.all(locked.pipeTo(destination), TypeError)

  const source = new ReadableStream()
  const lockedDestination = new WritableStream()

  lockedDestination.getWriter()

  await t.exception.all(source.pipeTo(lockedDestination), TypeError)
})

function source(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    }
  })
}

function failingSource(err) {
  return new ReadableStream({
    start(controller) {
      controller.error(err)
    }
  })
}

function endlessSource(calls) {
  return new ReadableStream({
    pull(controller) {
      controller.enqueue(1)
    },
    cancel(reason) {
      calls.push(['cancel', reason])
    }
  })
}

function sink(calls) {
  return new WritableStream({
    write(chunk) {
      calls.push('write ' + chunk)
    },
    close() {
      calls.push('close')
    },
    abort(reason) {
      calls.push(['abort', reason])
    }
  })
}

function failingSink(err) {
  return new WritableStream({
    write() {
      throw err
    }
  })
}

test('an errored stream without a reader does not throw', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new Error('boom'))
    }
  })

  await tick()

  await t.exception(stream.getReader().read(), /boom/)
})

test('a rejected async start fails the stream once, even with pull', async (t) => {
  const stream = new ReadableStream({
    async start() {
      await null
      throw new Error('boom')
    },
    pull() {}
  })

  await t.exception(stream.getReader().read(), /boom/)
})

test('a read pulls again after a pull that enqueued nothing', async (t) => {
  let calls = 0

  const stream = new ReadableStream(
    {
      pull(controller) {
        if (++calls === 2) controller.enqueue('x')
      }
    },
    { highWaterMark: 0 }
  )

  const reader = stream.getReader()

  const first = reader.read()

  await tick()

  reader.read()

  t.alike(await first, { value: 'x', done: false })
})

test('cancelling one tee branch leaves the other branch reading', async (t) => {
  const calls = []

  const stream = new ReadableStream({
    start(controller) {
      for (let i = 1; i <= 6; i++) controller.enqueue(i)
      controller.close()
    },
    cancel(reason) {
      calls.push(reason)
    }
  })

  const [a, b] = stream.tee()

  const cancelling = a.cancel('reason')

  t.alike(await collect(b), [1, 2, 3, 4, 5, 6])
  await cancelling
  t.alike(calls, [])
})

test('cancelling both tee branches cancels the source with both reasons', async (t) => {
  t.plan(1)

  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(1)
    },
    cancel(reason) {
      t.alike(reason, ['a', 'b'])
    }
  })

  const [a, b] = stream.tee()

  await Promise.all([a.cancel('a'), b.cancel('b')])
})

test('a tee branch without a reader does not throw when the source errors', async (t) => {
  let controller = null

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  const [a] = stream.tee()

  const read = a.getReader().read()

  controller.error(new Error('boom'))

  await t.exception(read, /boom/)
  await tick()
})

test('pipeTo with preventCancel leaves the remaining chunks in the source', async (t) => {
  const controller = new AbortController()
  const written = []

  let i = 0

  const source = new ReadableStream(
    {
      pull(c) {
        if (i === 10) c.close()
        else c.enqueue(i++)
      }
    },
    { highWaterMark: 4 }
  )

  const destination = new WritableStream(
    {
      write(chunk) {
        written.push(chunk)
        if (chunk === 1) controller.abort(new Error('stop'))
      }
    },
    { highWaterMark: 100 }
  )

  await t.exception(source.pipeTo(destination, { preventCancel: true, signal: controller.signal }))

  const read = await collect(source)

  t.ok(read.length > 0)
  t.alike([...written, ...read], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('pipeTo settles when the destination is already closed', async (t) => {
  const destination = new WritableStream()

  await destination.close()

  await t.exception.all(new ReadableStream().pipeTo(destination), TypeError)
})

test('pipeTo closes the destination when the source has already ended', async (t) => {
  t.plan(1)

  const source = new ReadableStream({
    start(controller) {
      controller.close()
    }
  })

  for await (const value of source) t.fail(value)

  const destination = new WritableStream({
    close() {
      t.pass('closed')
    }
  })

  await source.pipeTo(destination)
})

test('a cancelled stream reads as closed', async (t) => {
  const stream = new ReadableStream()

  await stream.cancel('reason')

  const reader = stream.getReader()

  await t.execution(reader.closed)
  t.alike(await reader.read(), { value: undefined, done: true })
})

test('a second cancel keeps the first reason and settles at once', async (t) => {
  const calls = []

  const stream = new ReadableStream({
    async cancel(reason) {
      calls.push(reason)
      await new Promise((resolve) => setTimeout(resolve, 20))
      calls.push('cancelled')
    }
  })

  const settled = []

  const first = stream.cancel('a').then(() => settled.push('a'))

  await stream.cancel('b').then(() => settled.push('b'))
  await first

  t.alike(calls, ['a', 'cancelled'])
  t.alike(settled, ['b', 'a'])
})

test('enqueue and close throw once the stream is closed', (t) => {
  new ReadableStream({
    start(controller) {
      controller.close()

      t.exception.all(() => controller.enqueue(1), TypeError)
      t.exception.all(() => controller.close(), TypeError)
    }
  })
})

test('from reads a sync iterable one value at a time', async (t) => {
  t.alike(await collect(ReadableStream.from(new Set([1, 2]))), [1, 2])
})

test('a released reader rejects instead of throwing', async (t) => {
  const reader = new ReadableStream().getReader()

  reader.releaseLock()
  reader.releaseLock()

  await t.exception.all(reader.read(), TypeError)
  await t.exception.all(reader.cancel(), TypeError)
})

test('controller error without a reason errors the stream', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.error()
    }
  })

  t.ok(isReadableStreamErrored(stream))

  let rejected = false

  await stream
    .getReader()
    .read()
    .catch((err) => {
      rejected = true
      t.is(err, undefined)
    })

  t.ok(rejected)
})

test('pipeTo rejects with a falsy source error', async (t) => {
  const source = new ReadableStream({
    start(controller) {
      controller.error(0)
    }
  })

  let rejected = false

  await source.pipeTo(new WritableStream()).catch((err) => {
    rejected = true
    t.is(err, 0)
  })

  t.ok(rejected)
})

test('pipeTo rejects with a falsy sink error', async (t) => {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
    }
  })

  const destination = new WritableStream({
    write() {
      return Promise.reject(0)
    }
  })

  let rejected = false

  await source.pipeTo(destination).catch((err) => {
    rejected = true
    t.is(err, 0)
  })

  t.ok(rejected)
})

test('source methods are called with the source as this', async (t) => {
  class Source {
    constructor() {
      this.i = 0
    }

    pull(controller) {
      if (this.i === 3) controller.close()
      else controller.enqueue(this.i++)
    }
  }

  t.alike(await collect(new ReadableStream(new Source())), [0, 1, 2])
})

test('tee of a source that has already ended ends both branches', async (t) => {
  const stream = ReadableStream.from([1])

  const reader = stream.getReader()
  while (!(await reader.read()).done);
  reader.releaseLock()

  const [a, b] = stream.tee()

  t.alike(await a.getReader().read(), { value: undefined, done: true })
  t.alike(await b.getReader().read(), { value: undefined, done: true })
})

test('a read during a pull that enqueued nothing pulls again', async (t) => {
  let calls = 0

  const stream = new ReadableStream(
    {
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 5))
        if (++calls === 2) controller.enqueue('x')
      }
    },
    { highWaterMark: 0 }
  )

  const reader = stream.getReader()

  const first = reader.read()

  await new Promise((resolve) => setTimeout(resolve, 1))

  reader.read()

  t.alike(await first, { value: 'x', done: false })
})

test('from iterates strings and rejects values that are not iterable', async (t) => {
  t.alike(await collect(ReadableStream.from('ab')), ['a', 'b'])
  t.exception.all(() => ReadableStream.from(1), TypeError)
})

test('from reads an iterable whose iterator is not iterable itself', async (t) => {
  const iterable = {
    [Symbol.iterator]() {
      let i = 0
      return {
        next: () => (i < 2 ? { value: i++, done: false } : { value: undefined, done: true })
      }
    }
  }

  t.alike(await collect(ReadableStream.from(iterable)), [0, 1])
})

test('cancel rejects with the error of an already errored stream', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new Error('boom'))
    }
  })

  await t.exception(stream.cancel(), /boom/)

  t.ok(isReadableStreamErrored(stream))
})

test('enqueue rejects null chunks', (t) => {
  t.plan(1)

  new ReadableStream({
    start(controller) {
      t.exception.all(() => controller.enqueue(null), TypeError)
    }
  })
})

test('a source can be piped again after an earlier pipe stopped', async (t) => {
  const controller = new AbortController()

  let i = 0

  const source = new ReadableStream({
    pull(c) {
      if (i === 4) c.close()
      else c.enqueue(i++)
    }
  })

  const first = []
  const second = []

  await source
    .pipeTo(
      new WritableStream({
        write(chunk) {
          first.push(chunk)
          if (chunk === 1) controller.abort(new Error('stop'))
        }
      }),
      { signal: controller.signal, preventCancel: true }
    )
    .catch(() => {})

  await source.pipeTo(
    new WritableStream({
      write(chunk) {
        second.push(chunk)
      }
    })
  )

  t.alike([...first, ...second], [0, 1, 2, 3])
})

test('from awaits the values of a sync iterable', async (t) => {
  t.alike(await collect(ReadableStream.from([Promise.resolve(1), 2])), [1, 2])
})

test('from reads the iterable only as far as the stream is read', async (t) => {
  let yielded = 0

  async function* values() {
    while (true) yield ++yielded
  }

  const reader = ReadableStream.from(values()).getReader()

  await reader.read()
  await tick()

  t.is(yielded, 1)
})

test('cancel rejects when the source fails to cancel', async (t) => {
  const stream = new ReadableStream({
    cancel() {
      throw new Error('boom')
    }
  })

  await t.exception(stream.cancel(), /boom/)
})

test('a tee branch can be read to the end before the other', async (t) => {
  const values = Array.from({ length: 100 }, (_, i) => i)

  const [a, b] = ReadableStream.from(values).tee()

  const read = []

  for await (const value of a) read.push(value)
  for await (const value of b) read.push(value)

  t.alike(read, [...values, ...values])
})

test('cancel without a reason passes undefined to the source', async (t) => {
  t.plan(3)

  const stream = new ReadableStream({
    cancel(reason) {
      t.is(reason, undefined)
    }
  })

  await stream.cancel()

  const reader = stream.getReader()

  t.alike(await reader.read(), { value: undefined, done: true })
  await reader.closed
  t.pass('closed resolves')
})

test('controller error is ignored once the stream is closed', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  controller.close()
  controller.error(new Error('late'))

  const reader = stream.getReader()

  t.alike(await reader.read(), { value: undefined, done: true })
  await reader.closed
  t.absent(isReadableStreamErrored(stream))
})

test('controller error still errors a closed stream with chunks left to read', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  controller.enqueue(1)
  controller.close()
  controller.error(new Error('boom'))

  await t.exception(stream.getReader().read(), /boom/)
})

test('controller error is ignored once the stream is cancelled', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  await stream.cancel('reason')

  controller.error(new Error('late'))

  const reader = stream.getReader()

  t.alike(await reader.read(), { value: undefined, done: true })
  await reader.closed
  t.pass('closed resolves')
})

test('a tee branch cancel waits for the other branch', async (t) => {
  const stream = new ReadableStream()
  const [a, b] = stream.tee()

  let settled = false

  const cancelling = a.cancel('a').then(() => {
    settled = true
  })

  await tick()

  t.absent(settled)

  await b.cancel('b')
  await cancelling

  t.ok(settled)
})

test('tee branch cancels reject when the source fails to cancel', async (t) => {
  const stream = new ReadableStream({
    cancel() {
      throw new Error('boom')
    }
  })

  const [a, b] = stream.tee()

  const results = await Promise.allSettled([a.cancel('a'), b.cancel('b')])

  t.alike(
    results.map((result) => result.reason && result.reason.message),
    ['boom', 'boom']
  )
})

test('a size that throws errors the stream', async (t) => {
  let controller

  const stream = new ReadableStream(
    {
      start(c) {
        controller = c
      }
    },
    {
      size() {
        throw new Error('boom')
      }
    }
  )

  t.exception(() => controller.enqueue(1), /boom/)

  await t.exception(stream.getReader().read(), /boom/)
})

test('a size that is not a finite, non-negative number errors the stream', async (t) => {
  for (const size of [NaN, -1, Infinity]) {
    let controller

    const stream = new ReadableStream(
      {
        start(c) {
          controller = c
        }
      },
      { size: () => size }
    )

    t.exception.all(() => controller.enqueue(1), RangeError)

    await t.exception.all(stream.getReader().read(), RangeError)
  }
})

test('a high water mark that is negative or not a number throws', (t) => {
  for (const highWaterMark of [-1, NaN, 'x']) {
    t.exception.all(() => new ReadableStream({}, { highWaterMark }), RangeError)
  }
})

test('values with preventCancel leaves the stream readable after the loop ends', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.enqueue(2)
      controller.close()
    }
  })

  for await (const value of stream.values({ preventCancel: true })) {
    t.is(value, 1)
    break
  }

  t.absent(stream.locked)
  t.alike(await stream.getReader().read(), { value: 2, done: false })
})

test('an iterator is done once a read has failed', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new Error('boom'))
    }
  })

  const iterator = stream[Symbol.asyncIterator]()

  await t.exception(iterator.next(), /boom/)

  t.alike(await iterator.next(), { value: undefined, done: true })
  t.alike(await iterator.return('value'), { value: 'value', done: true })
})

test('an iterator return waits for a pending next', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  const iterator = stream[Symbol.asyncIterator]()

  const next = iterator.next()
  const returning = iterator.return('value')

  controller.enqueue(1)

  t.alike(await next, { value: 1, done: false })
  t.alike(await returning, { value: 'value', done: true })
})

test('a reader created with the constructor locks the stream', (t) => {
  const stream = new ReadableStream()

  new ReadableStreamDefaultReader(stream)

  t.ok(stream.locked)
  t.exception.all(() => stream.getReader(), TypeError)
  t.exception.all(() => new ReadableStreamDefaultReader(stream), TypeError)
})

test('from passes the cancel reason to the iterator', async (t) => {
  t.plan(1)

  const iterator = {
    next() {
      return { value: 1, done: false }
    },
    return(reason) {
      t.is(reason, 'reason')
      return { done: true }
    },
    [Symbol.iterator]() {
      return this
    }
  }

  await ReadableStream.from(iterator).cancel('reason')
})

test('from rejects the cancel when the iterator fails to return', async (t) => {
  const iterator = {
    next() {
      return { value: 1, done: false }
    },
    return() {
      throw new Error('boom')
    },
    [Symbol.iterator]() {
      return this
    }
  }

  await t.exception(ReadableStream.from(iterator).cancel(), /boom/)
})

test('releasing a reader with pending reads does not pull for them', async (t) => {
  let pulls = 0

  const stream = new ReadableStream(
    {
      pull(controller) {
        pulls++
        return new Promise((resolve) => setTimeout(resolve, 5)).then(() => controller.enqueue(1))
      }
    },
    { highWaterMark: 0 }
  )

  const reader = stream.getReader()

  for (let i = 0; i < 3; i++) reader.read().catch(() => {})

  reader.releaseLock()

  await new Promise((resolve) => setTimeout(resolve, 50))

  t.is(pulls, 1)
})

test('desiredSize counts the chunks left to read after close', async (t) => {
  let controller

  const stream = new ReadableStream(
    {
      start(c) {
        controller = c
      }
    },
    { highWaterMark: 5 }
  )

  controller.enqueue(1)
  controller.close()

  t.is(controller.desiredSize, 4)

  await stream.getReader().read()

  t.is(controller.desiredSize, 0)
})

test('releasing a reader rejects closed even once the stream has closed', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.close()
    }
  })

  const reader = stream.getReader()

  await reader.closed

  reader.releaseLock()

  await t.exception.all(reader.closed, /released/)
})

test('toWeb rejects reads with a premature close when the readable is destroyed before it ends', async (t) => {
  const readable = new Readable({ read() {} })
  const stream = Readable.toWeb(readable)
  const reader = stream.getReader()

  const read = reader.read()

  readable.destroy()

  await t.exception(read, /PREMATURE_CLOSE/)
  await t.exception(reader.closed, /PREMATURE_CLOSE/)
})

test('toWeb reads as closed once cancelled', async (t) => {
  const readable = new Readable({ read() {} })
  const stream = Readable.toWeb(readable)
  const reader = stream.getReader()

  await reader.cancel()

  t.alike(await reader.read(), { value: undefined, done: true })
  await reader.closed
  t.pass('closed resolves')
})

test('a pull that answers several reads is not repeated', async (t) => {
  let pulls = 0

  const stream = new ReadableStream(
    {
      pull(controller) {
        pulls++
        controller.enqueue('a')
        controller.enqueue('b')
      }
    },
    { highWaterMark: 0 }
  )

  const reader = stream.getReader()

  t.alike(await Promise.all([reader.read(), reader.read()]), [
    { value: 'a', done: false },
    { value: 'b', done: false }
  ])

  await tick()

  t.is(pulls, 1)
})

test('tee reads ahead by one chunk per branch', async (t) => {
  let pulls = 0

  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(++pulls)
    }
  })

  stream.tee()

  await tick()

  t.is(pulls, 2)
})

test('a null strategy counts as an empty one', (t) => {
  t.execution(() => new ReadableStream({ pull: null }, null))
})

test('a source method that is not a function throws', (t) => {
  t.exception.all(() => new ReadableStream({ pull: 5 }), TypeError)
  t.exception.all(() => new ReadableStream({ cancel: 'x' }), TypeError)
})

test('queuing strategies require a high water mark', (t) => {
  for (const Strategy of [CountQueuingStrategy, ByteLengthQueuingStrategy]) {
    t.exception.all(() => new Strategy(), TypeError)
    t.exception.all(() => new Strategy({}), TypeError)
    t.is(new Strategy({ highWaterMark: 0 }).highWaterMark, 0)
  }
})

test('a chunk enqueued for a waiting read is not lost to an error right after', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  const reader = stream.getReader()
  const reading = reader.read()

  controller.enqueue('a')
  controller.error(new Error('boom'))

  t.alike(await reading, { value: 'a', done: false })
  await t.exception(reader.read(), /boom/)
})

test('cancel closes the reader before the source cancel settles', async (t) => {
  const stream = new ReadableStream({
    cancel() {
      return new Promise(() => {})
    }
  })

  const reader = stream.getReader()
  const reading = reader.read()

  reader.cancel()

  t.alike(await reading, { value: undefined, done: true })
  await t.execution(reader.closed)
})

test('a source with a type throws', (t) => {
  t.exception.all(() => new ReadableStream({ type: 'bytes' }), TypeError)
  t.exception.all(() => new ReadableStream({ type: 'foo' }), TypeError)
})

test('cancel rejects while locked, even once closed', async (t) => {
  const stream = new ReadableStream({
    start(controller) {
      controller.close()
    }
  })

  const reader = stream.getReader()

  await reader.closed

  await t.exception.all(stream.cancel(), TypeError)
})

test('cancel after close with nothing queued does not cancel the source', async (t) => {
  let cancelled = false
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    },
    cancel() {
      cancelled = true
    }
  })

  controller.close()

  await stream.cancel('reason')

  t.absent(cancelled)
})

test('pipeTo reads a stream with a high water mark of 0 to the end', async (t) => {
  const written = []

  const destination = new WritableStream(
    {
      write(chunk) {
        written.push(chunk)
      }
    },
    { highWaterMark: 3 }
  )

  await ReadableStream.from([1, 2, 3, 4, 5]).pipeTo(destination)

  t.alike(written, [1, 2, 3, 4, 5])
})

test('pipeTo rejects with the error of a failed abort of the destination', async (t) => {
  let controller

  const source = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  const destination = new WritableStream({
    abort() {
      throw new Error('abort failed')
    }
  })

  const piping = source.pipeTo(destination)

  controller.error(new Error('source failed'))

  await t.exception(piping, /abort failed/)
})

test('pipeTo rejects a destination that is not a writable stream', async (t) => {
  await t.exception.all(new ReadableStream().pipeTo(undefined), TypeError)
})

test('pipeTo and values take null options', async (t) => {
  const closed = () =>
    new ReadableStream({
      start(controller) {
        controller.close()
      }
    })

  t.alike(await closed().values(null).next(), { value: undefined, done: true })

  await closed().pipeTo(new WritableStream(), null)

  t.pass()
})

test('getReader throws for a byob reader', (t) => {
  t.exception.all(() => new ReadableStream().getReader({ mode: 'byob' }), TypeError)
})

test('reader closed resolves for a stream closed with nothing queued before the lock is released', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  const reader = stream.getReader()
  const closed = reader.closed

  controller.close()
  reader.releaseLock()

  await closed
  await t.exception.all(reader.closed, TypeError)
})

test('releasing a reader rejects its pending closed promise rather than replacing it', async (t) => {
  const reader = new ReadableStream().getReader()
  const closed = reader.closed

  reader.releaseLock()

  t.is(reader.closed, closed)
  await t.exception.all(closed, TypeError)
})

test('source members and the strategy high water mark are read once', (t) => {
  const reads = []

  new ReadableStream(
    {
      get start() {
        reads.push('start')
      },
      get pull() {
        reads.push('pull')
      },
      get cancel() {
        reads.push('cancel')
      }
    },
    {
      get highWaterMark() {
        reads.push('highWaterMark')
        return 1
      }
    }
  )

  t.alike(reads.sort(), ['cancel', 'highWaterMark', 'pull', 'start'])
})

test('reads of a wrapped stream settle in the order they were made', async (t) => {
  const source = new Readable({ objectMode: true, read() {} })
  const reader = Readable.toWeb(source).getReader()

  const first = reader.read()

  await tick()

  source.push('a')
  source.push('b')

  const second = reader.read()

  t.alike(await first, { value: 'a', done: false })
  t.alike(await second, { value: 'b', done: false })
})

test('reads of a tee branch settle in the order they were made', async (t) => {
  let controller

  const stream = new ReadableStream({
    start(c) {
      controller = c
    }
  })

  const [branch, other] = stream.tee()

  branch.cancel()

  const reader = other.getReader()
  const first = reader.read()

  controller.enqueue(7)
  controller.close()

  const second = reader.read()

  t.alike(await first, { value: 7, done: false })
  t.alike(await second, { value: undefined, done: true })
})

test('a pull that enqueues nothing is repeated only for reads made during it', async (t) => {
  for (const [reads, expected] of [
    [1, 1],
    [3, 2]
  ]) {
    let pulls = 0

    const stream = new ReadableStream(
      {
        pull() {
          pulls++
        }
      },
      { highWaterMark: 0 }
    )

    await tick()

    const reader = stream.getReader()

    for (let i = 0; i < reads; i++) reader.read()

    await tick()

    t.is(pulls, expected)
  }
})

test('pipeThrough pipes into the writable side and returns the readable side', async (t) => {
  const transform = new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk * 2)
    }
  })

  const source = ReadableStream.from([1, 2, 3])

  t.is(source.pipeThrough(transform), transform.readable)
  t.exception.all(() => source.pipeThrough(new TransformStream()), TypeError)
  t.alike(await collect(transform.readable), [2, 4, 6])
})

test('web stream classes are tagged with their names', (t) => {
  let readableController
  let writableController
  let transformController

  const readable = new ReadableStream({
    start(controller) {
      readableController = controller
    }
  })

  const writable = new WritableStream({
    start(controller) {
      writableController = controller
    }
  })

  const transform = new TransformStream({
    start(controller) {
      transformController = controller
    }
  })

  const tag = (value) => Object.prototype.toString.call(value)

  t.is(tag(readable), '[object ReadableStream]')
  t.is(tag(readable.getReader()), '[object ReadableStreamDefaultReader]')
  t.is(tag(readableController), '[object ReadableStreamDefaultController]')
  t.is(tag(writable), '[object WritableStream]')
  t.is(tag(writable.getWriter()), '[object WritableStreamDefaultWriter]')
  t.is(tag(writableController), '[object WritableStreamDefaultController]')
  t.is(tag(transform), '[object TransformStream]')
  t.is(tag(transformController), '[object TransformStreamDefaultController]')
  t.is(tag(new CountQueuingStrategy({ highWaterMark: 1 })), '[object CountQueuingStrategy]')
  t.is(
    tag(new ByteLengthQueuingStrategy({ highWaterMark: 1 })),
    '[object ByteLengthQueuingStrategy]'
  )
})

test('a chunk enqueued for a waiting read reaches it even if the pull then errors', async (t) => {
  let pulls = 0

  const stream = new ReadableStream(
    {
      pull(controller) {
        controller.enqueue(++pulls)

        if (pulls === 2) controller.error(new Error('boom'))
      }
    },
    { highWaterMark: 0 }
  )

  const reader = stream.getReader()

  t.alike(await reader.read(), { value: 1, done: false })

  // The second read then starts the pull that enqueues and errors.
  await tick()

  t.alike(await reader.read(), { value: 2, done: false })
  await t.exception(reader.read(), /boom/)
})

test('pull is not called again once the source has closed', async (t) => {
  let pulls = 0

  const stream = new ReadableStream(
    {
      pull(controller) {
        pulls++
        controller.enqueue('a')
        controller.enqueue('b')
        controller.enqueue('c')
        controller.close()
      }
    },
    { highWaterMark: 2 }
  )

  const reader = stream.getReader()
  const reads = [reader.read(), reader.read()]

  t.alike(await Promise.all(reads), [
    { value: 'a', done: false },
    { value: 'b', done: false }
  ])
  t.alike(await reader.read(), { value: 'c', done: false })
  t.alike(await reader.read(), { value: undefined, done: true })
  t.is(pulls, 1)
})

test('tee branches waiting for a read get a chunk enqueued just before the source errors', async (t) => {
  const stream = new ReadableStream(
    {
      pull(controller) {
        controller.enqueue('a')
        controller.error(new Error('boom'))
      }
    },
    { highWaterMark: 0 }
  )

  const [a, b] = stream.tee()

  t.alike(await Promise.all([a.getReader().read(), b.getReader().read()]), [
    { value: 'a', done: false },
    { value: 'a', done: false }
  ])
})

test('a waiting read of a web stream from toWeb gets a chunk pushed just before a destroy', async (t) => {
  const readable = new Readable({
    objectMode: true,
    read() {
      setImmediate(() => {
        this.push('last')
        this.destroy(new Error('reset'))
      })
    }
  })

  const reader = Readable.toWeb(readable).getReader()
  const first = await reader.read()

  t.alike(first, { value: 'last', done: false })
  await t.exception(reader.read(), /reset/)
})

test('pipeThrough cancels the source with the error of a failing transformer cancel', async (t) => {
  t.plan(2)

  const source = new ReadableStream({
    pull(controller) {
      controller.enqueue(1)
    },
    cancel(reason) {
      t.is(reason.message, 'transformer cancel failed')
    }
  })

  const transform = new TransformStream({
    cancel() {
      throw new Error('transformer cancel failed')
    }
  })

  const reader = source.pipeThrough(transform).getReader()

  await reader.read()
  await t.exception(reader.cancel('reason'), /transformer cancel failed/)
})
