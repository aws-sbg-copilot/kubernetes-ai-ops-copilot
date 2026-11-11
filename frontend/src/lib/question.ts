export const MAX_QUESTION_LENGTH = 1000

// Python len()과 같게 코드 포인트 단위로 센다. (JS .length는 이모지를 2글자로 셈)
export function countChars(text: string): number {
  return [...text].length
}

export interface QuestionCheck {
  length: number // trim 후 글자 수 (화면 표시용)
  tooLong: boolean // 1000자 초과 → 숫자 빨간색
  canSubmit: boolean
}

export function checkQuestion(raw: string): QuestionCheck {
  const length = countChars(raw.trim())
  const tooLong = length > MAX_QUESTION_LENGTH
  return { length, tooLong, canSubmit: length >= 1 && !tooLong }
}
