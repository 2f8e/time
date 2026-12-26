// Requests to a bucket that speaks the S3 protocol, signed in the page (AWS Signature Version 4). Every request is
// signed on its own, over its method, address, time and the hash of its body; the secret key never leaves the page.
import { PlanfileError } from '../core/errors.js'

const utf8 = new TextEncoder()
const hex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')
const bytesOf = async (body) => (typeof body === 'string' ? utf8.encode(body) : new Response(body).arrayBuffer()) // the engine writes a Blob
const sha256 = async (body) => hex(await crypto.subtle.digest('SHA-256', await bytesOf(body)))
async function hmac(key, text) {
  const made = await crypto.subtle.importKey('raw', typeof key === 'string' ? utf8.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', made, utf8.encode(text))
}

/** Percent-encoding as S3 signs it: everything but letters, digits and - . _ ~ */
export const s3Encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

/** The address of `key` in the bucket (of the bucket itself without one), path style: https://endpoint/bucket/key */
export const s3Address = ({ endpoint, bucket }, key = '') => new URL(endpoint.replace(/\/+$/, '') + '/' + s3Encode(bucket) + (key ? '/' + key.split('/').map(s3Encode).join('/') : ''))

/** The headers that sign one request. `now` is a Date. */
export async function s3Sign({ region, key, secret }, method, url, body = '', now = new Date()) {
  if (!globalThis.crypto || !crypto.subtle) throw new PlanfileError('E_VALIDATION', 'this page came over plain http, where the browser does not let it sign requests: open the file from disk or over https')
  const time = now.toISOString().replace(/[-:]|\.\d+/g, '')
  const scope = time.slice(0, 8) + '/' + region + '/s3/aws4_request'
  const hash = await sha256(body)
  const signed = 'host;x-amz-content-sha256;x-amz-date'
  const query = url.search.slice(1).split('&').sort().join('&') // as it is sent: the caller encodes it with s3Encode
  const request = [method, url.pathname, query, 'host:' + url.host, 'x-amz-content-sha256:' + hash, 'x-amz-date:' + time, '', signed, hash].join('\n')
  let made = 'AWS4' + secret
  for (const part of [...scope.split('/'), ['AWS4-HMAC-SHA256', time, scope, await sha256(request)].join('\n')]) made = await hmac(made, part)
  return { 'x-amz-content-sha256': hash, 'x-amz-date': time, Authorization: 'AWS4-HMAC-SHA256 Credential=' + key + '/' + scope + ', SignedHeaders=' + signed + ', Signature=' + hex(made) }
}
