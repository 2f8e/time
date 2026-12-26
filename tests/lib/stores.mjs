// Two servers for the tests of docs/DECISIONS.md 46, on this computer, so that the browser's CORS checks are the real
// ones: a bucket that checks every signature on its own (node:crypto), and a folder of a Nextcloud behind an Apache
// that compresses, which adds "-gzip" to the ETag of a GET and does not know that ETag in If-Match.
import http from 'node:http'
import { createHash, createHmac } from 'node:crypto'

export const S3 = { bucket: 'plans', region: 'eu-test-1', key: 'AKTEST', secret: 'test/secret+key' }
export const NC = { key: 'tester', secret: 'app-pass-word' }
const sha = (x) => createHash('sha256').update(x).digest('hex')
const mac = (key, x) => createHmac('sha256', key).update(x).digest()
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** The signature S3 expects, made from what arrived. */
export function signatureOf({ method, path, headers, body, region, secret }) {
  const [address, query = ''] = path.split('?')
  const names = /SignedHeaders=([^,]*)/.exec(headers.authorization)[1]
  const time = headers['x-amz-date']
  const scope = time.slice(0, 8) + '/' + region + '/s3/aws4_request'
  const request = [method, address, query.split('&').sort().join('&'), ...names.split(';').map((n) => n + ':' + headers[n]), '', names, sha(body)].join('\n')
  const key = [region, 's3', 'aws4_request'].reduce(mac, mac('AWS4' + secret, time.slice(0, 8)))
  return createHmac('sha256', key).update(['AWS4-HMAC-SHA256', time, scope, sha(request)].join('\n')).digest('hex')
}

/** → { s3, nextcloud, files, log, opts, close() }. `opts`: careless (no notice of If-Match and If-None-Match), shut (no CORS), blind (503 to a HEAD), undeletable (CORS without DELETE). */
export async function startStores() {
  const files = new Map() // path → { text, tag, at }
  const log = []
  const opts = { careless: false, shut: false, blind: false, undeletable: false }
  let n = 0
  const serve = (kind) => http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const path = req.url.split('?')[0]
    const cors = opts.shut ? {} : { 'access-control-allow-origin': kind === 's3' ? '*' : 'null', 'access-control-expose-headers': 'ETag, Last-Modified' }
    const answer = (status, headers = {}, text = '') => {
      if (req.method !== 'OPTIONS') log.push({ kind, method: req.method, path, status, match: req.headers['if-match'] })
      res.writeHead(status, { ...cors, ...headers })
      res.end(req.method === 'HEAD' ? '' : text)
    }
    const refuse = (status, code) => answer(status, {}, '<Error><Code>' + code + '</Code></Error>')
    if (req.method === 'OPTIONS') return answer(204, { 'access-control-allow-methods': 'GET, HEAD, PUT, PROPFIND' + (opts.undeletable ? '' : ', DELETE'), 'access-control-allow-headers': 'authorization, content-type, if-match, if-none-match, depth, x-amz-date, x-amz-content-sha256' })
    if (kind === 's3') {
      const auth = String(req.headers.authorization)
      if (!auth.includes('Credential=' + S3.key + '/')) return refuse(403, 'InvalidAccessKeyId')
      if (req.headers['x-amz-content-sha256'] !== sha(body)) return refuse(400, 'XAmzContentSHA256Mismatch')
      if (!auth.endsWith('Signature=' + signatureOf({ method: req.method, path: req.url, headers: req.headers, body, ...S3 }))) return refuse(403, 'SignatureDoesNotMatch')
      if (!path.startsWith('/' + S3.bucket)) return refuse(404, 'NoSuchBucket')
    } else if (req.headers.authorization !== 'Basic ' + Buffer.from(NC.key + ':' + NC.secret).toString('base64')) return answer(401)

    const under = (folder) => [...files].filter(([p]) => p.startsWith(folder) && !p.slice(folder.length).includes('/'))
    if (kind === 's3' && path === '/' + S3.bucket) {
      const prefix = new URLSearchParams(req.url.split('?')[1]).get('prefix') || ''
      return answer(200, {}, '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' + under(encodeURI('/' + S3.bucket + '/' + prefix)).map(([p, f]) => '<Contents><Key>' + esc(decodeURIComponent(p.slice(S3.bucket.length + 2))) + '</Key><LastModified>' + new Date(f.at).toISOString() + '</LastModified><Size>' + f.text.length + '</Size></Contents>').join('') + '</ListBucketResult>')
    }
    if (req.method === 'PROPFIND') {
      if (path !== '/remote.php/dav/files/tester/') return answer(404)
      return answer(207, {}, '<d:multistatus xmlns:d="DAV:"><d:response><d:href>' + path + '</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>' + under(path).map(([p, f]) => '<d:response><d:href>' + esc(p) + '</d:href><d:propstat><d:prop><d:getlastmodified>' + new Date(f.at).toUTCString() + '</d:getlastmodified><d:resourcetype/></d:prop></d:propstat></d:response>').join('') + '</d:multistatus>')
    }
    if (opts.blind && req.method === 'HEAD') return answer(503)
    const file = files.get(path)
    if (req.method === 'PUT') {
      if (req.headers['if-none-match'] === '*' && file && !opts.careless) return refuse(412, 'PreconditionFailed')
      if (req.headers['if-match'] && !opts.careless && (!file || file.tag !== req.headers['if-match'])) return refuse(412, 'PreconditionFailed')
      const made = { text: body.toString('utf8'), tag: '"t' + ++n + '"', at: Date.now() }
      files.set(path, made)
      return answer(kind === 's3' ? 200 : 204, { etag: made.tag })
    }
    if (req.method === 'DELETE') return files.delete(path) || kind === 's3' ? answer(204) : refuse(404, 'NoSuchKey')
    if (!file) return refuse(404, 'NoSuchKey')
    const tag = kind === 'nextcloud' && req.method === 'GET' ? file.tag.replace(/"$/, '-gzip"') : file.tag
    answer(200, { etag: tag, 'last-modified': new Date(file.at).toUTCString() }, file.text)
  })
  const servers = [serve('s3'), serve('nextcloud')]
  await Promise.all(servers.map((s) => new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))))
  const [s3, nextcloud] = servers.map((s) => 'http://127.0.0.1:' + s.address().port)
  return { s3, nextcloud, files, log, opts, close: () => servers.forEach((s) => (s.closeAllConnections(), s.close())) }
}
