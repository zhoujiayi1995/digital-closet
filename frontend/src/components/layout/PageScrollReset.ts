import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType, type Location, type NavigationType } from 'react-router-dom'

type Page = Pick<Location, 'pathname' | 'search'>

export function shouldResetScroll(from: Page, to: Page, navigation: NavigationType) {
  // 浏览器负责前进/后退的位置恢复，同页筛选和打开弹层也应保留位置。
  if (navigation === 'POP') return false
  if (from.pathname !== to.pathname) return true
  // 复制搭配会在同一路径下打开另一张画布。
  return to.pathname === '/canvas' &&
    new URLSearchParams(from.search).get('outfit') !== new URLSearchParams(to.search).get('outfit')
}

export function PageScrollReset() {
  const location = useLocation()
  const navigation = useNavigationType()
  const previous = useRef(location)

  // 路由共用文档滚动位置，在首帧绘制前重置，避免页首被固定状态栏遮住。
  useLayoutEffect(() => {
    if (shouldResetScroll(previous.current, location, navigation)) window.scrollTo(0, 0)
    previous.current = location
  }, [location, navigation])

  return null
}
