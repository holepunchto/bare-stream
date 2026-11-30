const Transform = require('./stream/transform')
const Duplex = require('./duplex')

module.exports = Transform(Duplex)
