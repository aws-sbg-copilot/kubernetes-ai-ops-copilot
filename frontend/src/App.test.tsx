import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('App', () => {
  it('처음에는 소개 화면이 보인다', () => {
    render(<App />)
    expect(screen.getByText('Kubot · Kubernetes AI Ops Copilot')).toBeInTheDocument()
  })
})
