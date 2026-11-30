const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

exports.from = function from(string) {
  return encoder.encode(string)
}

exports.toString = function toString(bytes) {
  return decoder.decode(bytes)
}
