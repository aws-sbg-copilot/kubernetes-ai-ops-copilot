import { describe, expect, it } from 'vitest'
import { checkQuestion } from './question'

describe('checkQuestion', () => {
  it('빈 값은 전송 불가', () => {
    expect(checkQuestion('').canSubmit).toBe(false)
  })
  it('공백만 있으면 전송 불가', () => {
    expect(checkQuestion('   \n  ').canSubmit).toBe(false)
  })
  it('1글자는 전송 가능', () => {
    expect(checkQuestion('a').canSubmit).toBe(true)
  })
  it('1000자는 허용', () => {
    const r = checkQuestion('a'.repeat(1000))
    expect(r.canSubmit).toBe(true)
    expect(r.tooLong).toBe(false)
  })
  it('1001자는 차단', () => {
    const r = checkQuestion('a'.repeat(1001))
    expect(r.canSubmit).toBe(false)
    expect(r.tooLong).toBe(true)
  })
  it('앞뒤 공백은 글자 수에서 뺀다', () => {
    expect(checkQuestion('  ab  ').length).toBe(2)
  })
  it('이모지는 1글자로 센다', () => {
    expect(checkQuestion('😀').length).toBe(1)
  })
})
