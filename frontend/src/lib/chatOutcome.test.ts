import { describe, expect, it } from 'vitest'
import { getChatFixture } from '../test-utils/contractFixtures'
import { announcement, errorLine, finishedStatus, requestStateOf, type FinishedResult } from './chatOutcome'
import { formatClock, formatSeconds, formatWholeSeconds, progressRatio } from './elapsed'

function okResult(name: string): FinishedResult {
  const { http_status, response } = getChatFixture(name)
  if (response.status === 'error') throw new Error('200 fixture가 아님')
  return { kind: 'ok', httpStatus: http_status, response }
}

function agentError(name: string): FinishedResult {
  const { http_status, response } = getChatFixture(name)
  if (response.status !== 'error') throw new Error('오류 fixture가 아님')
  return { kind: 'agent_error', httpStatus: http_status, response }
}

describe('requestStateOf', () => {
  it.each([
    ['pod_health_check', 'success'],
    ['insufficient_evidence', 'insufficient'],
  ])('%s → %s', (name, expected) => {
    expect(requestStateOf(okResult(name))).toBe(expected)
  })

  it('ok가 아니면 error', () => {
    expect(requestStateOf({ kind: 'network' })).toBe('error')
    expect(requestStateOf(agentError('chat_error_502'))).toBe('error')
  })
})

describe('errorLine (시안 p.12~20 첫 줄)', () => {
  it('ok는 null', () => {
    expect(errorLine(okResult('pod_health_check'), 1000)).toBeNull()
  })

  it('Agent 오류: "✗ error · CODE" + "HTTP xxx · n.ns"', () => {
    expect(errorLine(agentError('forbidden_namespace'), 100)).toEqual({
      badge: '✗ error · FORBIDDEN_NAMESPACE',
      meta: 'HTTP 403 · 0.1s',
    })
  })

  it('Agent 오류에 Tool 호출이 있으면 개수를 붙인다 (p.17)', () => {
    const line = errorLine(agentError('chat_error_502_with_progress'), 4700)
    expect(line?.meta).toBe('HTTP 502 · 4.7s · 1 tool calls')
  })

  it.each<[FinishedResult, string, string]>([
    [{ kind: 'network' }, '✗ 연결 오류', '응답 없음 · 0.3s'],
    [{ kind: 'timeout', timeoutMs: 70_000 }, '✗ 응답 시간 초과', '응답 없음 · 0.3s'],
    [
      { kind: 'invalid_response', httpStatus: 200, traceId: null, reason: 'schema', errors: [] },
      '✗ 응답 형식 오류',
      'HTTP 200 · 0.3s',
    ],
    [
      { kind: 'http_error', httpStatus: 502, traceId: null, contentType: 'text/html', bodyPreview: '' },
      '✗ HTTP 오류',
      'HTTP 502 · 0.3s',
    ],
    [{ kind: 'public_disabled', httpStatus: 403 }, '✗ 공개 데모 · AI 진단 비활성', 'HTTP 403 · 0.3s'],
  ])('%j', (result, badge, meta) => {
    expect(errorLine(result, 300)).toEqual({ badge, meta })
  })
})

describe('finishedStatus (상태줄)', () => {
  it('answered 12.4s + trace', () => {
    const result = okResult('pod_health_check')
    const status = finishedStatus(result, 12_400)
    expect(status.text).toBe('answered 12.4s')
    expect(status.tone).toBe('success')
    expect(status.detail).toMatch(/^trace /)
  })

  it('insufficient_evidence 10.3s', () => {
    expect(finishedStatus(okResult('insufficient_evidence'), 10_300).text).toBe('insufficient_evidence 10.3s')
  })

  it.each<[FinishedResult, string, string | null]>([
    [{ kind: 'network' }, 'network error', 'no response'],
    [{ kind: 'timeout', timeoutMs: 70_000 }, 'client timeout 70s', 'no response'],
    [
      { kind: 'invalid_response', httpStatus: 200, traceId: 't-1', reason: 'json_parse', errors: [] },
      'invalid response',
      'trace t-1',
    ],
    [{ kind: 'public_disabled', httpStatus: 403 }, 'error 403', null],
  ])('%j', (result, text, detail) => {
    const status = finishedStatus(result, 0)
    expect(status).toMatchObject({ text, tone: 'error', detail })
  })

  it('Agent 오류는 error {HTTP 상태} + trace', () => {
    expect(finishedStatus(agentError('chat_error_504'), 0).text).toBe('error 504')
  })
})

describe('announcement', () => {
  it('결과 종류를 짧게 알린다', () => {
    expect(announcement(okResult('pod_health_check'))).toContain('answered')
    expect(announcement(okResult('insufficient_evidence'))).toContain('insufficient_evidence')
    expect(announcement({ kind: 'network' })).toBe('요청이 실패했어요 · 연결 오류')
  })
})

describe('elapsed 표시', () => {
  it.each([
    [0, '0.0s', '00:00', '0s'],
    [8_300, '8.3s', '00:08', '8s'],
    [12_400, '12.4s', '00:12', '12s'],
    [75_000, '75.0s', '01:15', '75s'],
  ])('%d ms', (ms, seconds, clock, whole) => {
    expect(formatSeconds(ms)).toBe(seconds)
    expect(formatClock(ms)).toBe(clock)
    expect(formatWholeSeconds(ms)).toBe(whole)
  })

  it('진행 바는 60초 기준 비율이고 1을 넘지 않는다', () => {
    expect(progressRatio(0)).toBe(0)
    expect(progressRatio(30_000)).toBe(0.5)
    expect(progressRatio(70_000)).toBe(1)
  })
})
