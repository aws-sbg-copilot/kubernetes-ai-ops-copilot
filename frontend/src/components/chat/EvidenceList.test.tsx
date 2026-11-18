import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Evidence, EvidenceValue } from '../../api/types'
import { EVIDENCE_VISIBLE_COUNT } from '../../lib/evidence'
import { getChatFixture } from '../../test-utils/contractFixtures'
import EvidenceList from './EvidenceList'

const cards = () => screen.queryAllByTestId('evidence-card')
const values = () => screen.queryAllByTestId('evidence-value')
const toggle = () => screen.queryByRole('button', { name: /더 보기|접기/ })

// 테스트 전용 합성 근거
function ev(value: EvidenceValue, field = 'status.phase'): Evidence {
  return { tool: 'get_pod', resource: 'Pod/demo/synthetic-pod', field, value }
}

describe('EvidenceList — 표시', () => {
  it('unhealthy_pods: 제목에 전체 개수를 쓰고 서버 순서대로 카드를 그린다', () => {
    const { evidence } = getChatFixture('unhealthy_pods').response
    render(<EvidenceList evidence={evidence} />)

    expect(
      screen.getByRole('heading', { name: `evidence (${evidence.length}) · 실제 조회 결과` }),
    ).toBeInTheDocument()
    expect(screen.getAllByTestId('evidence-field').map((f) => f.textContent)).toEqual(
      evidence.slice(0, EVIDENCE_VISIBLE_COUNT).map((e) => e.field),
    )
    expect(screen.getAllByText(evidence[0].resource).length).toBeGreaterThan(0)
  })

  it('chat_error_502_with_progress: 5xx 응답의 근거도 그대로 보여주고 OOMKilled를 빨간색으로 강조한다', () => {
    const { evidence } = getChatFixture('chat_error_502_with_progress').response
    render(<EvidenceList evidence={evidence} />)

    expect(cards()).toHaveLength(1)
    expect(toggle()).not.toBeInTheDocument()
    const value = values()[0]
    expect(value).toHaveTextContent('OOMKilled')
    expect(value).toHaveClass('text-k-red')
    expect(value).toHaveAttribute('data-alert', 'true')
  })

  it('긴 field 경로는 원문 그대로 두고 줄바꿈 가능하게 한다', () => {
    const { evidence } = getChatFixture('chat_error_502_with_progress').response
    render(<EvidenceList evidence={evidence} />)
    const field = screen.getByTestId('evidence-field')
    expect(field.textContent).toBe(evidence[0].field)
    expect(field).toHaveClass('break-all')
  })

  it('목록 밖의 값(BackOff, Warning, Unknown)은 강조하지 않는다', () => {
    render(<EvidenceList evidence={[ev('BackOff'), ev('Warning'), ev('Unknown')]} />)
    for (const v of values()) {
      expect(v).not.toHaveClass('text-k-red')
      expect(v).not.toHaveAttribute('data-alert')
    }
  })

  it('value 타입별 표시: null(미관측)은 문자열 "null"·빈 문자열과 구분된다 (합성)', () => {
    render(<EvidenceList evidence={[ev(null), ev('null'), ev('')]} />)
    const [nullValue, nullString, emptyString] = values()

    expect(nullValue).toHaveAttribute('data-value-type', 'null')
    expect(nullValue).toHaveTextContent('null · 미관측')
    expect(nullValue).toHaveClass('text-k-muted')

    expect(nullString).toHaveAttribute('data-value-type', 'string')
    expect(nullString.textContent).toBe('null')

    expect(emptyString).toHaveAttribute('data-value-type', 'string')
    expect(emptyString.textContent).toBe('""')
  })

  it('boolean·number 값을 문자열로 표시한다 (합성)', () => {
    render(<EvidenceList evidence={[ev(true), ev(false), ev(0)]} />)
    const [t, f, zero] = values()
    expect(t.textContent).toBe('true')
    expect(t).toHaveClass('text-k-blue')
    expect(f.textContent).toBe('false')
    expect(zero.textContent).toBe('0')
    expect(zero).toHaveAttribute('data-value-type', 'number')
  })

  it('값을 HTML로 해석하지 않고 텍스트로만 렌더한다 (합성)', () => {
    const html = '<img src=x onerror="alert(1)">'
    const { container } = render(<EvidenceList evidence={[ev(html, html)]} />)
    expect(container.querySelector('img')).toBeNull()
    expect(values()[0].textContent).toBe(html)
  })

  it('warning_events: 빈 배열이면 영역과 제목을 만들지 않는다', () => {
    const { evidence } = getChatFixture('warning_events').response
    expect(evidence).toEqual([])
    const { container } = render(<EvidenceList evidence={evidence} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('EvidenceList — 접기 (4개부터)', () => {
  it('3개 이하이면 모두 보이고 더 보기 버튼이 없다', () => {
    render(<EvidenceList evidence={[ev(1), ev(2), ev(3)]} />)
    expect(cards()).toHaveLength(3)
    expect(toggle()).not.toBeInTheDocument()
  })

  it('4개이면 3개만 보이고 1개는 접힌다', () => {
    render(<EvidenceList evidence={[ev(1), ev(2), ev(3), ev(4)]} />)
    expect(cards()).toHaveLength(3)
    expect(toggle()).toHaveTextContent('1개 더 보기')
  })

  it('oomkilled_diagnosis: 펼치기/접기가 동작하고 aria-expanded가 바뀐다', async () => {
    const user = userEvent.setup()
    const { evidence } = getChatFixture('oomkilled_diagnosis').response
    render(<EvidenceList evidence={evidence} />)

    expect(cards()).toHaveLength(EVIDENCE_VISIBLE_COUNT)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle()).toHaveTextContent(`${evidence.length - EVIDENCE_VISIBLE_COUNT}개 더 보기`)

    await user.click(toggle()!)
    expect(cards()).toHaveLength(evidence.length)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(toggle()).toHaveTextContent('접기')
    expect(screen.getAllByTestId('evidence-field').map((f) => f.textContent)).toEqual(
      evidence.map((e) => e.field),
    )

    await user.click(toggle()!)
    expect(cards()).toHaveLength(EVIDENCE_VISIBLE_COUNT)
  })
})
