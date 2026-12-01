const { test } = require('brittle')
const web = require('bare-stream/web')

const subpaths = {
  'readable-stream': [
    'ReadableStream',
    'ReadableStreamDefaultReader',
    'ReadableStreamDefaultController',
    'isReadableStream',
    'isReadableStreamErrored',
    'isReadableStreamDisturbed'
  ],
  'writable-stream': [
    'WritableStream',
    'WritableStreamDefaultWriter',
    'WritableStreamDefaultController',
    'isWritableStream'
  ],
  'transform-stream': ['TransformStream', 'TransformStreamDefaultController', 'isTransformStream'],
  'queuing-strategy': ['CountQueuingStrategy', 'ByteLengthQueuingStrategy'],
  'text-encoder-stream': ['TextEncoderStream'],
  'text-decoder-stream': ['TextDecoderStream']
}

test('each web stream is available from its own subpath', (t) => {
  for (const [subpath, names] of Object.entries(subpaths)) {
    const exports = require('bare-stream/web/' + subpath)

    for (const name of names) t.is(exports[name], web[name], `${subpath} ${name}`)
  }
})
