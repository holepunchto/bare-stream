const { test, todo } = require('brittle')
const streamx = require('streamx')
const stream = require('..')
const { closed } = require('./fixtures')

test('streamx readable into bare-stream writable, with bare-stream pipeline', async (t) => {
  const written = []

  const dest = new stream.Writable({
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  const err = await new Promise((resolve) => {
    stream.pipeline(streamx.Readable.from([1, 2, 3]), dest, resolve)
  })

  t.is(err, null)
  t.alike(written, [1, 2, 3])
})

test('bare-stream readable into streamx writable, with streamx pipeline', async (t) => {
  const written = []

  const dest = new streamx.Writable({
    write(data, cb) {
      written.push(data)
      cb(null)
    }
  })

  const err = await new Promise((resolve) => {
    streamx.pipeline(stream.Readable.from([1, 2, 3]), dest, resolve)
  })

  t.is(err, null)
  t.alike(written, [1, 2, 3])
})

test('mixed pipeline destroys every stream if one fails', async (t) => {
  const src = new stream.Readable({
    read() {
      this.push(1)
    }
  })
  const middle = new streamx.Transform({
    transform(data, cb) {
      cb(new Error('boom'))
    }
  })
  const dest = new stream.Writable()

  const err = await new Promise((resolve) => streamx.pipeline(src, middle, dest, resolve))

  t.is(err.message, 'boom')

  await Promise.all([closed(src), closed(dest)])

  t.ok(src.destroyed)
  t.ok(dest.destroyed)
})

test('streamx Readable.from accepts a bare-stream readable', async (t) => {
  const read = []

  for await (const data of streamx.Readable.from(stream.Readable.from([1, 2]))) {
    read.push(data)
  }

  t.alike(read, [1, 2])
})

todo('bare-stream helpers read the state of streamx streams', async (t) => {
  const readable = streamx.Readable.from([1])
  const failed = new streamx.Readable()

  failed.on('error', () => {})
  failed.destroy(new Error('boom'))
  readable.resume()

  await Promise.all([closed(readable), closed(failed)])

  t.ok(stream.isStream(readable))
  t.ok(stream.isEnded(readable))
  t.is(stream.getStreamError(failed).message, 'boom')
})

test('bare-stream finished works on streamx streams', async (t) => {
  const failed = new streamx.Readable()

  const err = new Promise((resolve) => stream.finished(failed, resolve))

  failed.destroy(new Error('boom'))

  t.is((await err).message, 'boom')
})

test('Readable.toWeb reads a streamx readable', async (t) => {
  const read = []

  for await (const value of stream.Readable.toWeb(streamx.Readable.from([1, 2, 3]))) {
    read.push(value)
  }

  t.alike(read, [1, 2, 3])
})

test('Readable.toWeb passes on the error of a streamx readable', async (t) => {
  const foreign = new streamx.Readable({
    read(cb) {
      cb(new Error('boom'))
    }
  })

  const reader = stream.Readable.toWeb(foreign).getReader()

  await t.exception(reader.read(), /boom/)
})

test('Writable.toWeb writes to and closes a streamx writable', async (t) => {
  const written = []

  const foreign = new streamx.Writable({
    write(data, cb) {
      written.push(data)
      cb(null)
    }
  })

  const writer = stream.Writable.toWeb(foreign).getWriter()

  await writer.write(1)
  await writer.write(2)
  await writer.close()

  t.alike(written, [1, 2])
  t.ok(foreign.destroyed)
})

test('finished calls back for a streamx stream that has already closed', async (t) => {
  t.plan(1)

  const readable = new streamx.Readable()

  readable.destroy()

  await closed(readable)

  stream.finished(readable, () => t.pass('finished'))
})

test('pipeline calls back when a streamx destination errors', (t) => {
  t.plan(1)

  const destination = new streamx.Writable({
    write(data, cb) {
      cb(new Error('boom'))
    }
  })

  stream.pipeline(stream.Readable.from([1, 2, 3]), destination, (err) => {
    t.is(err.message, 'boom')
  })
})

todo('finished passes on the error of a streamx stream that has already closed', async (t) => {
  t.plan(1)

  const readable = new streamx.Readable()

  readable.on('error', () => {})
  readable.destroy(new Error('boom'))

  await closed(readable)

  stream.finished(readable, (err) => t.is(err && err.message, 'boom'))
})

test('addAbortSignal does not listen to the signal for a closed streamx stream', async (t) => {
  const readable = new streamx.Readable()

  readable.destroy()

  await closed(readable)

  const signal = {
    aborted: false,
    addEventListener() {
      t.fail('listened to the signal')
    },
    removeEventListener() {}
  }

  stream.addAbortSignal(signal, readable)

  t.pass()
})

test('finished reports a premature close for streamx streams destroyed early', async (t) => {
  const readable = new streamx.Readable()
  const writable = new streamx.Writable()

  const errors = Promise.all([
    new Promise((resolve) => stream.finished(readable, resolve)),
    new Promise((resolve) => stream.finished(writable, resolve))
  ])

  readable.destroy()
  writable.destroy()

  for (const err of await errors) t.is(err.code, 'PREMATURE_CLOSE')
})

test('Readable.toWeb reads a streamx readable that has already ended as done', async (t) => {
  const readable = new streamx.Readable()

  readable.push(null)
  readable.resume()
  await closed(readable)

  const reader = stream.Readable.toWeb(readable).getReader()

  t.alike(await reader.read(), { value: undefined, done: true })
})

test('Writable.toWeb rejects close when a streamx writable fails to finish', async (t) => {
  const writable = new streamx.Writable({
    final(cb) {
      cb(new Error('final failed'))
    }
  })

  const writer = stream.Writable.toWeb(writable).getWriter()

  await t.exception(writer.close(), /final failed/)
})

test('finished and Readable.toWeb report the error of a streamx stream destroyed with one', async (t) => {
  t.plan(2)

  const err = new Error('boom')
  const readable = new streamx.Readable()

  readable.on('error', () => {})
  readable.destroy(err)

  await closed(readable)

  stream.finished(readable, (e) => t.is(e, err))

  await t.exception(stream.Readable.toWeb(readable).getReader().read(), /boom/)
})
