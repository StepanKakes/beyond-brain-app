import { Component, createRef, type ReactNode } from 'react';

import { calm, EASE } from './rows';
import './motion.css';

type Props = {
  at: string;
  /** Pořadí zleva, podle něj se pozná směr. */
  place: number;
  className?: string;
  children: ReactNode;
};

/**
 * Obsah pod záložkami. Starý odjede na stranu, odkud se odchází, nový přijede
 * z té druhé a jeho bloky kousek po sobě.
 */
export default class TabSlide extends Component<Props> {
  private root = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(before: Props): HTMLElement | null {
    const el = this.root.current;
    if (before.at === this.props.at || !el?.offsetHeight || calm()) return null;
    el.querySelectorAll(':scope > .bb-slide__ghost').forEach((old) => old.remove());
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    ghost.className = `${el.className} bb-slide__ghost`;
    ghost.inert = true;
    ghost.setAttribute('aria-hidden', 'true');
    return ghost;
  }

  componentDidUpdate(before: Props, _state: unknown, ghost: HTMLElement | null) {
    const el = this.root.current;
    if (!ghost || !el) return;
    const way = Math.sign(this.props.place - before.place) || 1;
    // Na telefonu je do kraje blíž, delší posun by obsah usekl.
    const far = el.offsetWidth < 600 ? 14 : 22;
    [...el.children].slice(0, 6).forEach((block, i) => {
      block.animate(
        [{ opacity: 0, transform: `translateX(${far * way}px)` }, { opacity: 1, transform: 'none' }],
        { duration: 340, delay: 80 + i * 35, easing: EASE, fill: 'backwards' },
      );
    });
    el.appendChild(ghost);
    const gone = ghost.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-far * way}px)` }],
      { duration: 120, easing: 'ease-out', fill: 'forwards' },
    );
    gone.finished.catch(() => undefined).finally(() => ghost.remove());
  }

  render() {
    return <div ref={this.root} className={`bb-slide ${this.props.className || ''}`.trimEnd()}>{this.props.children}</div>;
  }
}
