import { useLocation } from 'react-router-dom'

import { BrandFlagIcon } from './BrandFlagIcon'
import { ThemeToggle } from './ThemeToggle'

export function SiteHeader() {
  const isHome = useLocation().pathname === '/'
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <div className="site-header-brand">
          <BrandFlagIcon />
          <h1 className="site-header-title">Track Congress</h1>
        </div>

        <div className="site-header-actions">
          {isHome ? (
            <nav className="site-header-nav" aria-label="On this page">
              <a href="#votes">Votes</a>
              <a href="#schedule">Schedule</a>
            </nav>
          ) : null}
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
