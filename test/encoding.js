const { test } = require('brittle')
const { Readable, Writable, Duplex, Transform } = require('..')
const { bytes, ascii, collect, errorCode, closed, tick, prng } = require('./fixtures')

test('push encodes strings as utf8', async (t) => {
  const stream = new Readable()

  stream.push('hello')
  stream.push('\u20ac', 'utf-8')
  stream.push(null)

  t.alike((await collect(stream)).map(bytes), [ascii('hello'), [0xe2, 0x82, 0xac]])
})

test('unshift encodes strings', async (t) => {
  const stream = new Readable()

  stream.push(new Uint8Array([2]))

  await new Promise((resolve) => stream.once('readable', resolve))

  stream.unshift('a')

  t.alike(bytes(stream.read()), ascii('a'))
})

test('push and unshift reject encodings other than utf8', (t) => {
  const stream = new Readable()

  t.is(
    errorCode(() => stream.push('ff', 'hex')),
    'UNKNOWN_ENCODING'
  )
  t.is(
    errorCode(() => stream.unshift('ff', 'hex')),
    'UNKNOWN_ENCODING'
  )
})

test('write converts strings to bytes and passes buffer as the encoding', async (t) => {
  const written = []

  const stream = new Writable({
    write(data, encoding, cb) {
      written.push([bytes(data), encoding])
      cb(null)
    }
  })

  stream.write('\u20ac')
  stream.write('a', 'utf-8')
  stream.write(new Uint8Array([1]))
  stream.end()

  await closed(stream)

  t.alike(written, [
    [[0xe2, 0x82, 0xac], 'buffer'],
    [[0x61], 'buffer'],
    [[1], 'buffer']
  ])
})

test('write encodes strings as utf8 by default', async (t) => {
  const written = []

  const stream = new Writable({
    write(data, encoding, cb) {
      written.push(bytes(data))
      cb(null)
    }
  })

  stream.end('hi')

  await closed(stream)

  t.alike(written, [ascii('hi')])
})

test('write and end reject encodings other than utf8', (t) => {
  const stream = new Writable()

  t.is(
    errorCode(() => stream.write('ff', 'hex')),
    'UNKNOWN_ENCODING'
  )
  t.is(
    errorCode(() => stream.end('ff', 'hex')),
    'UNKNOWN_ENCODING'
  )
})

test('setEncoding decodes characters split into single bytes', async (t) => {
  t.is(
    await decode('utf8', [0xe2, 0x82, 0xac, 0x61, 0xf0, 0x9f, 0x98, 0x80]),
    '\u20aca\ud83d\ude00'
  )
})

test('setEncoding accepts utf8 aliases in any case', async (t) => {
  t.is(await decode('utf-8', [0x61]), 'a')
  t.is(await decode('UTF8', [0x61]), 'a')
})

test('setEncoding replaces an incomplete character at the end', async (t) => {
  t.is(await decode('utf8', [0x61, 0xe2, 0x82]), 'a\ufffd')
})

test('setEncoding rejects encodings other than utf8', (t) => {
  t.is(
    errorCode(() => new Readable().setEncoding('hex')),
    'UNKNOWN_ENCODING'
  )
})

test('setEncoding decodes the readable side of a duplex', (t) => {
  t.plan(3)

  const stream = new Duplex({
    read(size) {
      t.is(this, stream)
      t.is(typeof size, 'number')

      this.push(Buffer.from('hello'))
      this.push(null)
    }
  })

  stream.setEncoding('utf8')

  stream.on('data', (data) => t.is(data, 'hello'))
})

test('setEncoding decodes the readable side of a transform', (t) => {
  t.plan(4)

  const stream = new Transform({
    transform(data, encoding, cb) {
      t.is(this, stream)
      t.alike(data, Buffer.from('hello'))
      t.is(encoding, 'buffer')

      this.push(data)

      cb(null)
    }
  })

  stream.setEncoding('utf8')

  stream.on('data', (data) => t.is(data, 'hello')).write('hello')
})

test('encoding option', async (t) => {
  const stream = new Readable({ encoding: 'utf8' })

  stream.push(new Uint8Array([0xe2, 0x82]))
  stream.push(new Uint8Array([0xac]))
  stream.push(null)

  let result = ''
  for await (const data of stream) result += data

  t.is(result, '\u20ac')
})

async function decodeChunks(chunks) {
  const stream = new Readable({ encoding: 'utf8' })

  for (const chunk of chunks) stream.push(chunk)
  stream.push(null)

  let result = ''
  for await (const data of stream) result += data
  return result
}

function randomBytes(random) {
  const bytes = []
  const pieces = Math.floor(random() * 8)

  for (let i = 0; i < pieces; i++) {
    if (random() < 0.5) {
      const codePoint = Math.floor(random() * 0x110000)
      if (codePoint < 0xd800 || codePoint > 0xdfff) {
        bytes.push(...Buffer.from(String.fromCodePoint(codePoint)))
      }
    } else {
      bytes.push(Math.floor(random() * 256))
    }
  }

  return new Uint8Array(bytes)
}

function randomChunks(random, input) {
  const chunks = []

  for (let start = 0; start < input.length;) {
    const end = start + 1 + Math.floor(random() * 4)
    chunks.push(input.slice(start, end))
    start = end
  }

  return chunks
}

async function decode(encoding, input) {
  const stream = new Readable()

  stream.setEncoding(encoding)

  for (const byte of input) stream.push(new Uint8Array([byte]))
  stream.push(null)

  let result = ''
  for await (const data of stream) result += data
  return result
}

test('readableLength counts decoded characters', (t) => {
  const stream = new Readable({ encoding: 'utf8' })

  stream.push(Buffer.from('ab'))

  t.is(stream.readableLength, 2)
})

test('an empty push is dropped without reading again forever', async (t) => {
  let reads = 0

  const stream = new Readable({
    read() {
      reads++
      this.push(Buffer.alloc(0))
    }
  })

  t.is(stream.read(), null)

  await tick()

  t.ok(reads < 3)
  t.is(stream.readableLength, 0)
})

test('an empty push lets the stream read again', async (t) => {
  let reads = 0

  const stream = new Readable({
    read() {
      reads++
      if (reads === 5) this.push(null)
      else if (reads % 2 === 1) this.push(Buffer.alloc(0))
      else this.push('x')
    }
  })

  const read = []

  stream.on('data', (data) => read.push(data.toString()))

  await new Promise((resolve) => stream.on('end', resolve))

  t.alike(read, ['x', 'x'])
})

test('setEncoding decodes data that is already buffered', async (t) => {
  const stream = new Readable()

  stream.push('ab')
  stream.setEncoding('utf8')
  stream.push('cd')
  stream.push(null)

  t.alike(await collect(stream), ['ab', 'cd'])
})

test('setEncoding keeps the length of buffered objects', async (t) => {
  const stream = new Readable({ objectMode: true })

  stream.push('abc')
  stream.push('def')
  stream.setEncoding('utf8')

  t.is(stream.readableLength, 2)

  stream.resume()

  await tick()

  t.is(stream.readableLength, 0)
})

test('setEncoding after the end keeps a split trailing character', async (t) => {
  const stream = new Readable()

  stream.push(new Uint8Array([0x61, 0xe2, 0x82]))
  stream.push(null)
  stream.setEncoding('utf8')

  t.alike(await collect(stream), ['a', '\ufffd'])
})

test('setEncoding output equals decoding all input at once, for random input and splits', async (t) => {
  const random = prng(1)

  for (let i = 0; i < 2000; i++) {
    const input = randomBytes(random)
    const chunks = randomChunks(random, input)
    const expected = Buffer.from(input).toString()
    const actual = await decodeChunks(chunks)

    if (actual !== expected) {
      return t.is(actual, expected, JSON.stringify(chunks.map((c) => Array.from(c))))
    }
  }

  t.pass()
})

if (typeof TextDecoder !== 'undefined') {
  // The web buffer is only used where there is no Buffer, so it is checked
  // directly to keep its byte order mark handling covered.
  test('the web buffer decodes like Buffer, including the byte order mark', (t) => {
    const web = require('../lib/buffer/web')
    const random = prng(2)

    t.is(web.toString(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), '\ufeffa')

    for (let i = 0; i < 5000; i++) {
      const input = randomBytes(random)
      const expected = Buffer.from(input).toString()

      if (web.toString(input) !== expected) {
        return t.is(web.toString(input), expected, JSON.stringify(Array.from(input)))
      }
    }

    t.pass()
  })
}
