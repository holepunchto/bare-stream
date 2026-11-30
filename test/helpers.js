const { test } = require('brittle')
const {
  Readable,
  Writable,
  Duplex,
  Transform,
  isStream,
  isEnded,
  isFinished,
  isDisturbed,
  isErrored,
  isReadable,
  isWritable,
  getStreamError
} = require('..')
const { closed, noop } = require('./fixtures')

test('instanceof matches the classes a stream is built from', (t) => {
  t.ok(new Duplex() instanceof Readable)
  t.ok(new Duplex() instanceof Writable)
  t.ok(new Transform() instanceof Duplex)
  t.ok(new Transform() instanceof Writable)
  t.absent(new Readable() instanceof Writable)
  t.absent(new Writable() instanceof Readable)
  t.absent(new Readable() instanceof Duplex)
})

test('isStream', (t) => {
  t.ok(isStream(new Readable()))
  t.ok(isStream(new Writable()))
  t.absent(isStream({}))
})

test('isEnded is true once the readable side has ended', async (t) => {
  const stream = Readable.from([1])

  t.absent(isEnded(stream))

  stream.resume()

  await closed(stream)

  t.ok(isEnded(stream))
})

test('isFinished is true once the writable side has finished', async (t) => {
  const stream = new Writable()

  t.absent(isFinished(stream))

  stream.end()

  await closed(stream)

  t.ok(isFinished(stream))
})

test('isDisturbed is true once data has been read', async (t) => {
  const stream = Readable.from([1, 2])

  t.absent(isDisturbed(stream))

  await new Promise((resolve) => stream.once('data', resolve))

  t.ok(isDisturbed(stream))
})

test('getStreamError is null for a clean destroy and the error otherwise', async (t) => {
  const clean = new Readable()
  const failed = new Readable()

  failed.on('error', () => {})

  clean.destroy()
  failed.destroy(new Error('boom'))

  await Promise.all([closed(clean), closed(failed)])

  t.is(getStreamError(clean), null)
  t.is(getStreamError(failed).message, 'boom')
})

test('isErrored is true once the stream is destroyed with an error', (t) => {
  t.plan(2)

  const stream = new Readable().once('error', noop)

  t.is(isErrored(stream), false)

  stream.destroy(new Error('boom'))

  t.is(isErrored(stream), true)
})

test('isReadable is true until the readable side ends', (t) => {
  t.plan(6)

  const stream = new Readable({
    read(size) {
      this.push('hello')
      t.is(isReadable(stream), true)

      this.push(null)
      t.is(isReadable(stream), true)
    }
  })

  t.is(isReadable(stream), true)

  stream
    .on('data', () => t.is(isReadable(stream), true))
    .on('end', () => t.is(isReadable(stream), false))
    .on('close', () => t.is(isReadable(stream), false))
})

test('isReadable is false right after destroy', (t) => {
  const stream = new Readable({
    read(size) {
      t.fail()
    }
  })

  stream.destroy()

  t.is(isReadable(stream), false)
})

test('isWritable is true until the writable side ends', (t) => {
  t.plan(4)

  const stream = new Writable({
    write(data, encoding, cb) {
      cb(null)
    }
  })

  t.is(isWritable(stream), true)

  stream
    .on('finish', () => t.is(isWritable(stream), false))
    .on('close', () => t.is(isWritable(stream), false))
    .end('hello')

  t.is(isWritable(stream), false)
})

test('isWritable is false right after destroy', (t) => {
  const stream = new Writable({
    write(data, encoding, cb) {
      t.fail()
    }
  })

  stream.destroy()

  t.is(isWritable(stream), false)
})

test('isReadable and isWritable track each side of a duplex', (t) => {
  t.plan(6)

  const stream = new Duplex({
    read(size) {
      this.push('hello')
      this.push(null)
    },

    write(data, encoding, cb) {
      cb(null)
    }
  })

  t.is(isWritable(stream), true)

  stream
    .on('data', () => t.is(isReadable(stream), true))
    .on('end', () => t.is(isReadable(stream), false))
    .on('finish', () => t.is(isWritable(stream), false))
    .on('close', () => {
      t.is(isReadable(stream), false)
      t.is(isWritable(stream), false)
    })

  stream.end('hello')
})

test('isStream is false for values that are not objects', (t) => {
  t.absent(isStream(null))
  t.absent(isStream(undefined))
  t.absent(isStream(1))
})
