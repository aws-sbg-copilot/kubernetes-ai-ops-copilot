import { describe, expect, it } from 'vitest'
import { validateChatResponse } from './validate'

// 합성 예시 (contracts.md 2.2 형식)
function answered(): Record<string, unknown> {
  return {
    trace_id: 'b3c1e2f0-0000-4000-8000-000000000001',
    status: 'answered',
    answer: '직전 종료 원인이 OOMKilled로 확인됐습니다.',
    evidence: [
      {
        tool: 'get_pod',
        resource: 'Pod/example/backend-abc123',
        field: 'status.containerStatuses[backend].lastState.terminated.reason',
        value: 'OOMKilled',
      },
    ],
    tool_calls: [
      { tool: 'list_pods', status: 'success' },
      { tool: 'get_pod', status: 'success' },
    ],
  }
}

function errorResponse(): Record<string, unknown> {
  return {
    trace_id: 'b3c1e2f0-0000-4000-8000-000000000002',
    status: 'error',
    answer: 'AI 분석 서비스를 사용할 수 없습니다.',
    evidence: [],
    tool_calls: [],
    error: { code: 'LLM_UNAVAILABLE', message: 'AI 분석 서비스를 사용할 수 없습니다.' },
  }
}

function errorsOf(body: unknown, httpStatus: number): string[] {
  const result = validateChatResponse(body, httpStatus)
  return result.ok ? [] : result.errors
}

describe('validateChatResponse — 정상', () => {
  it('HTTP 200 answered를 통과시킨다', () => {
    const result = validateChatResponse(answered(), 200)
    expect(result.ok).toBe(true)
  })

  it('HTTP 200 insufficient_evidence를 통과시킨다', () => {
    expect(errorsOf({ ...answered(), status: 'insufficient_evidence' }, 200)).toEqual([])
  })

  it('evidence.value의 number/boolean/null을 허용한다', () => {
    const body = answered()
    const base = (body.evidence as Record<string, unknown>[])[0]
    body.evidence = [
      { ...base, value: 3 },
      { ...base, value: true },
      { ...base, value: null },
    ]
    expect(errorsOf(body, 200)).toEqual([])
  })

  it('5xx에서 evidence/tool_calls가 비어 있지 않아도 통과시킨다', () => {
    const body = { ...errorResponse(), evidence: answered().evidence, tool_calls: answered().tool_calls }
    expect(errorsOf(body, 502)).toEqual([])
  })
})

describe('validateChatResponse — 계약 위반을 잡아낸다', () => {
  it('객체가 아닌 본문', () => {
    expect(errorsOf(null, 200)).not.toEqual([])
    expect(errorsOf('<html></html>', 403)).not.toEqual([])
    expect(errorsOf([], 200)).not.toEqual([])
  })

  it.each(['trace_id', 'status', 'answer', 'evidence', 'tool_calls'])('필수 필드 %s 누락', (key) => {
    const body = answered()
    delete body[key]
    expect(errorsOf(body, 200).some((e) => e.startsWith(key))).toBe(true)
  })

  it('잘못된 status enum', () => {
    expect(errorsOf({ ...answered(), status: 'ok' }, 200).some((e) => e.startsWith('status'))).toBe(true)
  })

  it('잘못된 evidence.tool enum', () => {
    const body = answered()
    body.evidence = [{ ...(body.evidence as object[])[0], tool: 'delete_pod' }]
    expect(errorsOf(body, 200)).toContain('evidence[0].tool: 허용되지 않은 Tool 이름')
  })

  it('잘못된 tool_calls.tool / tool_calls.status enum', () => {
    const body = { ...answered(), tool_calls: [{ tool: 'kubectl', status: 'pending' }] }
    const errors = errorsOf(body, 200)
    expect(errors).toContain('tool_calls[0].tool: 허용되지 않은 Tool 이름')
    expect(errors).toContain('tool_calls[0].status: success/error가 아님')
  })

  it('잘못된 error.code enum', () => {
    const body = { ...errorResponse(), error: { code: 'TOO_MANY_REQUESTS', message: 'x' } }
    expect(errorsOf(body, 429)).toContain('error.code: 정의되지 않은 오류 코드')
  })

  it.each([
    ['object', { a: 1 }],
    ['array', ['x']],
    ['NaN', Number.NaN],
  ])('잘못된 evidence.value 타입 (%s)', (_label, value) => {
    const body = answered()
    body.evidence = [{ ...(body.evidence as object[])[0], value }]
    expect(errorsOf(body, 200)).toContain('evidence[0].value: string | number | boolean | null 이 아님')
  })

  it('evidence.value 누락', () => {
    const body = answered()
    const { tool, resource, field } = (body.evidence as Record<string, unknown>[])[0]
    body.evidence = [{ tool, resource, field }]
    expect(errorsOf(body, 200)).toContain('evidence[0].value: 누락')
  })

  it('HTTP 200인데 error가 있음', () => {
    const body = { ...answered(), error: { code: 'INTERNAL_ERROR', message: 'x' } }
    expect(errorsOf(body, 200)).toContain('error: HTTP 200 응답에 error가 있음')
  })

  it('HTTP 200인데 status가 error', () => {
    expect(errorsOf(errorResponse(), 200)).toContain('status: HTTP 200인데 error')
  })

  it('non-2xx인데 status가 error가 아님', () => {
    const body = { ...errorResponse(), status: 'answered' }
    expect(errorsOf(body, 500)).toContain('status: HTTP 500인데 error가 아님')
  })

  it('non-2xx인데 error가 없음', () => {
    const body = errorResponse()
    delete body.error
    expect(errorsOf(body, 503)).toContain('error: HTTP 503 응답에 error가 없음')
  })

  it('non-2xx인데 answer가 비어 있음', () => {
    expect(errorsOf({ ...errorResponse(), answer: '' }, 502)).toContain(
      'answer: 오류 응답의 answer가 비어 있음',
    )
  })
})
