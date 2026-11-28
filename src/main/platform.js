'use strict';
// The part of a browser's name that says which kind of computer it runs on.
const osToken = (platform) => ({
  darwin: 'Macintosh; Intel Mac OS X 10_15_7',
  linux: 'X11; Linux x86_64',
}[platform] || 'Windows NT 10.0; Win64; x64');

module.exports = { osToken };
