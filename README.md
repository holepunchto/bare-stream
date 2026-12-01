# bare-stream

Streaming data for JavaScript. Provides Node.js-style streams that also follow the API of `streamx` (<https://github.com/mafintosh/streamx>), as well as an implementation of the WHATWG Streams Standard.

```
npm i bare-stream
```

## Usage

```js
const { Readable } = require('bare-stream')

const stream = new Readable({
  read(size) {
    // Push data, then push `null` to signal the end
    this.push('hello')
    this.push('world')
    this.push(null)
  }
})

stream.on('data', (data) => console.log(data))
```

The WHATWG streams, including `TextEncoderStream` and `TextDecoderStream`, are available from `bare-stream/web`, and can be installed as globals by importing `bare-stream/global`:

```js
const { ReadableStream } = require('bare-stream/web')

const stream = new ReadableStream({
  start(controller) {
    controller.enqueue('hello')
    controller.close()
  }
})

for await (const chunk of stream) console.log(chunk)
```

To load only the streams a module needs, import them from their own subpath, such as `bare-stream/readable` or `bare-stream/duplex`. These leave out the WHATWG streams, and with them `toWeb()` and `fromWeb()`, which are only available from `bare-stream`.

The WHATWG streams are also available from their own subpaths under `bare-stream/web/`, which load only what those streams need: `readable-stream`, `writable-stream`, `transform-stream`, `queuing-strategy`, `text-encoder-stream` and `text-decoder-stream`. Each exports its classes by name, such as `const { ReadableStream } = require('bare-stream/web/readable-stream')`.

To read a whole stream into one value, use `bare-stream/consumers`, which provides the `text()`, `json()`, `bytes()`, `arrayBuffer()` and `buffer()` functions of `node:stream/consumers`:

```js
const { text } = require('bare-stream/consumers')

console.log(await text(stream))
```

## API

See [`index.d.ts`](index.d.ts) for the stream API, [`web.d.ts`](lib/web.d.ts) for the WHATWG Streams API, [`promises.d.ts`](lib/promises.d.ts) for the promise based `pipeline()`, and [`consumers.d.ts`](lib/consumers.d.ts) for the consumers.

## Lifecycle

- A stream opens on first use, or right away with `eagerOpen: true`. Only a stream with an open hook, given as the `open` option or as an `_open()` method, emits `open`.
- The readable side of a stream only ends once it has been read to the end. A duplex whose readable side is never read stays open.
- Writing after `end()` destroys the stream with a `WRITE_AFTER_END` error.
- An error thrown by the `open`, `predestroy`, `final` or `destroy` hooks destroys the stream with that error.
- A destroyed stream always emits `close`, even if its `error` event has no listener.

## Compatibility

The streams aim to behave like those of `node:stream` and can be used in their place. Other Node.js and `streamx` streams can be piped to and from these streams, and can be passed to `pipeline()` and `finished()`.

## License

Apache-2.0
