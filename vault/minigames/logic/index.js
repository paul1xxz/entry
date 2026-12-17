'use strict';
// Node entry: loads every game module and returns the registry.
require('./turn');
require('./realtime');
require('./party');
module.exports = require('./core');
