const { TextEncoder, TextDecoder } = require('bare-encoding')

exports.text = async function text(stream) {
  const decoder = new TextDecoder()

  let result = ''

  for await (const chunk of stream) {
    if (typeof chunk === 'string') {
      result += chunk
    } else if (isBytes(chunk)) {
      result += decoder.decode(chunk, { stream: true })
    } else {
      throw new TypeError('Chunk must be a string, an ArrayBuffer or a view of one')
    }
  }

  return result + decoder.decode()
}

exports.json = async function json(stream) {
  return JSON.parse(await exports.text(stream))
}

exports.bytes = async function bytes(stream) {
  const encoder = new TextEncoder()
  const chunks = []

  let length = 0

  for await (const chunk of stream) {
    const data = isBytes(chunk) ? toUint8Array(chunk) : encoder.encode(`${chunk}`)

    chunks.push(data)
    length += data.byteLength
  }

  const result = new Uint8Array(length)

  let offset = 0

  for (const data of chunks) {
    result.set(data, offset)
    offset += data.byteLength
  }

  return result
}

exports.arrayBuffer = async function arrayBuffer(stream) {
  return (await exports.bytes(stream)).buffer
}

// Runtimes without Buffer, such as React Native, get a Uint8Array instead.
exports.buffer = async function buffer(stream) {
  const result = await exports.bytes(stream)

  return typeof Buffer === 'function' ? Buffer.from(result.buffer) : result
}

function isBytes(value) {
  return ArrayBuffer.isView(value) || value instanceof ArrayBuffer
}

function toUint8Array(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)

  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}
