const { test } = require('brittle')
const { Readable } = require('..')
const { prng } = require('./fixtures')

test('a readable returns pushed and unshifted chunks in order as its buffer grows and drains', (t) => {
  const stream = new Readable({ objectMode: true, read() {} })
  const expected = []
  const random = prng(1)

  for (let i = 0; i < 100000; i++) {
    const op = random()

    // Push more than read for a while so the buffer grows, then drain it empty.
    const draining = i % 20000 >= 15000

    if (op < (draining ? 0.1 : 0.4)) {
      stream.push(i)
      expected.push(i)
    } else if (op < (draining ? 0.15 : 0.6)) {
      stream.unshift(i)
      expected.unshift(i)
    } else if (stream.read() !== (expected.length === 0 ? null : expected.shift())) {
      return t.fail(`mismatch after ${i} operations`)
    }
  }

  while (expected.length > 0) {
    if (stream.read() !== expected.shift()) return t.fail('mismatch while draining')
  }

  t.is(stream.readableLength, 0)
})
