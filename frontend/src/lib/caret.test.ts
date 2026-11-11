import { describe, expect, it } from 'vitest'
import { getCaretBlock } from './caret'

describe('getCaretBlock', () => {
  it('빈 입력창에서는 맨 앞에 빈 블록', () => {
    expect(getCaretBlock('', 0, 0, null)).toEqual({ index: 0, text: '' })
  })

  it('글자 맨 끝에서는 빈 블록', () => {
    expect(getCaretBlock('pod', 3, 3, null)).toEqual({ index: 3, text: '' })
  })

  it('글자 중간에서는 커서 뒤 글자를 덮는다', () => {
    expect(getCaretBlock('pod', 1, 1, null)).toEqual({ index: 1, text: 'o' })
  })

  it('줄 끝(줄바꿈 앞)에서는 빈 블록', () => {
    expect(getCaretBlock('ab\ncd', 2, 2, null)).toEqual({ index: 2, text: '' })
  })

  it('이모지는 한 글자로 덮는다', () => {
    expect(getCaretBlock('a😀b', 1, 1, null)).toEqual({ index: 1, text: '😀' })
  })

  it('범위를 선택하면 블록을 그리지 않는다', () => {
    expect(getCaretBlock('pod', 0, 2, null)).toBeNull()
  })

  it('한글 조합 중에는 조합 중인 글자를 덮는다', () => {
    expect(getCaretBlock('파드하', 3, 3, { start: 2, text: '하' })).toEqual({ index: 2, text: '하' })
  })

  it('조합 글자가 비면 일반 커서로 돌아간다', () => {
    expect(getCaretBlock('파드', 2, 2, { start: 2, text: '' })).toEqual({ index: 2, text: '' })
  })
})
