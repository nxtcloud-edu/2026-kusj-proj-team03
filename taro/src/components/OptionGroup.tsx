import { useId } from 'react'

export type Option<T extends string> = { value: T; label: string; hint?: string }

/**
 * 라디오 선택 묶음. 실제 `input[type=radio]`를 쓰므로 키보드(방향키)와 스크린 리더가 그대로 동작한다.
 * 선택 표시는 색만으로 구분하지 않고 테두리와 굵기도 바꾼다.
 */
export default function OptionGroup<T extends string>({
  legend,
  options,
  value,
  onChange,
  columns = 'sm:grid-cols-2',
}: {
  legend: string
  options: readonly Option<T>[]
  value: T | null
  onChange: (value: T) => void
  columns?: string
}) {
  const name = useId()
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 text-base font-semibold text-ivory">{legend}</legend>
      <div className={`grid grid-cols-1 gap-3 ${columns}`}>
        {options.map((o) => (
          <label key={o.value} className="relative block cursor-pointer">
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="peer sr-only"
            />
            <span className="flex min-h-12 flex-col justify-center rounded-md border border-ivory/25 px-4 py-3 text-ivory peer-checked:border-2 peer-checked:border-gold peer-checked:bg-dark-purple peer-checked:font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gold">
              <span>{o.label}</span>
              {o.hint && <span className="mt-1 text-sm font-normal text-ivory-muted">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
