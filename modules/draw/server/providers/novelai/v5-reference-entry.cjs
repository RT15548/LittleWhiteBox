'use strict';

// The signed runtime embeds this worker instead of loading files from the checkout.
module.exports = { source: require.resolve('./v5-reference.mjs'), eval: false };
