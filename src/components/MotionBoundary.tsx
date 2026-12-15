import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

interface MotionBoundaryProps {
  children: ReactNode
  fallback: ReactNode
}

interface MotionBoundaryState {
  hasError: boolean
}

class MotionBoundary extends Component<
  MotionBoundaryProps,
  MotionBoundaryState
> {
  state: MotionBoundaryState = { hasError: false }

  static getDerivedStateFromError(): MotionBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Motion render failed, showing static fallback', error, info)
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback
    }
    return this.props.children
  }
}

export default MotionBoundary
