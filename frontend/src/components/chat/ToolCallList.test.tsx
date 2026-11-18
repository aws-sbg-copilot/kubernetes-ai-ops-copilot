import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ToolCall } from '../../api/types'
import { getChatFixture } from '../../test-utils/contractFixtures'
import ToolCallList from './ToolCallList'

const rows = () => screen.queryAllByTestId('tool-call')

describe('ToolCallList', () => {
  it('pod_not_found: 호출 순서대로 표시하고 error를 success와 다르게 보여준다', () => {
    const { tool_calls } = getChatFixture('pod_not_found').response
    render(<ToolCallList toolCalls={tool_calls} />)

    expect(screen.getByRole('heading', { name: `tool_calls (${tool_calls.length})` })).toBeInTheDocument()
    expect(rows().map((r) => r.dataset.status)).toEqual(tool_calls.map((c) => c.status))

    const [errorRow, successRow] = rows()
    expect(within(errorRow).getByText('get_pod')).toBeInTheDocument()
    const errorStatus = within(errorRow).getByText('✗ error')
    expect(errorStatus).toHaveClass('text-k-red')
    expect(errorRow.textContent).not.toContain('✓')
    expect(errorRow.textContent).not.toContain('success')

    expect(within(successRow).getByText('list_pods')).toBeInTheDocument()
    expect(within(successRow).getByText('✓ success')).toHaveClass('text-k-green')
  })

  it('같은 Tool을 여러 번 호출하면 각각 한 줄씩 순번과 함께 표시한다 (합성)', () => {
    const calls: ToolCall[] = [
      { tool: 'get_pod', status: 'error' },
      { tool: 'get_pod', status: 'success' },
      { tool: 'list_events', status: 'success' },
    ]
    render(<ToolCallList toolCalls={calls} />)
    expect(rows()).toHaveLength(3)
    expect(rows().map((r) => r.textContent)).toEqual([
      '01get_pod✗ error',
      '02get_pod✓ success',
      '03list_events✓ success',
    ])
  })

  it('readonly_restriction: 빈 배열이면 영역과 제목을 만들지 않는다', () => {
    const { tool_calls } = getChatFixture('readonly_restriction').response
    expect(tool_calls).toEqual([])
    const { container } = render(<ToolCallList toolCalls={tool_calls} />)
    expect(container).toBeEmptyDOMElement()
  })
})
