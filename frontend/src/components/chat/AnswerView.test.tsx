import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AnalysisChatResponse } from '../../api/types'
import { getChatFixture } from '../../test-utils/contractFixtures'
import AnswerView from './AnswerView'

// fixture의 HTTP 200 응답을 AnswerView props 타입으로 가져온다.
function analysisFixture(name: string): AnalysisChatResponse {
  const { response } = getChatFixture(name)
  if (response.status === 'error') throw new Error(`${name}: HTTP 200 분석 fixture가 아님`)
  return response
}

function renderFixture(name: string) {
  const response = analysisFixture(name)
  render(<AnswerView response={response} />)
  return response
}

const badge = () => screen.getByTestId('status-badge')
const answerText = () => screen.getByTestId('answer-text')
const warning = () => screen.queryByRole('note', { name: '원인 미확정 안내' })

describe('AnswerView — answered', () => {
  it('pod_health_check: 정상 조회도 answered로 표시하고 경고 박스가 없다', () => {
    const response = renderFixture('pod_health_check')
    expect(response.status).toBe('answered')
    expect(badge()).toHaveTextContent('✓ answered')
    expect(warning()).not.toBeInTheDocument()
    expect(answerText().textContent).toBe(response.answer)
  })

  it('tool calls·evidence 개수를 응답에서 세어 표시한다', () => {
    const response = renderFixture('pod_health_check')
    expect(
      screen.getByText(
        `HTTP 200 · ${response.tool_calls.length} tool calls · ${response.evidence.length} evidence`,
      ),
    ).toBeInTheDocument()
  })

  it('pod_list_status: answer의 줄바꿈을 그대로 유지한다', () => {
    const response = renderFixture('pod_list_status')
    expect(response.answer).toContain('\n')
    expect(answerText().textContent).toBe(response.answer)
    expect(answerText()).toHaveClass('whitespace-pre-wrap')
  })
})

describe.each(['insufficient_evidence', 'oomkilled_diagnosis'])(
  'AnswerView — insufficient_evidence (%s)',
  (name) => {
    it('노란 배지와 원인 미확정 경고 박스를 표시한다', () => {
      const response = renderFixture(name)
      expect(response.status).toBe('insufficient_evidence')
      expect(badge()).toHaveTextContent('! insufficient_evidence')
      expect(badge()).toHaveClass('text-k-yellow')
      const box = warning()
      expect(box).toBeInTheDocument()
      expect(
        within(box!).getByText('! 확인된 정보만으로는 원인을 확정할 수 없어요'),
      ).toBeInTheDocument()
      expect(answerText().textContent).toBe(response.answer)
    })

    it('성공 색·체크 아이콘 등 확정 진단 표현을 쓰지 않는다', () => {
      const { container } = render(<AnswerView response={analysisFixture(name)} />)
      expect(container.textContent).not.toContain('✓')
      expect(container.textContent).not.toMatch(/\banswered\b/)
      expect(container.querySelector('[class*="k-green"]')).toBeNull()
    })
  },
)

describe('AnswerView — answer 렌더 방식', () => {
  const base = analysisFixture('pod_health_check')

  it('answer를 HTML로 해석하지 않고 텍스트로만 렌더한다', () => {
    const answer = '<b>굵게</b><img src=x onerror="alert(1)">'
    const { container } = render(<AnswerView response={{ ...base, answer }} />)
    expect(answerText().textContent).toBe(answer)
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it('관측 사실/가능한 원인/권장 조치를 별도 섹션으로 나누지 않는다', () => {
    const answer = '관측 사실\nA입니다.\n가능한 원인\nB일 수 있습니다.\n권장 조치\nC를 확인하세요.'
    render(<AnswerView response={{ ...base, answer }} />)
    const headings = screen.getAllByRole('heading')
    expect(headings.map((h) => h.textContent)).toEqual(['answer'])
    expect(answerText().textContent).toBe(answer)
  })
})
