const { test } = require('brittle')
const { Readable } = require('..')
const { ReadableStream } = require('bare-stream/web')
const consumers = require('bare-stream/consumers')

test('text decodes the stream as UTF-8', async (t) => {
  t.is(await consumers.text(Readable.from([bytes([0x68, 0xc3]), bytes([0xa9])])), 'h\u00e9')
})

test('text adds string chunks as they are, even inside a split character', async (t) => {
  const chunks = [bytes([0xe2]), 'x', bytes([0x82, 0xac])]

  t.is(await consumers.text(Readable.from(chunks, { objectMode: true })), 'x\u20ac')
})

test('text removes a byte order mark and replaces an incomplete character', async (t) => {
  t.is(
    await consumers.text(Readable.from([bytes([0xef, 0xbb, 0xbf, 0x61, 0xe2, 0x82])])),
    'a\ufffd'
  )
})

test('text rejects a chunk that is not a string or bytes', async (t) => {
  await t.exception.all(consumers.text(Readable.from([{}], { objectMode: true })), TypeError)
})

test('json parses the stream', async (t) => {
  t.alike(await consumers.json(Readable.from(['{"a":', '[1,2]}'])), { a: [1, 2] })
  await t.exception.all(consumers.json(Readable.from(['{'])), SyntaxError)
})

test('bytes joins the chunks', async (t) => {
  const result = await consumers.bytes(
    Readable.from([bytes([9, 1, 2, 9]).subarray(1, 3), new Uint16Array([0x0403]), 'e', 7], {
      objectMode: true
    })
  )

  t.ok(result instanceof Uint8Array)
  t.alike(Array.from(result), [1, 2, 3, 4, 0x65, 0x37])
})

test('arrayBuffer returns the bytes of the stream', async (t) => {
  const result = await consumers.arrayBuffer(Readable.from([bytes([1]), new ArrayBuffer(2)]))

  t.ok(result instanceof ArrayBuffer)
  t.alike(Array.from(new Uint8Array(result)), [1, 0, 0])
})

test('buffer returns the bytes of the stream as a Buffer', async (t) => {
  const result = await consumers.buffer(Readable.from(['ab']))

  t.ok(Buffer.isBuffer(result))
  t.is(result.toString(), 'ab')
})

test('consumers read web streams and async iterables', async (t) => {
  const web = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes([0x61]))
      controller.close()
    }
  })

  async function* iterable() {
    yield 'b'
    yield bytes([0x63])
  }

  t.is(await consumers.text(web), 'a')
  t.is(await consumers.text(iterable()), 'bc')
})

function bytes(array) {
  return new Uint8Array(array)
}
