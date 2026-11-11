import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('App', () => {
  it('처음에는 소개 화면이 보인다', () => {
    render(<App />)
    expect(screen.getByText('Kubot · Kubernetes AI Ops Copilot')).toBeInTheDocument()
  })

  it('질문을 보내면 질문 줄이 생기고 소개가 사라진다', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(
      screen.getByRole('textbox', { name: '질문 입력' }),
      'backend Pod 상태 알려줘{Enter}',
    )
    expect(screen.getByText('backend Pod 상태 알려줘')).toBeInTheDocument()
    expect(screen.queryByText('Kubot · Kubernetes AI Ops Copilot')).not.toBeInTheDocument()
  })
})
