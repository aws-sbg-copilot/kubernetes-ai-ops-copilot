import ChatInput from './components/chat/ChatInput'
import IdleIntro from './components/chat/IdleIntro'
import MessageList from './components/chat/MessageList'
import AppShell from './components/layout/AppShell'
import Header from './components/layout/Header'
import StatusBar from './components/layout/StatusBar'
import { useChat, type Turn } from './hooks/useChat'
import { useElapsedMs } from './hooks/useElapsedMs'
import { useNamespaceConfig } from './hooks/useNamespaceConfig'
import { announcement, finishedStatus, type ChatStatus } from './lib/chatOutcome'
import { formatWholeSeconds } from './lib/elapsed'
import { HISTORY_HINT, REFILLED_HINT, RUNNING_HINT } from './lib/inputHints'
import { PUBLIC_MODE_PLACEHOLDER, sendBlockedHint } from './lib/namespaceDisplay'

export default function App() {
  // 분석 대상 Namespace는 GET /api/config 응답에서만 온다. 조회 성공(ready) 전에는 전송할 수 없다.
  const { config, canSend: configReady, retry, markPublic } = useNamespaceConfig()
  const namespace = config.status === 'ready' ? config.namespace : null
  // 공개 데모 모드(공개 listener 403 + 표식)는 입력 자체를 끈다. /api/chat을 호출하지 않는다.
  const isPublicMode = config.status === 'public'

  // 질문 전송 흐름: API 호출·중복 방지·turn 기록은 useChat, 결과 해석은 lib/chatOutcome
  // /api/chat이 공개 listener 403을 받으면 config 조회 때와 같은 공개 안내 상태로 전환한다.
  const chat = useChat({ onPublicDisabled: markPublic })
  const lastTurn = chat.turns.at(-1)
  const pendingStartedAt = lastTurn?.status === 'loading' ? lastTurn.startedAt : null
  const pendingElapsedMs = useElapsedMs(pendingStartedAt)

  // 전송 가능: config 성공(공개 모드 아님) + 요청 중 아님
  const canSend = configReady && !chat.isLoading

  function handleSubmit(question: string) {
    if (!canSend || namespace === null) return
    chat.submit({ question, namespace })
  }

  // 오류 "다시 시도": 같은 질문을 현재 Namespace로 다시 보낸다(자동 재시도 없음). 보냈으면 다시 채운 입력창을 비운다.
  function handleRetry(turn: Turn) {
    if (!canSend || namespace === null) return
    if (chat.submit({ question: turn.question, namespace })) chat.clearDraft()
  }

  const chatStatus: ChatStatus | null = !lastTurn
    ? null
    : lastTurn.status === 'loading'
      ? { text: `running ${formatWholeSeconds(pendingElapsedMs)}`, tone: 'running', detail: 'POST /api/chat' }
      : finishedStatus(lastTurn.result, lastTurn.elapsedMs)

  const inputHint =
    chat.requestState === 'error' ? REFILLED_HINT : chat.turns.length > 0 ? HISTORY_HINT : null

  return (
    <AppShell
      header={<Header config={config} />}
      input={
        <ChatInput
          key={chat.draft.key}
          initialValue={chat.draft.text}
          namespace={namespace}
          disabled={isPublicMode || chat.isLoading}
          busy={chat.isLoading}
          placeholder={isPublicMode ? PUBLIC_MODE_PLACEHOLDER : undefined}
          sendBlockedHint={sendBlockedHint(config) ?? (chat.isLoading ? RUNNING_HINT : null)}
          hint={inputHint}
          onSubmit={handleSubmit}
        />
      }
      footer={<StatusBar config={config} chat={chatStatus} />}
    >
      {chat.turns.length === 0 ? (
        <IdleIntro config={config} onRetryConfig={retry} />
      ) : (
        <MessageList
          turns={chat.turns}
          pendingElapsedMs={pendingElapsedMs}
          onRetry={canSend ? handleRetry : undefined}
        />
      )}
      {/* 결과 도착 알림 (보조기술용 짧은 문구) */}
      <p aria-live="polite" data-testid="result-announcer" className="sr-only">
        {lastTurn && lastTurn.status !== 'loading' ? announcement(lastTurn.result) : ''}
      </p>
    </AppShell>
  )
}
