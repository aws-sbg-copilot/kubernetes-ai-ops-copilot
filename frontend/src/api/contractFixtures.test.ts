import { describe, expect, it } from 'vitest'
import { agentFixtures, getChatFixture } from '../test-utils/contractFixtures'
import { CHAT_STATUSES, ERROR_CODES, TOOL_NAMES, TOOL_STATUSES } from './types'
import { validateChatResponse } from './validate'

describe('계약 enum (docs/contracts.md 2장)', () => {
  it('값이 계약과 일치한다', () => {
    expect(CHAT_STATUSES).toEqual(['answered', 'insufficient_evidence', 'error'])
    expect(TOOL_STATUSES).toEqual(['success', 'error'])
    expect(TOOL_NAMES).toEqual([
      'list_pods',
      'get_pod',
      'get_pod_logs',
      'list_events',
      'get_deployment',
      'get_replicasets',
    ])
    expect([...ERROR_CODES].sort()).toEqual(
      [
        'FORBIDDEN_NAMESPACE',
        'NOT_FOUND',
        'METHOD_NOT_ALLOWED',
        'UNSUPPORTED_MEDIA_TYPE',
        'VALIDATION_ERROR',
        'TOO_MANY_REQUESTS',
        'INTERNAL_ERROR',
        'LLM_UNAVAILABLE',
        'MCP_UNAVAILABLE',
        'REQUEST_TIMEOUT',
      ].sort(),
    )
  })
})

describe('tests/contracts/fixtures/', () => {
  it('fixture를 불러온다 (개수는 하드코딩하지 않음)', () => {
    expect(agentFixtures.length).toBeGreaterThan(0)
    expect(agentFixtures.every((f) => f.file.endsWith('.json'))).toBe(true)
  })

  it('fixture 이름이 겹치지 않는다', () => {
    const names = agentFixtures.map((f) => f.name)
    expect(new Set(names).size).toBe(names.length)
  })

  describe.each(agentFixtures.map((f) => [f.file, f] as const))('%s', (file, fixture) => {
    it('name이 파일명과 일치한다', () => {
      expect(`${fixture.name}.json`).toBe(file)
    })

    it('response가 ChatResponse 계약을 통과한다', () => {
      const result = validateChatResponse(fixture.response, fixture.http_status)
      expect(result.ok ? [] : result.errors).toEqual([])
    })

    it('HTTP 상태와 status·error가 짝이 맞다', () => {
      const response = getChatFixture(fixture.name).response
      if (fixture.http_status === 200) {
        expect(['answered', 'insufficient_evidence']).toContain(response.status)
        expect(response.error).toBeUndefined()
      } else {
        expect(response.status).toBe('error')
        expect(ERROR_CODES).toContain(response.error?.code)
      }
    })
  })

  it('getChatFixture는 없는 이름에 예외를 던진다', () => {
    expect(() => getChatFixture('no_such_fixture')).toThrow('fixture 없음')
  })
})
