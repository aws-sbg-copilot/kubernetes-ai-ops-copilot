import { describe, expect, it } from 'vitest'
import type { ChatResult } from '../api/chat'
import type { ErrorChatResponse } from '../api/types'
import { agentFixtures, getChatFixture } from '../test-utils/contractFixtures'
import {
  errorGuide,
  INVALID_RESPONSE_TEXT,
  NETWORK_ERROR_TEXT,
  PARTIAL_RESULT_HINT,
  TIMEOUT_ERROR_TEXT,
} from './errorGuide'

function agentError(name: string): Extract<ChatResult, { kind: 'agent_error' }> {
  const fixture = getChatFixture(name)
  return { kind: 'agent_error', httpStatus: fixture.http_status, response: fixture.response as ErrorChatResponse }
}

const errorFixtures = agentFixtures.filter((f) => f.http_status >= 400)
const NO_RETRY_CODES = ['VALIDATION_ERROR', 'FORBIDDEN_NAMESPACE']

describe('errorGuide: Agent 오류 (fixture 전체)', () => {
  it.each(errorFixtures.map((f) => [f.name] as const))('%s: 제목은 서버 answer, error.message는 쓰지 않음', (name) => {
    const result = agentError(name)
    const guide = errorGuide(result)
    expect(guide.title).toBe(result.response.answer)
    expect(guide.hints.length).toBeGreaterThan(0)
    expect(guide.retryable).toBe(!NO_RETRY_CODES.includes(result.response.error.code))
  })

  it('VALIDATION_ERROR·FORBIDDEN_NAMESPACE는 재시도 불가', () => {
    expect(errorGuide(agentError('validation_blank_question')).retryable).toBe(false)
    expect(errorGuide(agentError('forbidden_namespace')).retryable).toBe(false)
  })

  it('429 TOO_MANY_REQUESTS: 경고 톤, 재시도 가능, 자동 재시도 없음 안내', () => {
    const guide = errorGuide(agentError('chat_error_429'))
    expect(guide).toMatchObject({
      tone: 'warning',
      title: '다른 분석을 처리 중입니다. 잠시 후 다시 시도해주세요.',
      retryable: true,
    })
    expect(guide.hints.join(' ')).toContain('자동으로 다시 보내지 않아요')
  })

  it('5xx에 근거·이력이 있으면 "실패 전까지 확인된 내용" 안내를 붙인다', () => {
    expect(errorGuide(agentError('chat_error_502_with_progress')).hints).toContain(PARTIAL_RESULT_HINT)
    expect(errorGuide(agentError('chat_error_502')).hints).not.toContain(PARTIAL_RESULT_HINT)
  })
})

describe('errorGuide: Agent 밖 오류 (프론트 고정 문구)', () => {
  it('프록시 HTML 403은 FORBIDDEN_NAMESPACE로 보지 않고 본문을 쓰지 않는다', () => {
    const guide = errorGuide({
      kind: 'http_error',
      httpStatus: 403,
      traceId: null,
      contentType: 'text/html',
      bodyPreview: '<html><h1>403 Forbidden</h1></html>',
    })
    expect(guide.title).toBe(NETWORK_ERROR_TEXT)
    expect(JSON.stringify(guide)).not.toMatch(/FORBIDDEN_NAMESPACE|Namespace|<html|<h1/)
    expect(guide.hints.join(' ')).toContain('HTTP 403')
    expect(guide.retryable).toBe(true)
  })

  it('응답 형식 오류: 검증 오류 목록은 보여주지 않는다', () => {
    const guide = errorGuide({
      kind: 'invalid_response',
      httpStatus: 200,
      traceId: null,
      reason: 'schema',
      errors: ['answer: 문자열이 아님'],
    })
    expect(guide.title).toBe(INVALID_RESPONSE_TEXT)
    expect(JSON.stringify(guide)).not.toContain('answer: 문자열이 아님')
    expect(guide.retryable).toBe(true)
  })

  it('네트워크 오류 문구', () => {
    expect(errorGuide({ kind: 'network' })).toEqual({
      tone: 'error',
      title: '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
      hints: [],
      retryable: true,
    })
  })

  it('70초 timeout 문구', () => {
    const guide = errorGuide({ kind: 'timeout', timeoutMs: 70_000 })
    expect(guide.title).toBe(TIMEOUT_ERROR_TEXT)
    expect(guide.title).toBe('응답 대기 시간이 초과되었습니다. 다시 시도해 주세요.')
    expect(guide.hints).toEqual(['70초 동안 응답을 받지 못했어요.'])
    expect(guide.retryable).toBe(true)
  })
})
