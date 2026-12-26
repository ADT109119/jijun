// standalone.js 真實 HTTP 冒煙測試
// 需要 Node.js >= 22.5（node:sqlite），子程序使用與測試相同的 node 執行檔
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'

const workdir = mkdtempSync(join(tmpdir(), 'jijun-selfhost-'))
const standalonePath = join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'standalone.js')
mkdirSync(join(workdir, 'data'), { recursive: true })
mkdirSync(join(workdir, 'dist'), { recursive: true })
writeFileSync(join(workdir, 'dist', 'index.html'), '<html><body>JIJUN_STATIC_OK</body></html>')
writeFileSync(join(workdir, 'dist', 'asset.js'), 'console.log("asset")')

const port = 8791
const child = execFile(
  process.execPath,
  [standalonePath],
  {
    cwd: workdir,
    timeout: 30000,
    maxBuffer: 1024 * 1024,
    env: {
      ...process.env,
      SELF_HOST_ADMIN_TOKEN: 'bootstrap-pin123',
      DISABLE_GOOGLE_OAUTH: '1',
      PORT: String(port),
      SELF_HOST_DB_PATH: './data/test.db',
      SELF_HOST_STATIC_DIR: './dist',
    },
  },
  (err, stdout, stderr) => {
    if (err) {
      console.log('process exited early:', err.message)
    }
    console.log('--- stdout ---\n' + stdout)
    console.log('--- stderr ---\n' + stderr)
  }
)

const base = `http://localhost:${port}`
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function get(path, token) {
  const r = await fetch(base + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  const headers = {}
  r.headers.forEach((v, k) => { headers[k] = v })
  return { status: r.status, text: await r.text(), headers }
}
async function post(path, body, token) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch (_) {}
  return { status: r.status, json, text }
}

let passed = 0, failed = 0
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + name) }
  else { failed++; console.log('  FAIL  ' + name, extra ?? '') }
}

try {
  // 等 server 起來
  let up = false
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    try {
      const r = await get('/api/health')
      if (r.status === 200) { up = true; break }
    } catch (_) {}
  }
  check('server 啟動 + /api/health', up, 'no health')
  const health = await get('/api/health')
  check('health.selfHosted=true', JSON.parse(health.text).selfHosted === true, health.text)

  // 靜態伺服
  const idx = await get('/')
  check('靜態 index.html', idx.status === 200 && idx.text.includes('JIJUN_STATIC_OK'), idx.text.slice(0, 80))
  check('靜態 index.html 帶 meta robots noindex', idx.text.includes('<meta name="robots" content="noindex, nofollow" />'))
  check('靜態 index.html 帶 x-robots-tag', idx.headers['x-robots-tag'] === 'noindex, nofollow')

  const spa = await get('/records')
  check('SPA fallback → index.html', spa.status === 200 && spa.text.includes('JIJUN_STATIC_OK'), spa.status)
  check('SPA fallback 帶 meta robots noindex', spa.text.includes('<meta name="robots" content="noindex, nofollow" />'))

  // 爬蟲控制 (NO_INDEX 預設)
  const robots = await get('/robots.txt')
  check('GET /robots.txt 200', robots.status === 200)
  check('robots.txt 包含 Disallow: /', robots.text.includes('Disallow: /') && robots.text.includes('User-agent: *'))
  check('robots.txt 帶 x-robots-tag', robots.headers['x-robots-tag'] === 'noindex, nofollow')

  // bootstrap admin (admin / bootstrap-pin123)
  const login = await post('/api/selfhost/login', { username: 'admin', pin: 'bootstrap-pin123' })
  check('bootstrap admin 可登入 (admin / SELF_HOST_ADMIN_TOKEN)', login.status === 200 && login.json.token, login.json || login.text)
  const token = login.json?.token

  const badLogin = await post('/api/selfhost/login', { username: 'admin', pin: 'wrong' })
  check('錯誤 PIN → 401', badLogin.status === 401, badLogin.status)

  // push/pull 走真實 HTTP
  const push = await post('/api/selfhost/push', {
    deviceId: 'dev_http_test_1',
    changes: [{ operation: 'add', storeName: 'records', recordId: 1, data: { uuid: 'u1' }, timestamp: Date.now() }],
  }, token)
  check('HTTP push 200', push.status === 200 && push.json.total === 1, push.json)
  const pull = await get('/api/selfhost/pull', token)
  check('HTTP pull 有 1 裝置 1 變更', pull.status === 200 && JSON.parse(pull.text).devices.length === 1, pull.text)

  // P0-4：跨網域 CORS Preflight (OPTIONS) 於 push / backup / shared 端點必須回 204（絕不可回 401）
  for (const preflightPath of ['/api/selfhost/push', '/api/selfhost/backup', '/api/selfhost/shared']) {
    const optRes = await fetch(`${base}${preflightPath}`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://jijun.the-walking-fish.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, Content-Type',
      },
    })
    check(
      `HTTP OPTIONS ${preflightPath} 回傳 204 並帶 CORS 標頭`,
      optRes.status === 204 && optRes.headers.get('access-control-allow-origin') === '*',
      optRes.status
    )
  }

  // 405 Method Not Allowed 應附帶 CORS 標頭
  const patchRes = await fetch(`${base}/api/health`, {
    method: 'PATCH',
    headers: { Origin: 'https://jijun.the-walking-fish.com' },
  })
  check('HTTP 405 回應附帶 Access-Control-Allow-Origin', patchRes.status === 405 && patchRes.headers.get('access-control-allow-origin') === '*', patchRes.status)

  // 早期 401（無 auth 大於 64KB payload）應附帶 CORS 標頭
  const bigUnauthRes = await fetch(`${base}/api/selfhost/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://jijun.the-walking-fish.com',
    },
    body: 'x'.repeat(70 * 1024),
  })
  check('HTTP 早期 401 回應附帶 CORS 標頭', bigUnauthRes.status === 401 && bigUnauthRes.headers.get('access-control-allow-origin') === '*', bigUnauthRes.status)

  // 畸形 Host 標頭應回 400（而非 500）
  const badHostStatus = await new Promise((resolveStatus, rejectStatus) => {
    import('node:net').then(({ createConnection }) => {
      const sock = createConnection(port, 'localhost', () => {
        sock.write('GET /api/health HTTP/1.1\r\nHost: bad host@evil\r\nConnection: close\r\n\r\n')
      })
      let raw = ''
      sock.on('data', chunk => { raw += chunk.toString('utf8') })
      sock.on('end', () => {
        const m = raw.match(/^HTTP\/1\.1 (\d+)/)
        resolveStatus(m ? Number(m[1]) : 0)
      })
      sock.on('error', rejectStatus)
    })
  })
  check('畸形 Host 標頭回傳 400 Bad Request', badHostStatus === 400, badHostStatus)

  // admin-cli.js set-register 缺少旗標時明確報錯退出
  const adminCliPath = join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'admin-cli.js')
  const cliResult = await new Promise(resolveCli => {
    execFile(
      process.execPath,
      [adminCliPath, 'set-register'],
      {
        cwd: workdir,
        env: { ...process.env, SELF_HOST_DB_PATH: './data/test.db' },
      },
      err => resolveCli(err ? err.code || 1 : 0)
    )
  })
  check('admin-cli set-register 未帶 --enable/--disable 回傳非零退出碼', cliResult !== 0, cliResult)
} finally {
  child.kill('SIGTERM')
}

console.log(`\n===== ${passed} passed, ${failed} failed =====`)
process.exit(failed > 0 ? 1 : 0)
