// @vitest-environment node
import type { ConfigEnv, UserConfig } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import viteConfig, { createApiProxy, resolveBasePath } from '../vite.config.ts'

type ConfigFn = (env: ConfigEnv) => UserConfig

function buildConfig(basePath: string | undefined): UserConfig {
  if (basePath === undefined) delete process.env.BASE_PATH
  else process.env.BASE_PATH = basePath
  return (viteConfig as ConfigFn)({ command: 'build', mode: 'production' })
}

afterEach(() => {
  delete process.env.BASE_PATH
})

describe('resolveBasePath', () => {
  it.each([
    [undefined, '/'],
    ['', '/'],
    ['/', '/'],
    ['/container-1/', '/container-1/'],
    ['/a/b/', '/a/b/'],
  ])('%j → %s', (raw, expected) => {
    expect(resolveBasePath(raw)).toBe(expected)
  })

  it.each([
    'container-1/', // '/'로 시작하지 않음
    '/container-1', // '/'로 끝나지 않음
    'container-1',
    '//',
    '/a//b/',
    '/ a/',
    'http://example.com/',
    './',
  ])('%j는 거부한다', (raw) => {
    expect(() => resolveBasePath(raw)).toThrow('BASE_PATH')
  })
})

describe('createApiProxy', () => {
  it("base '/'이면 /api 키를 rewrite 없이 쓴다", () => {
    const proxy = createApiProxy('/', 'http://127.0.0.1:1')
    expect(Object.keys(proxy)).toEqual(['/api'])
    expect(proxy['/api'].rewrite).toBeUndefined()
  })

  it('base가 있으면 base 부분만 지우고 /api는 남긴다', () => {
    const proxy = createApiProxy('/container-1/', 'http://127.0.0.1:1')
    expect(Object.keys(proxy)).toEqual(['/container-1/api'])
    const rewrite = proxy['/container-1/api'].rewrite!
    expect(rewrite('/container-1/api/chat')).toBe('/api/chat')
    expect(rewrite('/container-1/api/config')).toBe('/api/config')
  })
})

describe('vite.config.ts', () => {
  it("BASE_PATH가 없으면 base는 '/'", () => {
    expect(buildConfig(undefined).base).toBe('/')
  })

  it('BASE_PATH를 base로 쓴다', () => {
    expect(buildConfig('/container-1/').base).toBe('/container-1/')
  })

  it('잘못된 BASE_PATH면 설정 단계에서 실패한다 (빌드 실패)', () => {
    expect(() => buildConfig('/container-1')).toThrow('BASE_PATH')
  })
})
