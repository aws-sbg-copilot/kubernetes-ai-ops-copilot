// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Docker 빌드 컨텍스트는 frontend/뿐이므로 앱 코드가 저장소의 tests/ 나 테스트 전용 헬퍼를
// import하면 빌드가 깨지거나 fixture가 번들에 섞인다. 테스트 파일과 테스트 전용 폴더를 뺀
// src/ 아래 모든 파일(= main.tsx에서 도달할 수 있는 코드의 상위집합)을 검사한다.
//
// 예외: src/mocks/ (개발 전용 MSW). fixture를 읽어야 하므로 tests/contracts를 참조한다.
// 대신 앱 코드는 mocks를 main.tsx의 dynamic import(DEV && VITE_API_MOCK 조건)로만 불러야 하고,
// 빌드 결과에 Mock이 없는지는 tests/distNoMock.test.ts가 확인한다.
const SRC = join(import.meta.dirname, '..', 'src')
const TEST_ONLY_DIRS = ['test', 'test-utils']
const DEV_MOCK_DIR = 'mocks'
const FORBIDDEN = [/tests\/contracts/, /test-utils/]

// 정적 import/export ... from '...mocks/...'
const STATIC_MOCKS_IMPORT = /(?:import|export)\s[^'"]*from\s*['"][^'"]*\/mocks\//
const ALLOWED_DYNAMIC_MOCKS_IMPORT = "import('./mocks/browser')"

function sourceFiles(dir: string, skipDirs: string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return dir === SRC && skipDirs.includes(entry.name) ? [] : sourceFiles(path, skipDirs)
    }
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return []
    return [path]
  })
}

const appSourceFiles = () => sourceFiles(SRC, [...TEST_ONLY_DIRS, DEV_MOCK_DIR])
const rel = (file: string) => relative(SRC, file).replaceAll('\\', '/')

describe('앱 코드 import 경계', () => {
  it('앱 코드는 tests/ 나 test-utils를 import하지 않는다 (src/mocks 제외)', () => {
    const files = appSourceFiles()
    expect(files.length).toBeGreaterThan(0)
    const violations = files.filter((file) =>
      FORBIDDEN.some((pattern) => pattern.test(readFileSync(file, 'utf8'))),
    )
    expect(violations.map(rel)).toEqual([])
  })

  it('앱 코드는 src/mocks를 정적으로 import하지 않는다', () => {
    const violations = appSourceFiles().filter((file) =>
      STATIC_MOCKS_IMPORT.test(readFileSync(file, 'utf8')),
    )
    expect(violations.map(rel)).toEqual([])
  })

  it('src/mocks를 부르는 곳은 main.tsx의 조건부 dynamic import 하나뿐이다', () => {
    const users = appSourceFiles().filter((file) => readFileSync(file, 'utf8').includes('mocks/'))
    expect(users.map(rel)).toEqual(['main.tsx'])

    const main = readFileSync(join(SRC, 'main.tsx'), 'utf8')
    expect(main).toContain(ALLOWED_DYNAMIC_MOCKS_IMPORT)
    expect(main).toMatch(/import\.meta\.env\.DEV/)
    expect(main).toMatch(/import\.meta\.env\.VITE_API_MOCK === 'true'/)
  })

  it('src/mocks는 test-utils를 import하지 않는다 (개발 서버에서도 실행되는 코드)', () => {
    const mockFiles = sourceFiles(join(SRC, DEV_MOCK_DIR), [])
    expect(mockFiles.length).toBeGreaterThan(0)
    const violations = mockFiles.filter((file) => /test-utils/.test(readFileSync(file, 'utf8')))
    expect(violations.map(rel)).toEqual([])
  })
})
