import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TraceId from './TraceId'

const TRACE = 'a6c481f9-6383-4027-8ef7-a9a13e6e4fb4' // 합성 값
const copyButton = () => screen.getByRole('button', { name: 'trace_id 복사' })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('TraceId', () => {
  it('trace_id를 표시한다', () => {
    render(<TraceId traceId={TRACE} />)
    expect(screen.getByTestId('trace-id')).toHaveTextContent(TRACE)
  })

  it('copy 버튼을 누르면 trace_id가 클립보드에 복사되고 "복사됨"을 보여준다', async () => {
    const user = userEvent.setup() // navigator.clipboard를 테스트용으로 대체한다
    render(<TraceId traceId={TRACE} />)

    await user.click(copyButton())

    expect(await navigator.clipboard.readText()).toBe(TRACE)
    expect(screen.getByRole('status')).toHaveTextContent('복사됨')
  })

  it('클립보드 쓰기가 실패하면 "복사 실패"를 보여준다', async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    render(<TraceId traceId={TRACE} />)

    await user.click(copyButton())

    expect(screen.getByRole('status')).toHaveTextContent('복사 실패')
    expect(screen.getByRole('status')).not.toHaveTextContent('복사됨')
  })

  it('클립보드 API가 없는 환경(비보안 HTTP)에서는 "복사 실패"를 보여준다', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    try {
      render(<TraceId traceId={TRACE} />)
      fireEvent.click(copyButton())
      expect(await screen.findByText(/복사 실패/)).toBeInTheDocument()
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
})
