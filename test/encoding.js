const { test } = require('brittle')
const { Readable, Writable, Duplex, Transform } = require('..')
const { bytes, ascii, collect, errorCode, closed, tick, prng } = require('./fixtures')

test('readableEncoding reports the encoding the stream decodes with', (t) => {
  t.is(new Readable().readableEncoding, null)
  t.is(new Readable({ encoding: 'binary' }).readableEncoding, 'latin1')
  t.is(new Readable().setEncoding('UTF-8').readableEncoding, 'utf8')
  t.is(new Duplex().setEncoding('ucs2').readableEncoding, 'utf16le')
})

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

test('push and unshift encode strings with their encoding', async (t) => {
  const stream = new Readable()

  stream.push('ff00', 'hex')
  stream.push('aGk=', 'base64')
  stream.push(null)

  t.alike((await collect(stream)).map(bytes), [[0xff, 0x00], ascii('hi')])

  const other = new Readable()

  other.push(new Uint8Array([2]))

  await new Promise((resolve) => other.once('readable', resolve))

  other.unshift('\u00e9', 'latin1')

  t.alike(bytes(other.read()), [0xe9])
})

test('push and unshift reject unknown encodings', (t) => {
  const stream = new Readable()

  t.is(
    errorCode(() => stream.push('ff', 'nope')),
    'UNKNOWN_ENCODING'
  )
  t.is(
    errorCode(() => stream.unshift('ff', 'nope')),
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

test('write and end encode strings with their encoding', async (t) => {
  const written = []

  const stream = new Writable({
    write(data, encoding, cb) {
      written.push(bytes(data))
      cb(null)
    }
  })

  stream.write('ff00', 'hex')
  stream.write('a\u00e9', 'latin1')
  stream.end('aGk=', 'base64')

  await closed(stream)

  t.alike(written, [[0xff, 0x00], [0x61, 0xe9], ascii('hi')])
})

test('write and end reject unknown encodings', (t) => {
  const stream = new Writable()

  t.is(
    errorCode(() => stream.write('ff', 'nope')),
    'UNKNOWN_ENCODING'
  )
  t.is(
    errorCode(() => stream.end('ff', 'nope')),
    'UNKNOWN_ENCODING'
  )
})

test('write encodes strings with the default encoding', async (t) => {
  const written = []

  const write = (data, encoding, cb) => {
    written.push(bytes(data))
    cb(null)
  }

  const option = new Writable({ defaultEncoding: 'hex', write })
  option.end('ff')
  await closed(option)

  const set = new Writable({ write })
  t.is(set.setDefaultEncoding('base64'), set)
  set.end('aGk=')
  await closed(set)

  t.alike(written, [[0xff], ascii('hi')])
  t.is(
    errorCode(() => new Writable().setDefaultEncoding('nope')),
    'UNKNOWN_ENCODING'
  )
})

test('write passes strings on with their encoding when strings are not decoded', async (t) => {
  const written = []

  const stream = new Writable({
    decodeStrings: false,
    defaultEncoding: 'latin1',
    write(data, encoding, cb) {
      written.push([data, encoding])
      cb(null)
    },
    writev(batch, cb) {
      written.push(batch.map(({ chunk, encoding }) => [chunk, encoding]))
      cb(null)
    }
  })

  stream.write('ff', 'hex')
  stream.write('a')
  stream.cork()
  stream.write('b', 'utf8')
  stream.write(new Uint8Array([1]))
  stream.uncork()
  stream.end()

  await closed(stream)

  t.alike(written, [
    ['ff', 'hex'],
    ['a', 'latin1'],
    [
      ['b', 'utf8'],
      [new Uint8Array([1]), 'buffer']
    ]
  ])
})

test('a transform that does not decode strings transforms them with their encoding', async (t) => {
  for (const highWaterMark of [0, 16]) {
    const transformed = []

    const stream = new Transform({
      decodeStrings: false,
      highWaterMark,
      transform(data, encoding, cb) {
        transformed.push([data, encoding])
        cb(null, data)
      }
    })

    stream.write('ff', 'hex')
    stream.end('aa', 'base64')

    await collect(stream)

    t.alike(transformed, [
      ['ff', 'hex'],
      ['aa', 'base64']
    ])
  }
})

test('strings that are not decoded count their length', (t) => {
  const stream = new Writable({ decodeStrings: false, highWaterMark: 4, write() {} })

  t.ok(stream.write('abc'))
  t.absent(stream.write('de'))
  t.is(stream.writableLength, 5)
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

test('setEncoding decodes other encodings', async (t) => {
  t.is(await decode('hex', [0xff, 0x00]), 'ff00')
  t.is(await decode('base64', ascii('hello')), 'aGVsbG8=')
  t.is(await decode('latin1', [0x61, 0xe9]), 'a\u00e9')
  t.is(await decode('utf16le', [0x3d, 0xd8, 0x00, 0xde]), '\ud83d\ude00')
})

test('setEncoding keeps a leading byte order mark', async (t) => {
  t.is(await decode('utf8', [0xef, 0xbb, 0xbf, 0x61]), '\ufeffa')
})

test('setEncoding rejects unknown encodings', (t) => {
  t.is(
    errorCode(() => new Readable().setEncoding('nope')),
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

async function decodeChunks(chunks, encoding) {
  const stream = new Readable({ encoding })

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

  for (const encoding of ['utf8', 'utf16le', 'base64', 'hex', 'latin1']) {
    for (let i = 0; i < 1000; i++) {
      const input = randomBytes(random)
      const chunks = randomChunks(random, input)
      const expected = Buffer.from(input).toString(encoding)
      const actual = await decodeChunks(chunks, encoding)

      if (actual !== expected) {
        const split = JSON.stringify(chunks.map((c) => Array.from(c)))
        return t.is(actual, expected, encoding + ' ' + split)
      }
    }
  }

  t.pass()
})
