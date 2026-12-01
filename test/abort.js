const test = require('brittle')
const BareAbortController = require('bare-abort-controller')
const { Readable, addAbortSignal } = require('..')
const { closed, assertAborted } = require('./fixtures')

const controllers = { 'bare-abort-controller': BareAbortController }

if (typeof AbortController !== 'undefined') controllers.global = AbortController

for (const [name, Controller] of Object.entries(controllers)) {
  test(`${name}, abort destroys the stream with an OPERATION_ABORTED error caused by the reason`, async (t) => {
    const controller = new Controller()
    const stream = addAbortSignal(controller.signal, new Readable())
    const reason = new Error('reason')
    const error = new Promise((resolve) => stream.once('error', resolve))

    controller.abort(reason)

    assertAborted(t, await error, reason)
  })

  test(`${name}, an already aborted signal destroys the stream right away`, (t) => {
    const controller = new Controller()
    const reason = new Error('reason')

    controller.abort(reason)

    let err = null

    addAbortSignal(controller.signal, { destroy: (e) => (err = e) })

    assertAborted(t, err, reason)
  })
}

test('the abort listener is removed once the stream closes', async (t) => {
  const listeners = new Set()

  const signal = {
    aborted: false,
    reason: undefined,
    addEventListener(name, fn) {
      listeners.add(fn)
    },
    removeEventListener(name, fn) {
      listeners.delete(fn)
    }
  }

  const stream = addAbortSignal(signal, new Readable())

  t.is(listeners.size, 1)

  stream.destroy()

  await closed(stream)

  t.is(listeners.size, 0)
})

test('addAbortSignal does not listen to the signal for a closed stream', async (t) => {
  const stream = new Readable()

  stream.destroy()

  await closed(stream)

  const signal = {
    aborted: false,
    addEventListener() {
      t.fail('listened to the signal')
    },
    removeEventListener() {}
  }

  addAbortSignal(signal, stream)

  t.pass()
})
