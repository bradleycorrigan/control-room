// Page checks: orbit.

import { api, wait, input, click, key, settle, until, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'
import { BANDS as ORBIT_BANDS, RADIUS as ORBIT_RADIUS, VIEW as ORBIT_VIEW } from '../../lib/orbit'
import type { AppSettings } from '../../../../main/store/types'

export function orbit(h: Harness): Section {
  const { ctx, check } = h
  // ---- Orbit ----
  return {
    name: 'Orbit',
    run: async () => {
      const original = await api.invoke<Partial<AppSettings>>('settings:get')
      try {
        await api.invoke('settings:set', { orbitView: true })
        // Two sessions on one ticket, so hovering one has something to link to.
        await api.invoke('jira:link', 'fixture-rec-working', 'PROJ-101')
        await api.invoke('jira:link', 'fixture-rec-ready', 'PROJ-101')
        await ctx.refreshSessions()
        await ctx.goTo('home')
        await until(() => Boolean($('[data-home-day]')), 3000)
        await wait(300)
        const orbit = (): HTMLElement | null => $<HTMLElement>('[data-orbit]')

        await key('m')
        await check(
          'M on Home opens Orbit in place of the day',
          (await until(() => Boolean(orbit()), 2000)) && !$('[data-home-day]')
        )
        await check(
          'Orbit says how to flip back',
          (orbit()?.textContent ?? '').includes('to flip back')
        )
        await check(
          'Orbit has no legend list, one muted sentence instead',
          !orbit()?.querySelector('.orbit-legend') &&
            /Nearer the middle = needs you/.test(
              orbit()?.querySelector('.orbit-key')?.textContent ?? ''
            )
        )
        await check(
          'rings are named on the map: needs you, working, quiet',
          $$<HTMLElement>('[data-orbit-ring-name]')
            .map((e) => e.textContent?.trim())
            .join('|') === 'needs you|working|quiet'
        )

        await check(
          'ring names are plain text: no background box',
          $$<HTMLElement>('[data-orbit-ring-name]').every((e) => {
            const cs = getComputedStyle(e)
            return cs.backgroundColor === 'rgba(0, 0, 0, 0)' && cs.textShadow !== 'none'
          })
        )
        await check(
          'no project name without a session on the map',
          $$<HTMLElement>('[data-orbit-wedge]').every((w) =>
            $$<HTMLElement>('.orbit-node').some(
              (n) => n.dataset.orbitProject === w.dataset.orbitWedge
            )
          )
        )

        // Rings: a session that needs you sits nearer the centre than a working
        // one, and a working one nearer than a quiet one.
        await wait(400)
        const stage = $<HTMLElement>('.orbit-stage')!.getBoundingClientRect()
        const cx = stage.left + stage.width / 2
        const cy = stage.top + stage.height / 2
        const nodes = (): HTMLElement[] => $$<HTMLElement>('.orbit-node')
        const dist = (n: HTMLElement): number => {
          const r = n.querySelector('.orbit-dot')!.getBoundingClientRect()
          return Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy)
        }
        const ofRing = (ring: string): number[] =>
          nodes()
            .filter((n) => n.dataset.ring === ring)
            .map(dist)
        const needs = ofRing('needs')
        const working = ofRing('working')
        const quiet = ofRing('quiet')
        await check(
          'a session that needs you sits in the inner ring, nearer the centre than the rest',
          needs.length > 0 &&
            working.length > 0 &&
            quiet.length > 0 &&
            Math.max(...needs) < Math.min(...working) &&
            Math.max(...working) < Math.min(...quiet),
          `needs ${needs.map(Math.round)} working ${working.map(Math.round)} quiet ${quiet.map(Math.round)}`
        )
        await check(
          'the waiting session is in the inner ring',
          nodes().some((n) => n.dataset.status === 'needs_attention' && n.dataset.ring === 'needs')
        )

        // Wedges: every project that has a session gets a labelled wedge.
        const dots = $$<HTMLElement>('button.orbit-dot')
        const projectNames = new Set(
          dots.map((d) => {
            const parts = (d.getAttribute('aria-label') ?? '').split(', ')
            return parts[parts.length - 2] ?? ''
          })
        )
        const wedgeNames = $$<HTMLElement>('[data-orbit-wedge]').map((w) => w.textContent?.trim())
        await check(
          'each project has a labelled wedge',
          projectNames.size > 0 &&
            [...projectNames].every((n) => wedgeNames.includes(n)) &&
            wedgeNames.length === projectNames.size,
          `${[...projectNames]} vs ${wedgeNames}`
        )
        // Each ring is a band: a dot's distance from the centre, as a share of
        // the outer ring, sits inside its ring's band.
        const unit = stage.width / (2 * ORBIT_VIEW)
        const inBand = (n: HTMLElement): boolean => {
          const band = ORBIT_BANDS[n.dataset.ring as 'needs' | 'working' | 'quiet']
          const share = dist(n) / unit / ORBIT_RADIUS
          return Boolean(band) && share >= band[0] - 0.01 && share <= band[1] + 0.01
        }
        await check(
          'every session sits inside the band of its ring',
          nodes().length > 0 && nodes().every(inBand),
          nodes()
            .filter((n) => !inBand(n))
            .map((n) => `${n.dataset.status}/${n.dataset.ring} ${Math.round(dist(n) / unit)}`)
            .join(', ')
        )
        const statusRing = (status: string): string | undefined =>
          nodes().find((n) => n.dataset.status === status)?.dataset.ring
        await check(
          'asking sits inner, working middle',
          statusRing('needs_attention') === 'needs' && statusRing('working') === 'working',
          `${statusRing('needs_attention')} ${statusRing('working')}`
        )
        const tones = new Set(nodes().map((n) => n.dataset.tone))
        await check('dots wear more than one status colour', tones.size >= 3, [...tones].join(','))
        const wedgeCount = $$('[data-orbit-wedge]').length
        const cutNames = $$<HTMLElement>('[data-orbit-wedge]').filter(
          (w) => w.scrollWidth > w.clientWidth
        )
        await check(
          'no project name is cut off',
          cutNames.length === 0,
          cutNames.map((w) => w.textContent).join(', ')
        )
        await check(
          'the fixture has three or more projects on the map',
          wedgeCount >= 3,
          `${wedgeCount}`
        )

        // Slice lines: each starts at the centre and runs out to the outer ring.
        const spokes = $$<SVGLineElement>('.orbit-spoke')
        await check(
          'slice lines start at the centre and reach the outer ring',
          spokes.length === wedgeCount &&
            spokes.every(
              (l) =>
                Number(l.getAttribute('x1')) === 0 &&
                Number(l.getAttribute('y1')) === 0 &&
                Math.abs(
                  Math.hypot(Number(l.getAttribute('x2')), Number(l.getAttribute('y2'))) -
                    ORBIT_RADIUS
                ) < 0.5
            ),
          `${spokes.length} lines for ${wedgeCount} slices`
        )

        // Titles: none that shows touches another title, a dot or a project name.
        const shownLabels = $$<HTMLElement>('.orbit-label[data-shown="true"]')
        const boxes = shownLabels.map((l) => l.getBoundingClientRect())
        const hits: string[] = []
        const hit = (a: DOMRect, b: DOMRect): boolean =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
        boxes.forEach((a, i) => {
          for (let j = i + 1; j < boxes.length; j++)
            if (hit(a, boxes[j]!))
              hits.push(`${shownLabels[i]!.textContent} x ${shownLabels[j]!.textContent}`)
          for (const w of $$<HTMLElement>('[data-orbit-wedge]'))
            if (hit(a, w.getBoundingClientRect()))
              hits.push(`${shownLabels[i]!.textContent} x ${w.textContent}`)
          for (const d of dots)
            if (hit(a, d.getBoundingClientRect())) hits.push(`${shownLabels[i]!.textContent} x dot`)
        })
        await check(
          'no two titles, project names or dots overlap',
          shownLabels.length > 0 && hits.length === 0,
          `${shownLabels.length} titles; ${hits.join('; ')}`
        )

        // Glow: sessions that need you carry the glow class and a real shadow.
        const glowOk = nodes().every((n) => {
          const on = n.classList.contains('orbit-glow')
          const shadow = getComputedStyle(n.querySelector('.orbit-dot')!).boxShadow
          return n.dataset.ring === 'needs' ? on && shadow !== 'none' : !on && shadow === 'none'
        })
        await check('only sessions that need you glow', glowOk)
        await check(
          'every session is a button labelled with its status in words',
          dots.length === nodes().length &&
            dots.every((d) => /, [a-z ]+$/.test(d.getAttribute('aria-label') ?? ''))
        )
        const widths = dots.map((d) => d.getBoundingClientRect().width)
        const px = stage.width / (2 * ORBIT_VIEW)
        await check(
          'dot sizes stay inside the range',
          widths.every((w) => w >= 16 * px * 0.9 && w <= 46 * px * 1.1),
          widths.map(Math.round).join(',')
        )
        await check(
          'dot size varies with activity',
          Math.max(...widths) - Math.min(...widths) > 2,
          widths.map(Math.round).join(',')
        )
        await check(
          'labels carry the state word in its status colour; quiet ones have none',
          nodes().every((n) => {
            const st = n.querySelector<HTMLElement>('.orbit-state')
            if (n.dataset.ring === 'quiet') return !st
            if (!st) return n.dataset.status === 'stopped'
            return (
              getComputedStyle(st).color ===
              getComputedStyle(n.querySelector('.orbit-dot')!).backgroundColor
            )
          }),
          nodes()
            .map((n) => n.querySelector('.orbit-label')?.textContent)
            .join('; ')
        )
        await check(
          'no project without sessions has a wedge',
          $$<HTMLElement>('[data-orbit-wedge]').every((w) =>
            nodes().some((n) => n.dataset.orbitProject === w.dataset.orbitWedge)
          )
        )
        // Hover: lines to related sessions, everything else dimmed.
        const hoverTarget = nodes().find(
          (n) => n.dataset.orbitSession && n.querySelector('.orbit-dot')
        )!
        const linked = await (async (): Promise<boolean> => {
          for (const n of nodes()) {
            const r = n.querySelector('.orbit-dot')!.getBoundingClientRect()
            await input({
              type: 'mouseMove',
              x: Math.round(r.left + r.width / 2),
              y: Math.round(r.top + r.height / 2)
            })
            await wait(250)
            if ($('.orbit-link')) return true
          }
          return false
        })()
        await check(
          'hovering a session with a shared ticket draws a line with a caption',
          linked && /shares |same branch/.test($('.orbit-link-caption')?.textContent ?? '')
        )
        await check(
          'hovering dims the unrelated sessions',
          linked &&
            nodes().some(
              (n) => !n.dataset.active && !n.dataset.linked && getComputedStyle(n).opacity < '0.5'
            ) &&
            Boolean(hoverTarget)
        )
        await input({ type: 'mouseMove', x: 5, y: 5 })
        await wait(250)

        // Focus shows the card: title, status word, Open.
        const target =
          dots.find(
            (d) => d.closest('.orbit-node')?.getAttribute('data-status') === 'needs_attention'
          ) ?? dots[0]!
        // Focus events only fire in the frontmost window, so send the one React reads.
        target.focus()
        target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        await until(() => Boolean($('.orbit-card')), 1500)
        const card = $<HTMLElement>('.orbit-card')
        const title = (target.getAttribute('aria-label') ?? '').split(', ')[0] ?? ''
        await check(
          'focusing a session shows its card with title and status word',
          Boolean(card) &&
            (card?.textContent ?? '').includes(title) &&
            (card?.querySelector('.status-badge-word')?.textContent ?? '').length > 0 &&
            Boolean(byText('.orbit-card button', 'Open')),
          card?.textContent ?? 'no card'
        )

        // Arrow keys move between dots.
        const focusedKey = (): string | undefined =>
          (document.activeElement as HTMLElement | null)?.dataset?.orbitKey
        const startKey = focusedKey()
        let moved = false
        for (const arrow of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']) {
          target.dispatchEvent(
            new KeyboardEvent('keydown', { key: arrow, bubbles: true, cancelable: true })
          )
          await settle()
          if (focusedKey() && focusedKey() !== startKey) {
            moved = true
            break
          }
        }
        await check('arrow keys move between dots', moved, `${startKey} -> ${focusedKey()}`)

        // Hover shows the card too.
        ;(document.activeElement as HTMLElement | null)?.blur()
        await wait(100)
        const last = dots[dots.length - 1]!.getBoundingClientRect()
        await input({
          type: 'mouseMove',
          x: Math.round(last.left + last.width / 2),
          y: Math.round(last.top + last.height / 2)
        })
        await check(
          'hovering a session shows its card',
          await until(() => Boolean($('.orbit-card')), 1500)
        )
        await input({ type: 'mouseMove', x: 5, y: 5 })

        // Enter opens the focused session.
        // A button opens on Enter by itself; the check clicks it with the real pointer.
        await input({ type: 'mouseMove', x: 5, y: 5 })
        await click(target)
        await check(
          'clicking a session opens it',
          await until(() => !orbit() && !$('[data-home-day]'), 3000)
        )

        // M again returns.
        await ctx.goTo('home')
        await until(() => Boolean($('[data-home-day]')), 3000)
        await key('m')
        await until(() => Boolean(orbit()), 2000)
        await key('m')
        await check(
          'M again flips back to the day',
          await until(() => !orbit() && Boolean($('[data-home-day]')), 2000)
        )

        // The setting off: M does nothing.
        await api.invoke('settings:set', { orbitView: false })
        await key('m')
        await wait(400)
        await check(
          'with Orbit off in Settings, M does nothing',
          !orbit() && Boolean($('[data-home-day]'))
        )
      } finally {
        await api.invoke('jira:link', 'fixture-rec-working', null)
        await api.invoke('jira:link', 'fixture-rec-ready', null)
        await api.invoke('settings:set', { orbitView: original.orbitView })
        await ctx.goTo('home')
      }
    }
  }
}
