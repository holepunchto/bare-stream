exports.bytes = function bytes(chunk) {
  return Array.from(chunk)
}

exports.ascii = function ascii(string) {
  return Array.from(string, (c) => c.charCodeAt(0))
}

exports.record = function record(stream, names) {
  const events = []

  for (const name of names) {
    stream.on(name, () => events.push(name))
  }

  return events
}

exports.errorCode = function errorCode(fn) {
  try {
    fn()
  } catch (err) {
    return err.code
  }

  return null
}

exports.tick = function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

exports.collect = async function collect(stream) {
  const read = []
  for await (const data of stream) read.push(data)
  return read
}

exports.closed = function closed(stream) {
  return new Promise((resolve) => {
    if (isClosed(stream)) resolve()
    else stream.once('close', resolve)
  })
}

// Node.js sets `destroyed` before `close` is emitted and `closed` after, while
// streamx has no `closed` and sets `destroyed` right before `close`.
function isClosed(stream) {
  return 'closed' in stream ? stream.closed && stream.destroyed : stream.destroyed
}

exports.noop = function noop() {}

// Tells a rejection, even one with no reason, apart from a resolved promise.
exports.outcome = function outcome(promise) {
  return promise.then(
    () => 'resolved',
    (err) => err
  )
}

// A seeded random number generator, so randomized tests are repeatable.
exports.prng = function prng(seed) {
  return function () {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

exports.assertAborted = function assertAborted(t, err, reason) {
  t.is(err.code, 'OPERATION_ABORTED')
  t.is(err.cause, reason)
}
