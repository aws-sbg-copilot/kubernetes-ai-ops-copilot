// 입력창 아래 안내 문구 (시안 p.3~20 입력 영역).

export const BASE_HINT = 'enter 실행 · shift+enter 줄바꿈'
export const EMPTY_HINT = `${BASE_HINT} · 비어 있거나 공백만 있으면 실행 버튼이 꺼져요`

// 대화가 하나라도 있으면 (시안 p.11). 대화 기록은 React state에만 있다.
export const HISTORY_HINT = `${BASE_HINT} · 새로고침하면 대화 기록이 지워져요`

// 요청 중 (시안 p.6)
export const RUNNING_HINT = '요청 중에는 다시 보낼 수 없어요'

// 오류로 끝나 질문을 입력창에 다시 채웠을 때 (시안 p.12~20)
export const REFILLED_HINT = '보낸 질문은 입력창에 남아 있어요'
