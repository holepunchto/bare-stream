const { TextEncoder } = require('bare-encoding')
const { TransformStream } = require('./transform-stream')

// https://encoding.spec.whatwg.org/#interface-textencoderstream
exports.TextEncoderStream = class TextEncoderStream {
  constructor() {
    const encoder = new TextEncoder()

    let pending = ''

    this._transform = new TransformStream({
      // A high surrogate at the end of a chunk waits for the low surrogate that
      // starts the next one.
      // https://encoding.spec.whatwg.org/#encode-and-enqueue-a-chunk
      transform(chunk, controller) {
        let input = pending + `${chunk}`

        pending = ''

        const last = input.charCodeAt(input.length - 1)

        if (last >= 0xd800 && last <= 0xdbff) {
          pending = input[input.length - 1]
          input = input.slice(0, -1)
        }

        if (input.length > 0) controller.enqueue(encoder.encode(input))
      },

      // https://encoding.spec.whatwg.org/#encode-and-flush
      flush(controller) {
        if (pending !== '') controller.enqueue(encoder.encode(pending))
      }
    })
  }

  get [Symbol.toStringTag]() {
    return 'TextEncoderStream'
  }

  get encoding() {
    return 'utf-8'
  }

  get readable() {
    return this._transform.readable
  }

  get writable() {
    return this._transform.writable
  }
}
