// 입력창에 직접 그리는 cmd 스타일 블록 커서의 위치와 덮을 글자를 계산한다.
// (Chrome은 한글 조합 중에 caret-shape: block을 무시하고 얇은 커서를 그리기 때문)

export interface Composition {
  start: number // 조합이 시작된 위치 (UTF-16 index)
  text: string // 조합 중인 글자 (예: '하')
}

export interface CaretBlock {
  index: number // 블록이 놓일 위치 (UTF-16 index, textarea selectionStart 기준)
  text: string // 블록이 덮을 글자. 빈 문자열이면 글자 없이 빈 블록
}

export function getCaretBlock(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  composition: Composition | null,
): CaretBlock | null {
  // 한글 조합 중: 조합 중인 글자를 블록이 덮는다 (cmd와 동일)
  if (composition && composition.text) {
    return { index: composition.start, text: composition.text }
  }

  // 드래그로 범위를 선택한 상태면 블록 대신 선택 영역을 보여준다
  if (selectionStart !== selectionEnd) return null

  const codePoint = value.codePointAt(selectionStart)
  if (codePoint === undefined) return { index: selectionStart, text: '' } // 맨 끝

  const char = String.fromCodePoint(codePoint)
  // 줄 끝에서는 줄바꿈 문자를 덮지 않고 빈 블록
  return { index: selectionStart, text: char === '\n' ? '' : char }
}
