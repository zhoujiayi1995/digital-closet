import type { Transition, Variants } from 'framer-motion'

export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 30,
  mass: 0.8,
}

export const SPRING_CARD: Transition = {
  type: 'spring',
  stiffness: 360,
  damping: 28,
}

export const SPRING_STAMP: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 20,
}

/** Critically damped: any overshoot would show a gap under the sheet. */
export const SPRING_SHEET: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 42,
}

export const PAGE_TRANSITION = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const },
}

export const TAB_TRANSITION = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: { duration: 0.08 } },
  transition: { duration: 0.14 },
}

export const STAGGER_CONTAINER: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.02,
    },
  },
}

export const STAGGER_ITEM: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: TAB_TRANSITION.transition },
}
