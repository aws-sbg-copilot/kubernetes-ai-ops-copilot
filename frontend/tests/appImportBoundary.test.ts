// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Docker 빌드 컨텍스트는 frontend/뿐이므로 앱 코드가 저장소의 tests/ 나 테스트 전용 헬퍼를
// import하면 빌드가 깨지거나 fixture가 번들에 섞인다. 테스트 파일과 테스트 전용 폴더를 뺀
// src/ 아래 모든 파일(= main.tsx에서 도달할 수 있는 코드의 상위집합)을 검사한다.
const SRC = join(import.meta.dirname, '..', 'src')
const TEST_ONLY_DIRS = ['test', 'test-utils']
const FORBIDDEN = [/tests\/contracts/, /test-utils/]

function appSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return dir === SRC && TEST_ONLY_DIRS.includes(entry.name) ? [] : appSourceFiles(path)
    }
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return []
    return [path]
  })
}

describe('앱 코드 import 경계', () => {
  it('앱 코드는 tests/ 나 test-utils를 import하지 않는다', () => {
    const files = appSourceFiles(SRC)
    expect(files.length).toBeGreaterThan(0)
    const violations = files.filter((file) =>
      FORBIDDEN.some((pattern) => pattern.test(readFileSync(file, 'utf8'))),
    )
    expect(violations.map((f) => relative(SRC, f))).toEqual([])
  })
})
