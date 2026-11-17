import { describe, expect, it } from 'vitest'
import { apiUrl, gameUrl } from './url'

describe('url 헬퍼', () => {
  it('기본 base(테스트 빌드의 BASE_URL = /)를 사용한다', () => {
    expect(import.meta.env.BASE_URL).toBe('/')
    expect(apiUrl('chat')).toBe('/api/chat')
    expect(apiUrl('config')).toBe('/api/config')
    expect(gameUrl()).toBe('/game/')
  })

  it.each([
    ['/', '/api/chat', '/api/config', '/game/'],
    ['/container-1/', '/container-1/api/chat', '/container-1/api/config', '/container-1/game/'],
    ['/a/b/', '/a/b/api/chat', '/a/b/api/config', '/a/b/game/'],
  ])('base %s', (base, chat, config, game) => {
    expect(apiUrl('chat', base)).toBe(chat)
    expect(apiUrl('config', base)).toBe(config)
    expect(gameUrl(base)).toBe(game)
  })
})
