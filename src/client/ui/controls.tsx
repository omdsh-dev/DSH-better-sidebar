import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'
import clsx from 'clsx'
import { forwardRef, useId, useRef } from 'react'
import { isLikelyImeKey } from '../shell/ime-guard.ts'
import css from './controls.module.css'
import kit from './kit.module.css'

interface DataAttributes { readonly [key: `data-${string}`]: string | number | boolean | undefined }
type BaseInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & DataAttributes

/** Props of {@link TextInput}. */
export type TextInputProps = BaseInputProps & {
  size?: 'sm' | 'md'
  /** Mark the input with `data-window-no-drag=""` so floating-window drags skip it. */
  noDrag?: boolean
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(({
  className,
  type = 'text',
  size = 'md',
  noDrag,
  ...props
}, ref) => {
  return (
    <input
      {...props}
      {...(noDrag === true
        ? { 'data-window-no-drag': '' }
        : {})}
      ref={ref}
      type={type}
      data-control="input"
      data-size={size}
      className={clsx(kit.input, size === 'sm' && css.inputSm, className)}
    />
  )
})

export const NumberInput = forwardRef<HTMLInputElement, Omit<TextInputProps, 'type'>>(({ className, ...props }, ref) => {
  return <TextInput {...props} ref={ref} type="number" className={clsx(css.number, className)} />
})

/** Props of {@link TextArea}. */
export type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & DataAttributes & {
  /** Mark the textarea with `data-window-no-drag=""` so floating-window drags skip it. */
  noDrag?: boolean
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(({ className, noDrag, ...props }, ref) => {
  return (
    <textarea
      {...props}
      {...(noDrag === true
        ? { 'data-window-no-drag': '' }
        : {})}
      ref={ref}
      className={clsx(kit.input, css.textarea, className)}
    />
  )
})

/** Keep the native input for forms, labels and keyboard operation. */
export const Checkbox = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement> & DataAttributes, 'type'>>(({ className, ...props }, ref) => {
  return (
    <span className={css.checkbox}>
      <input {...props} ref={ref} type="checkbox" className={clsx(css.checkboxInput, className)} />
      <span className={css.checkboxBox} aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path d="m3 8 3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
    </span>
  )
})

export const ToggleSwitch = forwardRef<HTMLButtonElement, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & DataAttributes & {
  checked: boolean
  onChange: (checked: boolean) => void
}>(({ checked, onChange, onClick, className, type = 'button', ...props }, ref) => {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      role="switch"
      aria-checked={checked}
      data-control="switch"
      className={clsx(css.switch, className)}
      onClick={(event) => {
        onClick?.(event); if (!event.defaultPrevented)
          onChange(!checked)
      }}
    >
      <span className={css.switchTrack} aria-hidden="true"><span className={css.switchThumb} /></span>
    </button>
  )
})

export interface TabOption {
  readonly [key: `data-${string}`]: string | number | boolean | undefined
  readonly value: string
  readonly label: ReactNode
  readonly disabled?: boolean
  readonly id?: string
  readonly controls?: string
  /** Hover text for a label the strip may clip (segmented tracks). */
  readonly title?: string
}

/** Props of {@link Tabs}. */
export interface TabsProps {
  readonly value: string
  readonly options: readonly TabOption[]
  onChange: (value: string) => void
  readonly ariaLabel: string
  readonly className?: string
  /** 'plain' is the hairline strip; 'segmented' is the full-width host track; 'underline' is the lens underline bar. */
  readonly variant?: 'plain' | 'segmented' | 'underline'
}

/** Automatic activation, roving focus and one Tab stop per tablist. */
export function Tabs({ value, options, onChange, ariaLabel, className, variant = 'plain' }: TabsProps): ReactNode {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const enabled = options.filter(option => !option.disabled)
  const segmented = variant === 'segmented'
  const underline = variant === 'underline'
  return (
    <div
      ref={list}
      aria-orientation="horizontal"
      role="tablist"
      aria-label={ariaLabel}
      data-control="tabs"
      data-variant={variant}
      className={clsx(css.tabs, segmented && css.tabsSegmented, underline && css.tabsUnderline, className)}
    >
      {options.map(option => (
        <button
          {...Object.fromEntries(Object.entries(option).filter(([key]) => key.startsWith('data-')))}
          key={option.value}
          type="button"
          role="tab"
          id={option.id ?? id + option.value}
          aria-controls={option.controls}
          aria-selected={value === option.value}
          disabled={option.disabled}
          title={option.title}
          tabIndex={value === option.value || !enabled.some(item => item.value === value) && option === enabled[0]
            ? 0
            : -1}
          className={clsx(css.tab, segmented && css.tabSegmented, underline && css.tabUnderline)}
          onClick={() => { onChange(option.value) }}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || isLikelyImeKey(event.nativeEvent))
              return
            if (![
              'ArrowLeft',
              'ArrowRight',
              'Home',
              'End',
            ].includes(event.key) || enabled.length === 0) {
              return
            }
            event.preventDefault()
            const current = enabled.findIndex(item => item.value === option.value)
            const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
            const step = event.key === 'ArrowRight' !== rtl
              ? 1
              : -1
            const index = event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? enabled.length - 1
                : (current + step + enabled.length) % enabled.length
            const next = enabled[index]!
            onChange(next.value)
            const focusNext = (): void => {
              const button = list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[options.indexOf(next)]
              button?.focus()
            }
            focusNext()
            // A settings write may render the parent before this handler returns;
            // focus the tab again on the committed DOM, not the detached one.
            queueMicrotask(focusNext)
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function SettingRow({ label, description, htmlFor, children, className, ...props }: HTMLAttributes<HTMLDivElement> & {
  label: ReactNode
  description?: ReactNode
  htmlFor?: string
  children: ReactNode
}): ReactNode {
  return (
    <div {...props} className={clsx(css.settingRow, className)}>
      <div className={css.settingCopy}>
        {htmlFor
          ? <label className={css.settingLabel} htmlFor={htmlFor}>{label}</label>
          : <div className={css.settingLabel}>{label}</div>}
        {description && <div className={css.settingDescription}>{description}</div>}
      </div>
      <div className={css.settingControl}>{children}</div>
    </div>
  )
}
