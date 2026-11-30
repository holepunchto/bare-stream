const { test } = require('brittle')
const { Readable, Writable, Transform, PassThrough } = require('..')
const { bytes, ascii, record, closed, collect } = require('./fixtures')

test('transform is called with the stream as this', (t) => {
  t.plan(3)

  const stream = new Transform({
    transform(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      cb(null)
    }
  })

  stream.write('hello')
})

test('transform receives written buffers as is', (t) => {
  t.plan(3)

  const stream = new Transform({
    transform(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      cb(null)
    }
  })

  stream.write(Buffer.from('hello'))
})

test('transform callback pushes its result', async (t) => {
  const stream = new Transform({
    transform(data, encoding, cb) {
      cb(null, data * 2)
    }
  })

  const read = []
  stream.on('data', (data) => read.push(data))

  stream.write(1)
  stream.end(2)

  await closed(stream)

  t.alike(read, [2, 4])
})

test('transform can push several results per write', async (t) => {
  const stream = new Transform({
    transform(data, encoding, cb) {
      this.push(data)
      this.push(data)
      cb(null)
    }
  })

  const read = []
  stream.on('data', (data) => read.push(data))

  stream.end(1)

  await closed(stream)

  t.alike(read, [1, 1])
})

test('flush runs after all transforms and before end', async (t) => {
  const stream = new Transform({
    transform(data, encoding, cb) {
      cb(null, data)
    },
    flush(cb) {
      this.push(3)
      cb(null)
    }
  })

  const read = []
  stream.on('data', (data) => read.push(data))

  stream.write(1)
  stream.end(2)

  await new Promise((resolve) => stream.once('end', resolve))

  t.alike(read, [1, 2, 3])
})

test('transform error destroys the stream', async (t) => {
  const stream = new Transform({
    transform(data, encoding, cb) {
      cb(new Error('boom'))
    }
  })

  const events = record(stream, ['error', 'close'])

  stream.on('error', (err) => t.is(err.message, 'boom'))
  stream.resume()
  stream.end(1)

  await closed(stream)

  t.alike(events, ['error', 'close'])
})

test('passthrough emits what is written, with strings encoded', async (t) => {
  const stream = new PassThrough()

  const read = []
  stream.on('data', (data) => read.push(bytes(data)))

  stream.write(new Uint8Array([1]))
  stream.end('hi')

  await closed(stream)

  t.alike(read, [[1], ascii('hi')])
})

test('destroy does not wait for a write parked by a full readable side', async (t) => {
  const stream = new Transform({ highWaterMark: 1 })

  stream.write('a')
  stream.write('b')

  await new Promise((resolve) => setTimeout(resolve, 10))

  stream.destroy()

  await closed(stream)

  t.pass()
})

test('transform end calls final and the end callback', (t) => {
  t.plan(2)

  const stream = new Transform({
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

test('passthrough forwards piped data', (t) => {
  t.plan(4)

  const writable = new Writable({
    write(data, encoding, cb) {
      t.is(this, writable)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')
    }
  })

  const readable = new Readable({
    read(size) {
      t.is(this, readable)

      this.push('hello')
      this.push(null)
    }
  })

  const passthrough = new PassThrough()

  readable.pipe(passthrough).pipe(writable)
  readable.read()
})

test('a transform with a final option still flushes and ends', (t) => {
  t.plan(2)

  const stream = new Transform({
    final(cb) {
      t.pass('final')
      cb(null)
    }
  })

  stream.on('end', () => t.pass('ended')).resume()

  stream.end('x')
})

test('destroy closes a transform holding a chunk for a full readable side', async (t) => {
  const stream = new Transform({ objectMode: true, readableHighWaterMark: 1 })

  stream.write('a')
  stream.write('b')

  await new Promise((resolve) => setTimeout(resolve, 5))

  stream.destroy()

  await closed(stream)
})

test('a throwing predestroy still cancels a waiting chunk', async (t) => {
  const stream = new Transform({
    objectMode: true,
    readableHighWaterMark: 1,
    predestroy() {
      throw new Error('boom')
    }
  })

  stream.on('error', () => {})

  stream.write('a')
  stream.write('b')

  await new Promise((resolve) => setTimeout(resolve, 5))

  stream.destroy()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('a throwing transform of a waiting chunk destroys the stream', async (t) => {
  const stream = new Transform({
    objectMode: true,
    readableHighWaterMark: 1,
    transform(chunk, encoding, cb) {
      if (chunk === 'b') throw new Error('boom')
      cb(null, chunk)
    }
  })

  stream.on('error', () => {})

  stream.write('a')
  stream.write('b')

  await new Promise((resolve) => setTimeout(resolve, 5))

  stream.read()

  await closed(stream)

  t.is(stream.errored.message, 'boom')
})

test('a transform with a readable high water mark of 0 is read through a readable listener', async (t) => {
  const stream = new Transform({ readableHighWaterMark: 0 })

  const read = []

  stream.on('readable', () => {
    let data
    while ((data = stream.read()) !== null) read.push(data)
  })

  stream.end(bytes('x'))

  await closed(stream)

  t.alike(read, [bytes('x')])
})

test('flush is not called on a transform destroyed during final', async (t) => {
  const stream = new Transform({
    final(cb) {
      stream.destroy()
      setTimeout(cb, 1)
    },
    flush(cb) {
      t.fail('flush was called')
      cb(null)
    }
  })

  stream.end()

  await closed(stream)

  t.pass('closed')
})

test('a transform that calls back with an error and data does not push the data', async (t) => {
  const stream = new Transform({
    transform(data, encoding, cb) {
      cb(new Error('boom'), data)
    }
  })

  const read = []

  stream.on('data', (data) => read.push(data))
  stream.on('error', () => {})

  stream.write('a')

  await closed(stream)

  t.alike(read, [])
})

test('from reads all the data', async (t) => {
  t.alike(await collect(PassThrough.from([1, 2, 3])), [1, 2, 3])
  t.alike(await collect(Transform.from([1, 2, 3])), [1, 2, 3])
})
