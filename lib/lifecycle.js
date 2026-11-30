const StreamError = require('./errors')
const { callHook } = require('./utils')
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

module.exports = updateLifecycle
module.exports.updateStream = updateStream

function updateLifecycle(stream) {
  if ((stream._state & AUTO_DESTROY) === DONE) stream._state |= DESTROYING

  // Unlike Node.js, destroying waits for a write in progress, so that _destroy
  // never releases what the write still uses.
  if ((stream._state & DESTROY_STATUS) === DESTROYING) {
    if ((stream._state & (ACTIVE | WRITE_WRITING)) === 0) {
      const ws = stream._writableState
      if (ws !== null) ws.discard(stream._error || StreamError.STREAM_DESTROYED())

      stream._state |= ACTIVE
      callHook((cb) => stream._destroy(stream._error, cb), afterDestroy.bind(stream))
    }
    return
  }

  if ((stream._state & OPEN_STATUS) === OPENING) {
    stream._state = (stream._state | ACTIVE) & ~OPENING
    callHook((cb) => stream._open(cb), afterOpen.bind(stream))
  }
}

function afterOpen(err) {
  const stream = this

  if (err) stream.destroy(err)

  try {
    if ((stream._state & DESTROYING) === 0) {
      if ((stream._state & READ_PRIMARY_STATUS) === 0) stream._state |= READ_PRIMARY
      if ((stream._state & WRITE_PRIMARY_STATUS) === 0) stream._state |= WRITE_PRIMARY

      stream.emit('open')
    }
  } finally {
    stream._state &= ~ACTIVE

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

  if ((stream._state & DESTROYED) !== 0) return

  // The error the stream was destroyed with wins over one from the hook.
  if (err && !stream._error) stream._error = err
  err = stream._error

  stream._state |= DESTROYED

  queueMicrotask(() => emitClose(stream, err))
}

function emitClose(stream, err) {
  try {
    if (err) stream._emitError(err)
  } finally {
    stream.emit('close')
  }
}
