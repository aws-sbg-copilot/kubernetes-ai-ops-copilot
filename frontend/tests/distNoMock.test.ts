// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CHAT_STATUSES, ERROR_CODES, TOOL_NAMES } from '../src/api/types.ts'

// 실제 vite.config.ts로 프로덕션 빌드를 임시 폴더에 만들고, Mock(MSW)이 섞이지 않았는지 확인한다.
// VITE_API_MOCK=true를 켜 둔 채로 빌드해도 DEV가 false이므로 Mock이 빠져야 한다.
const FIXTURES_DIR = join(import.meta.dirname, '..', '..', 'tests', 'contracts', 'fixtures')

// fixture 이름 중 계약 값과 같은 것(예: insufficient_evidence는 status 값)은 앱이 정당하게 쓰므로 검사에서 뺀다.
// trace_id는 fixture에만 있는 값이라 모두 검사한다.
const CONTRACT_WORDS: ReadonlySet<string> = new Set([...CHAT_STATUSES, ...ERROR_CODES, ...TOOL_NAMES])

let outDir = ''
let files: { path: string; content: string }[] = []

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? listFiles(path) : [path]
  })
}

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'kubot-dist-'))
  // Vitest는 NODE_ENV=test라 그대로 build()하면 DEV=true인 번들이 나온다. npm run build와 같게 production으로 맞춘다.
  const nodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  process.env.VITE_API_MOCK = 'true'
  try {
    await build({
      configFile: 'vite.config.ts',
      mode: 'production',
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    })
  } finally {
    process.env.NODE_ENV = nodeEnv
    delete process.env.VITE_API_MOCK
  }
  files = listFiles(outDir).map((path) => ({
    path: relative(outDir, path).replaceAll('\\', '/'),
    content: readFileSync(path, 'latin1'),
  }))
}, 120_000)

afterAll(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true })
})

describe('프로덕션 빌드(dist)에 Mock이 없다', () => {
  it('빌드 결과가 만들어졌다', () => {
    expect(files.some((f) => f.path === 'index.html')).toBe(true)
    expect(files.some((f) => f.path.endsWith('.js'))).toBe(true)
  })

  it('mockServiceWorker.js 파일이 없다', () => {
    expect(files.filter((f) => /mockServiceWorker/i.test(f.path)).map((f) => f.path)).toEqual([])
  })

  it.each([
    'mockServiceWorker', // 워커 경로
    'setupWorker', // msw/browser
    '@mswjs', // msw 내부 패키지
    'MSW', // msw 로그 문구 ("[MSW] ...")
    '[mock]', // src/mocks 로그 문구
    'proxy_html_403', // 합성 시나리오 이름
  ])('번들에 %j 문자열이 없다', (needle) => {
    expect(files.filter((f) => f.content.includes(needle)).map((f) => f.path)).toEqual([])
  })

  it('번들에 fixture 내용(이름·trace_id)이 없다', () => {
    const fixtures = readdirSync(FIXTURES_DIR).filter((name) => name.endsWith('.json'))
    expect(fixtures.length).toBeGreaterThan(0)
    const needles = fixtures.flatMap((file) => {
      const fixture = JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8'))
      const name = CONTRACT_WORDS.has(fixture.name) ? null : fixture.name
      return [name, fixture.response?.trace_id].filter((v) => typeof v === 'string')
    })
    const leaks = needles.filter((needle) => files.some((f) => f.content.includes(needle)))
    expect(leaks).toEqual([])
  })
})
