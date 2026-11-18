// Namespace 조회 상태별 표시 문구 (시안 p.1 조회 중, p.2 실패). 헤더 칩·scope 줄이 같은 규칙을 쓴다.
// ready일 때만 서버에서 받은 값을 보여주고, 그 밖에는 값 대신 상태 문구를 보여준다(기본값으로 채우지 않음).

import type { NamespaceConfig } from '../hooks/useNamespaceConfig'

export type NamespaceTone = 'value' | 'pending' | 'error'

export interface NamespaceDisplay {
  text: string
  tone: NamespaceTone
}

export const NAMESPACE_LOADING_TEXT = '확인 중...'
export const NAMESPACE_UNAVAILABLE_TEXT = '불러올 수 없음'

export function namespaceDisplay(config: NamespaceConfig): NamespaceDisplay {
  switch (config.status) {
    case 'ready':
      return { text: config.namespace, tone: 'value' }
    case 'loading':
      return { text: NAMESPACE_LOADING_TEXT, tone: 'pending' }
    case 'error':
    case 'forbidden':
      return { text: NAMESPACE_UNAVAILABLE_TEXT, tone: 'error' }
  }
}

/** 질문 전송이 막힌 이유 (입력창 아래 안내). ready면 null */
export function sendBlockedHint(config: NamespaceConfig): string | null {
  switch (config.status) {
    case 'ready':
      return null
    case 'loading':
      return 'Namespace 확인이 끝나야 보낼 수 있어요'
    case 'error':
    case 'forbidden':
      return 'Namespace 정보를 불러와야 보낼 수 있어요'
  }
}
