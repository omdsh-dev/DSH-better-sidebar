import type { ComponentProps, ReactNode } from 'react'
import { Menu as HostMenu, MenuSurface as HostMenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import clsx from 'clsx'
import { forwardRef } from 'react'
import design from './design.module.css'
import css from './menu.module.css'

/** Preserve the host's placement and keyboard contracts on a plugin surface. */
export function Menu({ listClassName, ...props }: ComponentProps<typeof HostMenu>): ReactNode {
  return <HostMenu {...props} listClassName={clsx(design.surface, css.menu, listClassName)} />
}

export const MenuSurface = forwardRef<HTMLDivElement, ComponentProps<typeof HostMenuSurface>>(({ className, role = 'menu', ...props }, ref) => {
  return <HostMenuSurface {...props} ref={ref} role={role} className={clsx(design.surface, css.menu, className)} />
})
