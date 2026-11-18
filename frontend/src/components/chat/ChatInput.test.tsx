import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ChatInput from './ChatInput'

function setup() {
  const onSubmit = vi.fn()
  const user = userEvent.setup()
  render(<ChatInput namespace="test-ns" onSubmit={onSubmit} />)
  const input = screen.getByRole('textbox', { name: '질문 입력' })
  const run = screen.getByRole('button', { name: /run/ })
  return { onSubmit, user, input, run }
}

describe('ChatInput', () => {
  it('비어 있으면 run 비활성', () => {
    const { run } = setup()
    expect(run).toBeDisabled()
    expect(screen.getByText('0/1000')).toBeInTheDocument()
    expect(screen.getByText(/비어 있거나 공백만 있으면 실행 버튼이 꺼져요/)).toBeInTheDocument()
  })

  it('공백만 있으면 run 비활성', async () => {
    const { user, input, run } = setup()
    await user.type(input, '   ')
    expect(run).toBeDisabled()
  })

  it('글자를 입력하면 run 활성', async () => {
    const { user, input, run } = setup()
    await user.type(input, 'pod 상태')
    expect(run).toBeEnabled()
    expect(screen.queryByText(/비어 있거나 공백만 있으면/)).not.toBeInTheDocument()
  })

  it('1000자는 허용', async () => {
    const { user, input, run } = setup()
    await user.click(input)
    await user.paste('a'.repeat(1000))
    expect(run).toBeEnabled()
    expect(screen.getByText('1000/1000')).toBeInTheDocument()
  })

  it('1001자는 차단', async () => {
    const { user, input, run } = setup()
    await user.click(input)
    await user.paste('a'.repeat(1001))
    expect(run).toBeDisabled()
    expect(screen.getByText('1001/1000')).toBeInTheDocument()
  })

  it('Enter로 전송하고 입력창을 비운다 (trim 적용)', async () => {
    const { user, input, onSubmit } = setup()
    await user.type(input, '  pod 상태  {Enter}')
    expect(onSubmit).toHaveBeenCalledWith('pod 상태')
    expect(input).toHaveValue('')
  })

  it('Shift+Enter는 전송하지 않는다', async () => {
    const { user, input, onSubmit } = setup()
    await user.type(input, 'pod{Shift>}{Enter}{/Shift}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('비활성 상태에서 Enter는 전송하지 않는다', async () => {
    const { user, input, onSubmit } = setup()
    await user.type(input, '   {Enter}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('focus가 있을 때만 블록 커서가 보인다', async () => {
    const { user, input } = setup()
    await user.click(input)
    expect(screen.getByTestId('block-caret')).toBeInTheDocument()
    await user.tab()
    expect(screen.queryByTestId('block-caret')).not.toBeInTheDocument()
  })

  it('한글 조합 중에는 블록 커서가 조합 글자를 덮는다', async () => {
    const { user, input } = setup()
    await user.click(input)
    fireEvent.compositionStart(input, { data: '' })
    fireEvent.compositionUpdate(input, { data: '하' })
    fireEvent.change(input, { target: { value: '하' } })
    expect(screen.getByTestId('block-caret')).toHaveTextContent('하')

    fireEvent.compositionEnd(input, { data: '하' })
    expect(screen.getByTestId('block-caret')).toHaveTextContent('')
  })

  it('글자 사이로 커서를 옮기면 블록이 뒤 글자를 덮는다', async () => {
    const { user, input } = setup()
    await user.type(input, 'pod{ArrowLeft}{ArrowLeft}')
    expect(screen.getByTestId('block-caret')).toHaveTextContent('o')
  })

  it('run 버튼으로 전송한 뒤에도 입력창에 focus가 남는다', async () => {
    const { user, input, run, onSubmit } = setup()
    await user.type(input, 'pod 상태')
    await user.click(run)
    expect(onSubmit).toHaveBeenCalledWith('pod 상태')
    expect(input).toHaveFocus()
  })

  it('프롬프트에 namespace를 보여주고, 없으면 kubot:~$만 보여준다', () => {
    const { unmount } = render(<ChatInput namespace="test-ns" onSubmit={vi.fn()} />)
    expect(screen.getByText('test-ns@kubot:~$')).toBeInTheDocument()
    unmount()
    render(<ChatInput namespace={null} onSubmit={vi.fn()} />)
    expect(screen.getByText('kubot:~$')).toBeInTheDocument()
  })

  it('sendBlockedHint가 있으면 입력은 되지만 전송되지 않고 안내를 보여준다', async () => {
    const onSubmit = vi.fn()
    const user = userEvent.setup()
    render(<ChatInput namespace={null} sendBlockedHint="보낼 수 없어요" onSubmit={onSubmit} />)
    const input = screen.getByRole('textbox', { name: '질문 입력' })

    await user.type(input, 'backend Pod{Enter}')
    expect(input).toBeEnabled()
    expect(input).toHaveValue('backend Pod')
    expect(screen.getByRole('button', { name: /run/ })).toBeDisabled()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByTestId('input-hint')).toHaveTextContent('보낼 수 없어요')
  })
})
