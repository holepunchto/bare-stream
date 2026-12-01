const StreamError = require('../errors')
const { settle, toError } = require('../async')

// The classic stream takes null as the end, so a null chunk is an error rather
// than a silent end.
exports.read = function read(stream, reader) {
  reader
    .read()
    .then(({ value, done }) => {
      if (value === null && !done) {
        stream.destroy(StreamError.INVALID_ARGUMENT('Stream may not contain null values'))
      } else {
        stream.push(done ? null : value)
      }
    })
    .catch((err) => stream.destroy(toError(err)))
}

exports.cancel = function cancel(stream, reader, err) {
  if (stream.readableEnded) return null

  return reader.cancel(err === null ? undefined : err)
}

// The outcome of cancelling or aborting the web stream does not change how the
// stream was destroyed.
exports.destroyAfter = function destroyAfter(fn, cb) {
  settle(fn, () => cb(null))
}

exports.writerHooks = function writerHooks(writer) {
  let aborting = null

  return {
    write(chunk, encoding, cb) {
      settle(() => writer.write(chunk), cb)
    },
    final(cb) {
      settle(() => writer.close(), cb)
    },
    // Aborting right away fails a write that waits on the web stream, which
    // destroying would otherwise wait for.
    predestroy() {
      if (!this.writableFinished) aborting = writer.abort(this.errored || undefined)
    },
    aborting: () => aborting
  }
}

// Passes on an error of the web stream, even while nothing is read or written.
exports.watch = function watch(stream, readerOrWriter) {
  readerOrWriter.closed.catch((err) => stream.destroy(toError(err)))
}
