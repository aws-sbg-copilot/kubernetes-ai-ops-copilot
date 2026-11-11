import { Fragment } from 'react'

export interface Message {
  id: number
  question: string
}

interface MessageListProps {
  namespace: string | null
  messages: Message[]
}

export default function MessageList({ namespace, messages }: MessageListProps) {
  return (
    <ol className="flex flex-col gap-12">
      {messages.map((m, i) => (
        <Fragment key={m.id}>
          {i > 0 && <li aria-hidden="true" className="h-px bg-k-line" />}
          <li className="flex flex-wrap gap-2.5">
            <span className="font-semibold text-k-green">{namespace ?? '…'}@kubot:~$</span>
            <span className="font-kr whitespace-pre-wrap text-k-text">{m.question}</span>
          </li>
        </Fragment>
      ))}
    </ol>
  )
}
