const { test } = require('brittle')
const { ReadableStream, TextEncoderStream, TextDecoderStream } = require('bare-stream/web')

test('encoder stream encodes strings as UTF-8', async (t) => {
  t.alike(await encode(['h', '\u00e9']), [0x68, 0xc3, 0xa9])
})

test('encoder stream encodes a surrogate pair split across chunks as one character', async (t) => {
  t.alike(await encode(['\ud83d', '\ude00']), [0xf0, 0x9f, 0x98, 0x80])
})

test('encoder stream replaces a lone high surrogate', async (t) => {
  t.alike(await encode(['a\ud83d']), [0x61, 0xef, 0xbf, 0xbd], 'at the end')
  t.alike(await encode(['\ud83d', 'a']), [0xef, 0xbf, 0xbd, 0x61], 'before another character')
})

test('decoder stream decodes a character split across chunks', async (t) => {
  t.alike(await decode(new TextDecoderStream(), [[0xe2, 0x82], [0xac]]), ['\u20ac'])
})

test('decoder stream replaces an incomplete character at the end', async (t) => {
  t.alike(await decode(new TextDecoderStream(), [[0x61, 0xe2, 0x82]]), ['a', '\ufffd'])
})

test('decoder stream removes a byte order mark unless told to keep it', async (t) => {
  const input = [[0xef, 0xbb, 0xbf, 0x61]]

  t.alike(await decode(new TextDecoderStream(), input), ['a'])
  t.alike(await decode(new TextDecoderStream('utf-8', { ignoreBOM: true }), input), ['\ufeffa'])
})

test('decoder stream decodes the encodings of the encoder', async (t) => {
  const stream = new TextDecoderStream('hex')

  t.is(stream.encoding, 'hex')
  t.alike(await decode(stream, [[0xab], [0xcd]]), ['ab', 'cd'])
})

test('decoder stream errors on a chunk that is not bytes', async (t) => {
  const stream = new TextDecoderStream()
  const reading = stream.readable.getReader().read()

  await t.exception.all(stream.writable.getWriter().write('a'), TypeError)
  await t.exception.all(reading, TypeError)
})

test('text streams pipe a stream of strings through bytes and back', async (t) => {
  const source = ReadableStream.from(['h\u00e9', '\ud83d', '\ude00'])

  const chunks = []

  for await (const chunk of source
    .pipeThrough(new TextEncoderStream())
    .pipeThrough(new TextDecoderStream())) {
    chunks.push(chunk)
  }

  t.is(chunks.join(''), 'h\u00e9\ud83d\ude00')
})

async function encode(chunks) {
  const stream = new TextEncoderStream()
  const writer = stream.writable.getWriter()
  const reading = collect(stream.readable)

  for (const chunk of chunks) writer.write(chunk)
  writer.close()

  const bytes = []
  for (const chunk of await reading) bytes.push(...chunk)
  return bytes
}

function decode(stream, chunks) {
  const writer = stream.writable.getWriter()
  const reading = collect(stream.readable)

  for (const chunk of chunks) writer.write(new Uint8Array(chunk))
  writer.close()

  return reading
}

async function collect(readable) {
  const chunks = []
  for await (const chunk of readable) chunks.push(chunk)
  return chunks
}
