const { TextDecoder } = require('bare-encoding')
const { TransformStream } = require('./transform-stream')

// https://encoding.spec.whatwg.org/#interface-textdecoderstream
exports.TextDecoderStream = class TextDecoderStream {
  constructor(label = 'utf-8', opts = {}) {
    const decoder = new TextDecoder(label, opts)

    this._decoder = decoder

    this._transform = new TransformStream({
      // https://encoding.spec.whatwg.org/#decode-and-enqueue-a-chunk
      transform(chunk, controller) {
        if (!ArrayBuffer.isView(chunk) && !(chunk instanceof ArrayBuffer)) {
          throw new TypeError('Chunk must be an ArrayBuffer or a view of one')
        }

        const value = decoder.decode(chunk, { stream: true })
        if (value !== '') controller.enqueue(value)
      },

      // https://encoding.spec.whatwg.org/#flush-and-enqueue
      flush(controller) {
        const value = decoder.decode()
        if (value !== '') controller.enqueue(value)
      }
    })
  }

  get [Symbol.toStringTag]() {
    return 'TextDecoderStream'
  }

  get encoding() {
    return this._decoder.encoding
  }

  // Decoding always replaces invalid input, as the decoder has no fatal mode.
  get fatal() {
    return false
  }

  get ignoreBOM() {
    return this._decoder.ignoreBOM
  }

  get readable() {
    return this._transform.readable
  }

  get writable() {
    return this._transform.writable
  }
}
