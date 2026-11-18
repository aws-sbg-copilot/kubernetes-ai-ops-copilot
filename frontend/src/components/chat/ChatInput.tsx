import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CompositionEvent,
  type KeyboardEvent,
} from 'react'
import { getCaretBlock, type Composition } from '../../lib/caret'
import { checkQuestion, MAX_QUESTION_LENGTH } from '../../lib/question'

interface ChatInputProps {
  namespace: string | null
  disabled?: boolean // 입력 자체를 끈다 (공개 데모 모드, 이슈 8의 질문 처리 중)
  placeholder?: string
  // 전송을 막는 이유. 값이 있으면 입력은 되지만 실행할 수 없고, 입력창 아래에 이 문구를 보여준다.
  // 예: Namespace 조회 전·실패 (시안 p.1·p.2)
  sendBlockedHint?: string | null
  onSubmit: (question: string) => void
}

const BASE_HINT = 'enter 실행 · shift+enter 줄바꿈'
const EMPTY_HINT = `${BASE_HINT} · 비어 있거나 공백만 있으면 실행 버튼이 꺼져요`

// 블록 커서 크기 (시안 03의 커서: 9x18px, 줄 높이 24px 안에서 위 3px)
const CARET_EMPTY_WIDTH = 9
const CARET_TOP_OFFSET = 3

export default function ChatInput({
  namespace,
  disabled = false,
  placeholder,
  sendBlockedHint = null,
  onSubmit,
}: ChatInputProps) {
  const [value, setValue] = useState('')
  const [selection, setSelection] = useState({ start: 0, end: 0 })
  const [composition, setComposition] = useState<Composition | null>(null)
  const [focused, setFocused] = useState(false)
  const [layoutTick, setLayoutTick] = useState(0) // 폭 변경/폰트 로딩 시 커서 위치 재계산용

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLDivElement>(null)
  const caretRef = useRef<HTMLSpanElement>(null)
  const inputId = useId()

  const check = checkQuestion(value)
  const canSubmit = check.canSubmit && !disabled && !sendBlockedHint

  const caret = getCaretBlock(
    value,
    Math.min(selection.start, value.length),
    Math.min(selection.end, value.length),
    composition,
  )
  const showCaret = focused && !disabled && caret !== null

  function syncSelection(el: HTMLTextAreaElement) {
    setSelection({ start: el.selectionStart, end: el.selectionEnd })
  }

  function submit() {
    if (!canSubmit) return
    onSubmit(value.trim())
    setValue('')
    setSelection({ start: 0, end: 0 })
    textareaRef.current?.focus() // run 버튼 클릭 후에도 커서 유지
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey) return
    // 한글 조합 중 Enter는 무시 (마지막 글자 남음 / 중복 전송 방지)
    if (e.nativeEvent.isComposing) return
    e.preventDefault()
    submit()
  }

  function handleCompositionUpdate(e: CompositionEvent<HTMLTextAreaElement>) {
    const text = e.data
    const fallbackStart = Math.max(0, e.currentTarget.selectionStart - text.length)
    setComposition((prev) => ({ start: prev?.start ?? fallbackStart, text }))
  }

  // 입력창 폭이 바뀌거나 웹폰트가 늦게 로드되면 줄바꿈 위치가 달라지므로 다시 잰다
  useEffect(() => {
    const el = textareaRef.current
    const bump = () => setLayoutTick((n) => n + 1)
    document.fonts?.ready.then(bump).catch(() => {})
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(bump)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // 블록 커서 위치 계산: 입력 글자를 똑같이 배치한 숨은 요소(mirror)에서 커서 자리를 잰다
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const mirror = mirrorRef.current
    const caretEl = caretRef.current
    if (!textarea || !mirror || !caretEl || !caret) return

    mirror.style.width = `${textarea.clientWidth}px`
    mirror.textContent = value.slice(0, caret.index)
    const marker = document.createElement('span')
    marker.style.display = 'inline-block'
    marker.textContent = caret.text || '​'
    mirror.appendChild(marker)

    const width = caret.text ? marker.getBoundingClientRect().width : 0
    const x = marker.offsetLeft
    const y = marker.offsetTop - textarea.scrollTop + CARET_TOP_OFFSET
    caretEl.style.width = `${width >= 1 ? width : CARET_EMPTY_WIDTH}px`
    caretEl.style.transform = `translate(${x}px, ${y}px)`
  }, [value, caret, layoutTick])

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
        <label
          htmlFor={inputId}
          className={`leading-6 font-semibold whitespace-nowrap ${disabled ? 'text-k-green/50' : 'text-k-green'}`}
        >
          {namespace ? `${namespace}@kubot:~$` : 'kubot:~$'}
        </label>
        <div className="relative min-w-0 flex-[1_1_280px] overflow-hidden">
          <textarea
            id={inputId}
            ref={textareaRef}
            aria-label="질문 입력"
            rows={2}
            autoFocus
            value={value}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => {
              setValue(e.target.value)
              syncSelection(e.target)
            }}
            onSelect={(e) => syncSelection(e.currentTarget)}
            onScroll={() => setLayoutTick((n) => n + 1)}
            onFocus={(e) => {
              setFocused(true)
              syncSelection(e.currentTarget)
            }}
            onBlur={() => setFocused(false)}
            onCompositionStart={(e) => setComposition({ start: e.currentTarget.selectionStart, text: '' })}
            onCompositionUpdate={handleCompositionUpdate}
            onCompositionEnd={(e) => {
              setComposition(null)
              syncSelection(e.currentTarget)
            }}
            onKeyDown={handleKeyDown}
            className="block w-full resize-none border-0 bg-transparent font-kr text-[15px] leading-6 text-k-text caret-transparent outline-none placeholder:text-k-muted disabled:cursor-not-allowed"
          />
          {/* 커서 위치 측정용. 화면에는 보이지 않는다 */}
          <div
            ref={mirrorRef}
            aria-hidden="true"
            className="invisible absolute top-0 left-0 h-0 overflow-hidden font-kr text-[15px] leading-6 break-words whitespace-pre-wrap"
          />
          {showCaret && (
            // cmd 블록 커서: 커서 아래 글자(한글 조합 중이면 조합 글자)를 덮고, 글자는 어두운 색으로 보인다.
            // key가 바뀌면 다시 마운트되어 깜빡임이 처음부터 시작된다.
            <span
              key={`${caret.index}:${caret.text}`}
              ref={caretRef}
              aria-hidden="true"
              data-testid="block-caret"
              className="pointer-events-none absolute top-0 left-0 h-[18px] animate-k-blink overflow-hidden bg-k-green"
            >
              <span className="-mt-[3px] block font-kr text-[15px] leading-6 whitespace-pre text-k-bg">
                {caret.text}
              </span>
            </span>
          )}
        </div>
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
      <span data-testid="input-hint" className="text-[12px] text-k-muted">
        {sendBlockedHint ?? (check.length === 0 ? EMPTY_HINT : BASE_HINT)}
      </span>
    </form>
  )
}
