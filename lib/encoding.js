const { TextEncoder, TextDecoder } = require('bare-encoding')
const StreamError = require('./errors')

// The encodings that bare-encoding accepts, by canonical name, and the names
// that they are reported by. Their index is what a writable side stores as its
// default encoding.
const encodings = ['utf-8', 'utf-16le', 'latin1', 'ascii', 'base64', 'base64url', 'hex']
const names = ['utf8', 'utf16le', 'latin1', 'ascii', 'base64', 'base64url', 'hex']

const encoders = new Map()
const decoders = new Map()

const STREAM = { stream: true }

function encoder(encoding) {
  let result = encoders.get(encoding)

  if (result === undefined) {
    try {
      result = new TextEncoder(encoding)
    } catch {
      throw StreamError.UNKNOWN_ENCODING(`Unsupported encoding '${encoding}'`)
    }

    encoders.set(encoding, result)
  }

  return result
}

exports.encode = function encode(string, encoding) {
  return encoder(encoding).encode(string)
}

exports.encodingIndex = function encodingIndex(encoding) {
  return encodings.indexOf(encoder(encoding).encoding)
}

exports.encodingAt = function encodingAt(index) {
  return names[index]
}

// A decoder keeps a leading byte order mark, as strings decoded from a stream
// are only part of the text.
exports.decoder = function decoder(encoding) {
  encoder(encoding)

  return new TextDecoder(encoding, { ignoreBOM: true })
}

exports.decodePart = function decodePart(decoder, bytes) {
  return decoder.decode(bytes, STREAM)
}

exports.decodeEnd = function decodeEnd(decoder) {
  return decoder.decode()
}

// Decodes bytes on their own, without the state of a stream.
exports.decode = function decode(bytes, encoding) {
  let result = decoders.get(encoding)

  if (result === undefined) {
    result = exports.decoder(encoding)
    decoders.set(encoding, result)
  }

  return result.decode(bytes)
}

// A string written with `decodeStrings: false`, kept with its encoding.
exports.EncodedString = class EncodedString {
  constructor(string, encoding) {
    this.string = string
    this.encoding = encoding
  }
}

exports.toChunk = function toChunk(state, chunk, encoding) {
  if (typeof chunk !== 'string' || state.objectMode) return chunk

  return exports.encode(chunk, encoding || state.defaultEncoding)
}

exports.isTypedArray = function isTypedArray(data) {
  return typeof data === 'object' && data !== null && typeof data.byteLength === 'number'
}

exports.defaultByteLength = function defaultByteLength(data) {
  if (exports.isTypedArray(data)) return data.byteLength
  if (data instanceof exports.EncodedString) return data.string.length
  return 1024
}
