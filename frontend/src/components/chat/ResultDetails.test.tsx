import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { getChatFixture } from '../../test-utils/contractFixtures'
import ResultDetails from './ResultDetails'

function renderFixture(name: string) {
  const fixture = getChatFixture(name)
  render(<ResultDetails response={fixture.response} />)
  return fixture
}

const headings = () => screen.queryAllByRole('heading').map((h) => h.textContent)

describe('ResultDetails', () => {
  it('oomkilled_diagnosis: tool_calls → evidence → trace_id 순서로 표시한다', () => {
    const { response } = renderFixture('oomkilled_diagnosis')
    expect(headings()).toEqual([
      `tool_calls (${response.tool_calls.length})`,
      `evidence (${response.evidence.length}) · 실제 조회 결과`,
    ])
    const toolCalls = screen.getByRole('region', { name: /tool_calls/ })
    const evidence = screen.getByRole('region', { name: /evidence/ })
    expect(toolCalls.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('trace-id')).toHaveTextContent(response.trace_id)
  })

  it('unhealthy_pods: 문제 Pod 조회 결과의 이력과 근거를 표시한다', () => {
    const { response } = renderFixture('unhealthy_pods')
    expect(screen.getAllByTestId('tool-call')).toHaveLength(response.tool_calls.length)
    expect(screen.getAllByTestId('evidence-card').length).toBeGreaterThan(0)
  })

  it('pod_not_found: 일부 Tool 실패가 error로 표시된다', () => {
    renderFixture('pod_not_found')
    const statuses = screen.getAllByTestId('tool-call').map((r) => r.dataset.status)
    expect(statuses).toContain('error')
    expect(statuses).toContain('success')
  })

  it('readonly_restriction: 이력·근거가 모두 비어 있으면 trace_id만 표시한다', () => {
    const { response } = renderFixture('readonly_restriction')
    expect(headings()).toEqual([])
    expect(screen.getByTestId('trace-id')).toHaveTextContent(response.trace_id)
  })

  it('chat_error_502_with_progress: 5xx에서도 보존된 이력·근거와 trace_id를 표시한다', () => {
    const { response, http_status } = renderFixture('chat_error_502_with_progress')
    expect(http_status).toBe(502)
    expect(response.status).toBe('error')
    expect(screen.getAllByTestId('tool-call')).toHaveLength(response.tool_calls.length)
    expect(screen.getAllByTestId('evidence-card')).toHaveLength(response.evidence.length)
    expect(screen.getByTestId('trace-id')).toHaveTextContent(response.trace_id)
  })

  it.each(['chat_error_504', 'forbidden_namespace'])(
    '%s: 오류 응답에 빈 배열이어도 깨지지 않고 trace_id를 표시한다',
    (name) => {
      const { response } = renderFixture(name)
      expect(response.tool_calls).toEqual([])
      expect(response.evidence).toEqual([])
      expect(headings()).toEqual([])
      expect(screen.getByTestId('trace-id')).toHaveTextContent(response.trace_id)
    },
  )
})
