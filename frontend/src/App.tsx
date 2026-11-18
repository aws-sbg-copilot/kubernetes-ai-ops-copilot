import { useRef, useState } from 'react'
import ChatInput from './components/chat/ChatInput'
import IdleIntro from './components/chat/IdleIntro'
import MessageList, { type Message } from './components/chat/MessageList'
import AppShell from './components/layout/AppShell'
import Header from './components/layout/Header'
import StatusBar from './components/layout/StatusBar'
import { useNamespaceConfig } from './hooks/useNamespaceConfig'
import { PUBLIC_MODE_PLACEHOLDER, sendBlockedHint } from './lib/namespaceDisplay'

export default function App() {
  // 분석 대상 Namespace는 GET /api/config 응답에서만 온다. 조회 성공(ready) 전에는 전송할 수 없다.
  const { config, canSend, retry } = useNamespaceConfig()
  const namespace = config.status === 'ready' ? config.namespace : null
  // 공개 데모 모드(공개 listener 403 + 표식)는 입력 자체를 끈다. /api/chat을 호출하지 않는다.
  const isPublicMode = config.status === 'public'

  const [messages, setMessages] = useState<Message[]>([])
  const nextId = useRef(1)

  function handleSubmit(question: string) {
    if (!canSend) return
    setMessages((prev) => [...prev, { id: nextId.current++, question }])
    // 실제 /api/chat 호출(namespace 포함)은 이슈 8
  }

  return (
    <AppShell
      header={<Header config={config} />}
      input={
        <ChatInput
          namespace={namespace}
          disabled={isPublicMode}
          placeholder={isPublicMode ? PUBLIC_MODE_PLACEHOLDER : undefined}
          sendBlockedHint={sendBlockedHint(config)}
          onSubmit={handleSubmit}
        />
      }
      footer={<StatusBar config={config} />}
    >
      {messages.length === 0 ? (
        <IdleIntro config={config} onRetryConfig={retry} />
      ) : (
        <MessageList namespace={namespace} messages={messages} />
      )}
    </AppShell>
  )
}
