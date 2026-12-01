const { test } = require('brittle')
const AbortController = require('bare-abort-controller')
const { Writable } = require('..')
const { WritableStream } = require('bare-stream/web')
const { bytes, record, tick, closed } = require('./fixtures')

test('write is called with the stream as this', (t) => {
  t.plan(3)

  const stream = new Writable({
    write(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      cb(null)
    }
  })

  stream.write('hello')
})

test('writev is called with the stream as this and a batch of chunks', (t) => {
  t.plan(2)

  const stream = new Writable({
    writev(chunks, cb) {
      t.is(this, stream)
      t.alike(chunks, [{ chunk: Buffer.from('hello'), encoding: 'buffer' }])

      cb(null)
    }
  })

  stream.write('hello')
})

test('write returns false at the high water mark, then drain is emitted', async (t) => {
  const stream = new Writable({
    highWaterMark: 4,
    write(data, encoding, cb) {
      setTimeout(() => cb(null), 1)
    }
  })

  t.ok(stream.write(new Uint8Array(2)))
  t.absent(stream.write(new Uint8Array(2)))
  t.ok(Writable.isBackpressured(stream))

  await new Promise((resolve) => stream.once('drain', resolve))

  t.absent(Writable.isBackpressured(stream))
})

test('writes are delivered in order, one at a time', async (t) => {
  const written = []
  let pending = 0

  const stream = new Writable({
    write(data, encoding, cb) {
      t.is(++pending, 1)
      written.push(bytes(data))
      setTimeout(() => {
        pending--
        cb(null)
      }, 1)
    }
  })

  stream.write(new Uint8Array([1]))
  stream.write(new Uint8Array([2]))
  stream.end(new Uint8Array([3]))

  await closed(stream)

  t.alike(written, [[1], [2], [3]])
})

test('writev receives everything queued while a write is pending', async (t) => {
  const batches = []
  let release = null

  const stream = new Writable({
    writev(batch, cb) {
      batches.push(batch.map(({ chunk }) => bytes(chunk)))
      if (batches.length === 1) release = cb
      else cb(null)
    }
  })

  stream.write(new Uint8Array([1]))

  await tick()

  stream.write(new Uint8Array([2]))
  stream.write(new Uint8Array([3]))

  release(null)
  stream.end()

  await closed(stream)

  t.alike(batches, [[[1]], [[2], [3]]])
})

test('end without data calls final but not write', (t) => {
  t.plan(2)

  const stream = new Writable({
    write(data, encoding, cb) {
      t.fail()
    },

    final(cb) {
      t.pass()

      cb(null)
    }
  })

  stream.end(() => t.pass())
})

test('end with data writes it before calling final', (t) => {
  t.plan(4)

  const stream = new Writable({
    write(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      cb(null)
    },

    final(cb) {
      t.pass()

      cb(null)
    }
  })

  stream.end('hello')
})

test('final is called after all writes and before finish', async (t) => {
  const calls = []

  const stream = new Writable({
    write(data, encoding, cb) {
      calls.push('write')
      setTimeout(() => cb(null), 1)
    },
    final(cb) {
      calls.push('final')
      cb(null)
    }
  })

  stream.on('finish', () => calls.push('finish'))

  stream.write('a')
  stream.end('b')

  await closed(stream)

  t.alike(calls, ['write', 'write', 'final', 'finish'])
})

test('write callback is called once the write is done', async (t) => {
  let done = false

  const stream = new Writable({
    write(data, encoding, cb) {
      setTimeout(() => {
        done = true
        cb(null)
      }, 1)
    }
  })

  await new Promise((resolve) => stream.write('a', resolve))

  t.ok(done)
})

test('end callback is called on finish', async (t) => {
  const stream = new Writable()

  let finished = false
  stream.on('finish', () => (finished = true))

  await new Promise((resolve) => stream.end('a', resolve))

  t.ok(finished)
})

test('end returns the stream', (t) => {
  const stream = new Writable()

  t.is(stream.end(), stream)
})

test('write error destroys the stream without finishing', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  const events = record(stream, ['finish', 'error', 'close'])

  stream.on('error', (err) => t.is(err.message, 'boom'))
  stream.end('a')

  await closed(stream)

  t.alike(events, ['error', 'close'])
})

test('final error destroys the stream without finishing', async (t) => {
  const stream = new Writable({
    final(cb) {
      cb(new Error('boom'))
    }
  })

  const events = record(stream, ['finish', 'error', 'close'])

  stream.on('error', (err) => t.is(err.message, 'boom'))
  stream.end()

  await closed(stream)

  t.alike(events, ['error', 'close'])
})

test('drained resolves true once queued writes are done', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      setTimeout(() => cb(null), 1)
    }
  })

  stream.write('a')
  stream.write('b')

  t.is(await Writable.drained(stream), true)
})

test('drained resolves false if the stream is destroyed', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      setTimeout(() => cb(null), 10)
    }
  })

  stream.write('a')

  const drained = Writable.drained(stream)

  stream.destroy()

  t.is(await drained, false)
})

test('drained waits on a streamx writable through its own drained', async (t) => {
  const streamx = require('streamx')

  const written = []

  const stream = new streamx.Writable({
    write(data, cb) {
      setTimeout(() => {
        written.push(data)
        cb(null)
      }, 1)
    }
  })

  stream.write('a')

  t.is(await Writable.drained(stream), true)
  t.alike(written, ['a'])
})

test('a queued write is called back with an error if the stream is destroyed', async (t) => {
  let release = null

  const stream = new Writable({
    write(data, encoding, cb) {
      release = cb
    }
  })

  stream.write('a')

  const second = new Promise((resolve) => stream.write('b', resolve))

  stream.destroy()
  release(null)

  t.ok(await second)
})

test('a failed write is called back with its error', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  stream.on('error', () => {})

  const err = await new Promise((resolve) => stream.write('a', resolve))

  t.is(err.message, 'boom')
})

test('writing after end fails the write and destroys the stream', async (t) => {
  const stream = new Writable()

  const errored = new Promise((resolve) => stream.on('error', resolve))

  stream.end()

  const err = await new Promise((resolve) => stream.write('a', resolve))

  t.is(err.code, 'WRITE_AFTER_END')
  t.is(await errored, err)
})

test('writing after the stream finished calls back with an error', async (t) => {
  const stream = new Writable()

  await new Promise((resolve) => stream.end(resolve))

  const err = await new Promise((resolve) => stream.write('a', resolve))

  t.is(err.code, 'WRITE_AFTER_END')
})

test('end callback is called with an error if the stream is destroyed first', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      setTimeout(() => cb(null), 10)
    }
  })

  const ended = new Promise((resolve) => stream.end('a', resolve))

  stream.destroy()

  t.ok(await ended)
})

test('fromWeb writes to a web writable stream', (t) => {
  t.plan(1)

  const web = new WritableStream({
    write(chunk, controller) {
      t.alike(bytes(chunk), bytes(Buffer.from('foo')))
    }
  })

  const stream = Writable.fromWeb(web)

  stream.write('foo')
})

test('fromWeb passes on the error of a web writable stream', (t) => {
  t.plan(1)

  const web = new WritableStream({
    start(controller) {
      controller.error(new Error('boom!'))
    }
  })

  const stream = Writable.fromWeb(web)

  stream.on('error', (err) => t.is(err.message, 'boom!'))
})

test('fromWeb fails with an error when the web writable stream rejects a write without a reason', (t) => {
  t.plan(2)

  const web = new WritableStream({
    write() {
      return Promise.reject()
    }
  })

  const stream = Writable.fromWeb(web)

  stream.on('error', (err) => t.is(err.code, 'OPERATION_ABORTED'))
  stream.write('a', (err) => t.is(err.code, 'OPERATION_ABORTED'))
})

test('fromWeb aborts the web writable stream when destroyed', (t) => {
  t.plan(1)

  const err = new Error('boom')

  const web = new WritableStream({
    abort(reason) {
      t.is(reason, err)
    }
  })

  Writable.fromWeb(web)
    .on('error', () => {})
    .destroy(err)
})

test('fromWeb does not abort the web writable stream once its close succeeds', async (t) => {
  const calls = []

  const web = new WritableStream({
    async close() {
      stream.destroy()
      await tick()
    },
    abort(reason) {
      calls.push(reason)
    }
  })

  const stream = Writable.fromWeb(web)

  await tick()

  stream.end()

  await closed(stream)

  t.alike(calls, [])
})

test('fromWeb with an aborted signal destroys the writable', (t) => {
  t.plan(1)

  const abortController = new AbortController()

  const web = new WritableStream({
    start(controller) {
      abortController.abort()
    }
  })

  const stream = Writable.fromWeb(web, { signal: abortController.signal })

  stream.on('error', (err) => t.is(err.code, 'OPERATION_ABORTED'))
})

test('toWeb writes to a writable', async (t) => {
  t.plan(1)

  const writable = new Writable({
    write(data, encoding, cb) {
      t.alike(data, Buffer.from('foo'))

      cb(null)
    }
  })

  const writer = Writable.toWeb(writable).getWriter()

  await writer.write('foo')
})

test('toWeb reports a write that the writable fails', async (t) => {
  t.plan(2)

  const writable = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom!'))
    }
  })

  const writer = Writable.toWeb(writable).getWriter()

  writer.write('foo')

  await t.exception(writer.closed, /boom!/)
  await t.exception(writer.write('bar'), /boom!/)
})

test('toWeb settles a write once the writable takes the chunk', async (t) => {
  const writable = new Writable({
    write(data, encoding, cb) {}
  })

  const writer = Writable.toWeb(writable).getWriter()

  await writer.write('foo')

  t.pass('write settled before the writable called back')
})

test('end writes the buffered chunks of a corked stream', (t) => {
  t.plan(2)

  const written = []

  const stream = new Writable({
    write(chunk, encoding, cb) {
      written.push(chunk.toString())
      cb(null)
    }
  })

  stream.cork()
  stream.write('a')
  stream.end(() => {
    t.alike(written, ['a'])
    t.pass('finished')
  })
})

test('a zero size chunk queued behind another chunk is written', (t) => {
  t.plan(2)

  const written = []

  const stream = new Writable({
    write(chunk, encoding, cb) {
      written.push(chunk.toString())
      cb(null)
    }
  })

  stream.write('a')
  stream.write('', (err) => t.is(err, null))
  stream.end(() => t.alike(written, ['a', '']))
})

test('a writable accepts the encoding option', (t) => {
  t.plan(1)

  const stream = new Writable({
    encoding: 'utf8',
    write(chunk, encoding, cb) {
      t.alike(bytes(chunk), bytes(Buffer.from('foo')))
      cb(null)
    }
  })

  stream.write('foo')
})

test('writableEnded stays true when final fails', async (t) => {
  const stream = new Writable({
    final(cb) {
      cb(new Error('boom'))
    }
  })

  stream.on('error', () => {})
  stream.end()

  await closed(stream)

  t.is(stream.writableEnded, true)
  t.is(stream.writableFinished, false)
})

test('end with a callback while finishing waits for the finish', (t) => {
  t.plan(1)

  const stream = new Writable({
    final(cb) {
      setTimeout(cb, 1)
    }
  })

  stream.write('x')
  stream.end()
  stream.end((err) => t.is(err, null))
})

test('writableLength counts a chunk while it is written', (t) => {
  t.plan(2)

  const stream = new Writable({
    write(chunk, encoding, cb) {
      t.is(stream.writableLength, 3)
      setTimeout(() => {
        cb(null)
        t.is(stream.writableLength, 0)
      }, 1)
    }
  })

  stream.write('abc')
})

test('cork nests like in Node.js', async (t) => {
  const written = []

  const stream = new Writable({
    write(chunk, encoding, cb) {
      written.push(chunk.toString())
      cb(null)
    }
  })

  stream.cork()
  stream.cork()
  stream.write('a')
  stream.uncork()

  await tick()

  t.is(stream.writableCorked, 1)
  t.alike(written, [])

  stream.uncork()

  await tick()

  t.is(stream.writableCorked, 0)
  t.alike(written, ['a'])
})

test('fromWeb destroy finishes while a write waits on the web stream', async (t) => {
  const { TransformStream } = require('bare-stream/web')

  const web = new TransformStream()
  const stream = Writable.fromWeb(web.writable, { objectMode: true })

  stream.on('error', () => {})

  stream.write(1)
  stream.write(2)
  stream.write(3)

  await new Promise((resolve) => setTimeout(resolve, 5))

  stream.destroy()

  await closed(stream)
})

test('write throws on null, even in object mode', (t) => {
  const stream = new Writable({ objectMode: true })

  t.exception(() => stream.write(null), /INVALID_ARGUMENT/)
})

test('a write is called back before the stream finishes', async (t) => {
  const stream = new Writable()

  const events = record(stream, ['finish', 'close'])

  stream.write('a', () => events.push('write'))
  stream.end()

  await closed(stream)

  t.alike(events, ['write', 'finish', 'close'])
})

test('a failed write is called back before the error is emitted', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  const events = record(stream, ['error', 'close'])

  stream.write('a', () => events.push('write'))

  await closed(stream)

  t.alike(events, ['write', 'error', 'close'])
})

test('end calls back without an error once the stream finishes', async (t) => {
  const stream = new Writable()

  const events = record(stream, ['finish'])

  stream.write('a')

  const err = await new Promise((resolve) => stream.end(resolve))

  t.absent(err)

  await closed(stream)

  t.alike(events, ['finish'])
})

test('end and every write call back with the error when a write fails', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  const errors = []

  stream.on('error', (err) => errors.push('error ' + err.message))
  stream.write('a', (err) => errors.push('write a ' + err.message))
  stream.write('b', (err) => errors.push('write b ' + err.message))
  stream.end((err) => errors.push('end ' + err.message))

  await closed(stream)

  t.alike(errors.sort(), ['end boom', 'error boom', 'write a boom', 'write b boom'])
})

test('drain is not emitted once the stream is ended', async (t) => {
  const stream = new Writable({
    highWaterMark: 1,
    write(data, encoding, cb) {
      setTimeout(cb, 1)
    }
  })

  const events = record(stream, ['drain', 'finish'])

  t.is(stream.write('a'), false)
  stream.end()

  await closed(stream)

  t.alike(events, ['finish'])
})

test('object mode counts each write as one', (t) => {
  const stream = new Writable({ objectMode: true, highWaterMark: 3, write() {} })

  t.alike([stream.write({}), stream.write({}), stream.write({})], [true, true, false])
  t.is(stream.writableLength, 3)
})

test('object mode defaults to a high water mark of 16 writes', (t) => {
  const stream = new Writable({ objectMode: true, write() {} })

  for (let i = 0; i < 15; i++) stream.write({})

  t.is(stream.write({}), false)
  t.is(stream.writableLength, 16)
})

test('a failed write calls back the writes that never started before the error', async (t) => {
  const events = []

  const stream = new Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  stream.on('error', () => events.push('error'))
  stream.on('close', () => events.push('close'))

  stream.write('a', (err) => events.push('a ' + !!err))
  stream.write('b', (err) => events.push('b ' + !!err))

  await closed(stream)

  t.alike(events, ['a true', 'b true', 'error', 'close'])
})

test('drained does not wait for an end callback', async (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      setTimeout(cb, 1)
    },
    final(cb) {
      setTimeout(cb, 20)
    }
  })

  stream.write('a')
  stream.end(() => {})

  t.is(await Writable.drained(stream), true)
  t.is(stream.writableFinished, false)

  await closed(stream)
})

test('toWeb settles a backpressured write that a close follows', async (t) => {
  const writable = new Writable({
    objectMode: true,
    highWaterMark: 1,
    write(data, encoding, cb) {
      setTimeout(cb, 5)
    }
  })

  const writer = Writable.toWeb(writable).getWriter()
  const writing = writer.write('a')
  const closing = writer.close()

  await t.execution(writing)
  await t.execution(closing)
})

test('toWeb reports a writable destroyed before it finished as closed early', async (t) => {
  const writable = new Writable()
  const writer = Writable.toWeb(writable).getWriter()

  writable.destroy()

  await t.exception(writer.closed, /PREMATURE_CLOSE/)
  await t.exception(writer.ready, /PREMATURE_CLOSE/)
  t.is(writer.desiredSize, null)
})

test('writableNeedDrain is false once the stream is ended or destroyed', (t) => {
  const ended = new Writable({ highWaterMark: 1, write() {} })
  const destroyed = new Writable({ highWaterMark: 1, write() {} })

  ended.write('a')
  destroyed.write('a')

  t.ok(ended.writableNeedDrain)

  ended.end()
  destroyed.destroy()

  t.absent(ended.writableNeedDrain)
  t.absent(destroyed.writableNeedDrain)
})

test('a clean destroy of a fromWeb writable does not error when the abort fails', async (t) => {
  const stream = Writable.fromWeb(
    new WritableStream({
      abort() {
        throw new Error('abort failed')
      }
    })
  )

  stream.on('error', () => t.fail('should not error'))
  stream.destroy()

  await closed(stream)

  t.is(stream.errored, null)
})

test('drain follows a write that returned false even when write calls back right away', async (t) => {
  const stream = new Writable({
    highWaterMark: 1,
    write(data, encoding, cb) {
      cb(null)
    }
  })

  t.is(stream.write('ab'), false)

  await new Promise((resolve) => stream.once('drain', resolve))

  t.pass()
})

test('a write callback can write again or destroy the stream', async (t) => {
  const writes = []

  const again = new Writable({
    write(data, encoding, cb) {
      writes.push(data.toString())
      setTimeout(cb, 1)
    }
  })

  again.write('a', () => {
    again.write('c')
    again.end()
  })
  again.write('b')

  await closed(again)

  t.alike(writes.sort(), ['a', 'b', 'c'])

  const destroyed = new Writable({
    write(data, encoding, cb) {
      setTimeout(cb, 1)
    }
  })

  destroyed.on('error', () => {})
  destroyed.write('a', () => destroyed.destroy())
  destroyed.write('b', () => {})

  await closed(destroyed)
})

test('writableAborted is true only when destroyed before finishing', async (t) => {
  const aborted = new Writable()

  aborted.destroy()

  t.ok(aborted.writableAborted)

  const finishedStream = new Writable()

  finishedStream.end()

  await new Promise((resolve) => finishedStream.once('finish', resolve))

  finishedStream.destroy()

  t.absent(finishedStream.writableAborted)
})
