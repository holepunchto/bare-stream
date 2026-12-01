const StreamError = require('./errors')
const {
  ACTIVE,
  AUTO_DESTROY,
  DONE,
  DESTROYED,
  DESTROYING,
  DESTROY_STATUS,
  OPENING,
  OPEN_STATUS,
  READ_PRIMARY,
  READ_PRIMARY_STATUS,
  WRITE_PRIMARY,
  WRITE_PRIMARY_STATUS,
  WRITE_WRITING
} = require('./constants')
const { kState, kError } = require('./symbols')

exports.updateLifecycle = updateLifecycle
exports.updateStream = updateStream
exports.callHook = callHook

function updateLifecycle(stream) {
  if ((stream[kState] & AUTO_DESTROY) === DONE) stream[kState] |= DESTROYING

  // Destroying waits for a write in progress, so that _destroy never releases
  // what the write still uses.
  if ((stream[kState] & DESTROY_STATUS) === DESTROYING) {
    if ((stream[kState] & (ACTIVE | WRITE_WRITING)) === 0) {
      const ws = stream._writableState
      if (ws !== null) ws.discard(stream[kError] || StreamError.STREAM_DESTROYED())

      stream[kState] |= ACTIVE
      callHook((cb) => stream._destroy(stream[kError], cb), afterDestroy.bind(stream))
    }
    return
  }

  if ((stream[kState] & OPEN_STATUS) === OPENING) {
    stream[kState] = (stream[kState] | ACTIVE) & ~OPENING
    callHook((cb) => stream._open(cb), afterOpen.bind(stream))
  }
}

function afterOpen(err) {
  const stream = this

  if (err) stream.destroy(err)

  try {
    if ((stream[kState] & DESTROYING) === 0) {
      if ((stream[kState] & READ_PRIMARY_STATUS) === 0) stream[kState] |= READ_PRIMARY
      if ((stream[kState] & WRITE_PRIMARY_STATUS) === 0) stream[kState] |= WRITE_PRIMARY

      stream.emit('open')
    }
  } finally {
    stream[kState] &= ~ACTIVE

    updateStream(stream)
  }
}

// A stream with neither side has no state to update, so its lifecycle is
// updated directly.
function updateStream(stream) {
  const rs = stream._readableState
  const ws = stream._writableState

  if (ws !== null) ws.kick()
  if (rs !== null) rs.kick()
  if (rs === null && ws === null) updateLifecycle(stream)
}

function afterDestroy(err) {
  const stream = this

  if ((stream[kState] & DESTROYED) !== 0) return

  // The error the stream was destroyed with wins over one from the hook.
  if (err && !stream[kError]) stream[kError] = err
  err = stream[kError]

  stream[kState] |= DESTROYED

  queueMicrotask(() => emitClose(stream, err))
}

function emitClose(stream, err) {
  try {
    if (err) stream._emitError(err)
  } finally {
    stream.emit('close')
  }
}

// A throw before the callback runs fails the hook, while a throw from what the
// callback runs, such as a listener, propagates.
function callHook(hook, cb) {
  let called = false

  const done = (err, data) => {
    if (called) return
    called = true
    cb(err, data)
  }

  try {
    hook(done)
  } catch (err) {
    if (called) throw err
    done(err)
  }
}
