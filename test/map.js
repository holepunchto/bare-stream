const { test } = require('brittle')
const { Readable, Writable, Duplex } = require('..')
const { bytes, closed } = require('./fixtures')

test('map transforms pushed data', async (t) => {
  const stream = new Readable({ map: (data) => data * 2 })

  stream.push(1)

  await new Promise((resolve) => stream.once('readable', resolve))

  t.is(stream.read(), 2)
})

test('map receives pushed strings already encoded', async (t) => {
  const stream = new Readable({ map: bytes })

  stream.push('a')

  await new Promise((resolve) => stream.once('readable', resolve))

  t.alike(stream.read(), [0x61])
})

test('byteLength controls readable backpressure', (t) => {
  const stream = new Readable({ highWaterMark: 2, byteLength: () => 1 })

  t.ok(stream.push({}))
  t.absent(stream.push({}))
})

test('map transforms written data before it reaches write', async (t) => {
  const written = []

  const stream = new Writable({
    map: (data) => data * 2,
    write(data, encoding, cb) {
      written.push(data)
      cb(null)
    }
  })

  stream.end(1)

  await closed(stream)

  t.alike(written, [2])
})

test('byteLength controls writable backpressure', (t) => {
  const stream = new Writable({
    highWaterMark: 2,
    byteLength: () => 1,
    write(data, encoding, cb) {
      setTimeout(() => cb(null), 1)
    }
  })

  t.ok(stream.write({}))
  t.absent(stream.write({}))
})

test('mapReadable and mapWritable apply to their own side of a duplex', async (t) => {
  const stream = new Duplex({
    mapReadable: (data) => 'r' + data,
    mapWritable: (data) => 'w' + data,
    write(data, encoding, cb) {
      this.push(data)
      cb(null)
    }
  })

  stream.write(1)

  const data = await new Promise((resolve) => stream.once('data', resolve))

  t.is(data, 'rw1')
})
