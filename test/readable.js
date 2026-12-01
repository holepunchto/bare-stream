const { test } = require('brittle')
const AbortController = require('bare-abort-controller')
const EventEmitter = require('bare-events')
const { Readable, Writable, Duplex, PassThrough, finished } = require('..')
const { ReadableStream, isReadableStreamDisturbed } = require('bare-stream/web')
const { bytes, ascii, collect, tick, closed } = require('./fixtures')

test('read is called with the stream as this and a size', (t) => {
  t.plan(3)

  const stream = new Readable({
    read(size) {
      t.is(this, stream)
      t.is(typeof size, 'number')

      this.push('hello')
      this.push(null)
    }
  })

  stream.on('data', (data) => t.alike(data, Buffer.from('hello')))
})

test('read can push asynchronously', (t) => {
  t.plan(1)

  let i = 0

  const stream = new Readable({
    read() {
      if (i++ === 3) this.push(null)
      else setTimeout(() => this.push(i.toString()), 10)
    }
  })

  const read = []

  stream
    .on('data', (data) => read.push(data.toString()))
    .on('end', () => t.alike(read, ['1', '2', '3']))
})

test('push returns false once the buffer reaches the high water mark', (t) => {
  const stream = new Readable({ highWaterMark: 4 })

  t.ok(stream.push(new Uint8Array(2)))
  t.absent(stream.push(new Uint8Array(2)))
})

test('push returns false with a high water mark of 0', (t) => {
  const stream = new Readable({ highWaterMark: 0 })

  t.absent(stream.push(new Uint8Array(1)))
})

test('highWaterMark of 0 only reads on demand', async (t) => {
  let reads = 0

  const stream = new Readable({
    highWaterMark: 0,
    read() {
      reads++
      this.push(new Uint8Array(1))
    }
  })

  stream.read()

  await tick()

  t.is(reads, 1)
})

test('read returns buffered chunks in order, then null', async (t) => {
  const stream = new Readable()

  stream.push(new Uint8Array([1]))
  stream.push(new Uint8Array([2]))

  await new Promise((resolve) => stream.once('readable', resolve))

  t.alike(bytes(stream.read()), [1])
  t.alike(bytes(stream.read()), [2])
  t.is(stream.read(), null)
})

test('read returns null once ended', async (t) => {
  const stream = new Readable()

  stream.push(null)
  stream.resume()

  await new Promise((resolve) => stream.once('end', resolve))

  t.is(stream.read(), null)
})

test('readable is emitted when data is pushed to an empty buffer', async (t) => {
  const stream = new Readable()

  let emitted = 0
  stream.on('readable', () => emitted++)

  stream.push(new Uint8Array([1]))

  await tick()

  t.is(emitted, 1)

  stream.read()
  stream.push(new Uint8Array([2]))

  await tick()

  t.is(emitted, 2)
})

test('unshift adds data to the front of the buffer', async (t) => {
  const stream = new Readable()

  stream.push(new Uint8Array([2]))

  await new Promise((resolve) => stream.once('readable', resolve))

  stream.unshift(new Uint8Array([1]))

  t.alike(bytes(stream.read()), [1])
  t.alike(bytes(stream.read()), [2])
})

test('end is emitted only after all data is consumed', async (t) => {
  const stream = new Readable()

  stream.push(new Uint8Array([1]))
  stream.push(null)

  let ended = false
  stream.on('end', () => (ended = true))

  await tick()

  t.absent(ended)

  stream.resume()

  await closed(stream)

  t.ok(ended)
})

test('a data listener resumes the stream', async (t) => {
  const stream = Readable.from([1, 2, 3])
  const read = []

  stream.on('data', (data) => read.push(data))

  await closed(stream)

  t.alike(read, [1, 2, 3])
})

test('pause stops data events and resume restarts them', async (t) => {
  const stream = new Readable()
  const read = []

  stream.on('data', (data) => read.push(data))

  t.is(stream.pause(), stream)
  t.ok(Readable.isPaused(stream))

  stream.push(1)

  await tick()

  t.alike(read, [])

  t.is(stream.resume(), stream)
  t.absent(Readable.isPaused(stream))

  await tick()

  t.alike(read, [1])
})

test('isBackpressured is true once the buffer is full', (t) => {
  const stream = new Readable({ highWaterMark: 2 })

  t.absent(Readable.isBackpressured(stream))

  stream.push(new Uint8Array(2))

  t.ok(Readable.isBackpressured(stream))
})

test('from, array', async (t) => {
  t.alike(await collect(Readable.from([1, 2, 3])), [1, 2, 3])
})

test('from, async iterable', async (t) => {
  async function* generate() {
    yield 1
    yield 2
  }

  t.alike(await collect(Readable.from(generate())), [1, 2])
})

test('from, single value', async (t) => {
  t.alike(await collect(Readable.from('hello')), ['hello'])
})

test('async iterator yields all chunks', async (t) => {
  const stream = Readable.from([1, 2, 3])
  const read = []

  for await (const data of stream) read.push(data)

  t.alike(read, [1, 2, 3])
})

test('async iterator throws the stream error', async (t) => {
  const stream = new Readable({
    read() {
      this.destroy(new Error('boom'))
    }
  })

  await t.exception(async () => {
    for await (const data of stream) t.fail(data)
  }, /boom/)
})

test('breaking out of the async iterator destroys the stream', async (t) => {
  const stream = Readable.from([1, 2, 3])

  for await (const data of stream) {
    t.is(data, 1)
    break
  }

  await closed(stream)

  t.ok(stream.destroyed)
})

test('async iteration to the end destroys a duplex with its writable side open', async (t) => {
  const stream = new Duplex({
    read() {
      this.push('a')
      this.push(null)
    }
  })

  for await (const data of stream) t.is(data.toString(), 'a')

  await closed(stream)
})

test('async iteration to the end leaves a writable side that is finishing to finish', async (t) => {
  t.plan(2)

  let finishing = null

  const stream = new Duplex({
    read() {},
    final(cb) {
      finishing = cb
    }
  })

  stream.end()
  stream.push('a')
  stream.push(null)

  for await (const data of stream) t.is(data.toString(), 'a')

  finished(stream, (err) => t.is(err, null))

  finishing(null)
})

test('an iterator that does not destroy on return leaves the rest to read', async (t) => {
  const stream = Readable.from(['a', 'b', 'c'])

  for await (const data of stream.iterator({ destroyOnReturn: false })) {
    t.is(data, 'a')
    break
  }

  t.absent(stream.destroyed)
  t.alike(await collect(stream), ['b', 'c'])
})

test('an iterator that does not destroy on return fails with the error of a destroyed stream', async (t) => {
  const stream = new Readable({ read() {} })

  stream.destroy(new Error('boom'))

  await t.exception(async () => {
    for await (const data of stream.iterator({ destroyOnReturn: false })) t.fail(data)
  }, /boom/)

  await closed(stream)
})

test('async iteration to the end lets a duplex that is not half open finish', async (t) => {
  t.plan(2)

  const stream = new Duplex({
    allowHalfOpen: false,
    read() {
      this.push('a')
      this.push(null)
    },
    final(cb) {
      t.pass('final')
      cb(null)
    }
  })

  for await (const data of stream) t.is(data.toString(), 'a')
})

test('async iteration of a duplex with its readable side turned off destroys it', async (t) => {
  const stream = new Duplex({ readable: false, allowHalfOpen: false, write(data, encoding, cb) {} })

  for await (const data of stream) t.fail(data)

  await closed(stream)

  t.pass()
})

test('readableAborted is true only when destroyed before the end was read', async (t) => {
  const aborted = new Readable({ read() {} })

  aborted.destroy()

  t.ok(aborted.readableAborted)

  const ended = Readable.from(['a'])

  await collect(ended)

  ended.destroy()

  t.absent(ended.readableAborted)
})

test('pipe to a destination that cannot be destroyed calls back with the error of the source', (t) => {
  t.plan(1)

  const source = new Readable({ read() {} })

  const destination = new EventEmitter()
  destination.write = () => true
  destination.end = () => {}

  source.pipe(destination, (err) => t.is(err.message, 'boom'))
  source.destroy(new Error('boom'))
})

test('pipe to a destination that never closes calls back once it finishes', (t) => {
  t.plan(1)

  const destination = new EventEmitter()
  destination.write = () => true
  destination.end = () => destination.emit('finish')

  Readable.from(['a']).pipe(destination, (err) => t.is(err, null))
})

test('fromWeb reads a web readable stream', (t) => {
  t.plan(2)

  const web = new ReadableStream({
    start(controller) {
      controller.enqueue(1)
      controller.enqueue(2)
      controller.enqueue(3)

      controller.close()
    }
  })

  const stream = Readable.fromWeb(web)

  const read = []

  stream
    .on('data', (data) => read.push(data))
    .on('end', () => t.alike(read, [1, 2, 3]))
    .on('close', () => t.pass('closed'))
    .on('error', () => t.fail())
})

test('fromWeb reads strings as bytes unless in object mode', async (t) => {
  const web = () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue('foo')
        controller.close()
      }
    })

  const [chunk] = await collect(Readable.fromWeb(web()))

  t.alike(bytes(chunk), bytes(Buffer.from('foo')))
  t.alike(await collect(Readable.fromWeb(web(), { objectMode: true })), ['foo'])
})

test('fromWeb passes on the error of a web readable stream', (t) => {
  t.plan(1)

  const web = new ReadableStream({
    start(controller) {
      controller.error(new Error('boom!'))
    }
  })

  const stream = Readable.fromWeb(web)

  stream.on('error', (err) => t.is(err.message, 'boom!'))
})

test('fromWeb fails with an error when the web readable stream errors without a reason', (t) => {
  t.plan(1)

  const web = new ReadableStream({
    pull() {
      return Promise.reject()
    }
  })

  const stream = Readable.fromWeb(web)

  stream.on('error', (err) => t.is(err.code, 'OPERATION_ABORTED')).resume()
})

test('fromWeb cancels the web readable stream when destroyed', (t) => {
  t.plan(1)

  const err = new Error('boom')

  const web = new ReadableStream({
    cancel(reason) {
      t.is(reason, err)
    }
  })

  Readable.fromWeb(web)
    .on('error', () => {})
    .destroy(err)
})

test('fromWeb with an aborted signal destroys the readable', (t) => {
  t.plan(1)

  const abortController = new AbortController()

  const web = new ReadableStream({
    start(controller) {
      abortController.abort()
    }
  })

  const stream = Readable.fromWeb(web, { signal: abortController.signal })

  stream.on('error', (err) => t.is(err.code, 'OPERATION_ABORTED'))
})

test('toWeb reads a readable', async (t) => {
  t.plan(5)

  let i = 0

  const readable = new Readable({
    read(size) {
      if (i++ === 3) this.push(null)
      else setTimeout(() => this.push(i))
    }
  })

  const reader = Readable.toWeb(readable).getReader()

  t.alike(await reader.read(), { value: 1, done: false })
  t.alike(await reader.read(), { value: 2, done: false })
  t.alike(await reader.read(), { value: 3, done: false })
  t.alike(await reader.read(), { value: undefined, done: true })

  await t.execution(reader.closed, 'reader closed')
})

test('toWeb passes on the error of a readable', async (t) => {
  t.plan(1)

  const readable = new Readable({
    read(size) {
      this.destroy(new Error('boom!'))
    }
  })

  const stream = Readable.toWeb(readable)

  t.exception(async () => {
    for await (const value of stream) {
      t.fail(value)
    }
  }, 'boom!')
})

test('toWeb reads ahead as far as the strategy allows', async (t) => {
  let yielded = 0

  async function* values() {
    while (true) yield ++yielded
  }

  const reader = Readable.toWeb(values(), {
    strategy: { highWaterMark: 6, size: (value) => value }
  }).getReader()

  t.alike(await reader.read(), { value: 1, done: false })

  await tick()

  t.is(yielded, 4)
})

test('toWeb with a strategy reads ahead of a readable and cancels it', async (t) => {
  let pushed = 0

  const readable = new Readable({
    highWaterMark: 0,
    read() {
      this.push(++pushed)
    }
  })

  const reader = Readable.toWeb(readable, {
    strategy: { highWaterMark: 6, size: (value) => value }
  }).getReader()

  t.alike(await reader.read(), { value: 1, done: false })

  await tick()

  t.is(pushed, 4)

  await reader.cancel()
  await closed(readable)

  t.ok(readable.destroyed)
})

test('toWeb reports the error of a readable that fails before anyone reads', async (t) => {
  const readable = new Readable()
  const stream = Readable.toWeb(readable)

  readable.destroy(new Error('boom'))

  await closed(readable)

  await t.exception(stream.getReader().read(), /boom/)
})

test('a wrapped stream that was already read from is disturbed', async (t) => {
  const stream = Readable.from([1, 2])

  stream.read()

  await new Promise((resolve) => setTimeout(resolve, 10))

  t.ok(isReadableStreamDisturbed(Readable.toWeb(stream)))
})

test('from reads a sync iterable one value at a time', async (t) => {
  t.alike(await collect(Readable.from(new Set([1, 2]))), [1, 2])
  t.alike(await collect(Readable.from('ab')), ['ab'])
})

test('push after the end errors the stream', (t) => {
  t.plan(2)

  const stream = new Readable({ objectMode: true })

  stream.on('error', (err) => t.is(err.code, 'PUSH_AFTER_END'))

  stream.push(1)
  stream.push(null)

  t.is(stream.push(2), false)
})

test('toWeb cancel destroys the readable with the reason, while the web stream reads as closed', async (t) => {
  const err = new Error('reason')

  const readable = new Readable({ read() {} })

  readable.on('error', () => {})

  const reader = Readable.toWeb(readable).getReader()

  const pending = reader.read()

  await reader.cancel(err)

  t.is(readable.errored, err)
  t.alike(await pending, { value: undefined, done: true })
  await t.execution(reader.closed)
})

test('async iteration answers next calls that were not awaited in order', async (t) => {
  const iterator = Readable.from([1, 2])[Symbol.asyncIterator]()

  const a = iterator.next()
  const b = iterator.next()
  const c = iterator.next()

  t.alike(await Promise.all([a, b, c]), [
    { value: 1, done: false },
    { value: 2, done: false },
    { value: undefined, done: true }
  ])
})

test('async iteration rejects with the error of a stream destroyed before', async (t) => {
  const stream = new Readable()

  stream.on('error', () => {})
  stream.destroy(new Error('boom'))

  await closed(stream)

  await t.exception(collect(stream), /boom/)
})

test('from with no data creates an empty stream', async (t) => {
  t.alike(await collect(Readable.from(undefined)), [])
})

test('from errors on a null value instead of ending', async (t) => {
  await t.exception(collect(Readable.from([1, null, 2])), /INVALID_ARGUMENT/)
})

test('an empty chunk pushed later lets the stream read again', async (t) => {
  const chunks = [Buffer.alloc(0), Buffer.from('a'), null]

  const stream = new Readable({
    read() {
      setTimeout(() => this.push(chunks.shift()), 1)
    }
  })

  const read = await collect(stream)

  t.alike(
    read.map((chunk) => chunk.toString()),
    ['a']
  )
})

test('a throwing predestroy still closes the stream with its error', async (t) => {
  const stream = new Readable({
    predestroy() {
      throw new Error('boom')
    }
  })

  stream.on('error', () => {})
  stream.destroy()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('from closes when the iterator return throws', async (t) => {
  const iterable = {
    [Symbol.iterator]() {
      return {
        next: () => ({ value: 1, done: false }),
        return() {
          throw new Error('boom')
        }
      }
    }
  }

  const stream = Readable.from(iterable)

  stream.on('error', () => {})
  stream.read()

  await new Promise((resolve) => setTimeout(resolve, 5))

  stream.destroy()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('a data listener does not resume a stream paused on purpose', async (t) => {
  const read = []

  const stream = new Readable({ read() {} })

  stream.pause()
  stream.on('data', (data) => read.push(data))
  stream.push('a')

  await new Promise((resolve) => setTimeout(resolve, 5))

  t.alike(read, [])
  t.is(stream.readableFlowing, false)
})

test('setting readableFlowing to null lets a later data listener start a paused stream', async (t) => {
  const stream = new Readable({ read() {} })

  stream.pause()
  stream.readableFlowing = null

  const read = new Promise((resolve) => stream.once('data', resolve))

  stream.push('a')

  t.alike(bytes(await read), ascii('a'))
  t.is(stream.readableFlowing, true)
})

test('setting readableFlowing to true or false resumes or pauses the stream', async (t) => {
  const read = []

  const stream = new Readable({ read() {} })

  stream.on('data', (data) => read.push(data))
  stream.readableFlowing = false
  stream.push('a')

  await tick()

  t.alike(read, [])
  t.is(stream.readableFlowing, false)

  stream.readableFlowing = true

  await tick()

  t.alike(read.map(bytes), [ascii('a')])
})

test('fromWeb errors on a null chunk instead of ending', async (t) => {
  const web = {
    getReader() {
      const chunks = [1, null, 2]

      return {
        closed: new Promise(() => {}),
        read: () =>
          Promise.resolve(
            chunks.length
              ? { value: chunks.shift(), done: false }
              : { value: undefined, done: true }
          ),
        cancel: () => Promise.resolve()
      }
    }
  }

  await t.exception(collect(Readable.fromWeb(web, { objectMode: true })), /INVALID_ARGUMENT/)
})

test('from does not return an iterator that threw', async (t) => {
  const calls = []

  const iterable = {
    [Symbol.iterator]() {
      return {
        next() {
          throw new Error('next')
        },
        return() {
          calls.push('return')
          throw new Error('return')
        }
      }
    }
  }

  await t.exception(collect(Readable.from(iterable)), /next/)

  t.alike(calls, [])
})

test('from errors on an iterator result that is not an object', async (t) => {
  const iterable = {
    [Symbol.iterator]() {
      return { next: () => 1 }
    }
  }

  await t.exception.all(collect(Readable.from(iterable)), TypeError)
})

test('from destroys the stream and returns the iterator when pushing an async value throws', async (t) => {
  let returned = false

  async function* values() {
    try {
      yield 1
      yield 2
    } finally {
      returned = true
    }
  }

  const stream = Readable.from(values(), {
    map() {
      throw new Error('boom')
    }
  })

  await t.exception(collect(stream), /boom/)

  t.ok(returned)
})

test('from closes cleanly when the iterator returns without a promise', async (t) => {
  const iterator = {
    [Symbol.asyncIterator]() {
      return this
    },
    next: () => Promise.resolve({ value: 1, done: false }),
    return: () => ({ done: true })
  }

  const stream = Readable.from(iterator)

  stream.on('error', (err) => t.fail(err))

  stream.destroy()

  await closed(stream)

  t.pass()
})

test('read(0) leaves the buffered data in place', (t) => {
  const stream = new Readable({ objectMode: true })

  stream.push('a')

  t.is(stream.read(0), null)
  t.is(stream.read(), 'a')
})

test('async iterator is done after return', async (t) => {
  const iterator = Readable.from([1, 2, 3])[Symbol.asyncIterator]()

  await iterator.next()
  await iterator.return()

  t.alike(await iterator.next(), { value: undefined, done: true })
})

test('a stream keeps flowing after removeAllListeners', async (t) => {
  const stream = Readable.from([1, 2])

  stream.removeAllListeners()

  t.alike(await collect(stream), [1, 2])
})

test('from awaits promise values of a sync iterable', async (t) => {
  t.alike(await collect(Readable.from([Promise.resolve(1), 2])), [1, 2])
})

test('from destroys the stream when a promise value rejects', async (t) => {
  const stream = Readable.from([Promise.reject(new Error('boom'))])

  await t.exception(collect(stream), /boom/)
})

test('toWeb readers stop listening to the readable once released', (t) => {
  const readable = new Readable()
  const web = Readable.toWeb(readable)

  web.getReader().releaseLock()

  const listeners = readable.listenerCount('close')

  for (let i = 0; i < 10; i++) web.getReader().releaseLock()

  t.is(readable.listenerCount('close'), listeners)
})

test('toWeb with a strategy cancel destroys the readable with the reason', async (t) => {
  const err = new Error('reason')

  const readable = new Readable({ read() {} })

  readable.on('error', () => {})

  await Readable.toWeb(readable, { strategy: { highWaterMark: 1 } }).cancel(err)
  await closed(readable)

  t.is(readable.errored, err)
})

test('readable is emitted again for data pushed after a partial read', async (t) => {
  const stream = new Readable({ objectMode: true })

  const read = []

  stream.on('readable', () => read.push(stream.read()))

  stream.push('a')
  stream.push('b')

  await tick()

  stream.push('c')

  await tick()

  t.alike(read, ['a', 'b'])
})

test('readable is emitted for the end once buffered data was read', async (t) => {
  const stream = new Readable({ objectMode: true })

  const events = []

  stream.on('readable', () => {
    events.push('readable')
    let data
    while ((data = stream.read()) !== null) events.push(data)
  })

  stream.on('end', () => events.push('end'))

  stream.push('a')

  await tick()

  stream.push(null)

  await closed(stream)

  t.alike(events, ['readable', 'a', 'readable', 'end'])
})

test('a readable listener takes precedence over a data listener', async (t) => {
  const stream = new Readable({ objectMode: true })

  const data = []

  stream.on('readable', () => {})
  stream.on('data', (chunk) => data.push(chunk))
  stream.resume()

  stream.push('a')

  await tick()

  t.absent(stream.readableFlowing)
  t.alike(data, [])
})

test('removing the readable listener lets data listeners flow', async (t) => {
  const stream = new Readable({ objectMode: true })

  const data = []
  const onreadable = () => {}

  stream.on('readable', onreadable)
  stream.on('data', (chunk) => data.push(chunk))
  stream.push('a')

  await tick()

  stream.off('readable', onreadable)

  await tick()

  t.alike(data, ['a'])
})

test('push after destroy does not buffer data', (t) => {
  const stream = new Readable()

  stream.destroy()

  t.is(stream.push('a'), false)
  t.is(stream.readableLength, 0)
})

test('object mode counts each push as one', (t) => {
  const stream = new Readable({ objectMode: true, highWaterMark: 3 })

  t.alike([stream.push({}), stream.push({}), stream.push({})], [true, true, false])
  t.is(stream.readableLength, 3)
})

test('readable is emitted for an end pushed from a readable listener', async (t) => {
  const stream = new Readable({ objectMode: true })

  const events = []

  stream.on('readable', () => {
    events.push('readable')
    let data
    while ((data = stream.read()) !== null) events.push(data)
    if (events.length === 2) stream.push(null)
  })

  stream.on('end', () => events.push('end'))

  stream.push('a')

  await closed(stream)

  t.alike(events, ['readable', 'a', 'readable', 'end'])
})

test('toWeb rejects an invalid strategy', (t) => {
  const readable = new Readable({ read() {} })

  t.exception.all(() => Readable.toWeb(readable, { strategy: { highWaterMark: -1 } }), RangeError)
  t.exception.all(() => Readable.toWeb(readable, { strategy: { size: 1 } }), TypeError)
})

test('unshift after the end was pushed reports backpressure', (t) => {
  const stream = new Readable()

  stream.push(null)

  t.is(stream.unshift(new Uint8Array(1)), false)
})

test('readable is emitted at the end although data from before is still buffered', async (t) => {
  const events = []

  const stream = new Readable()

  stream.on('readable', () => {
    events.push('readable')
    events.push('read ' + stream.read())
  })
  stream.on('end', () => events.push('end'))

  stream.push('a')
  stream.push('b')

  await tick()

  stream.push(null)

  await closed(stream)

  t.alike(events, ['readable', 'read a', 'readable', 'read b', 'end'])
})

test('a second readable listener does not emit readable again', async (t) => {
  const events = []

  const stream = new Readable()

  stream.on('readable', () => events.push('first'))
  stream.push('a')

  await tick()

  stream.on('readable', () => events.push('second'))

  await tick()

  t.alike(events, ['first'])

  stream.destroy()
})

test('a readable listener starts reading a stream with a high water mark of 0', async (t) => {
  let i = 0

  const stream = new Readable({
    highWaterMark: 0,
    read() {
      this.push(i < 2 ? bytes(String(i++)) : null)
    }
  })

  const read = []

  stream.on('readable', () => {
    let data
    while ((data = stream.read()) !== null) read.push(data)
  })

  await closed(stream)

  t.alike(read, [bytes('0'), bytes('1')])
})

test('a source that pushes its last chunk and the end together is not read in between', async (t) => {
  let reads = 0

  const stream = new Readable({
    read() {
      reads++
      setTimeout(() => {
        this.push('a')
        this.push(null)
      }, 1)
    }
  })

  stream.resume()

  await closed(stream)

  t.is(reads, 1)
})

test('readable is emitted for each chunk pushed while a readable event is pending', async (t) => {
  const stream = new Readable({ objectMode: true, read() {} })

  const read = []

  stream.on('readable', () => read.push(stream.read()))

  stream.push('a')
  queueMicrotask(() => stream.push('b'))

  await tick()

  stream.push('c')

  await tick()

  t.alike(read, ['a', 'b', 'c'])
})

test('end waits for a read when nothing is buffered', async (t) => {
  const stream = new Readable({ read() {} })

  let ended = false

  stream.on('end', () => (ended = true))
  stream.push(null)

  await tick()

  t.absent(ended)

  stream.read()

  await closed(stream)

  t.ok(ended)
})

test('end waits while the stream is paused', async (t) => {
  const stream = new Readable({ read() {} })

  let ended = false

  stream.on('data', () => {})
  stream.on('end', () => (ended = true))
  stream.pause()
  stream.push(null)

  await tick()

  t.absent(ended)

  stream.resume()

  await closed(stream)

  t.ok(ended)
})

test('end follows a last chunk taken while flowing, even if the stream then pauses', async (t) => {
  const stream = new Readable({ read() {} })

  stream.push('a')
  stream.push(null)
  stream.on('data', () => stream.pause())

  await closed(stream)

  t.ok(stream.readableEnded)
})

test('read(0) at the end ends the stream', async (t) => {
  const stream = new Readable({ read() {} })

  stream.push(null)
  stream.read(0)

  await closed(stream)

  t.ok(stream.readableEnded)
})

test('read(0) reads from a stream with a high water mark of 0', async (t) => {
  let reads = 0

  const stream = new Readable({
    highWaterMark: 0,
    read() {
      reads++
    }
  })

  stream.read(0)

  await tick()

  t.is(reads, 1)
})

test('a readable listener added after the end gets no readable event', async (t) => {
  // The writable side keeps the duplex open after the end.
  const stream = new Duplex({ read() {} })

  stream.push(null)
  stream.resume()

  await new Promise((resolve) => stream.once('end', resolve))

  stream.on('readable', () => t.fail('should not emit readable'))

  await tick()

  t.pass()
})

test('unshift after the end destroys the stream', async (t) => {
  const stream = new Readable({ read() {} })

  stream.on('error', () => {})
  stream.on('end', () => t.is(stream.unshift('a'), false))
  stream.push(null)
  stream.resume()

  await closed(stream)

  t.is(stream.errored.code, 'UNSHIFT_AFTER_END')
})

test('a clean destroy of a fromWeb readable does not error when the cancel fails', async (t) => {
  const stream = Readable.fromWeb(
    new ReadableStream({
      cancel() {
        throw new Error('cancel failed')
      }
    })
  )

  stream.on('error', () => t.fail('should not error'))
  stream.destroy()

  await closed(stream)

  t.is(stream.errored, null)
})

test('destroying from a data listener after a push from outside read closes the stream', async (t) => {
  const stream = new Readable({
    read() {
      setTimeout(() => this.push('a'), 1)
    }
  })

  stream.once('data', () => stream.destroy())

  await closed(stream)
})

test('reading from a data listener of a passthrough still ends it', async (t) => {
  const stream = new PassThrough()
  const read = []

  stream.on('data', (data) => {
    read.push(data.toString())
    stream.read()
  })

  stream.write('a')
  stream.end('b')

  await new Promise((resolve) => stream.once('end', resolve))

  t.alike(read, ['a', 'b'])
})

test('read ends a stream whose read pushes the end right away', async (t) => {
  for (const values of [[], ['a']]) {
    const stream = new Readable({
      objectMode: true,
      read() {
        for (const value of values) this.push(value)
        this.push(null)
      }
    })

    let ended = false

    stream.on('end', () => (ended = true))

    t.is(stream.read(), values.length ? 'a' : null)

    await closed(stream)

    t.ok(ended)
  }
})

test('a read right after resume keeps the rest of the buffer for data listeners', async (t) => {
  const stream = new Readable({ objectMode: true, read() {} })

  stream.push('a')
  stream.push('b')
  stream.push('c')

  stream.resume()

  const read = [stream.read()]

  stream.on('data', (data) => read.push(data))

  await tick()

  t.alike(read, ['a', 'b', 'c'])
})

test('from delivers the values read before an iterator error', async (t) => {
  function* values() {
    for (let i = 0; i < 20; i++) yield i
    throw new Error('boom')
  }

  const read = []

  try {
    for await (const value of Readable.from(values())) read.push(value)
    t.fail('should throw')
  } catch (err) {
    t.is(err.message, 'boom')
  }

  t.is(read.length, 20)
})

test('data unshifted after the last read is read before the end', async (t) => {
  const stream = new Readable({ read() {} })

  stream.push('ab')
  stream.push(null)

  await tick()

  stream.unshift(stream.read().subarray(1))

  await tick()

  const ended = new Promise((resolve) => stream.once('end', resolve))

  t.alike(stream.read(), Buffer.from('b'))

  await ended
})

test('a chunk pushed after the last data listener is removed reaches the next one', async (t) => {
  const stream = new Readable({ read() {} })
  const first = () => {}

  stream.on('data', first)

  await tick()

  stream.off('data', first)
  stream.push('x')

  const read = []

  stream.on('data', (data) => read.push(data))
  stream.push(null)

  await new Promise((resolve) => stream.once('end', resolve))

  t.alike(read, [Buffer.from('x')])
})

test('pipe to a destination that already closed fails and leaves the source open', async (t) => {
  for (const close of [(stream) => stream.destroy(), (stream) => stream.end()]) {
    const destination = new Writable()

    close(destination)
    await closed(destination)

    const source = new Readable({ read() {} })

    const err = await new Promise((resolve) => source.pipe(destination, resolve))

    t.is(err.code, 'PREMATURE_CLOSE')
    t.absent(source.destroyed)
  }
})
