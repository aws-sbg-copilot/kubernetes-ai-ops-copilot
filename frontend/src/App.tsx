import { useRef, useState } from 'react'
import ChatInput from './components/chat/ChatInput'
import IdleIntro from './components/chat/IdleIntro'
import MessageList, { type Message } from './components/chat/MessageList'
import AppShell from './components/layout/AppShell'
import Header from './components/layout/Header'
import StatusBar from './components/layout/StatusBar'

export default function App() {
  // 이슈 7에서 GET /api/config 값으로 교체한다
  const namespace: string | null = null

  const [messages, setMessages] = useState<Message[]>([])
  const nextId = useRef(1)

  function handleSubmit(question: string) {
    setMessages((prev) => [...prev, { id: nextId.current++, question }])
    // 실제 /api/chat 호출은 이슈 8
  }

  return (
    <AppShell
      header={<Header namespace={namespace} />}
      input={<ChatInput namespace={namespace} onSubmit={handleSubmit} />}
      footer={<StatusBar namespace={namespace} />}
    >
      {messages.length === 0 ? (
        <IdleIntro namespace={namespace} />
      ) : (
        <MessageList namespace={namespace} messages={messages} />
      )}
    </AppShell>
  )
}
