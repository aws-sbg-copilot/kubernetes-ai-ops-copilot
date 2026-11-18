import { useCallback, useEffect, useState } from 'react'
import { getConfig } from '../api/config'

// 페이지 초기화 시 GET /api/config로 분석 대상 Namespace를 받아 State에 둔다 (docs/contracts.md 2.8).
// - loading   첫 조회·재조회 중. 전송 불가
// - ready     받은 target_namespace를 그대로 저장. 이 상태에서만 전송 가능
// - error     조회 실패. 재조회 가능, 전송 불가
// - public    공개 데모 모드 (403 + X-Kubot-Public-Mode: 1). 재조회 없음, 입력·전송 불가
// 어떤 경우에도 임의 기본값(demo, default 등)으로 대체하지 않는다.

export type NamespaceConfig =
  | { status: 'loading' }
  | { status: 'ready'; namespace: string }
  | { status: 'error' }
  | { status: 'public' }

export interface UseNamespaceConfig {
  config: NamespaceConfig
  /** 질문을 보낼 수 있는지. ready일 때만 true */
  canSend: boolean
  /** error 상태에서만 동작한다 */
  retry: () => void
  /** /api/chat이 공개 listener 403을 돌려줬을 때 공개 모드로 전환한다 (이후 재조회 없음) */
  markPublic: () => void
}

export function useNamespaceConfig(): UseNamespaceConfig {
  const [config, setConfig] = useState<NamespaceConfig>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // StrictMode(개발)에서 effect가 두 번 실행되거나 재조회로 다시 실행되면 이전 요청을 취소한다.
    const controller = new AbortController()
    getConfig({ signal: controller.signal }).then((result) => {
      switch (result.kind) {
        case 'ok':
          setConfig({ status: 'ready', namespace: result.targetNamespace })
          break
        case 'public':
          setConfig({ status: 'public' })
          break
        case 'failed':
          setConfig({ status: 'error' })
          break
        case 'aborted':
          break // 취소한 요청의 결과는 버린다
      }
    })
    return () => controller.abort()
  }, [attempt])

  const canRetry = config.status === 'error'
  const retry = useCallback(() => {
    if (!canRetry) return
    setConfig({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [canRetry])

  const markPublic = useCallback(() => setConfig({ status: 'public' }), [])

  return { config, canSend: config.status === 'ready', retry, markPublic }
}
