'use strict';
// Node entry: loads every game module and returns the registry.
require('./turn');
require('./realtime');
module.exports = require('./core');
