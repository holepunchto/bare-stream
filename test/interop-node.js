const { test } = require('brittle')
const nodeStream = require('stream')
const events = require('events')
const stream = require('..')
const promises = require('bare-stream/promises')
const { closed } = require('./fixtures')

test('node readable into bare-stream writable, with bare-stream pipeline', async (t) => {
  const written = []

  const dest = new stream.Writable({
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  const err = await new Promise((resolve) => {
    stream.pipeline(nodeStream.Readable.from([1, 2, 3]), dest, resolve)
  })

  t.is(err, null)
  t.alike(written, [1, 2, 3])
})

test('drained waits for a node writable that needs to drain', async (t) => {
  let release = null

  const writable = new nodeStream.Writable({
    highWaterMark: 1,
    write(data, encoding, cb) {
      release = cb
    }
  })

  t.is(await stream.Writable.drained(writable), true)

  writable.write('ab')

  const drained = stream.Writable.drained(writable)

  release(null)

  t.is(await drained, true)

  writable.write('ab')

  const destroyed = stream.Writable.drained(writable)

  writable.destroy()

  t.is(await destroyed, false)
})

test('bare-stream readable into node writable, with node pipeline', async (t) => {
  const written = []

  const dest = new nodeStream.Writable({
    objectMode: true,
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  await nodeStream.promises.pipeline(stream.Readable.from([1, 2, 3]), dest)

  t.alike(written, [1, 2, 3])
})

test('mixed node pipeline destroys every stream if one fails', async (t) => {
  const src = new stream.Readable({
    read() {
      this.push(1)
    }
  })
  const middle = new nodeStream.Transform({
    objectMode: true,
    transform(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })
  const dest = new stream.Writable()

  await t.exception(nodeStream.promises.pipeline(src, middle, dest), /boom/)

  await Promise.all([closed(src), closed(dest)])

  t.ok(src.destroyed)
  t.ok(dest.destroyed)
})

test('node finished works on bare-stream streams', async (t) => {
  const failed = new stream.Readable()

  const done = nodeStream.promises.finished(failed)

  failed.destroy(new Error('boom'))

  await t.exception(done, /boom/)
})

test('node events.once works on bare-stream streams', async (t) => {
  const readable = stream.Readable.from([1])

  readable.resume()

  await t.execution(events.once(readable, 'end'))
})

test('node Readable.from accepts a bare-stream readable', async (t) => {
  const read = []

  for await (const data of nodeStream.Readable.from(stream.Readable.from([1, 2]))) {
    read.push(data)
  }

  t.alike(read, [1, 2])
})

test('Readable.toWeb reads a node readable', async (t) => {
  const read = []

  for await (const value of stream.Readable.toWeb(nodeStream.Readable.from([1, 2, 3]))) {
    read.push(value)
  }

  t.alike(read, [1, 2, 3])
})

test('Writable.toWeb writes to and closes a node writable', async (t) => {
  const written = []

  const foreign = new nodeStream.Writable({
    objectMode: true,
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  const writer = stream.Writable.toWeb(foreign).getWriter()

  await writer.write(1)
  await writer.write(2)
  await writer.close()

  t.alike(written, [1, 2])
  t.ok(foreign.writableFinished)
})

test('Writable.toWeb errors when the node writable fails', async (t) => {
  const foreign = new nodeStream.Writable({
    objectMode: true,
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  const writer = stream.Writable.toWeb(foreign).getWriter()

  await writer.write(1).catch(() => {})

  await t.exception(writer.closed, /boom/)
})

test('a wrapped node readable that was already read from is disturbed', (t) => {
  const { isReadableStreamDisturbed } = require('bare-stream/web')

  const foreign = nodeStream.Readable.from([1, 2])

  foreign.read()

  t.ok(isReadableStreamDisturbed(stream.Readable.toWeb(foreign)))
})

test('Writable.toWeb does not throw when the node writable errors before use', async (t) => {
  const foreign = new nodeStream.Writable()

  const writable = stream.Writable.toWeb(foreign)

  foreign.on('error', () => {})
  foreign.destroy(new Error('boom'))

  await new Promise((resolve) => foreign.once('close', resolve))

  await t.exception(writable.getWriter().write(1), /boom/)
})

test('Writable.toWeb close rejects if the node writable is destroyed while finishing', async (t) => {
  const foreign = new nodeStream.Writable({ final() {} })

  const writer = stream.Writable.toWeb(foreign).getWriter()

  const closing = writer.close()

  setTimeout(() => foreign.destroy(), 1)

  await t.exception.all(closing)
})

test('Writable.toWeb abort closes a node writable that never drains', async (t) => {
  const foreign = new nodeStream.Writable({
    objectMode: true,
    highWaterMark: 1,
    write() {}
  })

  foreign.on('error', () => {})

  const writer = stream.Writable.toWeb(foreign).getWriter()

  writer.write(1).catch(() => {})
  writer.write(2).catch(() => {})

  await new Promise((resolve) => setTimeout(resolve, 5))

  await writer.abort(new Error('stop'))

  t.ok(foreign.destroyed)
})

test('Writable.toWeb rejects a write that the node writable closes before draining', async (t) => {
  const foreign = new nodeStream.Writable({ highWaterMark: 1, write() {} })

  foreign.on('error', () => {})

  const writer = stream.Writable.toWeb(foreign).getWriter()

  const written = writer.write(Buffer.from('ab'))

  await new Promise((resolve) => setTimeout(resolve, 5))

  foreign.destroy()

  await t.exception(written)
})

test('pipeline calls back when a node destination that never closes errors', (t) => {
  t.plan(1)

  const destination = new nodeStream.Writable({
    autoDestroy: false,
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  stream.pipeline(stream.Readable.from(['a']), destination, (err) => {
    t.is(err.message, 'boom')
  })
})

test('Writable.toWeb stops listening for drain once a node writable drains', async (t) => {
  const written = []

  const foreign = new nodeStream.Writable({
    objectMode: true,
    highWaterMark: 1,
    write(data, encoding, cb) {
      written.push(data)
      setImmediate(cb)
    }
  })

  const writer = stream.Writable.toWeb(foreign).getWriter()

  for (const data of [1, 2, 3, 4]) await writer.write(data)

  await writer.close()

  t.alike(written, [1, 2, 3, 4])
  t.is(foreign.listenerCount('drain'), 0)
})

test('pipeline destroys a node source when the destination fails', async (t) => {
  const source = new nodeStream.Readable({ read() {} })

  const destination = new stream.Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  source.push('a')

  const err = await new Promise((resolve) => stream.pipeline(source, destination, resolve))

  t.is(err.message, 'boom')
  t.ok(source.destroyed)
})

test('pipeline destroys a node source when the destination closes early', async (t) => {
  const source = new nodeStream.Readable({ read() {} })
  const destination = new stream.Writable()

  const done = new Promise((resolve) => stream.pipeline(source, destination, resolve))

  destination.destroy()

  t.is((await done).code, 'PREMATURE_CLOSE')
  t.ok(source.destroyed)
})

test('pipeline without a callback destroys a node source when the destination fails', async (t) => {
  const source = new nodeStream.Readable({ read() {} })

  const destination = new stream.Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  destination.on('error', () => {})

  stream.pipeline(source, destination)

  source.push('a')

  await closed(source)

  t.is(source.errored.message, 'boom')
})

test('pipeline destroys every stream around a node stream and calls back once all have closed', async (t) => {
  const source = new stream.Readable({ read() {} })
  const middle = new nodeStream.PassThrough()

  const destination = new stream.Writable({
    write(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  source.push('a')

  const err = await new Promise((resolve) => stream.pipeline(source, middle, destination, resolve))

  t.is(err.message, 'boom')
  t.ok(source.closed)
  t.ok(middle.closed)
})

test('pipeline calls back for a node source that has already closed', async (t) => {
  const source = new nodeStream.Readable({ read() {} })

  source.on('error', () => {})
  source.destroy(new Error('boom'))

  await closed(source)

  const destination = new stream.Writable()

  const err = await new Promise((resolve) => stream.pipeline(source, destination, resolve))

  t.is(err.message, 'boom')
  t.ok(destination.destroyed)
})

test('pipeline throws for a node destination that has already closed', async (t) => {
  const destination = new nodeStream.Writable({ write(data, encoding, cb) {} })

  destination.on('error', () => {})
  destination.destroy(new Error('boom'))

  await closed(destination)

  const source = new stream.Readable({ read() {} })

  t.exception(() => stream.pipeline(source, destination, () => {}), /UNABLE_TO_PIPE/)
  t.absent(source.destroyed)
})

test('pipeline fails when a node destination finishes before the source ends', async (t) => {
  const source = new nodeStream.Readable({ read() {} })
  const destination = new stream.Writable()

  const done = new Promise((resolve) => stream.pipeline(source, destination, resolve))

  source.push('a')
  destination.end()

  const err = await done

  t.is(err.code, 'PREMATURE_CLOSE')
})

test('finished calls back for a node writable that does not destroy itself', async (t) => {
  for (const opts of [{ autoDestroy: false }, { emitClose: false }]) {
    const writable = new nodeStream.Writable({
      ...opts,
      write(data, encoding, cb) {
        cb()
      }
    })

    const done = new Promise((resolve) => stream.finished(writable, resolve))

    writable.end('a')

    t.is(await done, null)
  }
})

test('Readable.toWeb cancel destroys a node readable with the reason', async (t) => {
  const err = new Error('reason')

  const foreign = new nodeStream.Readable({ read() {} })

  foreign.on('error', () => {})

  await stream.Readable.toWeb(foreign).cancel(err)
  await closed(foreign)

  t.is(foreign.errored, err)
})

test('Duplex.toWeb leaves a node duplex open for writing once its readable side ends', async (t) => {
  const written = []

  const foreign = new nodeStream.Duplex({
    objectMode: true,
    read() {
      this.push('a')
      this.push(null)
    },
    write(data, encoding, cb) {
      written.push(data)
      cb()
    }
  })

  const { readable, writable } = stream.Duplex.toWeb(foreign)

  const read = []
  for await (const data of readable) read.push(data)

  await new Promise((resolve) => setTimeout(resolve, 10))

  const writer = writable.getWriter()

  await writer.write('b')
  await writer.close()

  t.alike(read, ['a'])
  t.alike(written, ['b'])
})

test('finished calls back for a node writable that has finished without destroying itself', async (t) => {
  const writable = new nodeStream.Writable({
    autoDestroy: false,
    write(data, encoding, cb) {
      cb()
    }
  })

  await new Promise((resolve) => writable.end('a', resolve))

  t.is(await new Promise((resolve) => stream.finished(writable, resolve)), null)
})

test('Readable.toWeb reads a node readable that has already ended', async (t) => {
  const foreign = nodeStream.Readable.from([1])

  foreign.resume()

  await events.once(foreign, 'end')

  t.alike(await stream.Readable.toWeb(foreign).getReader().read(), {
    value: undefined,
    done: true
  })
})

test('Readable.toWeb reports the error of a node readable that has already closed', async (t) => {
  const foreign = new nodeStream.Readable({ read() {} })

  foreign.on('error', () => {})
  foreign.destroy(new Error('boom'))

  await new Promise((resolve) => foreign.once('close', resolve))

  await t.exception(stream.Readable.toWeb(foreign).getReader().read(), /boom/)
})

test('node finished reads a bare-stream readable that already ended or failed', async (t) => {
  const ended = new stream.Readable()
  ended.push(null)
  ended.resume()

  const failed = new stream.Readable()
  failed.on('error', () => {})
  failed.destroy(new Error('boom'))

  await Promise.all([closed(ended), closed(failed)])

  t.is(await new Promise((resolve) => nodeStream.finished(ended, resolve)), undefined)
  t.is((await new Promise((resolve) => nodeStream.finished(failed, resolve))).message, 'boom')
})

test('node pipeline calls back for a bare-stream readable that already ended', async (t) => {
  const ended = new stream.Readable()
  ended.push(null)
  ended.resume()

  await closed(ended)

  const err = await new Promise((resolve) =>
    nodeStream.pipeline(ended, new nodeStream.PassThrough().resume(), resolve)
  )

  t.absent(err)
})

test('Writable.toWeb of a node writable that has already closed reads as closed', async (t) => {
  const node = new nodeStream.Writable({ write: (data, encoding, cb) => cb() })

  node.destroy()
  await closed(node)

  const writer = stream.Writable.toWeb(node).getWriter()

  await t.exception.all(writer.write('a'), TypeError)
  await writer.closed
})

test('Writable.toWeb fails a write waiting for drain when a node writable errors without closing', async (t) => {
  const node = new nodeStream.Writable({
    highWaterMark: 1,
    emitClose: false,
    write: (data, encoding, cb) => setTimeout(() => cb(new Error('write failed')), 10)
  })

  const writer = stream.Writable.toWeb(node).getWriter()

  await t.exception(writer.write('a'), /write failed/)
  await t.exception(writer.closed, /write failed/)
})

test('pipeline leaves a node duplex source open once its readable side has ended', async (t) => {
  const replies = []

  const source = new nodeStream.Duplex({
    read() {},
    write(data, encoding, cb) {
      replies.push(String(data))
      cb(null)
    }
  })

  const transform = new stream.Transform({
    flush(cb) {
      setTimeout(() => cb(new Error('flush failed')), 10)
    }
  })

  const err = await new Promise((resolve) => {
    stream.pipeline(source, transform, new stream.Writable(), resolve)

    source.push('a')
    source.push(null)
  })

  t.is(err.message, 'flush failed')
  t.is(source.destroyed, false)

  await new Promise((resolve) => source.write('reply', resolve))

  t.alike(replies, ['reply'])
})

test('node finished waits for a bare-stream writable to finish after end', async (t) => {
  const ws = new stream.Writable({
    write(data, encoding, cb) {
      setTimeout(cb, 5)
    }
  })

  ws.write('a')
  ws.end('b')

  await nodeStream.promises.finished(ws)

  t.is(ws.writableFinished, true)
})

test('node finished reports a premature close for a destroyed bare-stream readable', async (t) => {
  const rs = new stream.Readable({ read() {} })

  rs.destroy()

  await t.exception(nodeStream.promises.finished(rs), /premature close/i)
})

test('node Readable.toWeb reads a bare-stream readable', async (t) => {
  const rs = new stream.Readable({
    read() {
      this.push('x')
      this.push(null)
    }
  })

  const reader = nodeStream.Readable.toWeb(rs).getReader()

  const { value } = await reader.read()

  t.is(Buffer.from(value).toString(), 'x')
})

test('node finished on a bare-stream readable without its readable side waits for the error', async (t) => {
  const rs = new stream.Readable({ read() {} })

  rs.on('error', () => {})

  const err = await new Promise((resolve) => {
    nodeStream.finished(rs, { readable: false }, resolve)
    rs.destroy(new Error('boom'))
  })

  t.is(err && err.message, 'boom')
})

test('pipeline succeeds when a function stage stops reading a node readable early', async (t) => {
  const written = []

  let i = 0

  await promises.pipeline(
    new nodeStream.Readable({
      objectMode: true,
      read() {
        this.push(i === 10 ? null : i++)
      }
    }),
    async function* (source) {
      for await (const chunk of source) {
        yield chunk
        if (chunk === 1) break
      }
    },
    new stream.Writable({
      objectMode: true,
      write(data, encoding, cb) {
        written.push(data)
        setImmediate(cb)
      }
    })
  )

  t.alike(written, [0, 1])
})
