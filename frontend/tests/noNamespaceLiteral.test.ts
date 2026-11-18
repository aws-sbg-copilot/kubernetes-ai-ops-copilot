// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// 분석 대상 Namespace는 GET /api/config 응답에서만 온다 (docs/contracts.md 2.8).
// 앱 코드에 Namespace 값을 문자열로 적어 기본값·대체값으로 쓰지 않는지 검사한다.
// 제외: 테스트 파일, src/test·src/test-utils(테스트 전용), src/mocks(개발 Mock의 합성 데이터).
const SRC = join(import.meta.dirname, '..', 'src')
const EXCLUDED_DIRS = ['test', 'test-utils', 'mocks']

// 따옴표·백틱으로 감싼 Namespace 후보 값. ('default'는 `export default`와 구분하려고 따옴표 안만 본다)
const NAMESPACE_LITERALS = ['demo', 'default', 'container-1', 'kube-system', 'copilot-system']
const LITERAL_PATTERN = new RegExp(`(['"\`])(${NAMESPACE_LITERALS.join('|')})\\1`)

function appSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return dir === SRC && EXCLUDED_DIRS.includes(entry.name) ? [] : appSourceFiles(path)
    }
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return []
    return [path]
  })
}

describe('Namespace 하드코딩 금지', () => {
  it('검사 패턴이 따옴표 안의 값만 잡는다', () => {
    expect(LITERAL_PATTERN.test(`const ns = 'demo'`)).toBe(true)
    expect(LITERAL_PATTERN.test('namespace: "container-1"')).toBe(true)
    expect(LITERAL_PATTERN.test('export default function App() {}')).toBe(false)
    expect(LITERAL_PATTERN.test(`'demo-app'`)).toBe(false)
  })

  it('앱 코드에 Namespace 문자열 값이 없다 (테스트·Mock 데이터 제외)', () => {
    const files = appSourceFiles(SRC)
    expect(files.length).toBeGreaterThan(0)
    const violations = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line: line.trim(), at: `${relative(SRC, file).replaceAll('\\', '/')}:${i + 1}` }))
        .filter(({ line }) => LITERAL_PATTERN.test(line))
        .map(({ at, line }) => `${at} ${line}`),
    )
    expect(violations).toEqual([])
  })
})
