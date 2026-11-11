import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { checkQuestion, MAX_QUESTION_LENGTH } from '../../lib/question'

interface ChatInputProps {
  namespace: string | null
  disabled?: boolean // 이슈 7, 8에서 사용
  onSubmit: (question: string) => void
}

const BASE_HINT = 'enter 실행 · shift+enter 줄바꿈'
const EMPTY_HINT = `${BASE_HINT} · 비어 있거나 공백만 있으면 실행 버튼이 꺼져요`

export default function ChatInput({ namespace, disabled = false, onSubmit }: ChatInputProps) {
  const [value, setValue] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const inputId = useId()

  const check = checkQuestion(value)
  const canSubmit = check.canSubmit && !disabled

  function submit() {
    if (!canSubmit) return
    onSubmit(value.trim())
    setValue('')
    textareaRef.current?.focus() // run 버튼 클릭 후에도 커서 유지
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey) return
    // 한글 조합 중 Enter는 무시 (마지막 글자 남음 / 중복 전송 방지)
    if (e.nativeEvent.isComposing) return
    e.preventDefault()
    submit()
  }

  return (
    <form
      className="flex flex-col gap-1.5 border-t border-k-line bg-k-input-bg px-8 pt-3 pb-2.5"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onClick={(e) => {
        // 입력 영역 아무 곳이나 클릭해도 입력창에 커서가 가도록 (버튼은 제외)
        if (!(e.target instanceof HTMLButtonElement)) textareaRef.current?.focus()
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <label htmlFor={inputId} className="leading-6 font-semibold whitespace-nowrap text-k-green">
          {namespace ?? '…'}@kubot:~$
        </label>
        <textarea
          id={inputId}
          ref={textareaRef}
          aria-label="질문 입력"
          rows={2}
          autoFocus
          value={value}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-[1_1_280px] resize-none border-0 bg-transparent font-kr text-[15px] leading-6 text-k-text caret-k-green outline-none [caret-shape:block]"
        />
        <div className="flex items-center gap-3 text-[12px]">
          <span className={check.tooLong ? 'font-semibold text-k-red' : 'text-k-muted'}>
            {`${check.length}/${MAX_QUESTION_LENGTH}`}
          </span>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`min-h-11 rounded border bg-transparent px-3.5 text-[13px] ${
              canSubmit
                ? 'cursor-pointer border-k-green text-k-green'
                : 'border-k-line-strong text-k-disabled'
            }`}
          >
            ⏎ run
          </button>
        </div>
      </div>
      <span className="text-[12px] text-k-muted">{check.length === 0 ? EMPTY_HINT : BASE_HINT}</span>
    </form>
  )
}
