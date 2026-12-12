import { MotionConfig } from 'motion/react'
import { RouterProvider } from 'react-router-dom'
import { router } from './router'

function App() {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.5 }}>
      <RouterProvider router={router} />
    </MotionConfig>
  )
}

export default App
