// Worker-only stand-in for iconv-lite 0.4, used by Express's body parser.
//
// iconv-lite 0.4 crashes when bundled for Cloudflare Workers (it sees
// process.versions.node and requires its Node stream extension, which the
// bundler has replaced with an empty module). Express only needs these three
// functions, and the runtime's TextDecoder covers every charset a browser
// sends. Mapped in wrangler.toml under [alias]; Node and Vercel use the real
// package.
'use strict';

function normalize(encoding) {
  return String(encoding || 'utf-8').toLowerCase();
}

function encodingExists(encoding) {
  try {
    new TextDecoder(normalize(encoding));
    return true;
  } catch {
    return false;
  }
}

function getDecoder(encoding) {
  const decoder = new TextDecoder(normalize(encoding));
  return {
    write: (chunk) => decoder.decode(chunk, { stream: true }),
    end: () => decoder.decode(),
  };
}

function decode(buffer, encoding) {
  return new TextDecoder(normalize(encoding)).decode(buffer);
}

module.exports = { encodingExists, getDecoder, decode };
