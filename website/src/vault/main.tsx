import { createRoot } from 'react-dom/client'
import { VaultHome } from './VaultHome'

import { growthVisitor, startGrowth } from '../growth/client'
import { transport } from './api'
transport.growthVisitor = growthVisitor
startGrowth()
createRoot(document.getElementById('root')!).render(<VaultHome />)
